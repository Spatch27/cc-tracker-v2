import { eq, inArray, or } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { flagActionsForInboundReply } from "@/lib/actions/follow-ups";
import { checkSyncDeadline, classifyBulkSyncStatus, syncDeadlineReached } from "@/lib/folk/sync-status";
import type { FolkClientInterface, FolkPerson } from "@/lib/folk/types";
import { recordAuditEvent } from "@/lib/governance/audit";
import {
  extractBouncedEmailFromActivity,
  extractFolkInteractionFounderId,
  formatUpcomingCalendarCoverageNote,
  isAutomatedOrBounceInteraction,
  normalizeFolkInteraction,
  resolveCompanyLinkIdForFolkInteraction,
  UPCOMING_CALENDAR_PAGE_LIMIT,
} from "@/lib/gold-lists/rules";
import {
  ensureActivityParticipant,
  fillMissingActivityCompany,
  loadFounderInteractionContext,
  type PreloadedFounderContext,
} from "@/lib/gold-lists/sync-interactions";

/**
 * Resolves a Folk contact's `strongestConnection` object to a local founder UUID
 * using verified email or preloaded Folk workspace user IDs.
 */
export function resolveStrongestConnectionUserId(
  folkPerson: FolkPerson | null | undefined,
  founderCtx: PreloadedFounderContext,
): string | null {
  const sc = folkPerson?.strongestConnection;
  if (!sc) return null;
  const email = sc.user?.email?.trim().toLowerCase();
  if (email && founderCtx.founderByEmail.has(email)) {
    return founderCtx.founderByEmail.get(email)!;
  }
  const folkUserId = sc.user?.id ?? sc.userId ?? sc.id ?? null;
  if (folkUserId && founderCtx.folkUserIdToFounderId.has(folkUserId)) {
    return founderCtx.folkUserIdToFounderId.get(folkUserId)!;
  }
  return null;
}

export interface SyncSinglePersonResult {
  ok: boolean;
  folkPersonLinkId: string;
  folkPersonId: string;
  recordsRead: number;
  upcomingRecordsRead: number;
  upcomingSyncAvailable: boolean;
  upcomingTruncated: boolean;
  insertedCount: number;
  updatedCount: number;
  restrictedCount: number;
  bounceDetected: boolean;
  actionsFlaggedForReview: number;
  strongestConnectionUserId: string | null;
  syncNote: string;
  errors: string[];
}

/**
 * Synchronizes Folk CRM interactions for a single confirmed `folk_people_link` contact
 * regardless of whether they belong to Gold Lists, Breakfasts, Warm List, or multiple lists.
 */
