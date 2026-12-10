import { asc, eq, inArray } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { loadBreakfastCapacityForEvent } from "@/lib/breakfasts/queries";
import {
  BreakfastRuleError,
  evaluateCancellation,
  evaluateInvitationAcceptance,
  evaluateManualWaitlistConfirm,
  evaluateManualWaitlistOffer,
  normalizeCarryForwardLocales,
  normalizeLocale,
  selectAutomaticCarryForwardCandidates,
  type AttendanceOutcome,
  type ResponseStatus,
} from "@/lib/breakfasts/rules";
import { recordAuditEvent } from "@/lib/governance/audit";

export interface ApplyInvitationUpdateInput {
  eventId: string;
  invitationId: string;
  actorUserId: string | null;
  actorType: "human" | "agent";
  responseStatus?: ResponseStatus;
  attendanceOutcome?: AttendanceOutcome;
  waitlistAction?: "offer_place" | "confirm_replacement" | "remove_from_waitlist";
  chaseStatus?: string;
  dietaryNotes?: string | null;
  specialRequests?: string | null;
  earlyDepartureNote?: string | null;
  carryForwardReason?: string | null;
  carryForwardLocales?: string[] | null;
  contactSuppressed?: boolean;
  suppressionReason?: string | null;
  note?: string | null;
}

export interface ApplyInvitationUpdateResult {
  invitation: typeof schema.breakfastInvitations.$inferSelect;
  wasAutoWaitlisted: boolean;
  carryForwardAction:
    | "carried_or_queued"
    | "skipped_suppressed"
    | null;
  carryForward: {
    carriedEvents: Array<{ eventId: string; title: string; locale: string }>;
    queuedLocales: string[];
  };
}

