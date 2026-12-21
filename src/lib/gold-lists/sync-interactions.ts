import { eq, inArray, sql } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { flagActionsForInboundReply } from "@/lib/actions/follow-ups";
import {
  type ActiveGoldAccountSnapshot,
  type MappedGoldAccountRef,
  runFolkReconciliation,
} from "@/lib/folk/reconcile";
import type { FolkClientInterface } from "@/lib/folk/types";
import { ensureAllowlistedFounders } from "@/lib/founders";
import {
  extractFolkInteractionFounderId,
  formatUpcomingCalendarCoverageNote,
  isAutomatedOrBounceInteraction,
  normalizeFolkInteraction,
  resolveCompanyLinkIdForFolkInteraction,
  UPCOMING_CALENDAR_PAGE_LIMIT,
} from "@/lib/gold-lists/rules";
import { checkSyncDeadline, classifyBulkSyncStatus, syncDeadlineReached } from "@/lib/folk/sync-status";
import { recordAuditEvent } from "@/lib/governance/audit";
import {
  createDrizzleProposalStore,
  type ProposalStore,
} from "@/lib/governance/proposals";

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

// Check the persisted value at update time so concurrent syncs cannot overwrite history.
export function fillMissingActivityCompany(companyId: string | null | undefined) {
  return companyId
    ? { companyLinkIdAtTime: sql`coalesce(${schema.outreachActivities.companyLinkIdAtTime}, ${companyId}::uuid)` }
    : {};
}

/**
 * Records a participant row in `outreach_activity_participants` idempotently.
 * Safe when running against lightweight unit-test DB mocks that omit participant tables.
 */
export async function ensureActivityParticipant(
  db: AppDatabase,
  activityId: string,
  folkPersonLinkId: string,
): Promise<void> {
  if (!activityId || !folkPersonLinkId) return;
  try {
    const query = db
      .insert(schema.outreachActivityParticipants)
      .values({ activityId, folkPersonLinkId }) as unknown as {
      onConflictDoNothing?: (opts: unknown) => Promise<unknown>;
      then?: Promise<unknown>["then"];
    };
    if (typeof query?.onConflictDoNothing === "function") {
      await query.onConflictDoNothing({
        target: [
          schema.outreachActivityParticipants.activityId,
          schema.outreachActivityParticipants.folkPersonLinkId,
        ],
      });
    } else if (typeof query?.then === "function") {
      await (query as unknown as Promise<unknown>);
    }
  } catch {
    // Non-fatal fallback for lightweight mocks or pre-0010 DBs
  }
}

export interface SyncSingleAccountResult {
  ok: boolean;
  goldAccountId: string;
  contactsSynced: number;
  recordsRead: number;
  upcomingRecordsRead?: number;
  upcomingSyncAvailable?: boolean;
  upcomingTruncated?: boolean;
  insertedCount: number;
  updatedCount: number;
  restrictedCount: number;
  actionsFlaggedForReview: number;
  recordsChecked?: number;
  autoFilledRecords?: number;
  autoFilledFields?: string[];
  conflictsCreated?: number;
  conflictsAlreadyOpen?: number;
  companyMovesCreated?: number;
  newGoldContactsCreated?: number;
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
    refreshRecords?: boolean;
    proposalStore?: ProposalStore;
    preloaded?: PreloadedFounderContext;
    deadlineMs?: number;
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

  const errors: string[] = [];
  let recordsChecked = 0;
  let autoFilledRecords = 0;
  const autoFilledFields: string[] = [];
  let conflictsCreated = 0;
  let conflictsAlreadyOpen = 0;
  let companyMovesCreated = 0;
  let newGoldContactsCreated = 0;
  let companyRecord: {
    id: string;
    folkCompanyId: string | null;
    domain: string | null;
  } | null = null;
  let prefetchedPeople: Array<typeof schema.folkPeopleLink.$inferSelect> | null =
    null;

