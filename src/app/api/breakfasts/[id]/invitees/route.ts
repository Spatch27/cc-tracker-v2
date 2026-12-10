import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { syncCarryForwardForInvitation } from "@/lib/breakfasts/mutations";
import {
  loadBreakfastCapacityForEvent,
  loadFullBreakfastWorkspace,
} from "@/lib/breakfasts/queries";
import {
  buildInviteDraftMessage,
  evaluateInvitationAcceptance,
  isActiveOrSentPreEventInviteDraft,
  isConfirmedGuestSeat,
  normalizeCarryForwardLocales,
  selectBulkInviteDraftCandidates,
} from "@/lib/breakfasts/rules";
import { recordAuditEvent } from "@/lib/governance/audit";
import { findSuppressedRecipient } from "@/lib/governance/do-not-contact";
import { computeMessageContentHash } from "@/lib/governance/hashing";

export const dynamic = "force-dynamic";

const addInviteeSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("folk"),
    folkPersonId: z.string().min(1),
    fullName: z.string().min(1),
    email: z.string().nullable().optional(),
    jobTitle: z.string().nullable().optional(),
    folkCompanyId: z.string().nullable().optional(),
    companyName: z.string().nullable().optional(),
    linkedinUrl: z.string().nullable().optional(),
    initialResponseStatus: z
      .enum([
        "provisional",
        "no_response",
        "accepted",
        "maybe",
        "interested_next_time",
        "declined",
      ])
      .default("provisional"),
    carryForwardReason: z.string().max(500).nullable().optional(),
    carryForwardLocales: z.array(z.string().min(1).max(80)).max(12).nullable().optional(),
  }),
  z.object({
    mode: z.literal("existing_link"),
    folkPersonLinkId: z.string().uuid(),
    carriedForwardFromEventId: z.string().uuid().nullable().optional(),
    initialResponseStatus: z
      .enum([
        "provisional",
        "no_response",
        "accepted",
        "maybe",
        "interested_next_time",
        "declined",
      ])
      .default("provisional"),
    carryForwardReason: z.string().max(500).nullable().optional(),
    carryForwardLocales: z.array(z.string().min(1).max(80)).max(12).nullable().optional(),
  }),
]);

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id: eventId } = await context.params;
    const body = addInviteeSchema.parse(await request.json());
    const db = getDb();

    const { event, capacity } = await loadBreakfastCapacityForEvent(db, eventId);

    let folkPersonLinkId: string;
    let carriedForwardFromEventId: string | null = null;

    if (body.mode === "folk") {
      let folkCompanyLinkId: string | null = null;
      if (body.folkCompanyId && body.companyName) {
        const [companyRow] = await db
          .insert(schema.folkCompaniesLink)
          .values({
            folkCompanyId: body.folkCompanyId,
            name: body.companyName,
            lastSyncedAt: new Date(),
            syncStatus: "linked",
          })
          .onConflictDoUpdate({
            target: schema.folkCompaniesLink.folkCompanyId,
            set: {
              name: body.companyName,
              lastSyncedAt: new Date(),
              updatedAt: new Date(),
            },
          })
          .returning({ id: schema.folkCompaniesLink.id });
        folkCompanyLinkId = companyRow?.id ?? null;
      }

      const [personRow] = await db
        .insert(schema.folkPeopleLink)
        .values({
          folkPersonId: body.folkPersonId,
          folkCompanyLinkId,
          fullName: body.fullName,
          email: body.email ?? null,
          jobTitle: body.jobTitle ?? null,
          linkedinUrl: body.linkedinUrl ?? null,
          lastSyncedAt: new Date(),
          syncStatus: "linked",
        })
        .onConflictDoUpdate({
          target: schema.folkPeopleLink.folkPersonId,
          set: {
            ...(folkCompanyLinkId ? { folkCompanyLinkId } : {}),
            fullName: body.fullName,
            email: body.email ?? null,
            jobTitle: body.jobTitle ?? null,
            linkedinUrl: body.linkedinUrl ?? null,
            lastSyncedAt: new Date(),
            updatedAt: new Date(),
          },
        })
        .returning();

      if (personRow.contactSuppressed) {
        return Response.json(
          {
            error: `${personRow.fullName} is marked Do Not Contact${personRow.suppressionReason ? ` (${personRow.suppressionReason})` : ""} and cannot be added to an invite list.`,
          },
          { status: 409 },
        );
      }

      folkPersonLinkId = personRow.id;
    } else {
      const [personRow] = await db
        .select()
        .from(schema.folkPeopleLink)
        .where(eq(schema.folkPeopleLink.id, body.folkPersonLinkId))
        .limit(1);

      if (!personRow) {
        return Response.json(
          { error: "Linked Folk person record not found" },
          { status: 404 },
        );
      }
      if (personRow.contactSuppressed) {
        return Response.json(
          {
            error: `${personRow.fullName} is marked Do Not Contact and cannot be carried forward.`,
          },
          { status: 409 },
        );
      }
      folkPersonLinkId = personRow.id;
      carriedForwardFromEventId = body.carriedForwardFromEventId ?? null;
    }

    const existingInvite = await db
      .select()
      .from(schema.breakfastInvitations)
      .where(
        and(
          eq(schema.breakfastInvitations.eventId, eventId),
          eq(schema.breakfastInvitations.folkPersonLinkId, folkPersonLinkId),
        ),
      )
      .limit(1);

    if (existingInvite[0]) {
      return Response.json(
        { error: "This contact is already on the event invitation list." },
        { status: 409 },
      );
    }

    let responseStatus = body.initialResponseStatus;
    let waitlistStatus: "none" | "waitlisted" = "none";

    if (responseStatus === "accepted") {
      const evalResult = evaluateInvitationAcceptance(capacity, null);
      responseStatus = evalResult.responseStatus;
      waitlistStatus = evalResult.waitlistStatus === "waitlisted" ? "waitlisted" : "none";
    }

    const carryForwardReason =
      body.carryForwardReason?.trim() || null;
    const carryForwardLocales =
      responseStatus === "interested_next_time"
        ? normalizeCarryForwardLocales(body.carryForwardLocales, event.locale)
        : body.carryForwardLocales
          ? normalizeCarryForwardLocales(body.carryForwardLocales)
          : null;

    const [created] = await db
      .insert(schema.breakfastInvitations)
      .values({
        eventId,
        folkPersonLinkId,
        responseStatus,
        attendanceOutcome: "pending",
        waitlistStatus,
        chaseStatus: "none",
        carriedForwardFromEventId,
        carryForwardReason,
        carryForwardLocales,
      })
      .returning();

    await db.insert(schema.breakfastInvitationHistory).values({
      invitationId: created.id,
      changedByUserId: founder.userId,
      previousResponseStatus: null,
      newResponseStatus: created.responseStatus,
      previousAttendanceOutcome: null,
      newAttendanceOutcome: created.attendanceOutcome,
      previousWaitlistStatus: null,
      newWaitlistStatus: created.waitlistStatus,
      note: carriedForwardFromEventId
        ? "Manually carried forward from previous same-locale breakfast"
        : "Added to breakfast invitation list",
    });

    const carrySummary =
      created.responseStatus === "interested_next_time"
        ? await syncCarryForwardForInvitation(db, {
            event,
            folkPersonLinkId,
            actorUserId: founder.userId,
            wasInterested: false,
            isNowInterested: true,
            previousLocales: null,
            nextLocales: carryForwardLocales,
            attendanceOutcome: created.attendanceOutcome,
            contactSuppressed: false,
            carryForwardReason,
          })
        : null;

    await recordAuditEvent({
      actorType: "human",
      actorUserId: founder.userId,
      action: "breakfast_invitee_added",
      entityType: "breakfast_invitation",
      entityId: created.id,
      newValue: {
        eventId,
        folkPersonLinkId,
        responseStatus,
        waitlistStatus,
        carryForward: carrySummary,
      },
      outcome: "succeeded",
    });

    return Response.json(
      {
        invitation: created,
        ...(carrySummary
          ? {
              carryForwardAction: carrySummary.action,
              carryForward: {
                carriedEvents: carrySummary.carriedEvents,
                queuedLocales: carrySummary.queuedLocales,
                removedEvents: carrySummary.removedEvents,
                removedQueuedLocales: carrySummary.removedQueuedLocales,
              },
            }
          : {}),
      },
      { status: 201 },
    );
  } catch (err) {
    return errorResponse(err);
  }
}

const bulkInviteeActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("mark_all_confirmed_attended"),
  }),
  z.object({
    action: z.literal("bulk_draft_invites"),
    senderUserId: z.string().uuid().optional(),
  }),
]);

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id: eventId } = await context.params;
    const body = bulkInviteeActionSchema.parse(await request.json());
    const db = getDb();

    if (body.action === "bulk_draft_invites") {
      const ws = await loadFullBreakfastWorkspace(db, eventId);
      const senderUserId =
        body.senderUserId ?? founder.userId ?? ws.founders[0]?.id;
      if (!senderUserId) {
        return Response.json(
          { error: "No sender founder account resolved" },
          { status: 400 },
        );
      }

      const candidates = selectBulkInviteDraftCandidates(ws.invitations);
      const provisionalCount = ws.invitations.filter(
        (i) => i.responseStatus === "provisional",
      ).length;

      let createdCount = 0;

      for (const inv of candidates) {
        const person = inv.person!;
        const email = person.email!.trim();

        const suppressed = await findSuppressedRecipient(db, {
          folkPersonLinkId: inv.folkPersonLinkId,
          recipientAddress: email,
        });
        if (suppressed) {
          continue;
        }

        const existingMsgs = await db
          .select({
            id: schema.messageApprovals.id,
            status: schema.messageApprovals.status,
            subject: schema.messageApprovals.subject,
            createdAt: schema.messageApprovals.createdAt,
          })
          .from(schema.messageApprovals)
          .where(
            and(
              eq(schema.messageApprovals.breakfastEventId, eventId),
              eq(schema.messageApprovals.folkPersonLinkId, inv.folkPersonLinkId),
              inArray(schema.messageApprovals.status, [
                "draft",
                "awaiting_approval",
                "approved",
                "sent",
              ]),
            ),
          );

        if (
          existingMsgs.some((m) =>
            isActiveOrSentPreEventInviteDraft(m, ws.event.eventDate),
          )
        ) {
          continue;
        }

        const draft = buildInviteDraftMessage({
          firstName: person.fullName.split(/\s+/)[0] || person.fullName,
          locale: ws.event.locale,
          eventTitle: ws.event.title,
          eventDate: ws.event.eventDate,
          venueName: ws.event.venueName,
          isWaitlistOffer: false,
        });
        const contentHash = computeMessageContentHash({
          senderUserId,
          recipientName: person.fullName,
          recipientAddress: email,
          channel: "email",
          subject: draft.subject,
          body: draft.body,
        });

        await db.insert(schema.messageApprovals).values({
          breakfastEventId: eventId,
          folkPersonLinkId: inv.folkPersonLinkId,
          senderUserId,
          recipientName: person.fullName,
          recipientAddress: email,
          channel: "email",
          subject: draft.subject,
          body: draft.body,
          contentHash,
          proposedByUserId: founder.userId,
          status: "awaiting_approval",
        });
        createdCount += 1;
      }

      const skippedCount = Math.max(0, provisionalCount - createdCount);

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "breakfast_bulk_invite_drafts_queued",
        entityType: "breakfast_event",
        entityId: eventId,
        newValue: {
          createdCount,
          skippedCount,
        },
        outcome: "succeeded",
      });

      return Response.json({
        ok: true,
        createdCount,
        skippedCount,
      });
    }

    const { invitations } = await loadBreakfastCapacityForEvent(db, eventId);
    const toMark = invitations.filter(
      (inv) => isConfirmedGuestSeat(inv) && inv.attendanceOutcome === "pending",
    );

    if (toMark.length === 0) {
      return Response.json({ ok: true, updatedCount: 0 });
    }

    const targetIds = toMark.map((inv) => inv.id);
    const now = new Date();

    await db
      .update(schema.breakfastInvitations)
      .set({
        attendanceOutcome: "attended",
        updatedAt: now,
      })
      .where(inArray(schema.breakfastInvitations.id, targetIds));

    await db.insert(schema.breakfastInvitationHistory).values(
      toMark.map((inv) => ({
        invitationId: inv.id,
        changedByUserId: founder.userId,
        previousResponseStatus: inv.responseStatus,
        newResponseStatus: inv.responseStatus,
        previousAttendanceOutcome: inv.attendanceOutcome,
        newAttendanceOutcome: "attended",
        previousWaitlistStatus: inv.waitlistStatus,
        newWaitlistStatus: inv.waitlistStatus,
        note: "Marked attended (bulk check-in)",
      })),
    );

    await recordAuditEvent({
      actorType: "human",
      actorUserId: founder.userId,
      action: "breakfast_bulk_attendance_marked",
      entityType: "breakfast_event",
      entityId: eventId,
      newValue: { updatedCount: toMark.length, invitationIds: targetIds },
      outcome: "succeeded",
    });

    return Response.json({ ok: true, updatedCount: toMark.length });
  } catch (err) {
    return errorResponse(err);
  }
}