export async function syncSinglePersonInteractions(
  db: AppDatabase,
  folkClient: FolkClientInterface,
  params: {
    folkPersonLinkId: string;
    goldAccountId?: string | null;
    warmListItemId?: string | null;
    companyLinkIdAtTime?: string | null;
    maxPages?: number;
    actorType: "human" | "system";
    actorUserId?: string | null;
    refreshPersonRecord?: boolean;
    recordAudit?: boolean;
    preloaded?: PreloadedFounderContext;
    deadlineMs?: number;
  },
): Promise<SyncSinglePersonResult> {
  const [person] = await db
    .select()
    .from(schema.folkPeopleLink)
    .where(eq(schema.folkPeopleLink.id, params.folkPersonLinkId))
    .limit(1);

  if (!person) {
    throw new Error("Linked contact not found");
  }

  const founderCtx = params.preloaded
    ? params.preloaded
    : await loadFounderInteractionContext(db, folkClient);

  const errors: string[] = [];
  let strongestConnectionUserId = person.strongestConnectionUserId ?? null;
  let personEmail = person.email;
  let personJobTitle = person.jobTitle;

  if (params.refreshPersonRecord) {
    try {
      const livePerson = await folkClient.getPerson(person.folkPersonId);
      const resolvedSc = resolveStrongestConnectionUserId(livePerson, founderCtx);
      if (resolvedSc) {
        strongestConnectionUserId = resolvedSc;
      }
      if (!personEmail && livePerson.emails?.[0]) {
        personEmail = livePerson.emails[0].trim();
      }
      if (!personJobTitle && livePerson.jobTitle?.trim()) {
        personJobTitle = livePerson.jobTitle.trim();
      }
    } catch (err) {
      errors.push(
        `Profile refresh: ${err instanceof Error ? err.message : "Failed"}`,
      );
    }
  }

  // Resolve optional Gold / Warm context when caller omitted them so newly
  // discovered activities retain clean source attribution without guessing.
  let resolvedGoldId = params.goldAccountId ?? null;
  let resolvedWarmId = params.warmListItemId ?? null;
  if (!resolvedGoldId || !resolvedWarmId) {
    const [goldRow, warmRow] = await Promise.all([
      !resolvedGoldId
        ? db
            .select({ goldAccountId: schema.goldAccountContacts.goldAccountId })
            .from(schema.goldAccountContacts)
            .where(eq(schema.goldAccountContacts.folkPersonLinkId, person.id))
            .limit(1)
        : Promise.resolve([]),
      !resolvedWarmId
        ? db
            .select({ id: schema.warmListItems.id })
            .from(schema.warmListItems)
            .where(eq(schema.warmListItems.folkPersonLinkId, person.id))
            .limit(1)
        : Promise.resolve([]),
    ]);
    if (!resolvedGoldId && goldRow[0]) {
      resolvedGoldId = goldRow[0].goldAccountId;
    }
    if (!resolvedWarmId && warmRow[0]) {
      resolvedWarmId = warmRow[0].id;
    }
  }

  const targetCompanyId =
    params.companyLinkIdAtTime ?? person.folkCompanyLinkId ?? null;
  let companyRecord: {
    id: string;
    folkCompanyId: string | null;
    domain: string | null;
  } | null = null;
  if (targetCompanyId) {
    try {
      const [co] = await db
        .select({
          id: schema.folkCompaniesLink.id,
          folkCompanyId: schema.folkCompaniesLink.folkCompanyId,
          domain: schema.folkCompaniesLink.domain,
        })
        .from(schema.folkCompaniesLink)
        .where(eq(schema.folkCompaniesLink.id, targetCompanyId))
        .limit(1);
      if (co) companyRecord = co;
    } catch {
      companyRecord = null;
    }
  }
  const maxPages = Math.max(1, Math.min(10, params.maxPages ?? 3));

  let recordsRead = 0;
  let upcomingRecordsRead = 0;
  let upcomingSyncAvailable = false;
  let upcomingTruncated = false;
  let insertedCount = 0;
  let updatedCount = 0;
  let restrictedCount = 0;
  let bounceDetected = false;
  let bouncedEmailFound: string | null = null;
  let bouncedAt: Date | null = null;
  let actionsFlaggedForReview = 0;
  let pastAborted = false;

  const newInboundActivities: Array<{
    id: string;
    folkPersonLinkId: string | null;
    goldAccountId: string | null;
    conversationKey: string | null;
    occurredAt: Date;
  }> = [];

  const seenInteractionIds = new Set<string>();
  const syncNow = new Date();
  const folkFounderUserIds = Array.from(
    founderCtx.folkUserIdToFounderId.keys(),
  );

  async function persistInteractionItem(
    item: Parameters<typeof normalizeFolkInteraction>[0],
    isUpcomingPass: boolean,
  ) {
    const matchedOwnerId = extractFolkInteractionFounderId(item, founderCtx);
    const normalized = normalizeFolkInteraction(item, {
      goldAccountId: resolvedGoldId,
      warmListItemId: resolvedWarmId,
      companyLinkIdAtTime: null,
      folkPersonLinkId: person.id,
      ownerUserId: matchedOwnerId,
      founderEmails: founderCtx.founderEmails,
      folkFounderUserIds,
      now: syncNow,
    });
    normalized.companyLinkIdAtTime = resolveCompanyLinkIdForFolkInteraction(
      item,
      {
        company: companyRecord,
        founderEmails: founderCtx.founderEmails,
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
      upcomingRecordsRead += 1;
    }

    if (normalized.visibilityRestricted) restrictedCount += 1;
    if (!isUpcomingPass && normalized.activitySubtype === "bounce") {
      bounceDetected = true;
      const specificFailedEmail = extractBouncedEmailFromActivity(
        {
          subject: normalized.subject,
          bodyPreview: normalized.bodyPreview,
        },
        {
          founderEmails: founderCtx.founderEmails,
          currentPersonEmail: personEmail,
        },
      );
      if (
        specificFailedEmail &&
        (!bouncedAt || normalized.occurredAt > bouncedAt)
      ) {
        bouncedEmailFound = specificFailedEmail;
        bouncedAt = normalized.occurredAt;
      }
    }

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
          folkPersonLinkId: existingRow.folkPersonLinkId ?? person.id,
          goldAccountId: existingRow.goldAccountId ?? resolvedGoldId,
          conversationKey:
            normalized.conversationKey ?? existingRow.conversationKey,
          occurredAt: normalized.occurredAt,
        });
      }
    }
  }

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
        await persistInteractionItem(item, false);
      }

      const nextCursor = res.pagination?.nextCursor ?? undefined;
      if (!nextCursor) {
        break;
      }
      if (seenCursors.has(nextCursor)) {
        pastAborted = true;
        errors.push(
          `${person.fullName}: Folk pagination returned a repeated cursor before completion`,
        );
        break;
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
  } catch (err) {
    pastAborted = true;
    errors.push(
      `${person.fullName}: ${err instanceof Error ? err.message : "Sync failed"}`,
    );
  }

  // Non-fatal check for upcoming calendar/scheduled interactions (`timeframe=upcoming`).
  if (!pastAborted) {
    try {
      checkSyncDeadline(params.deadlineMs);
      const upRes = await folkClient.listInteractions({
        entityId: person.folkPersonId,
        timeframe: "upcoming",
        limit: UPCOMING_CALENDAR_PAGE_LIMIT,
      });
      checkSyncDeadline(params.deadlineMs);
      if (upRes && Array.isArray(upRes.items)) {
        upcomingSyncAvailable = true;
        if (
          Boolean(upRes.pagination?.nextCursor || upRes.pagination?.nextLink) ||
          upRes.items.length >= UPCOMING_CALENDAR_PAGE_LIMIT
        ) {
          upcomingTruncated = true;
        }
        for (const item of upRes.items) {
            checkSyncDeadline(params.deadlineMs);
          if (seenInteractionIds.has(item.id)) continue;
          seenInteractionIds.add(item.id);
          await persistInteractionItem(item, true);
        }
      }
      checkSyncDeadline(params.deadlineMs);
    } catch (error) {
      if (syncDeadlineReached(params.deadlineMs, error)) {
        errors.push(person.fullName + ": Calendar sync deadline reached");
      }
      upcomingSyncAvailable = false;
    }
  }

  if (newInboundActivities.length > 0) {
    const openActions = await db
      .select()
      .from(schema.followUpActions)
      .where(
        resolvedGoldId
          ? or(
              eq(schema.followUpActions.folkPersonLinkId, person.id),
              eq(schema.followUpActions.goldAccountId, resolvedGoldId),
            )
          : eq(schema.followUpActions.folkPersonLinkId, person.id),
      );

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
  const upcomingNote = !hasErrors
    ? `; ${formatUpcomingCalendarCoverageNote({
        available: upcomingSyncAvailable,
        recordsRead: upcomingRecordsRead,
        truncated: upcomingTruncated,
      })}`
    : "";
  const syncNote = hasErrors
    ? `Failed Folk interaction sync: ${errors.join("; ")}`
    : `Synced ${recordsRead} interaction(s) (${insertedCount} new${updatedCount > 0 ? `, ${updatedCount} refreshed` : ""}${restrictedCount > 0 ? `, ${restrictedCount} privacy-restricted` : ""}${upcomingNote}).`;

  const personPatch: Record<string, unknown> = {
    ...(hasErrors ? {} : { lastInteractionsSyncAt: finishedAt }),
    lastInteractionsSyncNote: syncNote,
    strongestConnectionUserId,
    updatedAt: finishedAt,
  };
  if (personEmail !== person.email) personPatch.email = personEmail;
  if (personJobTitle !== person.jobTitle) personPatch.jobTitle = personJobTitle;
  const latestBounceAt = bouncedAt as Date | null;
  if (
    bounceDetected &&
    bouncedEmailFound &&
    (!person.bouncedEmailAddress ||
      bouncedEmailFound === personEmail?.trim().toLowerCase() ||
      (latestBounceAt &&
        (!person.emailBouncedAt || latestBounceAt > person.emailBouncedAt)))
  ) {
    personPatch.bouncedEmailAddress = bouncedEmailFound;
    personPatch.emailBouncedAt = latestBounceAt ?? finishedAt;
  }

  await db
    .update(schema.folkPeopleLink)
    .set(personPatch)
    .where(eq(schema.folkPeopleLink.id, person.id));

  if (params.recordAudit) {
    await recordAuditEvent({
      actorType: params.actorType,
      actorUserId: params.actorUserId ?? null,
      action: "contact_folk_synced",
      entityType: "folk_person",
      entityId: person.id,
      newValue: {
        recordsRead,
        upcomingRecordsRead,
        upcomingSyncAvailable,
        upcomingTruncated,
        insertedCount,
        updatedCount,
        restrictedCount,
        bounceDetected,
        actionsFlaggedForReview,
        errors,
      },
      outcome: hasErrors ? "failed" : "succeeded",
    });
  }

  return {
    ok: !hasErrors,
    folkPersonLinkId: person.id,
    folkPersonId: person.folkPersonId,
    recordsRead,
    upcomingRecordsRead,
    upcomingSyncAvailable,
    upcomingTruncated,
    insertedCount,
    updatedCount,
    restrictedCount,
    bounceDetected,
    actionsFlaggedForReview,
    strongestConnectionUserId,
    syncNote,
    errors,
  };
}

