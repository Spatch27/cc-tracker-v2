import { eq, inArray } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { flagActionsForInboundReply } from "@/lib/actions/follow-ups";
import type { FolkClientInterface } from "@/lib/folk/types";
import { ensureAllowlistedFounders } from "@/lib/founders";
import { normalizeFolkInteraction } from "@/lib/gold-lists/rules";
import { recordAuditEvent } from "@/lib/governance/audit";

export interface PreloadedFounderContext {
  founderByEmail: Map<string, string>;
  founderEmails: string[];
  folkUserIdToFounderId: Map<string, string>;
}

export async function loadFounderInteractionContext(
  db: AppDatabase,
  folkClient: FolkClientInterface,
): Promise<PreloadedFounderContext> {
  const founders = await ensureAllowlistedFounders(db);
  const founderByEmail = new Map(
    founders.map((f) => [f.email.trim().toLowerCase(), f.id]),
  );
  const founderEmails = founders.map((f) => f.email);

  const folkUserIdToFounderId = new Map<string, string>();
  try {
    const folkUsers = await folkClient.listUsers({ limit: 100 });
    for (const fu of folkUsers.items) {
      const email = fu.email?.trim().toLowerCase();
      if (email && founderByEmail.has(email)) {
        folkUserIdToFounderId.set(fu.id, founderByEmail.get(email)!);
      }
    }
  } catch {
    // Non-fatal if user list cannot be read; fall back to interaction.user.email
  }

  return {
    founderByEmail,
    founderEmails,
    folkUserIdToFounderId,
  };
}

export interface SyncSingleAccountResult {
  ok: boolean;
  goldAccountId: string;
  contactsSynced: number;
  recordsRead: number;
  insertedCount: number;
  restrictedCount: number;
  actionsFlaggedForReview: number;
  syncNote: string;
  errors: string[];
}

