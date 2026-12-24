import { z } from "zod";
import { eq } from "drizzle-orm";
import { type AppDatabase, schema } from "@/db";
import type { AgentIdentityRecord } from "@/lib/agent-auth";
import { parseAllowedEmails } from "@/lib/auth";
import {
  applyBreakfastInvitationUpdate,
  type ApplyInvitationUpdateInput,
} from "@/lib/breakfasts/mutations";
import { withReplyTransaction } from "@/lib/breakfasts/reply-transaction";
import {
  pauseMessage,
  pendingReplies,
  replyAnswers,
} from "@/lib/breakfasts/replies";
import { loadBreakfastCapacityForEvent } from "@/lib/breakfasts/queries";
import { buildAuditEvent } from "@/lib/governance/audit";

const requiredText = z.string().trim().min(1);
export const approvalSchema = z
  .object({
    approvedBy: requiredText.max(200),
    instruction: requiredText.max(1000),
    version: z.string().regex(/^[a-f0-9]{64}$/),
    sourceNote: requiredText.max(500),
    evidenceDate: z
      .union([z.string().date(), z.string().datetime({ offset: true })])
      .refine(
        (value) => Date.parse(value) <= Date.now(),
        "Evidence cannot be in the future",
      ),
    gmailMessageId: requiredText.max(256).optional(),
    gmailThreadId: requiredText.max(256).optional(),
  })
  .strict();

export const approvalProperty = {
  type: "object",
  description:
    "Only on a founder’s explicit instruction for this person, event and outcome. Never infer approval from a guest reply.",
  required: [
    "approvedBy",
    "instruction",
    "version",
    "sourceNote",
    "evidenceDate",
  ],
  additionalProperties: false,
  properties: {
    approvedBy: {
      type: "string",
      description: "Authorising founder’s full name or email.",
    },
    instruction: {
      type: "string",
      description: "Exact founder instruction for this decision.",
    },
    version: {
      type: "string",
      description: "Current replyReview.version from list_breakfast_invitees.",
    },
    sourceNote: {
      type: "string",
      description: "Brief evidence for this decision.",
    },
    evidenceDate: {
      type: "string",
      description: "Reply date (YYYY-MM-DD) or ISO timestamp.",
    },
    gmailMessageId: { type: "string" },
    gmailThreadId: { type: "string" },
  },
};
export const reviewArgs = z
  .object({
    eventId: z.string().uuid(),
    invitationId: z.string().uuid(),
    decision: z.enum([...replyAnswers, "manual_review"]),
    approval: approvalSchema,
    carryForwardReason: z.string().max(500).optional(),
    carryForwardLocales: z.array(requiredText.max(80)).max(12).optional(),
  })
  .strict();

async function verifyInstruction(
  db: AppDatabase,
  agent: AgentIdentityRecord,
  approval: z.infer<typeof approvalSchema>,
) {
  // A personal token belongs to its founder. Legacy workspace tokens must
  // have an identifiable creator. Never trust a supplied name on its own.
  const [identity] = await db
    .select({
      founder: schema.agentIdentities.founderUserId,
      creator: schema.agentIdentities.createdByUserId,
      revoked: schema.agentIdentities.revokedAt,
    })
    .from(schema.agentIdentities)
    .where(eq(schema.agentIdentities.id, agent.id));
  const id = identity?.founder ?? identity?.creator;
  if (
    !id ||
    identity.revoked ||
    (agent.founderUserId && id !== agent.founderUserId)
  )
    throw new Error(
      "Use a founder-linked connection or propose the decision in /reviews.",
    );
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, id));
  const email = user?.email.toLowerCase();
  if (
    !user?.isActive ||
    !parseAllowedEmails(process.env.ALLOWED_FOUNDER_EMAILS).includes(email) ||
    ![email, user.name?.trim().toLowerCase()].includes(
      approval.approvedBy.toLowerCase(),
    )
  )
    throw new Error(
      "Approval must match the active founder for this connection. Use /reviews if unsure.",
    );
  return { ...approval, founderId: id };
}

export async function applyAgentUpdate(
  db: AppDatabase,
  agent: AgentIdentityRecord,
  input: ApplyInvitationUpdateInput,
  approval?: z.infer<typeof approvalSchema>,
) {
  if (!approval) return applyBreakfastInvitationUpdate(db, input);
  if (!replyAnswers.some((answer) => answer === input.responseStatus))
    throw new Error(pauseMessage);
  return withReplyTransaction(db, input.eventId, async (tx) => {
    const replyApproval = await verifyInstruction(tx, agent, approval);
    return applyBreakfastInvitationUpdate(tx, {
      ...input,
      replyApproval,
      note:
        agent.name +
        " recorded " +
        input.responseStatus +
        ". " +
        approval.sourceNote,
    });
  });
}

export async function reviewBreakfastReply(
  db: AppDatabase,
  agent: AgentIdentityRecord,
  args: unknown,
) {
  const parsed = reviewArgs.safeParse(args);
  if (!parsed.success)
    throw new Error(
      pauseMessage +
        " " +
        parsed.error.issues
          .map((i) => i.path.join(".") + " " + i.message)
          .join(", "),
    );
  const { decision, approval, eventId, invitationId, ...carry } = parsed.data;
  if (decision === "manual_review") {
    return withReplyTransaction(db, eventId, async (tx) => {
      const verified = await verifyInstruction(tx, agent, approval);
      const { invitations, event } = await loadBreakfastCapacityForEvent(
        tx,
        eventId,
      );
      const inv = invitations.find((i) => i.id === invitationId);
      const pending =
        inv && (await pendingReplies(tx, [inv], [event])).get(invitationId);
      if (!pending || pending.version !== approval.version)
        throw new Error("Refresh the reply in /reviews.");
      await tx.insert(schema.auditEvents).values(
        buildAuditEvent({
          actorType: "agent",
          actorAgentId: agent.id,
          initiatingUserId: verified.founderId,
          action: "breakfast_reply_left_for_review",
          entityType: "breakfast_invitation",
          entityId: invitationId,
          metadata: {
            eventId,
            replyApproval: verified,
            activityId: pending.activityId,
          },
          outcome: "succeeded",
        }),
      );
      return {
        invitationId,
        responseStatus: inv.responseStatus,
        reviewPending: true,
        chasesPaused: true,
      };
    });
  }
  const result = await applyAgentUpdate(
    db,
    agent,
    {
      eventId,
      invitationId,
      ...carry,
      responseStatus: decision,
      actorType: "agent",
      actorAgentId: agent.id,
      actorUserId: null,
    },
    approval,
  );
  return {
    invitationId,
    responseStatus: result.invitation.responseStatus,
    waitlistStatus: result.invitation.waitlistStatus,
    wasAutoWaitlisted: result.wasAutoWaitlisted,
    capacity: result.capacity,
    carryForward: result.carryForward,
    reviewPending: false,
  };
}