/**
 * Bulk person-level interaction sync across all confirmed tracker contacts
 * (Gold List, CMO Breakfasts, and Warm List). Never retrieves interactions for
 * unlisted Folk contacts and preserves existing confirmed links.
 */
export async function syncTrackerContactsInteractions(
  db: AppDatabase,
  folkClient: FolkClientInterface,
  params: {
    actorType: "human" | "system";
    actorUserId?: string | null;
    triggerMode?: "automatic" | "manual";
    existingRunId?: string | null;
    excludeGoldActiveContacts?: boolean;
    batchSize?: number;
    maxPagesPerContact?: number;
    staleAfterMinutes?: number;
    timeBudgetMs?: number;
    scope?: string;
  },
) {
  const startedAt = new Date();
  const startedMs = Date.now();
  const timeBudgetMs = params.timeBudgetMs ?? 36_000;
  const batchSize = Math.max(1, Math.min(300, params.batchSize ?? 120));
  const maxPages = Math.max(1, Math.min(5, params.maxPagesPerContact ?? 2));
  const scope = params.scope ?? "tracker_contacts_bulk";

  const [
    preloaded,
    peopleRows,
    goldAccountRows,
    goldContactRows,
    breakfastRows,
    warmRows,
  ] = await Promise.all([
    loadFounderInteractionContext(db, folkClient),
    db.select().from(schema.folkPeopleLink),
    db
      .select({ id: schema.goldAccounts.id, status: schema.goldAccounts.status })
      .from(schema.goldAccounts),
    db
      .select({
        goldAccountId: schema.goldAccountContacts.goldAccountId,
        folkPersonLinkId: schema.goldAccountContacts.folkPersonLinkId,
      })
      .from(schema.goldAccountContacts),
    db
      .select({ folkPersonLinkId: schema.breakfastInvitations.folkPersonLinkId })
      .from(schema.breakfastInvitations),
    db
      .select({
        id: schema.warmListItems.id,
        folkPersonLinkId: schema.warmListItems.folkPersonLinkId,
      })
      .from(schema.warmListItems),
  ]);

  const activeGoldAccountIds = new Set(
    goldAccountRows.filter((g) => g.status === "active").map((g) => g.id),
  );
  const goldByPerson = new Map<string, string>();
  const activeGoldPeople = new Set<string>();
  const trackerPersonIds = new Set<string>();

  for (const gc of goldContactRows) {
    if (!gc.folkPersonLinkId) continue;
    trackerPersonIds.add(gc.folkPersonLinkId);
    if (!goldByPerson.has(gc.folkPersonLinkId)) {
      goldByPerson.set(gc.folkPersonLinkId, gc.goldAccountId);
    }
    if (activeGoldAccountIds.has(gc.goldAccountId)) {
      activeGoldPeople.add(gc.folkPersonLinkId);
    }
  }
  for (const bi of breakfastRows) {
    if (bi.folkPersonLinkId) trackerPersonIds.add(bi.folkPersonLinkId);
  }
  const warmByPerson = new Map<string, string>();
  for (const w of warmRows) {
    if (!w.folkPersonLinkId) continue;
    trackerPersonIds.add(w.folkPersonLinkId);
    if (!warmByPerson.has(w.folkPersonLinkId)) {
      warmByPerson.set(w.folkPersonLinkId, w.id);
    }
  }

  const staleCutoffMs =
    params.staleAfterMinutes && params.staleAfterMinutes > 0
      ? startedAt.getTime() - params.staleAfterMinutes * 60_000
      : null;

  function isFailedAttemptNote(note: string | null | undefined): boolean {
    if (!note) return false;
    return note.startsWith("Partial sync") || note.startsWith("Failed ");
  }

  const eligible = peopleRows
    .filter((p) => {
      if (p.syncStatus === "unlinked") return false;
      if (!trackerPersonIds.has(p.id)) return false;
      if (params.excludeGoldActiveContacts && activeGoldPeople.has(p.id)) {
        return false;
      }
      if (staleCutoffMs === null) return true;
      if (!p.lastInteractionsSyncAt) return true;
      return p.lastInteractionsSyncAt.getTime() < staleCutoffMs;
    })
    .sort((a, b) => {
      const aFailed = isFailedAttemptNote(a.lastInteractionsSyncNote);
      const bFailed = isFailedAttemptNote(b.lastInteractionsSyncNote);
      if (aFailed !== bFailed) return aFailed ? 1 : -1;
      if (aFailed && bFailed) {
        return (
          (a.updatedAt?.getTime() ?? a.lastInteractionsSyncAt?.getTime() ?? 0) -
          (b.updatedAt?.getTime() ?? b.lastInteractionsSyncAt?.getTime() ?? 0)
        );
      }
      return (
        (a.lastInteractionsSyncAt?.getTime() ?? 0) -
        (b.lastInteractionsSyncAt?.getTime() ?? 0)
      );
    });

  const batch = eligible.slice(0, batchSize);
  let nextIndex = 0;
  let contactsSucceeded = 0;
  let contactsFailed = 0;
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
        if (Date.now() - startedMs >= timeBudgetMs) break;
        const idx = nextIndex;
        nextIndex += 1;
        if (idx >= batch.length) break;
        const target = batch[idx];

        try {
          const res = await syncSinglePersonInteractions(db, folkClient, {
            folkPersonLinkId: target.id,
            goldAccountId: goldByPerson.get(target.id) ?? null,
            warmListItemId: warmByPerson.get(target.id) ?? null,
            companyLinkIdAtTime: target.folkCompanyLinkId ?? null,
            maxPages,
            actorType: params.actorType,
            actorUserId: params.actorUserId,
            recordAudit: false,
            preloaded,
            deadlineMs: startedMs+timeBudgetMs+8_000,
          });
          recordsRead += res.recordsRead;
          insertedCount += res.insertedCount;
          updatedCount += res.updatedCount;
          restrictedCount += res.restrictedCount;
          actionsFlaggedForReview += res.actionsFlaggedForReview;
          if (!res.ok || res.errors.length > 0) {
            contactsFailed += 1;
            errors.push(...res.errors);
          } else {
            contactsSucceeded += 1;
          }
        } catch (err) {
          contactsFailed += 1;
          errors.push(
            `${target.fullName}: ${err instanceof Error ? err.message : "Sync failed"}`,
          );
        }
      }
    }),
  );

  const contactsAttempted = contactsSucceeded + contactsFailed;
  const contactsUnattempted = Math.max(0, eligible.length - contactsAttempted);
  const remainingCount = contactsUnattempted + contactsFailed;
  const finishedAt = new Date();
  const triggerMode =
    params.triggerMode ??
    (params.actorType === "system" ? "automatic" : "manual");
  const status = classifyBulkSyncStatus({
    accountsSucceeded: contactsSucceeded,
    accountsFailed: contactsFailed,
    accountsUnattempted: contactsUnattempted,
    remainingCount,
    errorCount: errors.length,
  });

  const noteParts = [
    `${contactsSucceeded}/${eligible.length} tracker contact(s) synced`,
    ...(contactsFailed > 0 ? [`${contactsFailed} failed (retryable)`] : []),
    `${insertedCount} new`,
  ];
  if (updatedCount > 0) noteParts.push(`${updatedCount} refreshed`);
  if (contactsUnattempted > 0) {
    noteParts.push(`${contactsUnattempted} remaining for next sweep`);
  }
  if (restrictedCount > 0) {
    noteParts.push(`${restrictedCount} privacy-restricted`);
  }

  const runPayload = {
    source: "folk_rest",
    scope,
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
    action: "tracker_contacts_bulk_folk_synced",
    entityType: "folk_person",
    entityId: "bulk",
    newValue: {
      triggerMode,
      status,
      contactsProcessed: contactsAttempted,
      contactsSucceeded,
      contactsFailed,
      contactsUnattempted,
      remainingCount,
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
    contactsProcessed: contactsAttempted,
    contactsSucceeded,
    contactsFailed,
    contactsUnattempted,
    remainingCount,
    recordsRead,
    insertedCount,
    updatedCount,
    restrictedCount,
    actionsFlaggedForReview,
    errorCount: errors.length,
    errors: errors.slice(0, 10),
  };
}
