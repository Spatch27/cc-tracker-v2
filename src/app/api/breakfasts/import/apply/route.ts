import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { normalizePersonName } from "@/lib/breakfasts/import-parser";
import {
  applyBreakfastInvitationUpdate,
  syncCarryForwardForInvitation,
} from "@/lib/breakfasts/mutations";
import { loadBreakfastCapacityForEvent } from "@/lib/breakfasts/queries";
import {
  evaluateInvitationAcceptance,
  normalizeCarryForwardLocales,
} from "@/lib/breakfasts/rules";
import { recordAuditEvent } from "@/lib/governance/audit";
import { canonicalStringify, sha256Hex } from "@/lib/governance/hashing";
import {
  createDrizzleProposalStore,
  ProposalGovernanceService,
} from "@/lib/governance/proposals";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const applySchema = z.object({
  updateExistingProvisional: z.boolean().default(false),
  imports: z
    .array(
      z.object({
        targetEventId: z.string().uuid(),
        items: z.array(
          z.object({
            folkPersonId: z.string().min(1),
            fullName: z.string().min(1),
            email: z.string().nullable().optional(),
            jobTitle: z.string().nullable().optional(),
            folkCompanyId: z.string().nullable().optional(),
            companyName: z.string().nullable().optional(),
            linkedinUrl: z.string().nullable().optional(),
            sheetNotes: z.string().nullable().optional(),
            responseStatus: z
              .enum([
                "provisional",
                "no_response",
                "accepted",
                "maybe",
                "interested_next_time",
                "declined",
              ])
              .default("provisional"),
            chaseStatus: z
              .enum([
                "none",
                "invited",
                "chased_1",
                "chased_2",
                "final_chase",
              ])
              .optional(),
            carryForwardReason: z.string().max(500).nullable().optional(),
          }),
        ),
      }),
    )
    .default([]),
  flagUnmatched: z
    .array(
      z.object({
        targetEventId: z.string().uuid(),
        locale: z.string().min(1),
        rawName: z.string().min(1),
        companyHint: z.string().nullable().optional(),
        roleHint: z.string().nullable().optional(),
        sheetNotes: z.string().nullable().optional(),
        responseStatus: z
          .enum([
            "provisional",
            "no_response",
            "accepted",
            "maybe",
            "interested_next_time",
            "declined",
          ])
          .default("provisional"),
        chaseStatus: z
          .enum([
            "none",
            "invited",
            "chased_1",
            "chased_2",
            "final_chase",
          ])
          .optional(),
      }),
    )
    .default([]),
});