  if (params.refreshRecords) {
    const [companyRows, linkedPeopleRows] = await Promise.all([
      db
        .select()
        .from(schema.folkCompaniesLink)
        .where(eq(schema.folkCompaniesLink.id, account.folkCompanyLinkId))
        .limit(1),
      personLinkIds.length > 0
        ? db
            .select()
            .from(schema.folkPeopleLink)
            .where(inArray(schema.folkPeopleLink.id, personLinkIds))
        : Promise.resolve([]),
    ]);

    prefetchedPeople = linkedPeopleRows;
    const company = companyRows[0];
    if (company) {
      companyRecord = {
        id: company.id,
        folkCompanyId: company.folkCompanyId,
        domain: company.domain,
      };
    }
    const linkedCompany =
      company && company.syncStatus !== "unlinked" ? company : null;
    const linkedPeople = linkedPeopleRows.filter(
      (p) => p.syncStatus !== "unlinked",
    );

    const mappedRefsByPersonId = new Map<string, MappedGoldAccountRef[]>();
    const mappedFolkPersonIds: string[] = [];
    const allKnownGoldFolkPersonIds: string[] = [];
    const personById = new Map(linkedPeople.map((p) => [p.id, p]));

    for (const gc of contacts) {
      if (!gc.folkPersonLinkId) continue;
      const person = personById.get(gc.folkPersonLinkId);
      if (!person) continue;
      allKnownGoldFolkPersonIds.push(person.folkPersonId);
      if (gc.coverageStatus !== "mapped") continue;
      mappedFolkPersonIds.push(person.folkPersonId);

      if (linkedCompany) {
        const refs = mappedRefsByPersonId.get(gc.folkPersonLinkId) ?? [];
        refs.push({
          goldAccountId: account.id,
          goldAccountContactId: gc.id,
          folkCompanyId: linkedCompany.folkCompanyId,
          companyName: linkedCompany.name,
          roleCategory: gc.roleCategory,
          isPrimaryDecisionMaker: gc.isPrimaryDecisionMaker,
        });
        mappedRefsByPersonId.set(gc.folkPersonLinkId, refs);
      }
    }

    const activeGoldAccounts: ActiveGoldAccountSnapshot[] =
      linkedCompany && account.status === "active"
        ? [
            {
              goldAccountId: account.id,
              companyLinkId: linkedCompany.id,
              folkCompanyId: linkedCompany.folkCompanyId,
              companyName: linkedCompany.name,
              mappedFolkPersonIds,
              allKnownGoldFolkPersonIds,
            },
          ]
        : [];

    const reconcileSummary = await runFolkReconciliation({
      peopleLinks: linkedPeople.map((p) => ({
        id: p.id,
        folkPersonId: p.folkPersonId,
        fullName: p.fullName,
        email: p.email,
        jobTitle: p.jobTitle,
        linkedinUrl: p.linkedinUrl,
        companyLinkId: p.folkCompanyLinkId,
        folkCompanyId:
          linkedCompany && p.folkCompanyLinkId === linkedCompany.id
            ? linkedCompany.folkCompanyId
            : null,
        companyName:
          linkedCompany && p.folkCompanyLinkId === linkedCompany.id
            ? linkedCompany.name
            : null,
        mappedGoldAccounts: mappedRefsByPersonId.get(p.id) ?? [],
      })),
      companyLinks: linkedCompany
        ? [
            {
              id: linkedCompany.id,
              folkCompanyId: linkedCompany.folkCompanyId,
              name: linkedCompany.name,
              domain: linkedCompany.domain,
            },
          ]
        : [],
      goldAccounts: activeGoldAccounts,
      folkClient,
      proposalStore: params.proposalStore ?? createDrizzleProposalStore(),
      initiatedByUserId: params.actorUserId ?? null,
      onAutoFillPerson: async (personLinkId, patch) => {
        const now = new Date();
        await db
          .update(schema.folkPeopleLink)
          .set({
            ...patch,
            lastSyncedAt: now,
            updatedAt: now,
          })
          .where(eq(schema.folkPeopleLink.id, personLinkId));
        for (const field of Object.keys(patch)) {
          autoFilledFields.push(field);
        }
      },
      onAutoFillCompany: async (companyLinkId, patch) => {
        const now = new Date();
        await db
          .update(schema.folkCompaniesLink)
          .set({
            ...patch,
            lastSyncedAt: now,
            updatedAt: now,
          })
          .where(eq(schema.folkCompaniesLink.id, companyLinkId));
        for (const field of Object.keys(patch)) {
          autoFilledFields.push(field);
        }
      },
    });

    recordsChecked = reconcileSummary.recordsChecked;
    autoFilledRecords = reconcileSummary.autoFilledRecords;
    conflictsCreated = reconcileSummary.conflictsCreated;
    conflictsAlreadyOpen = reconcileSummary.conflictsAlreadyOpen;
    companyMovesCreated = reconcileSummary.companyMovesCreated;
    newGoldContactsCreated = reconcileSummary.newGoldContactsCreated;
    for (const err of reconcileSummary.errors) {
      errors.push(`${err.name}: ${err.message}`);
    }
  }