export async function syncGoldAccountInteractions(
  db: AppDatabase,
  folkClient: FolkClientInterface,
  params: {
    goldAccountId: string;
    maxPagesPerContact?: number;
    actorType: "human" | "system";
    actorUserId?: string | null;
    recordPerAccountSyncRun?: boolean;
    recordPerAccountAudit?: boolean;
    preloaded?: PreloadedFounderContext;
  },
): Promise<SyncSingleAccountResult> {
  const [account] = await db
    .select()
    .from(schema.goldAccounts)
    .where(eq(schema.goldAccounts.id, params.goldAccountId))
    .limit(1);

  if (!account) {
    throw new Error("Gold account not found");
  }

  const contacts = await db
    .select()
    .from(schema.goldAccountContacts)
    .where(eq(schema.goldAccountContacts.goldAccountId, params.goldAccountId));

  const personLinkIds = Array.from(
    new Set(
      contacts.map((c) => c.folkPersonLinkId).filter(Boolean) as string[],
    ),
  );

  if (personLinkIds.length === 0) {
    const note =
      "No Folk decision-makers mapped to this account yet; map at least one contact to sync Folk interactions.";
    const now = new Date();
    await db
      .update(schema.goldAccounts)
      .set({
        lastInteractionsSyncAt: now,
        lastInteractionsSyncNote: note,
        updatedAt: now,
      })
      .where(eq(schema.goldAccounts.id, params.goldAccountId));

    return {
      ok: true,
      goldAccountId: params.goldAccountId,
      contactsSynced: 0,
      recordsRead: 0,
      insertedCount: 0,
      restrictedCount: 0,
      actionsFlaggedForReview: 0,
      syncNote: note,
      errors: [],
    };
  }

  const [founderCtx, people] = await Promise.all([
    params.preloaded
      ? Promise.resolve(params.preloaded)
      : loadFounderInteractionContext(db, folkClient),
    db
      .select()
      .from(schema.folkPeopleLink)
      .where(inArray(schema.folkPeopleLink.id, personLinkIds)),
  ]);

  const { founderByEmail, founderEmails, folkUserIdToFounderId } = founderCtx;
  const maxPages = params.maxPagesPerContact ?? 5;
  const startedAt = new Date();

  let recordsRead = 0;
  let insertedCount = 0;
  let restrictedCount = 0;
  let actionsFlaggedForReview = 0;
  const newInboundActivities: Array<{
    id: string;
    folkPersonLinkId: string | null;
    goldAccountId: string | null;
    conversationKey: string | null;
  }> = [];
  const errors: string[] = [];

  for (const person of people) {
    try {
      let cursor: string | undefined;
      let pages = 0;
      const seenCursors = new Set<string>();

      while (pages < maxPages) {
        const res = await folkClient.listInteractions({
          entityId: person.folkPersonId,
          timeframe: "past",
          limit: 50,
          cursor,
        });
        recordsRead += res.items.length;
        pages += 1;

        for (const item of res.items) {
          const matchedOwnerId =
            (item.user?.email
              ? founderByEmail.get(item.user.email.trim().toLowerCase())
              : undefined) ??
            (item.userId ? folkUserIdToFounderId.get(item.userId) : undefined) ??
            (item.user?.id
              ? folkUserIdToFounderId.get(item.user.id)
              : undefined) ??
            null;

          const normalized = normalizeFolkInteraction(item, {
            goldAccountId: params.goldAccountId,
            folkPersonLinkId: person.id,
            ownerUserId: matchedOwnerId,
            founderEmails,
          });
          if (normalized.visibilityRestricted) restrictedCount += 1;

          const inserted = await db
            .insert(schema.outreachActivities)
            .values(normalized)
            .onConflictDoNothing({
              target: schema.outreachActivities.folkInteractionId,
            })
            .returning({
              id: schema.outreachActivities.id,
              direction: schema.outreachActivities.direction,
              folkPersonLinkId: schema.outreachActivities.folkPersonLinkId,
              goldAccountId: schema.outreachActivities.goldAccountId,
              conversationKey: schema.outreachActivities.conversationKey,
            });

          if (inserted[0]) {
            insertedCount += 1;
            if (inserted[0].direction === "inbound") {
              newInboundActivities.push(inserted[0]);
            }
          }
        }

        const nextCursor = res.pagination?.nextCursor ?? undefined;
        if (!nextCursor || seenCursors.has(nextCursor)) {
          break;
        }
        seenCursors.add(nextCursor);
        cursor = nextCursor;
      }
    } catch (err) {
      errors.push(
        `${person.fullName}: ${err instanceof Error ? err.message : "Sync failed"}`,
      );
    }
  }

  if (newInboundActivities.length > 0) {
    const openActions = await db
      .select()
      .from(schema.followUpActions)
      .where(eq(schema.followUpActions.goldAccountId, params.goldAccountId));

    const linkedActivityIds = Array.from(
      new Set(
        openActions.map((a) => a.activityId).filter(Boolean) as string[],
      ),
    );
    const linkedActivities =
      linkedActivityIds.length > 0
        ? await db
            .select({
              id: schema.outreachActivities.id,
              conversationKey: schema.outreachActivities.conversationKey,
            })
            .from(schema.outreachActivities)
            .where(inArray(schema.outreachActivities.id, linkedActivityIds))
        : [];
    const activityConversationMap = new Map(
      linkedActivities.map((la) => [la.id, la.conversationKey]),
    );

    let workingActions = openActions.map((a) => ({
      ...a,
      snoozeHistoryJson: a.snoozeHistoryJson ?? [],
      conversationKey: a.activityId
        ? activityConversationMap.get(a.activityId) ?? null
        : null,
    }));

    for (const reply of newInboundActivities) {
      const prevStatuses = new Map(workingActions.map((a) => [a.id, a.status]));
      workingActions = flagActionsForInboundReply(workingActions, reply);
      for (const updated of workingActions) {
        if (
          prevStatuses.get(updated.id) === "open" &&
          updated.status === "needs_review"
        ) {
          await db
            .update(schema.followUpActions)
            .set({
              status: "needs_review",
              flaggedByReplyActivityId: reply.id,
              updatedAt: new Date(),
            })
            .where(eq(schema.followUpActions.id, updated.id));
          actionsFlaggedForReview += 1;
        }
      }
    }
  }

  const finishedAt = new Date();
  const syncNote =
    errors.length > 0
      ? `Partial sync across ${people.length} contact(s): ${errors.join("; ")}`
      : `Synced ${people.length} mapped contact(s) (${recordsRead} interaction(s) read, ${insertedCount} new, ${restrictedCount} privacy-restricted${actionsFlaggedForReview > 0 ? `, ${actionsFlaggedForReview} action(s) flagged for review` : ""}).`;

  if (params.recordPerAccountSyncRun !== false) {
    await db.insert(schema.syncRuns).values({
      source: "folk_rest",
      scope: `gold_account:${params.goldAccountId}`,
      status:
        errors.length === 0
          ? "succeeded"
          : errors.length < people.length
            ? "partial"
            : "failed",
      recordsRead,
      visibilityGapNote:
        restrictedCount > 0
          ? `${restrictedCount} interaction(s) had Folk privacy restrictions`
          : null,
      errorSummary: errors.length > 0 ? errors.join("; ") : null,
      startedAt,
      finishedAt,
    });
  }

  await db
    .update(schema.goldAccounts)
    .set({
      lastInteractionsSyncAt: finishedAt,
      lastInteractionsSyncNote: syncNote,
      updatedAt: finishedAt,
    })
    .where(eq(schema.goldAccounts.id, params.goldAccountId));

  if (params.recordPerAccountAudit !== false) {
    await recordAuditEvent({
      actorType: params.actorType,
      actorUserId: params.actorUserId ?? null,
      action: "gold_account_folk_synced",
      entityType: "gold_account",
      entityId: params.goldAccountId,
      newValue: {
        recordsRead,
        insertedCount,
        restrictedCount,
        actionsFlaggedForReview,
        errors,
      },
      outcome: errors.length === 0 ? "succeeded" : "failed",
    });
  }

  return {
    ok: errors.length === 0,
    goldAccountId: params.goldAccountId,
    contactsSynced: people.length,
    recordsRead,
    insertedCount,
    restrictedCount,
    actionsFlaggedForReview,
    syncNote,
    errors,
  };
}

