import { pendingMessage, pauseMessage } from "@/lib/breakfasts/replies";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { authenticateFounderOrAgent, errorResponse } from "@/lib/api-auth";
import { advanceBreakfastInvitationForSentMessage } from "@/lib/breakfasts/mutations";
import {
  findBouncedEmailBlock,
  findSuppressedRecipient,
  formatBouncedEmailError,
  formatDoNotContactError,
} from "@/lib/governance/do-not-contact";
import { ensureActivityParticipant } from "@/lib/gold-lists/sync-interactions";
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

    const existing = await store.getById(id);
    const requestedOutcome =
      body.mode === "founder_mark_sent" ? "sent" : body.outcome;
    if (existing && requestedOutcome === "sent") {
      const suppressed = await findSuppressedRecipient(getDb(), {
        folkPersonLinkId: existing.folkPersonLinkId,
        recipientAddress: existing.recipientAddress,
      });
      if (suppressed) {
        return Response.json(
          { error: formatDoNotContactError(suppressed.fullName, "send") },
          { status: 409 },
        );
      }
      if(await pendingMessage(getDb(),existing)) return Response.json({error:pauseMessage},{status:409});
      const bounced = await findBouncedEmailBlock(getDb(), {
        folkPersonLinkId: existing.folkPersonLinkId,
        recipientAddress: existing.recipientAddress,
        channel: existing.channel,
      });
      if (bounced) {
        return Response.json(
          { error: formatBouncedEmailError(bounced.fullName, bounced.bouncedEmail) },
          { status: 409 },
        );
      }
    }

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
        if (result.message.folkPersonLinkId) {
          await ensureActivityParticipant(
            db,
            activity.id,
            result.message.folkPersonLinkId,
          );
        }
        await store.update(result.message.id, { linkedActivityId });
        result.message.linkedActivityId = linkedActivityId;
      }
    }

    const invitationUpdated =
      !result.replayed && finalOutcome === "sent"
        ? await advanceBreakfastInvitationForSentMessage(getDb(), {
            breakfastEventId: result.message.breakfastEventId,
            folkPersonLinkId: result.message.folkPersonLinkId,
            subject: result.message.subject,
            createdAt: result.message.createdAt,
            actorUserId: actor.kind === "human" ? actor.founder.userId : null,
            note: "Invite marked as sent in Message Approvals",
          })
        : null;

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