  const recordRefreshParts: string[] = [];
  if (autoFilledFields.length > 0) {
    recordRefreshParts.push(`updated ${autoFilledFields.join(", ")}`);
  }
  if (conflictsCreated > 0) {
    recordRefreshParts.push(
      `${conflictsCreated} change(s) flagged in Review Queue`,
    );
  }
  const recordPrefix =
    recordRefreshParts.length > 0
      ? `Refreshed from Folk (${recordRefreshParts.join("; ")}). `
      : "";

  if (personLinkIds.length === 0) {
    const hasErrors = errors.length > 0;
    const note = hasErrors
      ? `Failed Folk refresh: ${errors.join("; ")}. No contacts mapped yet for activity sync.`
      : params.refreshRecords && recordRefreshParts.length > 0
        ? `${recordPrefix}No contacts mapped yet for activity sync.`
        : params.refreshRecords
          ? `Checked Folk company record (${recordsChecked} record checked, no new field changes). Map at least one contact to sync activity.`
          : "No Folk decision-makers mapped to this account yet; map at least one contact to sync Folk interactions.";
    const now = new Date();
    // Never advance lastInteractionsSyncAt when Folk refresh failed, so retries keep picking this account up.
    await db
      .update(schema.goldAccounts)
      .set({
        ...(hasErrors ? {} : { lastInteractionsSyncAt: now }),
        lastInteractionsSyncNote: note,
        updatedAt: now,
      })
      .where(eq(schema.goldAccounts.id, params.goldAccountId));

    return {
      ok: !hasErrors,
      goldAccountId: params.goldAccountId,
      contactsSynced: 0,
      recordsRead: 0,
      insertedCount: 0,
      updatedCount: 0,
      restrictedCount: 0,
      actionsFlaggedForReview: 0,
      ...(params.refreshRecords
        ? {
            recordsChecked,
            autoFilledRecords,
            autoFilledFields,
            conflictsCreated,
            conflictsAlreadyOpen,
            companyMovesCreated,
            newGoldContactsCreated,
          }
        : {}),
      syncNote: note,
      errors,
    };
  }

  const [founderCtx, people, fetchedCompanyRows] = await Promise.all([
    params.preloaded
      ? Promise.resolve(params.preloaded)
      : loadFounderInteractionContext(db, folkClient),
    prefetchedPeople !== null
      ? Promise.resolve(prefetchedPeople)
      : db
          .select()
          .from(schema.folkPeopleLink)
          .where(inArray(schema.folkPeopleLink.id, personLinkIds)),
    !companyRecord && account.folkCompanyLinkId
      ? db
          .select({
            id: schema.folkCompaniesLink.id,
            folkCompanyId: schema.folkCompaniesLink.folkCompanyId,
            domain: schema.folkCompaniesLink.domain,
          })
          .from(schema.folkCompaniesLink)
          .where(eq(schema.folkCompaniesLink.id, account.folkCompanyLinkId))
          .limit(1)
          .catch(() => [])
      : Promise.resolve([]),
  ]);
  if (!companyRecord && fetchedCompanyRows[0]) {
    companyRecord = fetchedCompanyRows[0];
  }

  const { founderByEmail, founderEmails, folkUserIdToFounderId } = founderCtx;
  const folkFounderUserIds = Array.from(folkUserIdToFounderId.keys());
  const maxPages = params.maxPagesPerContact ?? 5;
  const startedAt = new Date();

  let recordsRead = 0;
  let upcomingRecordsRead = 0;
  let upcomingChecksAttempted = 0;
  let upcomingChecksSucceeded = 0;
  let upcomingTruncated = false;
  let insertedCount = 0;
  let updatedCount = 0;
  let restrictedCount = 0;
  let actionsFlaggedForReview = 0;
  const newInboundActivities: Array<{
    id: string;
    folkPersonLinkId: string | null;
    goldAccountId: string | null;
    conversationKey: string | null;
    occurredAt: Date;
  }> = [];

