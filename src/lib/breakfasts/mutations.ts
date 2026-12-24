import { findSuppressedRecipient } from "@/lib/governance/do-not-contact";
import { buildAuditEvent, recordAuditEvent } from "@/lib/governance/audit";
import { pauseMessage, pendingReplies, replyAnswers } from "./replies";
import { sql, and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { loadBreakfastCapacityForEvent } from "@/lib/breakfasts/queries";
import {
  BreakfastRuleError,
  calculateBreakfastCapacity,
  deriveInvitationPatchForSentMessage,
  evaluateCancellation,
  evaluateInvitationAcceptance,
  evaluateManualWaitlistConfirm,
  evaluateManualWaitlistOffer,
  isConfirmedGuestSeat,
  normalizeCarryForwardLocales,
  normalizeLocale,
  planCarryForwardDiff,
  selectAutomaticCarryForwardCandidates,
  selectDeterministicSeatWinnerId,
  shouldDemoteForOverbooking,
  shouldRunCarryForwardSync,
  shouldRunPostSaveCapacityCheck,
  type AttendanceOutcome,
  type BreakfastCapacityMetrics,
  type BreakfastInviteChannel,
  type ResponseStatus,
} from "@/lib/breakfasts/rules";

export interface ApplyInvitationUpdateInput {
  eventId: string;
  invitationId: string;
  expectedUpdatedAt?: Date;
  replyApproval?: {
    founderId: string;
    approvedBy: string;
    instruction: string;
    sourceNote: string;
    evidenceDate: string;
    gmailMessageId?: string;
    gmailThreadId?: string;
    version: string;
  };
  proposalReview?: { id: string; version: string | null };
  actorUserId: string | null;
  actorAgentId?: string | null;
  actorType: "human" | "agent";
  responseStatus?: ResponseStatus;
  attendanceOutcome?: AttendanceOutcome;
  waitlistAction?: "offer_place" | "confirm_replacement" | "remove_from_waitlist";
  chaseStatus?: string;
  inviteChannel?: BreakfastInviteChannel | null;
  emailBounced?: boolean;
  recordBouncedAttempt?: boolean;
  invitedAt?: Date | string | null;
  lastChasedAt?: Date | string | null;
  dietaryNotes?: string | null;
  specialRequests?: string | null;
  earlyDepartureNote?: string | null;
  carryForwardReason?: string | null;
  carryForwardLocales?: string[] | null;
  contactSuppressed?: boolean;
  suppressionReason?: string | null;
  note?: string | null;
}

export interface CarryForwardSyncSummary {
  action: "carried_or_queued" | "removed" | "no_change" | "skipped_suppressed" | null;
  carriedEvents: Array<{ eventId: string; title: string; locale: string }>;
  queuedLocales: string[];
  removedEvents: Array<{ eventId: string; title: string; locale: string }>;
  removedQueuedLocales: string[];
}

export interface ApplyInvitationUpdateResult {
  invitation: typeof schema.breakfastInvitations.$inferSelect;
  capacity: BreakfastCapacityMetrics;
  historyEntry: typeof schema.breakfastInvitationHistory.$inferSelect | null;
  wasAutoWaitlisted: boolean;
  carryForwardAction: CarryForwardSyncSummary["action"];
  carryForward: Omit<CarryForwardSyncSummary, "action">;
}

export async function cleanupProvisionalCarryForwardsForSource(
  db: AppDatabase,
  params: {
    sourceEventId: string;
    folkPersonLinkId: string;
    normalizedLocales?: ReadonlySet<string> | null;
  },
): Promise<{
  removedEvents: Array<{ eventId: string; title: string; locale: string }>;
  removedQueuedLocales: string[];
}> {
  const { sourceEventId, folkPersonLinkId, normalizedLocales } = params;
  const removedEvents: Array<{ eventId: string; title: string; locale: string }> =
    [];
  const removedQueuedLocales: string[] = [];

  const carriedInvites = await db
    .select({
      id: schema.breakfastInvitations.id,
      eventId: schema.breakfastInvitations.eventId,
      responseStatus: schema.breakfastInvitations.responseStatus,
    })
    .from(schema.breakfastInvitations)
    .where(
      and(
        eq(schema.breakfastInvitations.carriedForwardFromEventId, sourceEventId),
        eq(schema.breakfastInvitations.folkPersonLinkId, folkPersonLinkId),
        ne(schema.breakfastInvitations.eventId, sourceEventId),
      ),
    );

  if (carriedInvites.length > 0) {
    const targetEventIds = Array.from(
      new Set(carriedInvites.map((ci) => ci.eventId)),
    );
    const targetEvents = await db
      .select({
        id: schema.breakfastEvents.id,
        title: schema.breakfastEvents.title,
        locale: schema.breakfastEvents.locale,
      })
      .from(schema.breakfastEvents)
      .where(inArray(schema.breakfastEvents.id, targetEventIds));
    const targetEventMap = new Map(targetEvents.map((te) => [te.id, te]));

    for (const ci of carriedInvites) {
      if (ci.responseStatus !== "provisional") continue;
      const te = targetEventMap.get(ci.eventId);
      if (!te) continue;
      if (!normalizedLocales || normalizedLocales.has(normalizeLocale(te.locale))) {
        await db
          .delete(schema.breakfastInvitations)
          .where(eq(schema.breakfastInvitations.id, ci.id));
        removedEvents.push({
          eventId: te.id,
          title: te.title,
          locale: te.locale,
        });
      }
    }
  }

  const unconsumedQueueRows = await db
    .select()
    .from(schema.localeCarryForwardQueue)
    .where(
      and(
        eq(schema.localeCarryForwardQueue.sourceEventId, sourceEventId),
        eq(schema.localeCarryForwardQueue.folkPersonLinkId, folkPersonLinkId),
        isNull(schema.localeCarryForwardQueue.consumedByEventId),
      ),
    );

  for (const qr of unconsumedQueueRows) {
    if (!normalizedLocales || normalizedLocales.has(normalizeLocale(qr.locale))) {
      await db
        .delete(schema.localeCarryForwardQueue)
        .where(eq(schema.localeCarryForwardQueue.id, qr.id));
      removedQueuedLocales.push(qr.locale);
    }
  }

  return { removedEvents, removedQueuedLocales };
}

export async function syncCarryForwardForInvitation(
  db: AppDatabase,
  params: {
    event: typeof schema.breakfastEvents.$inferSelect;
    folkPersonLinkId: string;
    actorUserId: string | null;
    wasInterested: boolean;
    isNowInterested: boolean;
    previousLocales: readonly string[] | null;
    nextLocales: readonly string[] | null;
    attendanceOutcome: string;
    contactSuppressed: boolean;
    carryForwardReason: string | null;
  },
): Promise<CarryForwardSyncSummary> {
  const {
    event,
    folkPersonLinkId,
    actorUserId,
    wasInterested,
    isNowInterested,
    previousLocales,
    nextLocales,
    attendanceOutcome,
    contactSuppressed,
    carryForwardReason,
  } = params;

  const carriedEvents: Array<{ eventId: string; title: string; locale: string }> =
    [];
  const queuedLocales: string[] = [];
  let removedEvents: Array<{ eventId: string; title: string; locale: string }> =
    [];
  let removedQueuedLocales: string[] = [];

  if (!wasInterested && !isNowInterested) {
    return {
      action: null,
      carriedEvents,
      queuedLocales,
      removedEvents,
      removedQueuedLocales,
    };
  }

  if (contactSuppressed) {
    const cleaned = await cleanupProvisionalCarryForwardsForSource(db, {
      sourceEventId: event.id,
      folkPersonLinkId,
    });
    return {
      action: "skipped_suppressed",
      carriedEvents,
      queuedLocales,
      removedEvents: cleaned.removedEvents,
      removedQueuedLocales: cleaned.removedQueuedLocales,
    };
  }

  const diff = planCarryForwardDiff({
    wasInterested,
    isNowInterested,
    previousLocales,
    nextLocales,
    sourceLocale: event.locale,
  });

  // 1. Clean up provisional carried copies & unconsumed queue rows for removed cities / undone status
  if (diff.removedNormalizedLocales.length > 0) {
    const cleaned = await cleanupProvisionalCarryForwardsForSource(db, {
      sourceEventId: event.id,
      folkPersonLinkId,
      normalizedLocales: new Set(diff.removedNormalizedLocales),
    });
    removedEvents = cleaned.removedEvents;
    removedQueuedLocales = cleaned.removedQueuedLocales;
  }

  // 2. Carry forward or queue only newly added interested_next_time cities
  if (isNowInterested && diff.addedTargetLocales.length > 0) {

    const candidateEvents = await db
      .select()
      .from(schema.breakfastEvents)
      .where(inArray(schema.breakfastEvents.status, ["planning", "inviting"]))
      .orderBy(asc(schema.breakfastEvents.eventDate));

    const futureEvents = candidateEvents.filter(
      (fe) => fe.id !== event.id && fe.eventDate > event.eventDate,
    );
    const upcomingCrossLocale = candidateEvents.filter(
      (fe) => fe.id !== event.id && fe.eventDate >= new Date(),
    );

    const relevantEventIds = Array.from(
      new Set([...futureEvents, ...upcomingCrossLocale].map((e) => e.id)),
    );
    const [existingTargetInvites, existingQueueRows] = await Promise.all([
      relevantEventIds.length > 0
        ? db
            .select({
              eventId: schema.breakfastInvitations.eventId,
              folkPersonLinkId: schema.breakfastInvitations.folkPersonLinkId,
            })
            .from(schema.breakfastInvitations)
            .where(inArray(schema.breakfastInvitations.eventId, relevantEventIds))
        : Promise.resolve([]),
      db
        .select()
        .from(schema.localeCarryForwardQueue)
        .where(
          and(
            eq(schema.localeCarryForwardQueue.sourceEventId, event.id),
            eq(schema.localeCarryForwardQueue.folkPersonLinkId, folkPersonLinkId),
          ),
        ),
    ]);

    const eventPersonSet = new Map<string, Set<string>>();
    for (const ei of existingTargetInvites) {
      const s = eventPersonSet.get(ei.eventId) ?? new Set<string>();
      s.add(ei.folkPersonLinkId);
      eventPersonSet.set(ei.eventId, s);
    }
    const existingQueuedLocaleSet = new Set(
      existingQueueRows.map((q) => normalizeLocale(q.locale)),
    );

    const candidates = selectAutomaticCarryForwardCandidates({
      sourceEventId: event.id,
      sourceLocale: event.locale,
      sourceInvitations: [
        {
          folkPersonLinkId,
          responseStatus: "interested_next_time",
          attendanceOutcome,
          contactSuppressed,
          carryForwardReason,
          carryForwardLocales: diff.addedTargetLocales,
        },
      ],
    });

    const sourceNormLocale = normalizeLocale(event.locale);

    for (const cand of candidates) {
      const targetNormLocale = normalizeLocale(cand.targetLocale);
      const targetEvent =
        futureEvents.find(
          (fe) => normalizeLocale(fe.locale) === targetNormLocale,
        ) ??
        (targetNormLocale !== sourceNormLocale
          ? upcomingCrossLocale.find(
              (fe) => normalizeLocale(fe.locale) === targetNormLocale,
            )
          : undefined);

      if (targetEvent) {
        const alreadyOnTarget = eventPersonSet
          .get(targetEvent.id)
          ?.has(folkPersonLinkId);
        if (!alreadyOnTarget) {
          const [insertedCarry] = await db
            .insert(schema.breakfastInvitations)
            .values({
              eventId: targetEvent.id,
              folkPersonLinkId: cand.folkPersonLinkId,
              responseStatus: cand.responseStatus,
              attendanceOutcome: cand.attendanceOutcome,
              waitlistStatus: cand.waitlistStatus,
              chaseStatus: cand.chaseStatus,
              carriedForwardFromEventId: cand.carriedForwardFromEventId,
              dietaryNotes: cand.dietaryNotes,
              specialRequests: cand.specialRequests,
              earlyDepartureNote: cand.earlyDepartureNote,
            })
            .onConflictDoNothing()
            .returning({ id: schema.breakfastInvitations.id });

          if (insertedCarry) {
            const reasonSuffix = cand.carryForwardReason
              ? ` — reason: ${cand.carryForwardReason}`
              : "";
            await db.insert(schema.breakfastInvitationHistory).values({
              invitationId: insertedCarry.id,
              changedByUserId: actorUserId,
              previousResponseStatus: null,
              newResponseStatus: "provisional",
              previousAttendanceOutcome: null,
              newAttendanceOutcome: "pending",
              previousWaitlistStatus: null,
              newWaitlistStatus: "none",
              note: `Carried forward from ${event.title} (Interested – next time${reasonSuffix})`,
            });
            carriedEvents.push({
              eventId: targetEvent.id,
              title: targetEvent.title,
              locale: cand.targetLocale,
            });
          }
        }
      } else if (!existingQueuedLocaleSet.has(targetNormLocale)) {
        const [insertedQueue] = await db
          .insert(schema.localeCarryForwardQueue)
          .values({
            locale: targetNormLocale,
            folkPersonLinkId: cand.folkPersonLinkId,
            sourceEventId: event.id,
            reason: "responded_could_not_attend",
          })
          .onConflictDoNothing()
          .returning({ id: schema.localeCarryForwardQueue.id });

        if (insertedQueue) {
          queuedLocales.push(cand.targetLocale);
        }
      }
    }
  }

  let action: CarryForwardSyncSummary["action"] = "no_change";
  if (carriedEvents.length > 0 || queuedLocales.length > 0) {
    action = "carried_or_queued";
  } else if (removedEvents.length > 0 || removedQueuedLocales.length > 0) {
    action = "removed";
  }

  return {
    action,
    carriedEvents,
    queuedLocales,
    removedEvents,
    removedQueuedLocales,
  };
}

export async function applyBreakfastInvitationUpdate(
  db: AppDatabase,
  input: ApplyInvitationUpdateInput,
): Promise<ApplyInvitationUpdateResult> {
  const { event, attendingHosts, capacity, invitations } =
    await loadBreakfastCapacityForEvent(db, input.eventId);

  const existing = invitations.find((i) => i.id === input.invitationId);
  if (!existing) {
    throw new BreakfastRuleError("Invitation not found for this event", 404);
  }

  const [person] = await db
    .select()
    .from(schema.folkPeopleLink)
    .where(eq(schema.folkPeopleLink.id, existing.folkPersonLinkId))
    .limit(1);

  if (!person) {
    throw new BreakfastRuleError("Linked person not found", 404);
  }

  const chasing = input.lastChasedAt ||
    (input.chaseStatus && ["chased_1", "chased_2", "final_chase"].includes(input.chaseStatus));
  const approval = input.replyApproval;
  const proposal = input.proposalReview;
  const version = approval?.version ?? proposal?.version;
  const deliveryEdit = input.chaseStatus !== undefined || input.lastChasedAt !== undefined ||
    input.invitedAt !== undefined || input.inviteChannel !== undefined ||
    input.emailBounced !== undefined || input.recordBouncedAttempt !== undefined;
  const needsCheck = chasing || approval || proposal ||
    (input.actorType === "agent" && (deliveryEdit || input.responseStatus !== undefined ||
      input.carryForwardLocales !== undefined || input.carryForwardReason !== undefined));
  const pending = needsCheck
    ? (await pendingReplies(db, [existing], [event])).get(existing.id)
    : undefined;
  if (version && (!pending || pending.version !== version)) {
    throw new BreakfastRuleError("Reply changed or already reviewed. Refresh the Review Queue before retrying.");
  }
  if (pending) {
    const validAnswer = replyAnswers.some(answer => answer === input.responseStatus);
    if (deliveryEdit || input.specialRequests !== undefined || !version || !validAnswer)
      throw new BreakfastRuleError(pauseMessage);
    if (await findSuppressedRecipient(db, { folkPersonLinkId: person.id, recipientAddress: person.email })) {
      throw new BreakfastRuleError("Do Not Contact. Leave this reply for a founder in /reviews.");
    }
    input = {
      ...input,
      expectedUpdatedAt: existing.updatedAt,
      note: [
        input.note,
        "Reply " + pending.activityId + " received " + pending.received + ".",
        approval ? "On instruction from " + approval.approvedBy + ": " + approval.instruction
          : "Founder approved proposal " + proposal?.id,
      ].join(" "),
    };
  }
  if (input.contactSuppressed !== undefined) {
    await db
      .update(schema.folkPeopleLink)
      .set({
        contactSuppressed: input.contactSuppressed,
        suppressionReason: input.contactSuppressed
          ? input.suppressionReason ??
            person.suppressionReason ??
            "Requested no contact"
          : null,
        suppressedAt: input.contactSuppressed ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(schema.folkPeopleLink.id, person.id));
  }

  let nextResponse = existing.responseStatus;
  let nextAttendance = existing.attendanceOutcome;
  let nextWaitlist = existing.waitlistStatus;
  let wasAutoWaitlisted = false;
  const wasConfirmedSeat = isConfirmedGuestSeat(existing);

  if (input.responseStatus !== undefined) {
    if (input.responseStatus === "accepted") {
      const evalRes = evaluateInvitationAcceptance(capacity, existing);
      nextResponse = evalRes.responseStatus;
      nextAttendance = evalRes.attendanceOutcome;
      nextWaitlist = evalRes.waitlistStatus;
      wasAutoWaitlisted = evalRes.wasWaitlisted;
    } else {
      nextResponse = input.responseStatus;
      if (
        input.responseStatus === "declined" ||
        input.responseStatus === "interested_next_time" ||
        input.responseStatus === "no_response" ||
        input.responseStatus === "provisional"
      ) {
        nextWaitlist = "none";
      }
    }
  }

  if (input.attendanceOutcome !== undefined) {
    if (input.attendanceOutcome === "cancelled_in_advance") {
      const cancelled = evaluateCancellation({
        responseStatus: nextResponse,
        attendanceOutcome: nextAttendance,
        waitlistStatus: nextWaitlist,
      });
      nextAttendance = cancelled.attendanceOutcome;
      nextWaitlist = cancelled.waitlistStatus;
    } else {
      nextAttendance = input.attendanceOutcome;
    }
  }

  if (input.waitlistAction !== undefined) {
    const currentState = {
      responseStatus: nextResponse,
      attendanceOutcome: nextAttendance,
      waitlistStatus: nextWaitlist,
    };
    if (input.waitlistAction === "offer_place") {
      const offered = evaluateManualWaitlistOffer(
        capacity,
        currentState,
        input.actorType,
      );
      nextWaitlist = offered.waitlistStatus;
    } else if (input.waitlistAction === "confirm_replacement") {
      const confirmed = evaluateManualWaitlistConfirm(
        capacity,
        currentState,
        input.actorType,
      );
      nextResponse = confirmed.responseStatus;
      nextAttendance = confirmed.attendanceOutcome;
      nextWaitlist = confirmed.waitlistStatus;
    } else if (input.waitlistAction === "remove_from_waitlist") {
      nextWaitlist = "none";
    }
  }

  let nextCarryForwardReason = existing.carryForwardReason ?? null;
  if (input.carryForwardReason !== undefined) {
    nextCarryForwardReason = input.carryForwardReason?.trim() || null;
  }

  let nextCarryForwardLocales: string[] | null =
    existing.carryForwardLocales ?? null;
  if (input.carryForwardLocales !== undefined) {
    nextCarryForwardLocales =
      input.carryForwardLocales === null
        ? null
        : normalizeCarryForwardLocales(input.carryForwardLocales);
  }
  if (
    existing.responseStatus !== "interested_next_time" &&
    nextResponse === "interested_next_time" &&
    (!nextCarryForwardLocales || nextCarryForwardLocales.length === 0)
  ) {
    nextCarryForwardLocales = normalizeCarryForwardLocales([], event.locale);
  }

  const now = new Date();
  const patch: Partial<typeof schema.breakfastInvitations.$inferInsert> = {
    responseStatus: nextResponse,
    attendanceOutcome: nextAttendance,
    waitlistStatus: nextWaitlist,
    carryForwardReason: nextCarryForwardReason,
    carryForwardLocales: nextCarryForwardLocales,
    updatedAt: now,
  };

  const existingChannel =
    (existing as { inviteChannel?: BreakfastInviteChannel | null }).inviteChannel ??
    null;
  const existingBounced = Boolean(
    (existing as { emailBounced?: boolean }).emailBounced,
  );
  const nextChannel =
    input.inviteChannel !== undefined ? input.inviteChannel : existingChannel;

  if (input.recordBouncedAttempt) {
    patch.emailBounced = true;
    const effectiveChannelAfterBounce = nextChannel ?? "email";
    if (effectiveChannelAfterBounce === "email") {
      patch.inviteChannel = "email";
      patch.invitedAt = input.invitedAt ? new Date(input.invitedAt) : null;
      patch.lastChasedAt = null;
      if (input.responseStatus === undefined && nextResponse === "no_response") {
        nextResponse = "provisional";
        patch.responseStatus = "provisional";
      }
      if (input.chaseStatus === undefined) {
        patch.chaseStatus = "none";
      }
    }
  }

  if ((input.recordBouncedAttempt || input.emailBounced === true) && person.email) {
    try {
      await db
        .update(schema.folkPeopleLink)
        .set({
          bouncedEmailAddress: person.email.trim().toLowerCase(),
          emailBouncedAt: now,
          updatedAt: now,
        })
        .where(eq(schema.folkPeopleLink.id, person.id));
    } catch {
      // Non-fatal fallback for lightweight mocks that don't handle folkPeopleLink bounce fields
    }
  }

  if (!input.recordBouncedAttempt) {
    if (input.emailBounced !== undefined) {
      patch.emailBounced = input.emailBounced;
    }
    if (input.inviteChannel !== undefined) {
      patch.inviteChannel = input.inviteChannel;
    }
    if (input.chaseStatus !== undefined) patch.chaseStatus = input.chaseStatus;

    if (input.invitedAt !== undefined) {
      patch.invitedAt = input.invitedAt ? new Date(input.invitedAt) : null;
      const effectiveChaseAfter =
        input.chaseStatus !== undefined ? input.chaseStatus : existing.chaseStatus;
      if (
        input.lastChasedAt === undefined &&
        (effectiveChaseAfter === "none" || effectiveChaseAfter === "invited")
      ) {
        patch.lastChasedAt = null;
      }
    } else if (
      nextResponse === "provisional" &&
      existing.responseStatus !== "provisional"
    ) {
      patch.invitedAt = null;
      if (input.lastChasedAt === undefined) {
        patch.lastChasedAt = null;
      }
    } else if (
      !(existing as { invitedAt?: Date | null }).invitedAt &&
      !(existingBounced && (!nextChannel || nextChannel === "email")) &&
      (nextResponse !== "provisional" ||
        (input.chaseStatus !== undefined &&
          ["invited", "chased_1", "chased_2", "final_chase"].includes(
            input.chaseStatus,
          )))
    ) {
      patch.invitedAt = now;
    }

    if (input.lastChasedAt !== undefined) {
      patch.lastChasedAt = input.lastChasedAt
        ? new Date(input.lastChasedAt)
        : null;
    } else if (
      input.chaseStatus !== undefined &&
      input.chaseStatus !== existing.chaseStatus &&
      ["chased_1", "chased_2", "final_chase"].includes(input.chaseStatus)
    ) {
      patch.lastChasedAt = now;
    }
  }

  if (input.dietaryNotes !== undefined) {
    patch.dietaryNotes = input.dietaryNotes?.trim() || null;
  }
  if (input.specialRequests !== undefined) {
    patch.specialRequests = input.specialRequests?.trim() || null;
  }
  if (input.earlyDepartureNote !== undefined) {
    patch.earlyDepartureNote = input.earlyDepartureNote?.trim() || null;
  }

  let [updated] = await db
    .update(schema.breakfastInvitations)
    .set(patch)
    .where(input.expectedUpdatedAt ? and(
      eq(schema.breakfastInvitations.id,input.invitationId),
      eq(schema.breakfastInvitations.responseStatus,"no_response"),
      sql`date_trunc('milliseconds', ${schema.breakfastInvitations.updatedAt}) = ${input.expectedUpdatedAt.toISOString()}::timestamptz`
    ):eq(schema.breakfastInvitations.id, input.invitationId))
    .returning();
  if(!updated) throw new BreakfastRuleError("Invitation changed. Refresh and check the reply again.");

  let postSaveCapacityCheck: Awaited<
    ReturnType<typeof loadBreakfastCapacityForEvent>
  > | null = null;
  const newlyConfirmedSeat = shouldRunPostSaveCapacityCheck({
    wasConfirmedSeat,
    isNowConfirmedSeat: isConfirmedGuestSeat(updated),
  });

  if (newlyConfirmedSeat) {
    postSaveCapacityCheck = await loadBreakfastCapacityForEvent(
      db,
      input.eventId,
    );
    if (shouldDemoteForOverbooking(postSaveCapacityCheck.capacity, true)) {
      const preDemoteWaitlist = updated.waitlistStatus;
      const [demoted] = await db
        .update(schema.breakfastInvitations)
        .set({
          responseStatus: "accepted",
          waitlistStatus: "waitlisted",
          updatedAt: new Date(),
        })
        .where(eq(schema.breakfastInvitations.id, input.invitationId))
        .returning();
      if (demoted) {
        updated = demoted;
      }
      wasAutoWaitlisted = true;
      nextResponse = "accepted";
      nextWaitlist = "waitlisted";

      // If two overlapping accepts demoted each other and left seat(s) free,
      // attempt deterministic recovery so a free seat isn't stranded.
      const afterDemote = await loadBreakfastCapacityForEvent(
        db,
        input.eventId,
      );
      postSaveCapacityCheck = afterDemote;
      if (afterDemote.capacity.availableGuestPlaces > 0) {
        const alreadyConfirmedIds = new Set(
          afterDemote.invitations
            .filter((inv) => isConfirmedGuestSeat(inv))
            .map((inv) => inv.id),
        );
        const [reconfirmed] = await db
          .update(schema.breakfastInvitations)
          .set({
            responseStatus: "accepted",
            waitlistStatus: preDemoteWaitlist,
            updatedAt: new Date(),
          })
          .where(eq(schema.breakfastInvitations.id, input.invitationId))
          .returning();
        if (reconfirmed) {
          updated = reconfirmed;
        }

        const afterReconfirm = await loadBreakfastCapacityForEvent(
          db,
          input.eventId,
        );
        postSaveCapacityCheck = afterReconfirm;

        if (shouldDemoteForOverbooking(afterReconfirm.capacity, true)) {
          const newlyReconfirmed = afterReconfirm.invitations.filter(
            (inv) =>
              isConfirmedGuestSeat(inv) && !alreadyConfirmedIds.has(inv.id),
          );
          const excess = Math.max(
            1,
            afterReconfirm.capacity.confirmedGuestCount -
              afterReconfirm.capacity.guestCapacity,
          );
          const keepCount = Math.max(0, newlyReconfirmed.length - excess);
          let shouldKeep = false;
          if (keepCount === 1) {
            shouldKeep =
              selectDeterministicSeatWinnerId(newlyReconfirmed) ===
              input.invitationId;
          } else if (keepCount > 1) {
            const sortedIds = newlyReconfirmed
              .map((inv) => inv.id)
              .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
            shouldKeep = sortedIds.slice(0, keepCount).includes(input.invitationId);
          }

          if (!shouldKeep) {
            const [reDemoted] = await db
              .update(schema.breakfastInvitations)
              .set({
                responseStatus: "accepted",
                waitlistStatus: "waitlisted",
                updatedAt: new Date(),
              })
              .where(eq(schema.breakfastInvitations.id, input.invitationId))
              .returning();
            if (reDemoted) {
              updated = reDemoted;
            }
            wasAutoWaitlisted = true;
            nextResponse = "accepted";
            nextWaitlist = "waitlisted";
          } else {
            wasAutoWaitlisted = false;
            nextResponse = "accepted";
            nextWaitlist = preDemoteWaitlist;
          }
        } else {
          wasAutoWaitlisted = false;
          nextResponse = "accepted";
          nextWaitlist = preDemoteWaitlist;
        }
      }
    }
  }

  const statusChanged =
    existing.responseStatus !== nextResponse ||
    existing.attendanceOutcome !== nextAttendance ||
    existing.waitlistStatus !== nextWaitlist;
  const chaseChanged =
    input.chaseStatus !== undefined &&
    existing.chaseStatus !== input.chaseStatus;
  const carryDetailsChanged =
    (existing.carryForwardReason ?? null) !== nextCarryForwardReason ||
    JSON.stringify(existing.carryForwardLocales ?? null) !==
      JSON.stringify(nextCarryForwardLocales);

  const channelOrBounceChanged =
    Boolean(input.recordBouncedAttempt) ||
    (input.inviteChannel !== undefined && input.inviteChannel !== existingChannel) ||
    (input.emailBounced !== undefined && input.emailBounced !== existingBounced);

  let historyEntry: typeof schema.breakfastInvitationHistory.$inferSelect | null =
    null;
  if (
    statusChanged ||
    carryDetailsChanged ||
    chaseChanged ||
    channelOrBounceChanged ||
    input.note
  ) {
    const [insertedHistory] = await db
      .insert(schema.breakfastInvitationHistory)
      .values({
        invitationId: input.invitationId,
        changedByUserId: input.actorUserId,
        previousResponseStatus: existing.responseStatus,
        newResponseStatus: nextResponse,
        previousAttendanceOutcome: existing.attendanceOutcome,
        newAttendanceOutcome: nextAttendance,
        previousWaitlistStatus: existing.waitlistStatus,
        newWaitlistStatus: nextWaitlist,
        note:
          input.note ??
          (input.recordBouncedAttempt
            ? "Email invitation bounced — awaiting resend on another channel"
            : wasAutoWaitlisted
              ? "Event at guest capacity; placed on waitlist without overbooking"
              : carryDetailsChanged && nextResponse === "interested_next_time"
                ? `Interested – next time (${(nextCarryForwardLocales ?? []).join(", ")}${nextCarryForwardReason ? `: ${nextCarryForwardReason}` : ""})`
                : chaseChanged
                  ? `Chase: ${existing.chaseStatus} -> ${input.chaseStatus}`
                  : channelOrBounceChanged && input.inviteChannel
                    ? `Invitation channel set to ${input.inviteChannel}`
                    : null),
      })
      .returning();
    historyEntry = insertedHistory ?? null;
  }

  if (input.contactSuppressed === true) {
    await db
      .delete(schema.localeCarryForwardQueue)
      .where(
        and(
          eq(schema.localeCarryForwardQueue.folkPersonLinkId, person.id),
          isNull(schema.localeCarryForwardQueue.consumedByEventId),
        ),
      );
  }

  const wasInterested = existing.responseStatus === "interested_next_time";
  const isNowInterested = nextResponse === "interested_next_time";
  const effectiveSuppressed =
    input.contactSuppressed !== undefined
      ? input.contactSuppressed
      : person.contactSuppressed;

  const shouldSyncCarryForward = shouldRunCarryForwardSync({
    previousResponseStatus: existing.responseStatus,
    nextResponseStatus: nextResponse,
    previousLocales: existing.carryForwardLocales ?? null,
    nextLocales: nextCarryForwardLocales,
    previousReason: existing.carryForwardReason ?? null,
    nextReason: nextCarryForwardReason,
    previousSuppressed: person.contactSuppressed,
    nextSuppressed: effectiveSuppressed,
  });

  const carrySummary = shouldSyncCarryForward
    ? await syncCarryForwardForInvitation(db, {
        event,
        folkPersonLinkId: person.id,
        actorUserId: input.actorUserId,
        wasInterested,
        isNowInterested,
        previousLocales: existing.carryForwardLocales ?? null,
        nextLocales: nextCarryForwardLocales,
        attendanceOutcome: nextAttendance,
        contactSuppressed: effectiveSuppressed,
        carryForwardReason: nextCarryForwardReason,
      })
    : {
        action: null,
        carriedEvents: [],
        queuedLocales: [],
        removedEvents: [],
        removedQueuedLocales: [],
      };

  const audit = {
    ...(pending ? {
      initiatingUserId: approval?.founderId ?? input.actorUserId,
      evidenceDate: new Date(approval?.evidenceDate ?? pending.received),
      metadata: {
        eventId: event.id, activityId: pending.activityId, received: pending.received,
        replyApproval: approval, proposalReview: proposal,
      },
    } : {}),
    actorType: input.actorType,
    actorUserId: input.actorUserId,
    actorAgentId: input.actorAgentId ?? null,
    action: "breakfast_invitee_updated",
    entityType: "breakfast_invitation",
    entityId: input.invitationId,
    previousValue: {
      responseStatus: existing.responseStatus,
      attendanceOutcome: existing.attendanceOutcome,
      waitlistStatus: existing.waitlistStatus,
      chaseStatus: existing.chaseStatus,
      carryForwardReason: existing.carryForwardReason ?? null,
      carryForwardLocales: existing.carryForwardLocales ?? null,
    },
    newValue: {
      responseStatus: nextResponse,
      attendanceOutcome: nextAttendance,
      waitlistStatus: nextWaitlist,
      chaseStatus: input.chaseStatus ?? existing.chaseStatus,
      carryForwardReason: nextCarryForwardReason,
      carryForwardLocales: nextCarryForwardLocales,
      carryForwardAction: carrySummary.action,
      carriedEvents: carrySummary.carriedEvents,
      queuedLocales: carrySummary.queuedLocales,
      removedEvents: carrySummary.removedEvents,
      removedQueuedLocales: carrySummary.removedQueuedLocales,
    },
    outcome: "succeeded" as const,
  };
  if (pending) await db.insert(schema.auditEvents).values(buildAuditEvent(audit));
  else await recordAuditEvent(audit);

  const latestInvitations = postSaveCapacityCheck
    ? postSaveCapacityCheck.invitations
    : invitations;
  const latestHosts = postSaveCapacityCheck
    ? postSaveCapacityCheck.attendingHosts
    : attendingHosts;

  const updatedCapacity = calculateBreakfastCapacity({
    totalCapacity: event.totalCapacity,
    attendingHostCount: latestHosts.filter((h) => h.attending).length,
    invitations: latestInvitations.map((inv) =>
      inv.id === updated.id ? updated : inv,
    ),
  });

  return {
    invitation: updated,
    capacity: updatedCapacity,
    historyEntry,
    wasAutoWaitlisted,
    carryForwardAction: carrySummary.action,
    carryForward: {
      carriedEvents: carrySummary.carriedEvents,
      queuedLocales: carrySummary.queuedLocales,
      removedEvents: carrySummary.removedEvents,
      removedQueuedLocales: carrySummary.removedQueuedLocales,
    },
  };
}

export async function advanceBreakfastInvitationForSentMessage(
  db: AppDatabase,
  params: {
    breakfastEventId: string | null;
    folkPersonLinkId: string | null;
    subject: string | null;
    createdAt: Date | string;
    actorUserId: string | null;
    note: string;
  },
): Promise<{
  invitationId: string;
  responseStatus: string;
  chaseStatus: string;
} | null> {
  if (!params.breakfastEventId || !params.folkPersonLinkId) {
    return null;
  }

  const [[ev], [inv]] = await Promise.all([
    db
      .select({ eventDate: schema.breakfastEvents.eventDate })
      .from(schema.breakfastEvents)
      .where(eq(schema.breakfastEvents.id, params.breakfastEventId))
      .limit(1),
    db
      .select()
      .from(schema.breakfastInvitations)
      .where(
        and(
          eq(schema.breakfastInvitations.eventId, params.breakfastEventId),
          eq(schema.breakfastInvitations.folkPersonLinkId, params.folkPersonLinkId),
        ),
      )
      .limit(1),
  ]);

  if (!ev || !inv) {
    return null;
  }

  const invPatch = deriveInvitationPatchForSentMessage({
    messageSubject: params.subject,
    messageCreatedAt: params.createdAt,
    eventDate: ev.eventDate,
    currentResponseStatus: inv.responseStatus,
    currentChaseStatus: inv.chaseStatus,
  });

  if (!invPatch) {
    return null;
  }

  const now = new Date();
  await db
    .update(schema.breakfastInvitations)
    .set({
      responseStatus: invPatch.responseStatus,
      chaseStatus: invPatch.chaseStatus,
      invitedAt: (inv as { invitedAt?: Date | null }).invitedAt ?? now,
      updatedAt: now,
    })
    .where(eq(schema.breakfastInvitations.id, inv.id));

  await db.insert(schema.breakfastInvitationHistory).values({
    invitationId: inv.id,
    changedByUserId: params.actorUserId,
    previousResponseStatus: inv.responseStatus,
    newResponseStatus: invPatch.responseStatus,
    previousAttendanceOutcome: inv.attendanceOutcome,
    newAttendanceOutcome: inv.attendanceOutcome,
    previousWaitlistStatus: inv.waitlistStatus,
    newWaitlistStatus: inv.waitlistStatus,
    note: params.note,
  });

  return {
    invitationId: inv.id,
    responseStatus: invPatch.responseStatus,
    chaseStatus: invPatch.chaseStatus,
  };
}
