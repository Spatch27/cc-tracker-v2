import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentIdentityRecord } from "@/lib/agent-auth";
import {
  MessageGovernanceService,
  type MessageApprovalRecord,
  type MessageStore,
} from "@/lib/governance/messages";
import { isRecipientDoNotContact } from "@/lib/governance/do-not-contact";
import { handleMcpJsonRpc } from "@/lib/mcp/server";
import type { AppDatabase } from "@/db";

interface MockPerson {
  id: string;
  fullName: string;
  email: string | null;
  contactSuppressed: boolean;
  suppressionReason: string | null;
}

const state = vi.hoisted(() => ({
  people: [] as MockPerson[],
  messages: [] as MessageApprovalRecord[],
  createDraftSpy: vi.fn(),
  queryQueue: [] as MockPerson[][],
}));

function extractSqlPredicates(node: unknown): Array<(p: MockPerson) => boolean> {
  const preds: Array<(p: MockPerson) => boolean> = [];

  function walk(cur: unknown) {
    if (!cur || typeof cur !== "object") return;
    const rec = cur as { queryChunks?: unknown[] };
    if (!Array.isArray(rec.queryChunks)) return;

    const chunks = rec.queryChunks;
    const opStr = chunks
      .filter(
        (c): c is { value: string[] } =>
          Boolean(c && typeof c === "object" && "value" in (c as object) && Array.isArray((c as { value: unknown }).value)),
      )
      .map((c) => c.value.join(""))
      .join(" ")
      .toLowerCase();

    if (opStr.includes("lower") && opStr.includes("trim")) {
      const rawStr = chunks.find((c): c is string => typeof c === "string");
      const paramObj = chunks.find(
        (c): c is { value: unknown; encoder?: { name: string } } =>
          Boolean(c && typeof c === "object" && "encoder" in (c as object)),
      );
      const emailVal = String(rawStr ?? paramObj?.value ?? "")
        .trim()
        .toLowerCase();
      preds.push(
        (p) => (p.email?.trim().toLowerCase() ?? "") === emailVal,
      );
      return;
    }

    if (opStr.includes(" = ")) {
      const paramChunk = chunks.find(
        (c): c is { value: unknown; encoder: { name: string } } =>
          Boolean(c && typeof c === "object" && "encoder" in (c as object)),
      );
      if (paramChunk) {
        const colName = paramChunk.encoder.name;
        const val = paramChunk.value;
        preds.push((p) => {
          if (colName === "id") return p.id === val;
          if (colName === "contact_suppressed") return p.contactSuppressed === val;
          if (colName === "email") return p.email === val;
          return true;
        });
        return;
      }
    }

    for (const ch of chunks) walk(ch);
  }

  walk(node);
  return preds;
}

function queryPeopleFromWhere(whereExpr: unknown): MockPerson[] {
  const preds = extractSqlPredicates(whereExpr);
  return state.people.filter((p) => preds.every((fn) => fn(p)));
}

function createFakeDncDb(): AppDatabase {
  const fake = {
    select: () => ({
      from: () => ({
        where: (whereExpr: unknown) => {
          const rows = queryPeopleFromWhere(whereExpr);
          return {
            limit: async (n: number) => rows.slice(0, n),
            then: (resolve: (v: MockPerson[]) => unknown) => resolve(rows),
          };
        },
        then: (resolve: (v: MockPerson[]) => unknown) => resolve(state.people),
      }),
    }),
  };
  return fake as unknown as AppDatabase;
}

vi.mock("@/lib/auth", () => ({
  requireFounderSession: vi.fn(async () => ({
    userId: "11111111-1111-4111-8111-111111111111",
    email: "tim@committedcitizens.co.uk",
    name: "Tim",
    role: "admin",
  })),
}));