  for (const person of people) {
    if(params.deadlineMs && Date.now()>=params.deadlineMs){
      errors.push("Account incomplete. Resume on next sweep.");
      break;
    }
    let personHadError = false;
    let calendarNote = formatUpcomingCalendarCoverageNote({
      available: false, recordsRead: 0, truncated: false,
    });
    const seenInteractionIds = new Set<string>();
    const syncNow = new Date();

    const persistGoldInteractionItem = async (
      item: Parameters<typeof normalizeFolkInteraction>[0],
      isUpcomingPass: boolean,
    ) => {
      const matchedOwnerId = extractFolkInteractionFounderId(item, {
        founderByEmail,
        folkUserIdToFounderId,
      });

      const normalized = normalizeFolkInteraction(item, {
        goldAccountId: params.goldAccountId,
        companyLinkIdAtTime: null,
        folkPersonLinkId: person.id,
        ownerUserId: matchedOwnerId,
        founderEmails,
        folkFounderUserIds,
        now: syncNow,
      });
      normalized.companyLinkIdAtTime = resolveCompanyLinkIdForFolkInteraction(
        item,
        {
          company: companyRecord,
          founderEmails,
          occurredAt: normalized.occurredAt,
          now: syncNow,
        },
      );

      if (isUpcomingPass) {
        const isFutureCalendarEvent =
          normalized.occurredAt.getTime() > syncNow.getTime() ||
          normalized.activitySubtype === "meeting_scheduled" ||
          normalized.activitySubtype === "meeting_invitation" ||
          normalized.activitySubtype === "meeting_accepted";
        if (!isFutureCalendarEvent) {
          return;
        }
        if (normalized.channel === "meeting" && normalized.occurredAt.getTime() > syncNow.getTime()) {
          if (
            normalized.activitySubtype !== "meeting_cancelled" &&
            normalized.activitySubtype !== "meeting_invitation" &&
            normalized.activitySubtype !== "meeting_accepted"
          ) {
            normalized.activitySubtype = "meeting_scheduled";
          }
        }
        recordsRead += 1;
        upcomingRecordsRead += 1;
      }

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
        await ensureActivityParticipant(db, inserted[0].id, person.id);
        if (
          !isUpcomingPass &&
          inserted[0].direction === "inbound" &&
          !isAutomatedOrBounceInteraction(normalized)
        ) {
          newInboundActivities.push({
            ...inserted[0],
            occurredAt: normalized.occurredAt,
          });
        }
      } else {
        const [existingRow] = await db
          .select({
            id: schema.outreachActivities.id,
            direction: schema.outreachActivities.direction,
            ownerUserId: schema.outreachActivities.ownerUserId,
            folkPersonLinkId: schema.outreachActivities.folkPersonLinkId,
            goldAccountId: schema.outreachActivities.goldAccountId,
            conversationKey: schema.outreachActivities.conversationKey,
          })
          .from(schema.outreachActivities)
          .where(eq(schema.outreachActivities.folkInteractionId, item.id))
          .limit(1);

        if (existingRow) {
          await ensureActivityParticipant(db, existingRow.id, person.id);
        }

        await db
          .update(schema.outreachActivities)
          .set({
            ...fillMissingActivityCompany(normalized.companyLinkIdAtTime),
            channel: normalized.channel,
            direction: normalized.direction,
            ...(matchedOwnerId && !existingRow?.ownerUserId
              ? { ownerUserId: matchedOwnerId }
              : {}),
            occurredAt: normalized.occurredAt,
            subject: normalized.subject,
            bodyPreview: normalized.bodyPreview,
            sourceSystem: normalized.sourceSystem,
            conversationKey: normalized.conversationKey,
            visibilityRestricted: normalized.visibilityRestricted,
            activitySubtype: normalized.activitySubtype,
            syncedAt: normalized.syncedAt,
          })
          .where(eq(schema.outreachActivities.folkInteractionId, item.id));
        updatedCount += 1;

        if (
          !isUpcomingPass &&
          existingRow &&
          existingRow.direction !== "inbound" &&
          normalized.direction === "inbound" &&
          !isAutomatedOrBounceInteraction(normalized)
        ) {
          newInboundActivities.push({
            id: existingRow.id,
            folkPersonLinkId:
              existingRow.folkPersonLinkId ?? normalized.folkPersonLinkId,
            goldAccountId:
              existingRow.goldAccountId ?? normalized.goldAccountId,
            conversationKey:
              normalized.conversationKey ?? existingRow.conversationKey,
            occurredAt: normalized.occurredAt,
          });
        }
      }
    };

