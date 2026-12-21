import { z } from "zod";
import { getDb } from "@/db";
import { AuthError, requireFounderSession } from "@/lib/auth";
import { errorResponse } from "@/lib/api-auth";
import { loadBreakfastCapacityForEvent } from "@/lib/breakfasts/queries";
import { pendingReplies, dismissedAction } from "@/lib/breakfasts/replies";
import { applyBreakfastInvitationUpdate } from "@/lib/breakfasts/mutations";
import { BreakfastRuleError } from "@/lib/breakfasts/rules";
import { recordAuditEvent } from "@/lib/governance/audit";
const choice = z
  .object({
    version: z.string().length(64),
    decision: z.enum([
      "accepted",
      "declined",
      "maybe",
      "interested_next_time",
      "dismiss",
    ]),
  })
  .strict();
export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string; invitationId: string }> },
) {
  try {
    const actor = await requireFounderSession();
    if (!actor.userId)
      return Response.json({ error: "Founder required" }, { status: 403 });
    const parsed = choice.safeParse(await request.json());
    if (!parsed.success)
      return Response.json({ error: "Select a response." }, { status: 400 });
    const { id: eventId, invitationId } = await ctx.params;
    const db = getDb();
    const { event, invitations } = await loadBreakfastCapacityForEvent(
      db,
      eventId,
    );
    const inv = invitations.find((i) => i.id === invitationId);
    const reply =
      inv && (await pendingReplies(db, [inv], [event])).get(invitationId);
    if (!inv || !reply || reply.version !== parsed.data.version)
      throw new BreakfastRuleError(
        "This reply or invitation has changed. Refresh and review it again.",
      );
    const { decision } = parsed.data;
    if (decision === "dismiss") {
      await recordAuditEvent({
        actorType: "human",
        actorUserId: actor.userId,
        action: dismissedAction,
        entityType: "breakfast_reply",
        entityId: invitationId + ":" + reply.activityId,
        evidenceDate: new Date(reply.received),
        outcome: "succeeded",
      });
      return Response.json({ dismissed: true });
    }
    const result = await applyBreakfastInvitationUpdate(db, {
      eventId,
      invitationId,
      responseStatus: decision,
      expectedUpdatedAt: inv.updatedAt,
      actorType: "human",
      actorUserId: actor.userId,
      note:
        "Founder reviewed email received " +
        reply.received +
        " (" +
        reply.activityId +
        "). Recorded " +
        decision +
        ".",
    });
    return Response.json({
      response: result.invitation.responseStatus,
      waitlisted: result.wasAutoWaitlisted,
    });
  } catch (e) {
    if (e instanceof AuthError) return errorResponse(e);
    if (e instanceof BreakfastRuleError)
      return Response.json({ error: e.message }, { status: e.status });
    return Response.json(
      { error: "Could not verify the reply. Refresh before retrying." },
      { status: 500 },
    );
  }
}
