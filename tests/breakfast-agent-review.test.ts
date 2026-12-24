import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReviewsClient } from "@/components/reviews/reviews-client";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { it, expect, beforeAll, afterAll, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { eq } from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
import { loadReplyQueue } from "@/lib/breakfasts/replies";
import { reviewArgs } from "@/lib/mcp/breakfast-review";
import { createDefaultMcpHandlers, MCP_TOOLS } from "@/lib/mcp/server";
import { POST as approve } from "@/app/api/proposals/[id]/review/route";
import { POST as reviewInUI } from "@/app/api/breakfasts/[id]/invitees/[invitationId]/reply/route";

vi.mock("@/db", async (original) => ({
  ...(await original<typeof import("@/db")>()),
  getDb: () => db,
  isDatabaseConfigured: () => true,
}));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requireFounderSession: async () => ({ userId: founder }),
}));
const pg = new PGlite();
const db = drizzle(pg) as unknown as AppDatabase;
const uuid = () => crypto.randomUUID();
const founder = uuid();
const agent = {
  id: uuid(),
  founderUserId: founder,
  name: "Test agent",
  scopes: ["propose:research"],
  revokedAt: null,
};
const api = createDefaultMcpHandlers(agent);
const eventId = uuid();
const approval = {
  approvedBy: "Tim Burley",
  instruction: "Mark guest A accepted for London.",
  sourceNote: "Guest confirmed attendance",
  evidenceDate: new Date(Date.now() - 60000).toISOString(),
  gmailThreadId: "synthetic",
  version: "a".repeat(64),
};
const request = (data: unknown) =>
  new Request("http://localhost", {
    method: "POST",
    body: JSON.stringify(data),
  });
beforeAll(async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "tim@example.org,ben@example.org");
  vi.stubEnv("FOLK_API_KEY", "");
  for (const migration of readMigrationFiles({ migrationsFolder: "drizzle" }))
    for (const sql of migration.sql) await pg.exec(sql);
  await db
    .insert(s.users)
    .values({
      id: founder,
      email: "tim@example.org",
      name: approval.approvedBy,
    });
  await db
    .insert(s.agentIdentities)
    .values({
      ...agent,
      tokenHash: uuid(),
      tokenPrefix: "test",
      createdByUserId: founder,
    });
  await db.insert(s.breakfastEvents).values({
    id: eventId,
    title: "London Feb '27",
    locale: "London",
    status: "inviting",
    eventDate: new Date(Date.now() + 45 * 86400000),
    totalCapacity: 3,
  });
}, 30000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

async function seed(name: string, blocked = false) {
  const folkPersonLinkId = uuid(),
    invitationId = uuid();
  await db
    .insert(s.folkPeopleLink)
    .values({
      id: folkPersonLinkId,
      folkPersonId: uuid(),
      fullName: name,
      contactSuppressed: blocked,
    });
  await db
    .insert(s.breakfastInvitations)
    .values({
      id: invitationId,
      eventId,
      folkPersonLinkId,
      invitedAt: new Date(Date.now() - 86400000),
      responseStatus: "no_response",
      chaseStatus: "invited",
    });
  await db.insert(s.outreachActivities).values({
    folkPersonLinkId,
    breakfastEventId: eventId,
    channel: "email",
    direction: "inbound",
    sourceSystem: "folk_gmail",
    activitySubtype: "genuine",
    occurredAt: new Date(approval.evidenceDate),
    bodyPreview: "Count me in",
    executionStatus: "logged",
  });
  const reply = (await loadReplyQueue(db)).find(
    (row) => row.invitationId === invitationId,
  )!;
  expect(reply).toMatchObject({
    name,
    eventTitle: "London Feb '27",
    suggestion: "accepted",
    excerpt: "Count me in",
    received: approval.evidenceDate,
  });
  return {
    eventId,
    invitationId,
    approval: {
      ...approval,
      version: reply.version,
      instruction: "Mark " + name + " accepted for London.",
    },
  };
}
const pending = async (id: string) =>
  (await loadReplyQueue(db)).some((row) => row.invitationId === id);
const state = async (id: string) =>
  (
    await db
      .select()
      .from(s.breakfastInvitations)
      .where(eq(s.breakfastInvitations.id, id))
  )[0];