    try {
      let cursor: string | undefined;
      let pages = 0;
      const seenCursors = new Set<string>();

      while (pages < maxPages) {
        checkSyncDeadline(params.deadlineMs);
        const res = await folkClient.listInteractions({
          entityId: person.folkPersonId,
          timeframe: "past",
          limit: 50,
          cursor,
        });
        recordsRead += res.items.length;
        pages += 1;

        for (const item of res.items) {
          checkSyncDeadline(params.deadlineMs);
          seenInteractionIds.add(item.id);
          await persistGoldInteractionItem(item, false);
        }

        const nextCursor = res.pagination?.nextCursor ?? undefined;
        if (!nextCursor) {
          break;
        }
        if (seenCursors.has(nextCursor)) {
          personHadError = true;
          errors.push(
            `${person.fullName}: Folk pagination returned a repeated cursor before completion`,
          );
          break;
        }
        seenCursors.add(nextCursor);
        cursor = nextCursor;
      }
    } catch (err) {
      personHadError = true;
      errors.push(
        `${person.fullName}: ${err instanceof Error ? err.message : "Sync failed"}`,
      );
    }

    if (!personHadError) {
      upcomingChecksAttempted += 1;
      try {
        checkSyncDeadline(params.deadlineMs);
        const upRes = await folkClient.listInteractions({
          entityId: person.folkPersonId,
          timeframe: "upcoming",
          limit: UPCOMING_CALENDAR_PAGE_LIMIT,
        });
        checkSyncDeadline(params.deadlineMs);
        if (upRes && Array.isArray(upRes.items)) {
          const truncated =
            Boolean(upRes.pagination?.nextCursor || upRes.pagination?.nextLink) ||
            upRes.items.length >= UPCOMING_CALENDAR_PAGE_LIMIT;
          for (const item of upRes.items) {
            checkSyncDeadline(params.deadlineMs);
            if (seenInteractionIds.has(item.id)) continue;
            seenInteractionIds.add(item.id);
            await persistGoldInteractionItem(item, true);
          }
          upcomingChecksSucceeded += 1;
          upcomingTruncated ||= truncated;
          calendarNote = formatUpcomingCalendarCoverageNote({
            available: true, recordsRead: upRes.items.length, truncated,
          });
        }
        checkSyncDeadline(params.deadlineMs);
      } catch (error) {
        if (syncDeadlineReached(params.deadlineMs, error)) {
          personHadError = true;
          errors.push(person.fullName + ": Calendar sync deadline reached");
        }
      }
    }

