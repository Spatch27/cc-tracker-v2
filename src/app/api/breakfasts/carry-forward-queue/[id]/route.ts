import { and, eq, isNull } from "drizzle-orm";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import {
  formatLocaleLabel,
  removeLocaleFromCarryForward,
} from "@/lib/breakfasts/rules";
import { recordAuditEvent } from "@/lib/governance/audit";

export const dynamic = "force-dynamic";

export async function DELETE(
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

    const { id: queueId } = await context.params;
    const url = new URL(request.url);
    const keepStatus = url.searchParams.get("keepStatus") !== "false";
    const db = getDb();

    const [deleted] = await db
      .delete(schema.localeCarryForwardQueue)
      .where(
        and(
          eq(schema.localeCarryForwardQueue.id, queueId),
          isNull(schema.localeCarryForwardQueue.consumedByEventId),
        ),
      )
      .returning();

    if (!deleted) {
      return Response.json(
        { error: "Queued carry-forward item not found" },
        { status: 404 },
      );
    }

    let sourceInvitationUpdated: {
      invitationId: string;
      responseStatus: string;
      carryForwardLocales: string[] | null;
    } | null = null;

    const [[sourceEvent], [sourceInv]] = await Promise.all([
      db
        .select({ locale: schema.breakfastEvents.locale })
        .from(schema.breakfastEvents)
        .where(eq(schema.breakfastEvents.id, deleted.sourceEventId))
        .limit(1),
      db
        .select()
        .from(schema.breakfastInvitations)
        .where(
          and(
            eq(schema.breakfastInvitations.eventId, deleted.sourceEventId),
            eq(
              schema.breakfastInvitations.folkPersonLinkId,
              deleted.folkPersonLinkId,
            ),
          ),
        )
        .limit(1),
    ]);

    if (sourceInv) {
      const { nextLocales, isEmpty } = removeLocaleFromCarryForward(
        sourceInv.carryForwardLocales,
        deleted.locale,
        sourceEvent?.locale,
      );
      const nextResponseStatus =
        isEmpty && !keepStatus ? "no_response" : sourceInv.responseStatus;
      const nextCarryLocales = isEmpty && !keepStatus ? null : nextLocales;

      await db
        .update(schema.breakfastInvitations)
        .set({
          responseStatus: nextResponseStatus,
          carryForwardLocales: nextCarryLocales,
          updatedAt: new Date(),
        })
        .where(eq(schema.breakfastInvitations.id, sourceInv.id));

      await db.insert(schema.breakfastInvitationHistory).values({
        invitationId: sourceInv.id,
        changedByUserId: founder.userId,
        previousResponseStatus: sourceInv.responseStatus,
        newResponseStatus: nextResponseStatus,
        previousAttendanceOutcome: sourceInv.attendanceOutcome,
        newAttendanceOutcome: sourceInv.attendanceOutcome,
        previousWaitlistStatus: sourceInv.waitlistStatus,
        newWaitlistStatus: sourceInv.waitlistStatus,
        note: `Removed ${formatLocaleLabel(deleted.locale)} from carry-forward queue`,
      });

      sourceInvitationUpdated = {
        invitationId: sourceInv.id,
        responseStatus: nextResponseStatus,
        carryForwardLocales: nextCarryLocales,
      };
    }

    await recordAuditEvent({
      actorType: "human",
      actorUserId: founder.userId,
      action: "breakfast_carry_forward_queue_removed",
      entityType: "locale_carry_forward_queue",
      entityId: queueId,
      previousValue: {
        locale: deleted.locale,
        folkPersonLinkId: deleted.folkPersonLinkId,
        sourceEventId: deleted.sourceEventId,
      },
      newValue: {
        keepStatus,
        sourceInvitationUpdated,
      },
      outcome: "succeeded",
    });

    return Response.json({
      ok: true,
      deletedId: queueId,
      sourceInvitationUpdated,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
