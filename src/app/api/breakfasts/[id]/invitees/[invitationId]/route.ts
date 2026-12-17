import { and, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import {
  applyBreakfastInvitationUpdate,
  cleanupProvisionalCarryForwardsForSource,
} from "@/lib/breakfasts/mutations";
import { loadBreakfastCapacityForEvent } from "@/lib/breakfasts/queries";
import { BreakfastRuleError } from "@/lib/breakfasts/rules";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import { recordAuditEvent } from "@/lib/governance/audit";

export const dynamic = "force-dynamic";

const relinkFolkPersonSchema = z.object({
  folkPersonId: z.string().min(1),
  fullName: z.string().min(1),
  email: z.string().nullable().optional(),
  jobTitle: z.string().nullable().optional(),
  folkCompanyId: z.string().nullable().optional(),
  companyName: z.string().nullable().optional(),
  linkedinUrl: z.string().nullable().optional(),
});

const patchInviteeSchema = z.object({
  responseStatus: z
    .enum([
      "provisional",
      "no_response",
      "accepted",
      "maybe",
      "interested_next_time",
      "declined",
    ])
    .optional(),
  attendanceOutcome: z
    .enum(["pending", "attended", "cancelled_in_advance", "no_show"])
    .optional(),
  waitlistAction: z
    .enum(["offer_place", "confirm_replacement", "remove_from_waitlist"])
    .optional(),
  chaseStatus: z.string().max(80).optional(),
  inviteChannel: z
    .enum(["email", "linkedin", "phone", "in_person", "other"])
    .nullable()
    .optional(),
  emailBounced: z.boolean().optional(),
  recordBouncedAttempt: z.boolean().optional(),
  invitedAt: z.string().nullable().optional(),
  lastChasedAt: z.string().nullable().optional(),
  dietaryNotes: z.string().max(1000).nullable().optional(),
  specialRequests: z.string().max(1000).nullable().optional(),
  earlyDepartureNote: z.string().max(500).nullable().optional(),
  carryForwardReason: z.string().max(500).nullable().optional(),
  carryForwardLocales: z.array(z.string().min(1).max(80)).max(12).nullable().optional(),
  contactSuppressed: z.boolean().optional(),
  suppressionReason: z.string().max(300).nullable().optional(),
  note: z.string().max(500).optional(),
  syncFromFolk: z.boolean().optional(),
  relinkFolkPerson: relinkFolkPersonSchema.optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; invitationId: string }> },
) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id: eventId, invitationId } = await context.params;
    const body = patchInviteeSchema.parse(await request.json());
    const db = getDb();

    if (body.syncFromFolk || body.relinkFolkPerson) {
      const { invitations } = await loadBreakfastCapacityForEvent(
        db,
        eventId,
      );
      const existing = invitations.find((i) => i.id === invitationId);
      if (!existing) {
        return Response.json(
          { error: "Invitation not found for this event" },
          { status: 404 },
        );
      }

      const [person] = await db
        .select()
        .from(schema.folkPeopleLink)
        .where(eq(schema.folkPeopleLink.id, existing.folkPersonLinkId))
        .limit(1);

      if (!person) {
        return Response.json(
          { error: "Linked person not found" },
          { status: 404 },
        );
      }

      if (body.syncFromFolk) {
        const folkClient = createFolkClientFromEnv();
        if (!folkClient) {
          return Response.json(
            { error: "FOLK_API_KEY is not configured" },
            { status: 503 },
          );
        }

        const live = await folkClient.getPerson(person.folkPersonId);
        const liveFullName =
          live.fullName?.trim() ||
          [live.firstName, live.lastName].filter(Boolean).join(" ").trim() ||
          person.fullName;
        const liveEmail = live.emails?.[0]?.trim() || null;
        const liveJobTitle = live.jobTitle?.trim() || null;
        const liveLinkedin =
          live.urls?.find((u) => u.toLowerCase().includes("linkedin.com")) ??
          null;
        const liveCompany = live.companies?.[0];

        let folkCompanyLinkId = person.folkCompanyLinkId;
        if (liveCompany?.id && liveCompany?.name) {
          const [companyRow] = await db
            .insert(schema.folkCompaniesLink)
            .values({
              folkCompanyId: liveCompany.id,
              name: liveCompany.name,
              lastSyncedAt: new Date(),
              syncStatus: "linked",
            })
            .onConflictDoUpdate({
              target: schema.folkCompaniesLink.folkCompanyId,
              set: {
                name: liveCompany.name,
                lastSyncedAt: new Date(),
                updatedAt: new Date(),
              },
            })
            .returning({ id: schema.folkCompaniesLink.id });
          folkCompanyLinkId = companyRow?.id ?? folkCompanyLinkId;
        }

        await db
          .update(schema.folkPeopleLink)
          .set({
            fullName: liveFullName,
            email: liveEmail,
            jobTitle: liveJobTitle,
            linkedinUrl: liveLinkedin,
            folkCompanyLinkId,
            lastSyncedAt: new Date(),
            syncStatus: "linked",
            updatedAt: new Date(),
          })
          .where(eq(schema.folkPeopleLink.id, person.id));

        await recordAuditEvent({
          actorType: "human",
          actorUserId: founder.userId,
          action: "breakfast_invitee_synced_from_folk",
          entityType: "folk_person_link",
          entityId: person.id,
          newValue: {
            folkPersonId: person.folkPersonId,
            fullName: liveFullName,
            email: liveEmail,
            jobTitle: liveJobTitle,
          },
          outcome: "succeeded",
        });

        return Response.json({
          invitation: existing,
          syncedFromFolk: true,
        });
      }

      const picked = body.relinkFolkPerson!;
      let folkCompanyLinkId: string | null = null;
      if (picked.folkCompanyId && picked.companyName) {
        const [companyRow] = await db
          .insert(schema.folkCompaniesLink)
          .values({
            folkCompanyId: picked.folkCompanyId,
            name: picked.companyName,
            lastSyncedAt: new Date(),
            syncStatus: "linked",
          })
          .onConflictDoUpdate({
            target: schema.folkCompaniesLink.folkCompanyId,
            set: {
              name: picked.companyName,
              lastSyncedAt: new Date(),
              updatedAt: new Date(),
            },
          })
          .returning({ id: schema.folkCompaniesLink.id });
        folkCompanyLinkId = companyRow?.id ?? null;
      }

      const [newPerson] = await db
        .insert(schema.folkPeopleLink)
        .values({
          folkPersonId: picked.folkPersonId,
          folkCompanyLinkId,
          fullName: picked.fullName,
          email: picked.email ?? null,
          jobTitle: picked.jobTitle ?? null,
          linkedinUrl: picked.linkedinUrl ?? null,
          lastSyncedAt: new Date(),
          syncStatus: "linked",
        })
        .onConflictDoUpdate({
          target: schema.folkPeopleLink.folkPersonId,
          set: {
            ...(folkCompanyLinkId ? { folkCompanyLinkId } : {}),
            fullName: picked.fullName,
            email: picked.email ?? null,
            jobTitle: picked.jobTitle ?? null,
            linkedinUrl: picked.linkedinUrl ?? null,
            lastSyncedAt: new Date(),
            updatedAt: new Date(),
          },
        })
        .returning();

      if (newPerson.contactSuppressed) {
        return Response.json(
          {
            error: `${newPerson.fullName} is marked Do Not Contact and cannot be linked to this invite list.`,
          },
          { status: 409 },
        );
      }

      const duplicate = invitations.find(
        (i) => i.id !== invitationId && i.folkPersonLinkId === newPerson.id,
      );
      if (duplicate) {
        return Response.json(
          {
            error: `${newPerson.fullName} is already on this breakfast list. Remove the duplicate stub row or keep the existing entry.`,
          },
          { status: 409 },
        );
      }

      const [relinked] = await db
        .update(schema.breakfastInvitations)
        .set({
          folkPersonLinkId: newPerson.id,
          updatedAt: new Date(),
        })
        .where(eq(schema.breakfastInvitations.id, invitationId))
        .returning();

      if (newPerson.id !== person.id) {
        const carriedCopies = await db
          .select({
            id: schema.breakfastInvitations.id,
            eventId: schema.breakfastInvitations.eventId,
            responseStatus: schema.breakfastInvitations.responseStatus,
          })
          .from(schema.breakfastInvitations)
          .where(
            and(
              eq(schema.breakfastInvitations.carriedForwardFromEventId, eventId),
              eq(schema.breakfastInvitations.folkPersonLinkId, person.id),
              ne(schema.breakfastInvitations.eventId, eventId),
            ),
          );

        for (const ci of carriedCopies) {
          const [alreadyOnTarget] = await db
            .select({ id: schema.breakfastInvitations.id })
            .from(schema.breakfastInvitations)
            .where(
              and(
                eq(schema.breakfastInvitations.eventId, ci.eventId),
                eq(schema.breakfastInvitations.folkPersonLinkId, newPerson.id),
              ),
            )
            .limit(1);

          if (alreadyOnTarget) {
            if (ci.responseStatus === "provisional") {
              await db
                .delete(schema.breakfastInvitations)
                .where(eq(schema.breakfastInvitations.id, ci.id));
            }
          } else {
            await db
              .update(schema.breakfastInvitations)
              .set({
                folkPersonLinkId: newPerson.id,
                updatedAt: new Date(),
              })
              .where(eq(schema.breakfastInvitations.id, ci.id));
          }
        }

        const oldQueueRows = await db
          .select({
            id: schema.localeCarryForwardQueue.id,
            locale: schema.localeCarryForwardQueue.locale,
          })
          .from(schema.localeCarryForwardQueue)
          .where(
            and(
              eq(schema.localeCarryForwardQueue.sourceEventId, eventId),
              eq(schema.localeCarryForwardQueue.folkPersonLinkId, person.id),
              isNull(schema.localeCarryForwardQueue.consumedByEventId),
            ),
          );

        for (const qr of oldQueueRows) {
          const [existingNewQueue] = await db
            .select({ id: schema.localeCarryForwardQueue.id })
            .from(schema.localeCarryForwardQueue)
            .where(
              and(
                eq(schema.localeCarryForwardQueue.locale, qr.locale),
                eq(schema.localeCarryForwardQueue.folkPersonLinkId, newPerson.id),
                eq(schema.localeCarryForwardQueue.sourceEventId, eventId),
              ),
            )
            .limit(1);

          if (existingNewQueue) {
            await db
              .delete(schema.localeCarryForwardQueue)
              .where(eq(schema.localeCarryForwardQueue.id, qr.id));
          } else {
            await db
              .update(schema.localeCarryForwardQueue)
              .set({ folkPersonLinkId: newPerson.id })
              .where(eq(schema.localeCarryForwardQueue.id, qr.id));
          }
        }
      }

      await db.insert(schema.breakfastInvitationHistory).values({
        invitationId,
        changedByUserId: founder.userId,
        previousResponseStatus: existing.responseStatus,
        newResponseStatus: existing.responseStatus,
        previousAttendanceOutcome: existing.attendanceOutcome,
        newAttendanceOutcome: existing.attendanceOutcome,
        previousWaitlistStatus: existing.waitlistStatus,
        newWaitlistStatus: existing.waitlistStatus,
        note: `Changed linked Folk record from ${person.fullName} to ${newPerson.fullName} (${picked.folkPersonId})`,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "breakfast_invitee_relinked_folk",
        entityType: "breakfast_invitation",
        entityId: invitationId,
        previousValue: {
          folkPersonLinkId: person.id,
          folkPersonId: person.folkPersonId,
        },
        newValue: {
          folkPersonLinkId: newPerson.id,
          folkPersonId: picked.folkPersonId,
        },
        outcome: "succeeded",
      });

      return Response.json({
        invitation: relinked,
        relinkedFolk: true,
      });
    }

    const result = await applyBreakfastInvitationUpdate(db, {
      eventId,
      invitationId,
      actorUserId: founder.userId,
      actorType: "human",
      responseStatus: body.responseStatus,
      attendanceOutcome: body.attendanceOutcome,
      waitlistAction: body.waitlistAction,
      chaseStatus: body.chaseStatus,
      inviteChannel: body.inviteChannel,
      emailBounced: body.emailBounced,
      recordBouncedAttempt: body.recordBouncedAttempt,
      invitedAt: body.invitedAt,
      lastChasedAt: body.lastChasedAt,
      dietaryNotes: body.dietaryNotes,
      specialRequests: body.specialRequests,
      earlyDepartureNote: body.earlyDepartureNote,
      carryForwardReason: body.carryForwardReason,
      carryForwardLocales: body.carryForwardLocales,
      contactSuppressed: body.contactSuppressed,
      suppressionReason: body.suppressionReason,
      note: body.note,
    });

    return Response.json(result);
  } catch (err) {
    if (err instanceof BreakfastRuleError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    return errorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; invitationId: string }> },
) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id: eventId, invitationId } = await context.params;
    const db = getDb();

    const [existing] = await db
      .select()
      .from(schema.breakfastInvitations)
      .where(
        and(
          eq(schema.breakfastInvitations.id, invitationId),
          eq(schema.breakfastInvitations.eventId, eventId),
        ),
      )
      .limit(1);

    if (!existing) {
      return Response.json(
        { error: "Invitation not found for this event" },
        { status: 404 },
      );
    }

    const cleanedCarryForward = await cleanupProvisionalCarryForwardsForSource(
      db,
      {
        sourceEventId: eventId,
        folkPersonLinkId: existing.folkPersonLinkId,
      },
    );

    await db
      .delete(schema.breakfastInvitations)
      .where(
        and(
          eq(schema.breakfastInvitations.id, invitationId),
          eq(schema.breakfastInvitations.eventId, eventId),
        ),
      );

    await recordAuditEvent({
      actorType: "human",
      actorUserId: founder.userId,
      action: "breakfast_invitee_removed",
      entityType: "breakfast_invitation",
      entityId: invitationId,
      previousValue: {
        eventId,
        folkPersonLinkId: existing.folkPersonLinkId,
        responseStatus: existing.responseStatus,
        attendanceOutcome: existing.attendanceOutcome,
        waitlistStatus: existing.waitlistStatus,
      },
      newValue: {
        removedCarryForwardEvents: cleanedCarryForward.removedEvents,
        removedQueuedLocales: cleanedCarryForward.removedQueuedLocales,
      },
      outcome: "succeeded",
    });

    return Response.json({
      ok: true,
      deletedId: invitationId,
      carryForward: cleanedCarryForward,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