it.each(["approvedBy", "instruction", "sourceNote", "evidenceDate", "version"])(
  "requires %s",
  (key) => {
    expect(
      reviewArgs.safeParse({
        eventId,
        invitationId: uuid(),
        decision: "accepted",
        approval: { ...approval, [key]: " " },
      }).success,
    ).toBe(false);
  },
);
it("advertises the existing write scope and approval requirement", () => {
  expect(
    MCP_TOOLS.find((t) => t.name === "review_breakfast_reply"),
  ).toMatchObject({
    requiredScope: "propose:research",
    inputSchema: { required: expect.arrayContaining(["approval"]) },
  });
});
it("records three explicit decisions through all three MCP entry points, then waitlists at capacity", async () => {
  const a = await seed("Guest A"),
    b = await seed("Guest B"),
    c = await seed("Guest C");
  const list = (await api.list_breakfast_invitees({ eventId })) as {
    invitees: { invitationId: string; replyReview: { version: string } }[];
  };
  expect(
    list.invitees.find((i) => i.invitationId === a.invitationId)?.replyReview
      .version,
  ).toBe(a.approval.version);
  await api.review_breakfast_reply({ ...a, decision: "accepted" });
  await api.update_breakfast_invitee({ ...b, responseStatus: "accepted" });
  expect(
    await api.batch_update_breakfast_invitees({
      eventId,
      updates: [{ ...c, responseStatus: "accepted" }],
    }),
  ).toMatchObject({ succeededCount: 1 });
  for (const item of [a, b, c]) {
    expect(await state(item.invitationId)).toMatchObject({
      responseStatus: "accepted",
      waitlistStatus: "none",
    });
    expect(await pending(item.invitationId)).toBe(false);
    const [audit] = await db
      .select()
      .from(s.auditEvents)
      .where(eq(s.auditEvents.entityId, item.invitationId));
    expect(audit).toMatchObject({
      actorType: "agent",
      actorAgentId: agent.id,
      initiatingUserId: founder,
      metadataJson: { replyApproval: item.approval },
    });
    const [history] = await db
      .select()
      .from(s.breakfastInvitationHistory)
      .where(eq(s.breakfastInvitationHistory.invitationId, item.invitationId));
    expect(history.note).toContain(item.approval.instruction);
  }
  const d = await seed("Guest D");
  expect(
    await api.review_breakfast_reply({ ...d, decision: "accepted" }),
  ).toMatchObject({ wasAutoWaitlisted: true, waitlistStatus: "waitlisted" });
  await expect(
    api.review_breakfast_reply({ ...a, decision: "accepted" }),
  ).rejects.toThrow(/changed/);
});
it("keeps unapproved, cross-founder, stale, deferred and chase attempts paused", async () => {
  const item = await seed("Guest E");
  const bare = {
    eventId,
    invitationId: item.invitationId,
    responseStatus: "accepted",
  };
  await expect(
    api.review_breakfast_reply({ ...bare, decision: "accepted" }),
  ).rejects.toThrow(/\/reviews.*review_breakfast_reply/);
  await expect(api.update_breakfast_invitee(bare)).rejects.toThrow(
    /\/reviews.*review_breakfast_reply/,
  );
  expect(
    await api.batch_update_breakfast_invitees({ eventId, updates: [bare] }),
  ).toMatchObject({ failedCount: 1 });
  await expect(
    api.update_breakfast_invitee({
      ...bare,
      approval: { ...item.approval, approvedBy: "Ben" },
    }),
  ).rejects.toThrow(/founder/);
  await expect(
    api.update_breakfast_invitee({ ...bare, approval }),
  ).rejects.toThrow(/changed/);
  await expect(
    api.update_breakfast_invitee({
      ...bare,
      approval: item.approval,
      chaseStatus: "chased_1",
    }),
  ).rejects.toThrow(/review_breakfast_reply/);
  await expect(
    api.update_breakfast_invitee({ ...bare, recordBouncedAttempt: true }),
  ).rejects.toThrow(/review_breakfast_reply/);
  expect(
    await api.review_breakfast_reply({ ...item, decision: "manual_review" }),
  ).toMatchObject({ reviewPending: true, chasesPaused: true });
  expect(await pending(item.invitationId)).toBe(true);
  expect((await state(item.invitationId)).responseStatus).toBe("no_response");
});
it("blocks Do Not Contact", async () => {
  const item = await seed("Guest F", true);
  await expect(
    api.review_breakfast_reply({ ...item, decision: "accepted" }),
  ).rejects.toThrow(/Do Not Contact/);
  expect(await pending(item.invitationId)).toBe(true);
});
it("queues the exact reply for a founder and applies through the actual Review Queue route", async () => {
  const item = await seed("Guest G");
  const { proposal } = (await api.propose_invitee_status_change({
    eventId,
    invitationId: item.invitationId,
    responseStatus: "maybe",
  })) as { proposal: typeof s.changeProposals.$inferSelect };
  expect(proposal.status).toBe("pending_review");
  expect(proposal.proposedChangesJson._replyVersion).toBe(
    item.approval.version,
  );
  expect(await pending(item.invitationId)).toBe(true);
  const res = await approve(
    request({
      decision: "approve_and_apply",
      expectedPayloadHash: proposal.payloadHash,
    }),
    { params: Promise.resolve({ id: proposal.id }) },
  );
  expect(await res.json()).toMatchObject({ outcome: "applied" });
  expect(await pending(item.invitationId)).toBe(false);
  expect((await state(item.invitationId)).responseStatus).toBe("maybe");
});
it("retains direct founder review", async () => {
  const item = await seed("Guest H");
  const res = await reviewInUI(
    request({ decision: "declined", version: item.approval.version }),
    {
      params: Promise.resolve({ id: eventId, invitationId: item.invitationId }),
    },
  );
  expect(await res.json()).toMatchObject({ response: "declined" });
  expect(await pending(item.invitationId)).toBe(false);
});