vi.mock("@/lib/api-auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-auth")>();
  return {
    ...actual,
    authenticateFounderOrAgent: vi.fn(async () => ({
      kind: "human" as const,
      founder: {
        userId: "11111111-1111-4111-8111-111111111111",
        clerkUserId: "clerk_1",
        email: "tim@committedcitizens.co.uk",
        name: "Tim",
        role: "admin" as const,
      },
    })),
  };
});

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  return {
    ...actual,
    isDatabaseConfigured: () => true,
    getDb: () => createFakeDncDb(),
  };
});

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/governance/messages", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/governance/messages")>();
  const mockStore: MessageStore = {
    async create(input) {
      const rec: MessageApprovalRecord = {
        ...input,
        id: randomUUID(),
        approvedByUserId: null,
        approvedAt: null,
        approvalTokenHash: null,
        executionIdempotencyKey: null,
        executedAt: null,
        executionNote: null,
        linkedActivityId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      state.messages.push(rec);
      return rec;
    },
    async getById(id) {
      return state.messages.find((m) => m.id === id) ?? null;
    },
    async findByExecutionKey(key) {
      return state.messages.find((m) => m.executionIdempotencyKey === key) ?? null;
    },
    async update(id, patch) {
      const idx = state.messages.findIndex((m) => m.id === id);
      if (idx === -1) throw new Error(`Message ${id} not found`);
      state.messages[idx] = {
        ...state.messages[idx],
        ...patch,
        updatedAt: new Date(),
      };
      return state.messages[idx];
    },
  };

  return {
    ...actual,
    createDrizzleMessageStore: () => mockStore,
    MessageGovernanceService: class extends actual.MessageGovernanceService {
      override createDraft(
        input: Parameters<
          InstanceType<typeof actual.MessageGovernanceService>["createDraft"]
        >[0],
      ) {
        state.createDraftSpy(input);
        return super.createDraft(input);
      }
    },
  };
});

import { POST as createMessagePost } from "@/app/api/messages/route";
import { PATCH as editMessagePatch } from "@/app/api/messages/[id]/route";
import { POST as approveMessagePost } from "@/app/api/messages/[id]/approve/route";
import { POST as executeMessagePost } from "@/app/api/messages/[id]/execute/route";

const PERSON_BLOCKED_ID = "22222222-2222-4222-8222-222222222222";
const PERSON_ALLOWED_ID = "33333333-3333-4333-8333-333333333333";
const SENDER_ID = "11111111-1111-4111-8111-111111111111";