export async function POST(request: Request) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const body = applySchema.parse(await request.json());
    const db = getDb();

    const targetEventIds = Array.from(
      new Set([
        ...body.imports.map((m) => m.targetEventId),
        ...body.flagUnmatched.map((u) => u.targetEventId),
      ]),
    );

    const eventsById = new Map<string, typeof schema.breakfastEvents.$inferSelect>();
    if (targetEventIds.length > 0) {
      const foundEvents = await db
        .select()
        .from(schema.breakfastEvents)
        .where(inArray(schema.breakfastEvents.id, targetEventIds));
      for (const ev of foundEvents) {
        eventsById.set(ev.id, ev);
      }
      const missingId = targetEventIds.find((id) => !eventsById.has(id));
      if (missingId) {
        return Response.json(
          { error: `Target breakfast event ${missingId} not found` },
          { status: 404 },
        );
      }
    }

    let importedCount = 0;
    let updatedExistingCount = 0;
    let skippedAlreadyOnEvent = 0;
    let skippedSuppressed = 0;
    const perEventCounts: Record<
      string,
      {
        imported: number;
        updatedExisting: number;
        skippedAlreadyOnEvent: number;
        skippedSuppressed: number;
      }
    > = {};

    for (const mapping of body.imports) {
      const targetEvent = eventsById.get(mapping.targetEventId)!;
      const eventStats = perEventCounts[mapping.targetEventId] ?? {
        imported: 0,
        updatedExisting: 0,
        skippedAlreadyOnEvent: 0,
        skippedSuppressed: 0,
      };
      perEventCounts[mapping.targetEventId] = eventStats;

      for (const item of mapping.items) {
        let folkCompanyLinkId: string | null = null;
        if (item.folkCompanyId && item.companyName) {
          const [companyRow] = await db
            .insert(schema.folkCompaniesLink)
            .values({
              folkCompanyId: item.folkCompanyId,
              name: item.companyName,
              lastSyncedAt: new Date(),
              syncStatus: "linked",
            })
            .onConflictDoUpdate({
              target: schema.folkCompaniesLink.folkCompanyId,
              set: {
                name: item.companyName,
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
            folkPersonId: item.folkPersonId,
            folkCompanyLinkId,
            fullName: item.fullName,
            email: item.email ?? null,
            jobTitle: item.jobTitle ?? null,
            linkedinUrl: item.linkedinUrl ?? null,
            lastSyncedAt: new Date(),
            syncStatus: "linked",
          })
          .onConflictDoUpdate({
            target: schema.folkPeopleLink.folkPersonId,
            set: {
              ...(folkCompanyLinkId ? { folkCompanyLinkId } : {}),
              fullName: item.fullName,
              email: item.email ?? null,
              jobTitle: item.jobTitle ?? null,
              linkedinUrl: item.linkedinUrl ?? null,
              lastSyncedAt: new Date(),
              updatedAt: new Date(),
            },
          })
          .returning();

        if (personRow.contactSuppressed) {
          skippedSuppressed += 1;
          eventStats.skippedSuppressed += 1;
          continue;
        }

        const trimmedNote = item.sheetNotes?.trim() || null;
        const desiredChase =
          item.chaseStatus ??
          (item.responseStatus !== "provisional" ? "invited" : "none");

        const [existingInvite] = await db
          .select()
          .from(schema.breakfastInvitations)
          .where(
            and(
              eq(schema.breakfastInvitations.eventId, mapping.targetEventId),
              eq(schema.breakfastInvitations.folkPersonLinkId, personRow.id),
            ),
          )
          .limit(1);

        if (existingInvite) {
          const canUpdateStatus =
            body.updateExistingProvisional &&
            existingInvite.responseStatus === "provisional" &&
            (item.responseStatus !== "provisional" ||
              (desiredChase !== "none" && existingInvite.chaseStatus === "none"));
          const canBackfillNote =
            body.updateExistingProvisional &&
            Boolean(trimmedNote) &&
            !(existingInvite.specialRequests?.trim());

          if (canUpdateStatus || canBackfillNote) {
            const needsCapacityOrCarryForward =
              canUpdateStatus &&
              (item.responseStatus === "accepted" ||
                item.responseStatus === "interested_next_time");

            if (needsCapacityOrCarryForward) {
              await applyBreakfastInvitationUpdate(db, {
                eventId: mapping.targetEventId,
                invitationId: existingInvite.id,
                actorUserId: founder.userId,
                actorType: "human",
                responseStatus: item.responseStatus,
                chaseStatus: desiredChase,
                ...(item.responseStatus === "interested_next_time"
                  ? {
                      carryForwardReason:
                        item.carryForwardReason?.trim() || trimmedNote,
                      carryForwardLocales: [targetEvent.locale],
                    }
                  : {}),
                ...(canBackfillNote ? { specialRequests: trimmedNote } : {}),
                note: trimmedNote
                  ? `Updated from Breakfast2 import — ${trimmedNote}`
                  : "Updated from Breakfast2 import",
              });
            } else {
              const nextResponse = canUpdateStatus
                ? item.responseStatus
                : existingInvite.responseStatus;
              const nextChase = canUpdateStatus
                ? desiredChase
                : existingInvite.chaseStatus;
              const nextSpecialRequests = canBackfillNote
                ? trimmedNote
                : existingInvite.specialRequests;

              await db
                .update(schema.breakfastInvitations)
                .set({
                  responseStatus: nextResponse,
                  chaseStatus: nextChase,
                  specialRequests: nextSpecialRequests,
                  updatedAt: new Date(),
                })
                .where(eq(schema.breakfastInvitations.id, existingInvite.id));

              await db.insert(schema.breakfastInvitationHistory).values({
                invitationId: existingInvite.id,
                changedByUserId: founder.userId,
                previousResponseStatus: existingInvite.responseStatus,
                newResponseStatus: nextResponse,
                previousAttendanceOutcome: existingInvite.attendanceOutcome,
                newAttendanceOutcome: existingInvite.attendanceOutcome,
                previousWaitlistStatus: existingInvite.waitlistStatus,
                newWaitlistStatus: existingInvite.waitlistStatus,
                note: trimmedNote
                  ? `Updated from Breakfast2 import — ${trimmedNote}`
                  : "Updated from Breakfast2 import",
              });
            }
            updatedExistingCount += 1;
            eventStats.updatedExisting += 1;
          } else {
            skippedAlreadyOnEvent += 1;
            eventStats.skippedAlreadyOnEvent += 1;
          }
          continue;
        }

        let initialResponse = item.responseStatus;
        let initialWaitlist: "none" | "waitlisted" = "none";

        if (initialResponse === "accepted") {
          const { capacity } = await loadBreakfastCapacityForEvent(
            db,
            mapping.targetEventId,
          );
          const evalRes = evaluateInvitationAcceptance(capacity, null);
          initialResponse = evalRes.responseStatus;
          initialWaitlist =
            evalRes.waitlistStatus === "waitlisted" ? "waitlisted" : "none";
        }

        const carryForwardReason =
          initialResponse === "interested_next_time"
            ? item.carryForwardReason?.trim() || trimmedNote
            : null;
        const carryForwardLocales =
          initialResponse === "interested_next_time"
            ? normalizeCarryForwardLocales(
                [targetEvent.locale],
                targetEvent.locale,
              )
            : null;

        const [insertedInvite] = await db
          .insert(schema.breakfastInvitations)
          .values({
            eventId: mapping.targetEventId,
            folkPersonLinkId: personRow.id,
            responseStatus: initialResponse,
            attendanceOutcome: "pending",
            waitlistStatus: initialWaitlist,
            chaseStatus: desiredChase,
            specialRequests: trimmedNote,
            carryForwardReason,
            carryForwardLocales,
          })
          .onConflictDoNothing()
          .returning();

        if (!insertedInvite) {
          skippedAlreadyOnEvent += 1;
          eventStats.skippedAlreadyOnEvent += 1;
          continue;
        }

        await db.insert(schema.breakfastInvitationHistory).values({
          invitationId: insertedInvite.id,
          changedByUserId: founder.userId,
          previousResponseStatus: null,
          newResponseStatus: insertedInvite.responseStatus,
          previousAttendanceOutcome: null,
          newAttendanceOutcome: insertedInvite.attendanceOutcome,
          previousWaitlistStatus: null,
          newWaitlistStatus: insertedInvite.waitlistStatus,
          note: trimmedNote
            ? `Imported from Breakfast2 spreadsheet — ${trimmedNote}`
            : "Imported from Breakfast2 spreadsheet",
        });

        if (insertedInvite.responseStatus === "interested_next_time") {
          await syncCarryForwardForInvitation(db, {
            event: targetEvent,
            folkPersonLinkId: personRow.id,
            actorUserId: founder.userId,
            wasInterested: false,
            isNowInterested: true,
            previousLocales: null,
            nextLocales: carryForwardLocales,
            attendanceOutcome: insertedInvite.attendanceOutcome,
            contactSuppressed: false,
            carryForwardReason,
          });
        }

        importedCount += 1;
        eventStats.imported += 1;
      }
    }

    let queuedForReviewCount = 0;
    if (body.flagUnmatched.length > 0) {
      const store = createDrizzleProposalStore();
      const proposalService = new ProposalGovernanceService(store);

      for (const unmatched of body.flagUnmatched) {
        const normalizedName = normalizePersonName(unmatched.rawName);
        const idempotencyKey = `breakfast2_missing:${unmatched.targetEventId}:${normalizedName}`;
        const existingProposal = await store.findByIdempotencyKey(idempotencyKey);
        if (existingProposal) continue;

        const shortHash = sha256Hex(
          canonicalStringify({
            targetEventId: unmatched.targetEventId,
            name: normalizedName,
          }),
        ).slice(0, 12);

        const descParts = [
          unmatched.companyHint ? `Company: ${unmatched.companyHint}` : null,
          unmatched.sheetNotes ? `Notes: ${unmatched.sheetNotes}` : null,
        ].filter(Boolean);

        await proposalService.createProposal({
          targetSystem: "folk",
          entityType: "person",
          entityId: `new:breakfast2:${shortHash}`,
          folkRecordId: null,
          proposedByUserId: founder.userId,
          summary: `Not in Folk (${unmatched.locale} breakfast): ${unmatched.rawName}${unmatched.companyHint ? ` — ${unmatched.companyHint}` : ""}`,
          proposedChangesJson: {
            _operation: "create_person",
            _targetBreakfastEventId: unmatched.targetEventId,
            ...(unmatched.responseStatus !== "provisional"
              ? { _initialResponseStatus: unmatched.responseStatus }
              : {}),
            ...(unmatched.chaseStatus && unmatched.chaseStatus !== "none"
              ? { _initialChaseStatus: unmatched.chaseStatus }
              : unmatched.responseStatus !== "provisional"
                ? { _initialChaseStatus: "invited" }
                : {}),
            ...(unmatched.sheetNotes?.trim()
              ? { _initialNotes: unmatched.sheetNotes.trim() }
              : {}),
            fullName: unmatched.rawName.trim(),
            ...(unmatched.roleHint?.trim()
              ? { jobTitle: unmatched.roleHint.trim() }
              : {}),
            ...(descParts.length > 0
              ? { description: descParts.join(" | ") }
              : {}),
          },
          baseSnapshotJson: {},
          sourceNote: "Breakfast2 Excel import — contact not found in Folk CRM",
          factType: "verified",
          evidenceDate: new Date(),
          idempotencyKey,
        });

        queuedForReviewCount += 1;
      }
    }

    // Touch updatedAt on target events when invites were inserted or updated
    for (const [eventId, stats] of Object.entries(perEventCounts)) {
      if (stats.imported > 0 || stats.updatedExisting > 0) {
        await db
          .update(schema.breakfastEvents)
          .set({ updatedAt: new Date() })
          .where(eq(schema.breakfastEvents.id, eventId));
      }
    }

    await recordAuditEvent({
      actorType: "human",
      actorUserId: founder.userId,
      action: "breakfast_import_applied",
      entityType: "breakfast_event",
      entityId: targetEventIds[0] ?? null,
      newValue: {
        importedCount,
        updatedExistingCount,
        skippedAlreadyOnEvent,
        skippedSuppressed,
        queuedForReviewCount,
        perEventCounts,
      },
      outcome: "succeeded",
    });

    return Response.json({
      importedCount,
      updatedExistingCount,
      skippedAlreadyOnEvent,
      skippedSuppressed,
      queuedForReviewCount,
      perEventCounts,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