export async function applyBreakfastInvitationUpdate(
  db: AppDatabase,
  input: ApplyInvitationUpdateInput,
): Promise<ApplyInvitationUpdateResult> {
  const { event, capacity, invitations } = await loadBreakfastCapacityForEvent(
    db,
    input.eventId,
  );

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
    const normalized = normalizeCarryForwardLocales(input.carryForwardLocales);
    nextCarryForwardLocales = normalized.length > 0 ? normalized : null;
  }
  if (
    nextResponse === "interested_next_time" &&
    (!nextCarryForwardLocales || nextCarryForwardLocales.length === 0)
  ) {
    nextCarryForwardLocales = normalizeCarryForwardLocales([], event.locale);
  }

  const patch: Partial<typeof schema.breakfastInvitations.$inferInsert> = {
    responseStatus: nextResponse,
    attendanceOutcome: nextAttendance,
    waitlistStatus: nextWaitlist,
    carryForwardReason: nextCarryForwardReason,
    carryForwardLocales: nextCarryForwardLocales,
    updatedAt: new Date(),
  };

  if (input.chaseStatus !== undefined) patch.chaseStatus = input.chaseStatus;
  if (input.dietaryNotes !== undefined) {
    patch.dietaryNotes = input.dietaryNotes?.trim() || null;
  }
  if (input.specialRequests !== undefined) {
    patch.specialRequests = input.specialRequests?.trim() || null;
  }
  if (input.earlyDepartureNote !== undefined) {
    patch.earlyDepartureNote = input.earlyDepartureNote?.trim() || null;
  }

  const [updated] = await db
    .update(schema.breakfastInvitations)
    .set(patch)
    .where(eq(schema.breakfastInvitations.id, input.invitationId))
    .returning();

  const statusChanged =
    existing.responseStatus !== nextResponse ||
    existing.attendanceOutcome !== nextAttendance ||
    existing.waitlistStatus !== nextWaitlist;
  const carryDetailsChanged =
    (existing.carryForwardReason ?? null) !== nextCarryForwardReason ||
    JSON.stringify(existing.carryForwardLocales ?? null) !==
      JSON.stringify(nextCarryForwardLocales);

  if (statusChanged || carryDetailsChanged || input.note) {
    await db.insert(schema.breakfastInvitationHistory).values({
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
        (wasAutoWaitlisted
          ? "Event at guest capacity; placed on waitlist without overbooking"
          : carryDetailsChanged && nextResponse === "interested_next_time"
            ? `Interested – next time (${(nextCarryForwardLocales ?? []).join(", ")}${nextCarryForwardReason ? `: ${nextCarryForwardReason}` : ""})`
            : null),
    });
  }

  // Automatic carry-forward fires ONLY for `interested_next_time` (never plain `declined`)
  const shouldRunCarryForward =
    nextResponse === "interested_next_time" &&
    (existing.responseStatus !== "interested_next_time" ||
      input.carryForwardLocales !== undefined ||
      input.carryForwardReason !== undefined);

  let carryForwardAction: "carried_or_queued" | "skipped_suppressed" | null =
    null;
  const carriedEvents: Array<{ eventId: string; title: string; locale: string }> =
    [];
  const queuedLocales: string[] = [];

  if (shouldRunCarryForward) {
    const effectiveSuppressed =
      input.contactSuppressed !== undefined
        ? input.contactSuppressed
        : person.contactSuppressed;

    if (effectiveSuppressed) {
      carryForwardAction = "skipped_suppressed";
    } else {
      const candidateEvents = await db
        .select()
        .from(schema.breakfastEvents)
        .where(
          inArray(schema.breakfastEvents.status, ["planning", "inviting"]),
        )
        .orderBy(asc(schema.breakfastEvents.eventDate));

      const futureEvents = candidateEvents.filter(
        (fe) => fe.id !== event.id && fe.eventDate > event.eventDate,
      );
      const upcomingCrossLocale = candidateEvents.filter(
        (fe) => fe.id !== event.id && fe.eventDate >= new Date(),
      );

      // Build existing person IDs per target locale so already-invited cities are skipped idempotently
      const relevantEventIds = Array.from(
        new Set([...futureEvents, ...upcomingCrossLocale].map((e) => e.id)),
      );
      const existingTargetInvites =
        relevantEventIds.length > 0
          ? await db
              .select({
                eventId: schema.breakfastInvitations.eventId,
                folkPersonLinkId: schema.breakfastInvitations.folkPersonLinkId,
              })
              .from(schema.breakfastInvitations)
              .where(inArray(schema.breakfastInvitations.eventId, relevantEventIds))
          : [];

      const eventPersonSet = new Map<string, Set<string>>();
      for (const ei of existingTargetInvites) {
        const s = eventPersonSet.get(ei.eventId) ?? new Set<string>();
        s.add(ei.folkPersonLinkId);
        eventPersonSet.set(ei.eventId, s);
      }

      const candidates = selectAutomaticCarryForwardCandidates({
        sourceEventId: input.eventId,
        sourceLocale: event.locale,
        sourceInvitations: [
          {
            folkPersonLinkId: person.id,
            responseStatus: nextResponse,
            attendanceOutcome: nextAttendance,
            contactSuppressed: effectiveSuppressed,
            carryForwardReason: nextCarryForwardReason,
            carryForwardLocales: nextCarryForwardLocales,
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
            ?.has(person.id);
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
                changedByUserId: input.actorUserId,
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
        } else {
          await db
            .insert(schema.localeCarryForwardQueue)
            .values({
              locale: targetNormLocale,
              folkPersonLinkId: cand.folkPersonLinkId,
              sourceEventId: input.eventId,
              reason: "responded_could_not_attend",
            })
            .onConflictDoNothing();
          queuedLocales.push(cand.targetLocale);
        }
      }

      carryForwardAction = "carried_or_queued";
    }
  }

  await recordAuditEvent({
    actorType: input.actorType,
    actorUserId: input.actorUserId,
    action: "breakfast_invitee_updated",
    entityType: "breakfast_invitation",
    entityId: input.invitationId,
    previousValue: {
      responseStatus: existing.responseStatus,
      attendanceOutcome: existing.attendanceOutcome,
      waitlistStatus: existing.waitlistStatus,
      carryForwardReason: existing.carryForwardReason ?? null,
      carryForwardLocales: existing.carryForwardLocales ?? null,
    },
    newValue: {
      responseStatus: nextResponse,
      attendanceOutcome: nextAttendance,
      waitlistStatus: nextWaitlist,
      carryForwardReason: nextCarryForwardReason,
      carryForwardLocales: nextCarryForwardLocales,
      carryForwardAction,
      carriedEvents,
      queuedLocales,
    },
    outcome: "succeeded",
  });

  return {
    invitation: updated,
    wasAutoWaitlisted,
    carryForwardAction,
    carryForward: { carriedEvents, queuedLocales },
  };
}