describe("Do Not Contact guard across every draft, approve, edit, execute & MCP path", () => {
  beforeEach(() => {
    state.createDraftSpy.mockClear();
    state.messages.length = 0;
    state.people = [
      {
        id: PERSON_BLOCKED_ID,
        fullName: "Blocked Prospect",
        email: "Blocked@Example.com",
        contactSuppressed: true,
        suppressionReason: "Unsubscribed",
      },
      {
        id: PERSON_ALLOWED_ID,
        fullName: "Allowed Prospect",
        email: "allowed@example.com",
        contactSuppressed: false,
        suppressionReason: null,
      },
    ];
  });

  it("matches suppressed recipients by linked ID or case-insensitive trimmed email", async () => {
    const db = createFakeDncDb();
    expect(
      await isRecipientDoNotContact(db, { folkPersonLinkId: PERSON_BLOCKED_ID }),
    ).toBe(true);
    expect(
      await isRecipientDoNotContact(db, {
        folkPersonLinkId: null,
        recipientAddress: "  blocked@example.com ",
      }),
    ).toBe(true);
    expect(
      await isRecipientDoNotContact(db, {
        folkPersonLinkId: PERSON_ALLOWED_ID,
        recipientAddress: "allowed@example.com",
      }),
    ).toBe(false);
  });

  it("rejects POST /api/messages for DNC contacts by ID or email, while allowing normal contacts", async () => {
    const blockedRes = await createMessagePost(
      new Request("http://localhost/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folkPersonLinkId: PERSON_BLOCKED_ID,
          senderUserId: SENDER_ID,
          recipientName: "Blocked Prospect",
          recipientAddress: "blocked@example.com",
          channel: "email",
          subject: "Invitation: London CMO Breakfast",
          body: "Hi there",
        }),
      }),
    );
    expect(blockedRes.status).toBe(409);
    expect((await blockedRes.json()).error).toContain("Do Not Contact");

    const blockedByEmailRes = await createMessagePost(
      new Request("http://localhost/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          senderUserId: SENDER_ID,
          recipientName: "Blocked Duplicate",
          recipientAddress: "  BLOCKED@example.com ",
          channel: "email",
          subject: "Invitation: London CMO Breakfast",
          body: "Hi there",
        }),
      }),
    );
    expect(blockedByEmailRes.status).toBe(409);
    expect(state.createDraftSpy).not.toHaveBeenCalled();

    const okRes = await createMessagePost(
      new Request("http://localhost/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folkPersonLinkId: PERSON_ALLOWED_ID,
          senderUserId: SENDER_ID,
          recipientName: "Allowed Prospect",
          recipientAddress: "allowed@example.com",
          channel: "email",
          subject: "Invitation: London CMO Breakfast",
          body: "Hi there",
        }),
      }),
    );
    expect(okRes.status).toBe(201);
    expect(state.createDraftSpy).toHaveBeenCalledTimes(1);
  });

  it("blocks MCP submit_message_draft for DNC recipients", async () => {
    const agent: AgentIdentityRecord = {
      id: randomUUID(),
      name: "Grok Bot",
      scopes: ["read:context", "draft:message"],
      revokedAt: null,
    };

    const res = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "submit_message_draft",
          arguments: {
            senderUserId: SENDER_ID,
            recipientName: "Blocked Prospect",
            recipientAddress: "blocked@example.com",
            folkPersonLinkId: PERSON_BLOCKED_ID,
            channel: "email",
            subject: "Invitation: Bristol CMO Breakfast",
            body: "Hi there",
          },
        },
      },
      { agent },
    );

    const mcpResult = res.body?.result as
      | { isError?: boolean; content: Array<{ text: string }> }
      | undefined;
    expect(mcpResult?.isError).toBe(true);
    expect(mcpResult?.content[0]?.text).toContain("Do Not Contact");
    expect(state.createDraftSpy).not.toHaveBeenCalled();
  });

  it("blocks PATCH edit, approve, and Mark as sent when a draft's recipient is DNC (while still allowing reject)", async () => {
    // 1. Draft created while Allowed
    const svc = new MessageGovernanceService({
      create: async (input) => {
        const rec: MessageApprovalRecord = {
          ...input,
          id: randomUUID(),
          approvedByUserId: null,
          approvedAt: null,
          approvalTokenHash: null,
          executionIdempotencyKey: null,
          executedAt: null,
          executionNote: null,
          linkedActivityId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        state.messages.push(rec);
        return rec;
      },
      getById: async (id) => state.messages.find((m) => m.id === id) ?? null,
      findByExecutionKey: async () => null,
      update: async (id, patch) => {
        const idx = state.messages.findIndex((m) => m.id === id);
        state.messages[idx] = { ...state.messages[idx], ...patch };
        return state.messages[idx];
      },
    });
    const draft = await svc.createDraft({
      folkPersonLinkId: PERSON_ALLOWED_ID,
      senderUserId: SENDER_ID,
      recipientName: "Allowed Prospect",
      recipientAddress: "allowed@example.com",
      channel: "email",
      subject: "Invitation: London",
      body: "Hi there",
    });

    // Editing recipientAddress to a DNC email is blocked with 409
    const editRes = await editMessagePatch(
      new Request(`http://localhost/api/messages/${draft.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientAddress: "blocked@example.com" }),
      }),
      { params: Promise.resolve({ id: draft.id }) },
    );
    expect(editRes.status).toBe(409);

    // Approve succeeds while not DNC, then person is marked DNC before sending
    const approved = await svc.approveMessage({
      messageId: draft.id,
      approverUserId: SENDER_ID,
      actorType: "human",
    });
    expect(approved.message.status).toBe("approved");

    state.people[1].contactSuppressed = true;

    // Mark as sent blocked with 409
    const execRes = await executeMessagePost(
      new Request(`http://localhost/api/messages/${draft.id}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "founder_mark_sent" }),
      }),
      { params: Promise.resolve({ id: draft.id }) },
    );
    expect(execRes.status).toBe(409);
    expect((await execRes.json()).error).toContain("Do Not Contact");

    // Draft queued prior to DNC cannot be approved, but CAN be rejected
    const queuedDraft = await svc.createDraft({
      folkPersonLinkId: PERSON_ALLOWED_ID,
      senderUserId: SENDER_ID,
      recipientName: "Allowed Prospect",
      recipientAddress: "allowed@example.com",
      channel: "email",
      subject: "Invitation: Exeter",
      body: "Hi there",
    });
    const approveRes = await approveMessagePost(
      new Request(`http://localhost/api/messages/${queuedDraft.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "approve" }),
      }),
      { params: Promise.resolve({ id: queuedDraft.id }) },
    );
    expect(approveRes.status).toBe(409);

    const rejectRes = await approveMessagePost(
      new Request(`http://localhost/api/messages/${queuedDraft.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "reject" }),
      }),
      { params: Promise.resolve({ id: queuedDraft.id }) },
    );
    expect(rejectRes.status).toBe(200);
    expect((await rejectRes.json()).message.status).toBe("rejected");
  });
});