export async function syncAllActiveGoldAccountInteractions(
  db: AppDatabase,
  folkClient: FolkClientInterface,
  params: {
    actorType: "human" | "system";
    actorUserId?: string | null;
    batchSize?: number;
    maxPagesPerContact?: number;
    staleAfterMinutes?: number;
    timeBudgetMs?: number;
  },
) {
  const startedAt = new Date();
  const startedMs = Date.now();
  const timeBudgetMs = params.timeBudgetMs ?? 42_000;
  const batchSize = Math.max(1, Math.min(200, params.batchSize ?? 80));
  const maxPagesPerContact = Math.max(
    1,
    Math.min(5, params.maxPagesPerContact ?? 2),
  );

  const [preloaded, activeAccounts] = await Promise.all([
    loadFounderInteractionContext(db, folkClient),
    db
      .select({
        id: schema.goldAccounts.id,
        lastInteractionsSyncAt: schema.goldAccounts.lastInteractionsSyncAt,
      })
      .from(schema.goldAccounts)
      .where(eq(schema.goldAccounts.status, "active")),
  ]);

  const staleCutoffMs =
    params.staleAfterMinutes && params.staleAfterMinutes > 0
      ? startedAt.getTime() - params.staleAfterMinutes * 60_000
      : null;

  const eligible = activeAccounts
    .filter((acc) => {
      if (staleCutoffMs === null) return true;
      if (!acc.lastInteractionsSyncAt) return true;
      return acc.lastInteractionsSyncAt.getTime() < staleCutoffMs;
    })
    .sort(
      (a, b) =>
        (a.lastInteractionsSyncAt?.getTime() ?? 0) -
        (b.lastInteractionsSyncAt?.getTime() ?? 0),
    );

  const batch = eligible.slice(0, batchSize);
  let nextIndex = 0;
  let accountsProcessed = 0;
  let contactsSynced = 0;
  let recordsRead = 0;
  let insertedCount = 0;
  let restrictedCount = 0;
  let actionsFlaggedForReview = 0;
  const errors: string[] = [];

  const concurrency = Math.min(4, Math.max(1, batch.length));
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (true) {
        if (Date.now() - startedMs >= timeBudgetMs) {
          break;
        }
        const idx = nextIndex;
        nextIndex += 1;
        if (idx >= batch.length) {
          break;
        }
        const target = batch[idx];
        try {
          const res = await syncGoldAccountInteractions(db, folkClient, {
            goldAccountId: target.id,
            maxPagesPerContact,
            actorType: params.actorType,
            actorUserId: params.actorUserId,
            recordPerAccountSyncRun: false,
            recordPerAccountAudit: false,
            preloaded,
          });
          accountsProcessed += 1;
          contactsSynced += res.contactsSynced;
          recordsRead += res.recordsRead;
          insertedCount += res.insertedCount;
          restrictedCount += res.restrictedCount;
          actionsFlaggedForReview += res.actionsFlaggedForReview;
          if (res.errors.length > 0) {
            errors.push(...res.errors);
          }
        } catch (err) {
          accountsProcessed += 1;
          errors.push(
            `${target.id}: ${err instanceof Error ? err.message : "Sync failed"}`,
          );
        }
      }
    }),
  );

  const remainingCount = Math.max(0, eligible.length - accountsProcessed);
  const finishedAt = new Date();

  await db.insert(schema.syncRuns).values({
    source: "folk_rest",
    scope: "gold_accounts_bulk",
    status:
      errors.length === 0
        ? "succeeded"
        : errors.length < accountsProcessed
          ? "partial"
          : "failed",
    recordsRead,
    visibilityGapNote:
      restrictedCount > 0
        ? `${restrictedCount} interaction(s) had Folk privacy restrictions`
        : null,
    errorSummary: errors.length > 0 ? errors.slice(0, 10).join("; ") : null,
    startedAt,
    finishedAt,
  });

  await recordAuditEvent({
    actorType: params.actorType,
    actorUserId: params.actorUserId ?? null,
    action: "gold_accounts_bulk_folk_synced",
    entityType: "gold_account",
    entityId: "bulk",
    newValue: {
      accountsProcessed,
      remainingCount,
      contactsSynced,
      recordsRead,
      insertedCount,
      restrictedCount,
      actionsFlaggedForReview,
      errorCount: errors.length,
    },
    outcome: errors.length === 0 ? "succeeded" : "failed",
  });

  return {
    ok: errors.length === 0,
    totalEligible: eligible.length,
    accountsProcessed,
    remainingCount,
    contactsSynced,
    recordsRead,
    insertedCount,
    restrictedCount,
    actionsFlaggedForReview,
    errorCount: errors.length,
    errors: errors.slice(0, 10),
  };
}
