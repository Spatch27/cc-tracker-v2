import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { authenticateFounderOrAgent, errorResponse } from "@/lib/api-auth";
import { recordAuditEvent } from "@/lib/governance/audit";
import {
  createDrizzleMessageStore,
  MessageGovernanceService,
} from "@/lib/governance/messages";

export const dynamic = "force-dynamic";

const createMessageSchema = z.object({
  goldAccountId: z.string().uuid().nullable().optional(),
  breakfastEventId: z.string().uuid().nullable().optional(),
  folkPersonLinkId: z.string().uuid().nullable().optional(),
  senderUserId: z.string().uuid(),
  recipientName: z.string().min(1),
  recipientAddress: z.string().min(1),
  channel: z.enum(["email", "linkedin", "other"]),
  subject: z.string().nullable().optional(),
  body: z.string().min(1),
  initialStatus: z.enum(["draft", "awaiting_approval"]).optional(),
});

export async function GET(request: Request) {
  try {
    await authenticateFounderOrAgent(request, "read:context");
    if (!isDatabaseConfigured()) {
      return Response.json({ messages: [], databaseConfigured: false });
    }
    const db = getDb();
    const messages = await db
      .select()
      .from(schema.messageApprovals)
      .orderBy(desc(schema.messageApprovals.createdAt))
      .limit(100);
    const safeMessages = messages.map(({ approvalTokenHash: _omitted, ...rest }) => {
      void _omitted;
      return rest;
    });
    return Response.json({ messages: safeMessages });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await authenticateFounderOrAgent(request, "draft:message");
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const body = createMessageSchema.parse(await request.json());
    const db = getDb();

    if (body.folkPersonLinkId) {
      const [person] = await db
        .select({
          id: schema.folkPeopleLink.id,
          fullName: schema.folkPeopleLink.fullName,
          contactSuppressed: schema.folkPeopleLink.contactSuppressed,
        })
        .from(schema.folkPeopleLink)
        .where(eq(schema.folkPeopleLink.id, body.folkPersonLinkId))
        .limit(1);

      if (person?.contactSuppressed) {
        return Response.json(
          {
            error: `${person.fullName} is marked Do Not Contact and cannot receive message drafts.`,
          },
          { status: 409 },
        );
      }
    } else if (body.channel === "email") {
      const normalizedEmail = body.recipientAddress.trim().toLowerCase();
      if (normalizedEmail) {
        const [suppressedByEmail] = await db
          .select({
            id: schema.folkPeopleLink.id,
            fullName: schema.folkPeopleLink.fullName,
          })
          .from(schema.folkPeopleLink)
          .where(
            and(
              eq(schema.folkPeopleLink.contactSuppressed, true),
              sql`lower(trim(${schema.folkPeopleLink.email})) = ${normalizedEmail}`,
            ),
          )
          .limit(1);

        if (suppressedByEmail) {
          return Response.json(
            {
              error: `${suppressedByEmail.fullName} is marked Do Not Contact and cannot receive message drafts.`,
            },
            { status: 409 },
          );
        }
      }
    }

    const service = new MessageGovernanceService(createDrizzleMessageStore());

    const message = await service.createDraft({
      goldAccountId: body.goldAccountId ?? null,
      breakfastEventId: body.breakfastEventId ?? null,
      folkPersonLinkId: body.folkPersonLinkId ?? null,
      senderUserId: body.senderUserId,
      recipientName: body.recipientName,
      recipientAddress: body.recipientAddress,
      channel: body.channel,
      subject: body.subject ?? null,
      body: body.body,
      proposedByAgentId: actor.kind === "agent" ? actor.agent.id : null,
      proposedByUserId: actor.kind === "human" ? actor.founder.userId : null,
      initialStatus: body.initialStatus ?? "awaiting_approval",
    });

    await recordAuditEvent({
      actorType: actor.kind,
      actorUserId: actor.kind === "human" ? actor.founder.userId : null,
      actorAgentId: actor.kind === "agent" ? actor.agent.id : null,
      action: "message_draft_created",
      entityType: "message_approval",
      entityId: message.id,
      outcome: "succeeded",
    });

    const { approvalTokenHash: _omitted, ...safeMessage } = message;
    void _omitted;
    return Response.json({ message: safeMessage }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
