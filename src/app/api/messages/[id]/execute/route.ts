import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { authenticateFounderOrAgent, errorResponse } from "@/lib/api-auth";
import { deriveInvitationPatchForSentMessage } from "@/lib/breakfasts/rules";
import { recordAuditEvent } from "@/lib/governance/audit";
import {
  createDrizzleMessageStore,
  MessageGovernanceService,
} from "@/lib/governance/messages";
import {
  ApprovalRequiredError,
  ForbiddenGovernanceActionError,
} from "@/lib/governance/proposals";

export const dynamic = "force-dynamic";

const executeSchema = z.union([
  z.object({
    mode: z.literal("founder_mark_sent"),
    executionNote: z.string().nullable().optional(),
    logActivity: z.boolean().default(true),
  }),
  z.object({
    mode: z.literal("agent_token").optional(),
    approvalToken: z.string().min(1),
    executionIdempotencyKey: z.string().min(1),
    outcome: z.enum(["sent", "failed", "outcome_unknown"]),
    executionNote: z.string().nullable().optional(),
    logActivity: z.boolean().default(true),
  }),
]);

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await authenticateFounderOrAgent(request, "report:execution");
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id } = await context.params;
    const body = executeSchema.parse(await request.json());
    const store = createDrizzleMessageStore();
    const service = new MessageGovernanceService(store);

    let linkedActivityId: string | null = null;
    let result: {
      message: Awaited<ReturnType<MessageGovernanceService["markSentByFounder"]>>;
      replayed: boolean;
    };

    if (body.mode === "founder_mark_sent") {
      if (actor.kind !== "human") {
        throw new ForbiddenGovernanceActionError(
          "External agents must use approvalToken and executionIdempotencyKey",
        );
      }
      const msg = await service.markSentByFounder({
        messageId: id,
        founderUserId: actor.founder.userId ?? "",
        actorType: "human",
        executionNote: body.executionNote ?? null,
      });
      result = { message: msg, replayed: false };
    } else {
      result = await service.recordExecutionOutcome({
        messageId: id,
        approvalToken: body.approvalToken,
        executionIdempotencyKey: body.executionIdempotencyKey,
        outcome: body.outcome,
        executionNote: body.executionNote ?? null,
      });
    }

    const finalOutcome =
      body.mode === "founder_mark_sent" ? "sent" : body.outcome;
    const idempKey =
      result.message.executionIdempotencyKey ??
      `founder_sent_${result.message.id}`;

    if (!result.replayed && finalOutcome === "sent" && body.logActivity) {
      const db = getDb();
      const [activity] = await db
        .insert(schema.outreachActivities)
        .values({
          goldAccountId: result.message.goldAccountId,
          breakfastEventId: result.message.breakfastEventId,
          folkPersonLinkId: result.message.folkPersonLinkId,
          channel: result.message.channel,
          direction: "outbound",
          ownerUserId: result.message.senderUserId,
          actorAgentId: actor.kind === "agent" ? actor.agent.id : null,
          subject: result.message.subject,
          bodyPreview: result.message.body.slice(0, 500),
          sourceSystem: actor.kind === "agent" ? "agent" : "tracker_manual",
          idempotencyKey: `msg_exec:${idempKey}`,
          executionStatus: "sent",
          visibilityRestricted: false,
          occurredAt: result.message.executedAt ?? new Date(),
        })
        .onConflictDoNothing({ target: schema.outreachActivities.idempotencyKey })
        .returning({ id: schema.outreachActivities.id });

      if (activity) {
        linkedActivityId = activity.id;
        await store.update(result.message.id, { linkedActivityId });
        result.message.linkedActivityId = linkedActivityId;
      }
    }

    let invitationUpdated: {
      invitationId: string;
      responseStatus: string;
      chaseStatus: string;
    } | null = null;

    if (
      !result.replayed &&
      finalOutcome === "sent" &&
      result.message.breakfastEventId &&
      result.message.folkPersonLinkId
    ) {
      const db = getDb();
      const [[ev], [inv]] = await Promise.all([
        db
          .select({ eventDate: schema.breakfastEvents.eventDate })
          .from(schema.breakfastEvents)
          .where(eq(schema.breakfastEvents.id, result.message.breakfastEventId))
          .limit(1),
        db
          .select()
          .from(schema.breakfastInvitations)
          .where(
            and(
              eq(
                schema.breakfastInvitations.eventId,
                result.message.breakfastEventId,
              ),
              eq(
                schema.breakfastInvitations.folkPersonLinkId,
                result.message.folkPersonLinkId,
              ),
            ),
          )
          .limit(1),
      ]);

      if (ev && inv) {
        const invPatch = deriveInvitationPatchForSentMessage({
          messageSubject: result.message.subject,
          messageCreatedAt: result.message.createdAt,
          eventDate: ev.eventDate,
          currentResponseStatus: inv.responseStatus,
          currentChaseStatus: inv.chaseStatus,
        });

        if (invPatch) {
          await db
            .update(schema.breakfastInvitations)
            .set({
              responseStatus: invPatch.responseStatus,
              chaseStatus: invPatch.chaseStatus,
              updatedAt: new Date(),
            })
            .where(eq(schema.breakfastInvitations.id, inv.id));

          await db.insert(schema.breakfastInvitationHistory).values({
            invitationId: inv.id,
            changedByUserId:
              actor.kind === "human" ? actor.founder.userId : null,
            previousResponseStatus: inv.responseStatus,
            newResponseStatus: invPatch.responseStatus,
            previousAttendanceOutcome: inv.attendanceOutcome,
            newAttendanceOutcome: inv.attendanceOutcome,
            previousWaitlistStatus: inv.waitlistStatus,
            newWaitlistStatus: inv.waitlistStatus,
            note: "Invite marked as sent in Message Approvals",
          });

          invitationUpdated = {
            invitationId: inv.id,
            responseStatus: invPatch.responseStatus,
            chaseStatus: invPatch.chaseStatus,
          };
        }
      }
    }

    await recordAuditEvent({
      actorType: actor.kind,
      actorUserId: actor.kind === "human" ? actor.founder.userId : null,
      actorAgentId: actor.kind === "agent" ? actor.agent.id : null,
      action: "message_execution_reported",
      entityType: "message_approval",
      entityId: result.message.id,
      newValue: {
        outcome: finalOutcome,
        replayed: result.replayed,
        linkedActivityId,
        invitationUpdated,
      },
      outcome: finalOutcome === "failed" ? "failed" : "succeeded",
    });

    const { approvalTokenHash: _omitted, ...safeMessage } = result.message;
    void _omitted;

    return Response.json({
      message: safeMessage,
      replayed: result.replayed,
      linkedActivityId,
      invitationUpdated,
    });
  } catch (err) {
    if (err instanceof ApprovalRequiredError) {
      return Response.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof ForbiddenGovernanceActionError) {
      return Response.json({ error: err.message }, { status: 403 });
    }
    return errorResponse(err);
  }
}
