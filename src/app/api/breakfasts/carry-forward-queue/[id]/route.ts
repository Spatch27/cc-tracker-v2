import { and, eq, isNull } from "drizzle-orm";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { recordAuditEvent } from "@/lib/governance/audit";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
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
      outcome: "succeeded",
    });

    return Response.json({ ok: true, deletedId: queueId });
  } catch (err) {
    return errorResponse(err);
  }
}