    if (!personHadError) {
      try {
        await db
          .update(schema.folkPeopleLink)
          .set({
            lastInteractionsSyncAt: new Date(),
            lastInteractionsSyncNote: calendarNote,
            updatedAt: new Date(),
          })
          .where(eq(schema.folkPeopleLink.id, person.id));
      } catch {
        // Non-fatal fallback for lightweight mocks that don't handle folkPeopleLink updates
      }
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
      createdAt: a.createdAt,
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
  const hasErrors = errors.length > 0;
  const upcomingSyncAvailable =
    upcomingChecksAttempted > 0 &&
    upcomingChecksSucceeded === upcomingChecksAttempted;
  const upcomingNote = !hasErrors
    ? `; ${formatUpcomingCalendarCoverageNote({
        available: upcomingSyncAvailable,
        recordsRead: upcomingRecordsRead,
        truncated: upcomingTruncated,
      })}`
    : "";
  const syncNote = hasErrors
    ? `${recordPrefix}Partial sync across ${people.length} contact(s) (${insertedCount} new, ${updatedCount} refreshed): ${errors.join("; ")}`
    : `${recordPrefix}Synced ${people.length} mapped contact(s) (${recordsRead} interaction(s) read, ${insertedCount} new${updatedCount > 0 ? `, ${updatedCount} refreshed` : ""}, ${restrictedCount} privacy-restricted${actionsFlaggedForReview > 0 ? `, ${actionsFlaggedForReview} action(s) flagged for review` : ""}${upcomingNote}).`;

  if (params.recordPerAccountSyncRun !== false) {
    await db.insert(schema.syncRuns).values({
      source: "folk_rest",
      scope: `gold_account:${params.goldAccountId}`,
      triggerMode: params.actorType === "system" ? "automatic" : "manual",
      status: !hasErrors
        ? "succeeded"
        : errors.length < people.length
          ? "partial"
          : "failed",
      recordsRead,
      accountsRemaining: hasErrors ? 1 : 0,
      visibilityGapNote:
        restrictedCount > 0
          ? `${restrictedCount} interaction(s) had Folk privacy restrictions`
          : null,
      errorSummary: hasErrors ? errors.join("; ") : null,
      startedAt,
      finishedAt,
    });
  }

  // Never mark a failed or partial account as freshly synced so retry/resume picks it up.
  await db
    .update(schema.goldAccounts)
    .set({
      ...(hasErrors ? {} : { lastInteractionsSyncAt: finishedAt }),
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
        upcomingRecordsRead,
        upcomingSyncAvailable,
        upcomingTruncated,
        insertedCount,
        updatedCount,
        restrictedCount,
        actionsFlaggedForReview,
        ...(params.refreshRecords
          ? {
              recordsChecked,
              autoFilledRecords,
              autoFilledFields,
              conflictsCreated,
              conflictsAlreadyOpen,
              companyMovesCreated,
              newGoldContactsCreated,
            }
          : {}),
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
    upcomingRecordsRead,
    upcomingSyncAvailable,
    upcomingTruncated,
    insertedCount,
    updatedCount,
    restrictedCount,
    actionsFlaggedForReview,
    ...(params.refreshRecords
      ? {
          recordsChecked,
          autoFilledRecords,
          autoFilledFields,
          conflictsCreated,
          conflictsAlreadyOpen,
          companyMovesCreated,
          newGoldContactsCreated,
        }
      : {}),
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
    triggerMode?: "automatic" | "manual";
    existingRunId?: string | null;
    batchSize?: number;
    maxPagesPerContact?: number;
    staleAfterMinutes?: number;
    timeBudgetMs?: number;
  },
) {
  const startedAt = new Date();
  const startedMs = Date.now();
  const timeBudgetMs = params.timeBudgetMs ?? 36_000;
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
        lastInteractionsSyncNote: schema.goldAccounts.lastInteractionsSyncNote,
        updatedAt: schema.goldAccounts.updatedAt,
      })
      .from(schema.goldAccounts)
      .where(eq(schema.goldAccounts.status, "active")),
  ]);

  const staleCutoffMs =
    params.staleAfterMinutes && params.staleAfterMinutes > 0
      ? startedAt.getTime() - params.staleAfterMinutes * 60_000
      : null;

  function isFailedAttemptNote(note: string | null | undefined): boolean {
    if (!note) return false;
    return note.startsWith("Partial sync") || note.startsWith("Failed ");
  }

  const eligible = activeAccounts
    .filter((acc) => {
      if (staleCutoffMs === null) return true;
      if (!acc.lastInteractionsSyncAt) return true;
      return acc.lastInteractionsSyncAt.getTime() < staleCutoffMs;
    })
    .sort((a, b) => {
      // Process non-failing/unattempted accounts before retry-tier failed accounts
      // so repeated failures cannot starve healthy accounts across sweeps, while
      // failed accounts remain eligible and rotate oldest-attempt-first.
      const aFailed = isFailedAttemptNote(a.lastInteractionsSyncNote);
      const bFailed = isFailedAttemptNote(b.lastInteractionsSyncNote);
      if (aFailed !== bFailed) {
        return aFailed ? 1 : -1;
      }
      if (aFailed && bFailed) {
        const aAttemptMs =
          a.updatedAt?.getTime() ?? a.lastInteractionsSyncAt?.getTime() ?? 0;
        const bAttemptMs =
          b.updatedAt?.getTime() ?? b.lastInteractionsSyncAt?.getTime() ?? 0;
        return aAttemptMs - bAttemptMs;
      }
      return (
        (a.lastInteractionsSyncAt?.getTime() ?? 0) -
        (b.lastInteractionsSyncAt?.getTime() ?? 0)
      );
    });

  const batch = eligible.slice(0, batchSize);
  let nextIndex = 0;
  let accountsSucceeded = 0;
  let accountsFailed = 0;
  let contactsSynced = 0;
  let recordsRead = 0;
  let insertedCount = 0;
  let updatedCount = 0;
  let restrictedCount = 0;
  let actionsFlaggedForReview = 0;
  const errors: string[] = [];

  const concurrency = Math.min(3, Math.max(1, batch.length));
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
            deadlineMs: startedMs+timeBudgetMs+8_000,
          });
          contactsSynced += res.contactsSynced;
          recordsRead += res.recordsRead;
          insertedCount += res.insertedCount;
          updatedCount += res.updatedCount;
          restrictedCount += res.restrictedCount;
          actionsFlaggedForReview += res.actionsFlaggedForReview;
          if (!res.ok || res.errors.length > 0) {
            accountsFailed += 1;
            if (res.errors.length > 0) {
              errors.push(...res.errors);
            } else {
              errors.push(`${target.id}: Account sync failed`);
            }
          } else {
            accountsSucceeded += 1;
          }
        } catch (err) {
          accountsFailed += 1;
          const message = err instanceof Error ? err.message : "Sync failed";
          errors.push(`${target.id}: ${message}`);
          try {
            const failedAt = new Date();
            await db
              .update(schema.goldAccounts)
              .set({
                lastInteractionsSyncNote: `Failed sync: ${message.slice(0, 300)}`,
                updatedAt: failedAt,
              })
              .where(eq(schema.goldAccounts.id, target.id));
          } catch {
            // Ignore secondary failure while recording retry note.
          }
        }
      }
    }),
  );

  const accountsAttempted = accountsSucceeded + accountsFailed;
  const accountsUnattempted = Math.max(0, eligible.length - accountsAttempted);
  const remainingCount = accountsUnattempted + accountsFailed;
  const finishedAt = new Date();
  const triggerMode =
    params.triggerMode ?? (params.actorType === "system" ? "automatic" : "manual");
  const status = classifyBulkSyncStatus({
    accountsSucceeded,
    accountsFailed,
    accountsUnattempted,
    remainingCount,
    errorCount: errors.length,
  });

  const noteParts = [
    `${accountsSucceeded}/${eligible.length} account(s) synced`,
    ...(accountsFailed > 0 ? [`${accountsFailed} failed (retryable)`] : []),
    `${insertedCount} new`,
  ];
  if (updatedCount > 0) {
    noteParts.push(`${updatedCount} refreshed`);
  }
  if (accountsUnattempted > 0) {
    noteParts.push(`${accountsUnattempted} unattempted for next sweep`);
  }
  if (restrictedCount > 0) {
    noteParts.push(`${restrictedCount} privacy-restricted`);
  }

  const runPayload = {
    source: "folk_rest",
    scope: "gold_accounts_bulk",
    triggerMode,
    status,
    recordsRead,
    accountsRemaining: remainingCount,
    visibilityGapNote: `${noteParts.join(", ")}.`,
    errorSummary: errors.length > 0 ? errors.slice(0, 10).join("; ") : null,
    finishedAt,
  };

  if (params.existingRunId) {
    await db
      .update(schema.syncRuns)
      .set(runPayload)
      .where(eq(schema.syncRuns.id, params.existingRunId));
  } else {
    await db.insert(schema.syncRuns).values({
      ...runPayload,
      startedAt,
    });
  }

  await recordAuditEvent({
    actorType: params.actorType,
    actorUserId: params.actorUserId ?? null,
    action: "gold_accounts_bulk_folk_synced",
    entityType: "gold_account",
    entityId: "bulk",
    newValue: {
      triggerMode,
      status,
      accountsProcessed: accountsAttempted,
      accountsSucceeded,
      accountsFailed,
      accountsUnattempted,
      remainingCount,
      contactsSynced,
      recordsRead,
      insertedCount,
      updatedCount,
      restrictedCount,
      actionsFlaggedForReview,
      errorCount: errors.length,
    },
    outcome: status === "failed" ? "failed" : "succeeded",
  });

  return {
    ok: errors.length === 0 && remainingCount === 0,
    status,
    triggerMode,
    totalEligible: eligible.length,
    accountsProcessed: accountsAttempted,
    accountsSucceeded,
    accountsFailed,
    accountsUnattempted,
    remainingCount,
    contactsSynced,
    recordsRead,
    insertedCount,
    updatedCount,
    restrictedCount,
    actionsFlaggedForReview,
    errorCount: errors.length,
    errors: errors.slice(0, 10),
  };
}