it("renders a shared reply even with no proposals in Review Queue", async () => {
  const item = await seed("Queue Guest");
  const replies = await loadReplyQueue(db);
  vi.stubGlobal("React", React);
  try {
    const html = renderToStaticMarkup(
      React.createElement(ReviewsClient, {
        breakfastReplies: replies,
        initialProposals: [],
        initialLastReconcileRun: null,
        dbReady: true,
        folkConfigured: false,
      }),
    );
    for (const text of [
      "Breakfast replies to review",
      "Queue Guest",
      "London Feb",
      "Count me in",
      "Suggested outcome",
      "accepted",
      "Review reply",
      "Chase paused",
    ])
      expect(html).toContain(text);
    expect(await pending(item.invitationId)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("rejects a proposal if another reply has arrived, leaving the newer reply paused", async () => {
  const item = await seed("New reply");
  const { proposal } = (await api.propose_invitee_status_change({
    eventId,
    invitationId: item.invitationId,
    responseStatus: "accepted",
  })) as { proposal: typeof s.changeProposals.$inferSelect };
  const inv = await state(item.invitationId);
  await db.insert(s.outreachActivities).values({
    folkPersonLinkId: inv.folkPersonLinkId,
    breakfastEventId: eventId,
    channel: "email",
    direction: "inbound",
    sourceSystem: "folk_gmail",
    activitySubtype: "genuine",
    occurredAt: new Date(),
    bodyPreview: "I cannot attend",
    executionStatus: "logged",
  });
  const res = await approve(
    request({
      decision: "approve_and_apply",
      expectedPayloadHash: proposal.payloadHash,
    }),
    { params: Promise.resolve({ id: proposal.id }) },
  );
  expect(res.ok).toBe(false);
  expect((await state(item.invitationId)).responseStatus).toBe("no_response");
  expect(await pending(item.invitationId)).toBe(true);
});
it("rolls back a decision and its history if audit storage fails", async () => {
  const item = await seed("Audit rollback");
  await pg.exec(
    "ALTER TABLE audit_events ADD CONSTRAINT test_reject CHECK (action <> 'breakfast_invitee_updated') NOT VALID",
  );
  try {
    await expect(
      api.review_breakfast_reply({ ...item, decision: "accepted" }),
    ).rejects.toThrow();
    expect(await pending(item.invitationId)).toBe(true);
    expect(
      await db
        .select()
        .from(s.breakfastInvitationHistory)
        .where(
          eq(s.breakfastInvitationHistory.invitationId, item.invitationId),
        ),
    ).toHaveLength(0);
  } finally {
    await pg.exec("ALTER TABLE audit_events DROP CONSTRAINT test_reject");
  }
});
it("keeps approval per row and supports next-time carry-forward on a creator-linked workspace", async () => {
  const workspace = { ...agent, id: uuid(), founderUserId: null };
  await db
    .insert(s.agentIdentities)
    .values({
      ...workspace,
      tokenHash: uuid(),
      tokenPrefix: "workspace",
      createdByUserId: founder,
    });
  const next = await seed("Next time"),
    held = await seed("Still held");
  const result = await createDefaultMcpHandlers(
    workspace,
  ).batch_update_breakfast_invitees({
    eventId,
    updates: [
      {
        ...next,
        approval: {
          ...next.approval,
          instruction: "Invite Next time to the next London breakfast.",
        },
        responseStatus: "interested_next_time",
        carryForwardLocales: ["London"],
        carryForwardReason: "Unavailable",
      },
      { invitationId: held.invitationId, responseStatus: "declined" },
    ],
  });
  expect(result).toMatchObject({ succeededCount: 1, failedCount: 1 });
  expect(await state(next.invitationId)).toMatchObject({
    responseStatus: "interested_next_time",
    carryForwardReason: "Unavailable",
  });
  expect(await pending(held.invitationId)).toBe(true);
});
