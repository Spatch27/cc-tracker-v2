import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "@/db";
import * as schemaModule from "@/db/schema";
import type { AgentIdentityRecord } from "@/lib/agent-auth";
import type {
  MessageApprovalRecord,
  MessageStore,
} from "@/lib/governance/messages";
import { sha256Hex } from "@/lib/governance/hashing";

type Row = Record<string, unknown>;

const mockState = vi.hoisted(() => ({
  events: [] as Row[],
  hosts: [] as Row[],
  invitations: [] as Row[],
  history: [] as Row[],
  people: [] as Row[],
  companies: [] as Row[],
  feedback: [] as Row[],
  referrals: [] as Row[],
  messages: [] as Row[],
  activities: [] as Row[],
  founders: [] as Row[],
  selectHook: null as null | ((table: unknown) => void),
}));

function snakeToCamel(s: string): string {
  return s.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function buildPredicates(
  whereExpr: unknown,
): Array<(row: Row) => boolean> {
  const preds: Array<(row: Row) => boolean> = [];

  function walk(node: unknown) {
    if (!node || typeof node !== "object") return;
    const rec = node as { queryChunks?: unknown[] };
    if (!Array.isArray(rec.queryChunks)) return;

    const chunks = rec.queryChunks;
    const opStr = chunks
      .filter(
        (c): c is { value: string[] } =>
          Boolean(
            c &&
              typeof c === "object" &&
              "value" in (c as Row) &&
              Array.isArray((c as { value: unknown }).value),
          ),
      )
      .map((c) => c.value.join(""))
      .join(" ")
      .toLowerCase();

    if (opStr.includes("lower") && opStr.includes("trim")) {
      const rawStr = chunks.find((c): c is string => typeof c === "string");
      const emailParam = chunks.find(
        (c) =>
          c &&
          typeof c === "object" &&
          "encoder" in (c as Row) &&
          typeof (c as { value: unknown }).value === "string",
      ) as { value: string } | undefined;
      const expected = String(rawStr ?? emailParam?.value ?? "")
        .trim()
        .toLowerCase();
      preds.push(
        (row) =>
          String(row.email ?? "").trim().toLowerCase() === expected,
      );
      return;
    }

    if (opStr.includes(" = ") || opStr.includes(" in ")) {
      const paramChunk = chunks.find(
        (c) => c && typeof c === "object" && "encoder" in (c as Row),
      ) as { value: unknown; encoder: { name: string } } | undefined;

      if (paramChunk) {
        const prop = snakeToCamel(paramChunk.encoder.name);
        preds.push((row) => row[prop] === paramChunk.value);
        return;
      }

      const arrChunk = chunks.find(
        (c) => Array.isArray(c) && c.length > 0 && typeof c[0] === "object" && "encoder" in c[0],
      ) as Array<{ value: unknown; encoder: { name: string } }> | undefined;

      if (arrChunk && arrChunk.length > 0) {
        const prop = snakeToCamel(arrChunk[0].encoder.name);
        const allowed = new Set(arrChunk.map((p) => p.value));
        preds.push((row) => allowed.has(row[prop]));
        return;
      }
    }

    for (const c of chunks) {
      walk(c);
    }
  }

  walk(whereExpr);
  return preds;
}

function getTableRows(table: unknown): Row[] {
  if (table === schemaModule.breakfastEvents) return mockState.events;
  if (table === schemaModule.breakfastHosts) return mockState.hosts;
  if (table === schemaModule.breakfastInvitations) return mockState.invitations;
  if (table === schemaModule.breakfastInvitationHistory) return mockState.history;
  if (table === schemaModule.folkPeopleLink) return mockState.people;
  if (table === schemaModule.folkCompaniesLink) return mockState.companies;
  if (table === schemaModule.breakfastFeedback) return mockState.feedback;
  if (table === schemaModule.breakfastReferrals) return mockState.referrals;
  if (table === schemaModule.messageApprovals) return mockState.messages;
  if (table === schemaModule.outreachActivities) return mockState.activities;
  if (table === schemaModule.users) return mockState.founders;
  return [];
}

function filterRows(table: unknown, whereExpr: unknown): Row[] {
  const rows = getTableRows(table);
  if (!whereExpr) return [...rows];
  const preds = buildPredicates(whereExpr);
  return rows.filter((row) => preds.every((fn) => fn(row)));
}

function projectRow(row: Row, selection?: Record<string, unknown>): Row {
  if (!selection) return { ...row };
  const out: Row = {};
  for (const [key, col] of Object.entries(selection)) {
    const colName =
      col && typeof col === "object" && "name" in (col as Row)
        ? snakeToCamel(String((col as Row).name))
        : key;
    out[key] = row[colName] ?? row[key];
  }
  return out;
}

function createFakeDb(): AppDatabase {
  const fake = {
    select: (selection?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const makeResult = (rows: Row[]) => {
          const projected = rows.map((r) => projectRow(r, selection));
          return {
            orderBy: () => makeResult(rows),
            limit: async (n: number) => projected.slice(0, n),
            then: (resolve: (v: Row[]) => unknown) => resolve(projected),
          };
        };

        return {
          where: (whereExpr: unknown) => {
            mockState.selectHook?.(table);
            return makeResult(filterRows(table, whereExpr));
          },
          orderBy: () => makeResult(getTableRows(table)),
          limit: async (n: number) =>
            getTableRows(table)
              .slice(0, n)
              .map((r) => projectRow(r, selection)),
          then: (resolve: (v: Row[]) => unknown) =>
            resolve(getTableRows(table).map((r) => projectRow(r, selection))),
        };
      },
    }),
    insert: (table: unknown) => ({
      values: (vals: Row | Row[]) => {
        const items = Array.isArray(vals) ? vals : [vals];
        const target = getTableRows(table);
        const inserted = items.map((item) => {
          const row: Row = {
            id: randomUUID(),
            createdAt: new Date(),
            updatedAt: new Date(),
            ...item,
          };
          target.push(row);
          return { ...row };
        });
        return {
          onConflictDoNothing: () => ({
            returning: async () => inserted,
            then: (resolve: (v: Row[]) => unknown) => resolve(inserted),
          }),
          returning: async () => inserted,
          then: (resolve: (v: Row[]) => unknown) => resolve(inserted),
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Row) => ({
        where: (whereExpr: unknown) => {
          const matched = filterRows(table, whereExpr);
          for (const row of matched) {
            Object.assign(row, patch);
          }
          const copy = matched.map((r) => ({ ...r }));
          return {
            returning: async () => copy,
            then: (resolve: (v: Row[]) => unknown) => resolve(copy),
          };
        },
      }),
    }),
    delete: (table: unknown) => ({
      where: async (whereExpr: unknown) => {
        const target = getTableRows(table);
        const matched = new Set(filterRows(table, whereExpr));
        for (let i = target.length - 1; i >= 0; i -= 1) {
          if (matched.has(target[i])) {
            target.splice(i, 1);
          }
        }
        return Array.from(matched);
      },
    }),
  };

  return fake as unknown as AppDatabase;
}

const FOUNDER_ID = "11111111-1111-4111-8111-111111111111";

vi.mock("@/lib/auth", () => ({
  requireFounderSession: vi.fn(async () => ({
    userId: FOUNDER_ID,
    clerkUserId: "clerk_1",
    email: "tim@committedcitizens.co.uk",
    name: "Tim",
    role: "admin",
  })),
}));

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/founders", () => ({
  ensureAllowlistedFounders: vi.fn(async () => [
    { id: FOUNDER_ID, name: "Tim", email: "tim@committedcitizens.co.uk" },
  ]),
}));

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  return {
    ...actual,
    isDatabaseConfigured: () => true,
    getDb: () => createFakeDb(),
  };
});

vi.mock("@/lib/governance/messages", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/governance/messages")>();
  const store: MessageStore = {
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
      mockState.messages.push(rec as unknown as Row);
      return rec;
    },
    async getById(id) {
      return (
        (mockState.messages.find((m) => m.id === id) as unknown as MessageApprovalRecord) ??
        null
      );
    },
    async findByExecutionKey(key) {
      return (
        (mockState.messages.find(
          (m) => m.executionIdempotencyKey === key,
        ) as unknown as MessageApprovalRecord) ?? null
      );
    },
    async update(id, patch) {
      const idx = mockState.messages.findIndex((m) => m.id === id);
      if (idx === -1) throw new Error(`Message ${id} not found`);
      Object.assign(mockState.messages[idx], patch, { updatedAt: new Date() });
      return mockState.messages[idx] as unknown as MessageApprovalRecord;
    },
  };
  return {
    ...actual,
    createDrizzleMessageStore: () => store,
  };
});

import { applyBreakfastInvitationUpdate } from "@/lib/breakfasts/mutations";
import { loadFullBreakfastWorkspace } from "@/lib/breakfasts/queries";
import { selectBulkInviteDraftCandidates } from "@/lib/breakfasts/rules";
import { PATCH as bulkInviteesPatch } from "@/app/api/breakfasts/[id]/invitees/route";
import { handleMcpJsonRpc } from "@/lib/mcp/server";

const EVENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PERSON_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PERSON_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PERSON_DNC_COPY = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const PERSON_DNC_SOURCE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

describe("Breakfast mutations, MCP sent reporting, and bulk draft parity (Items 2–4)", () => {
  beforeEach(() => {
    mockState.selectHook = null;
    mockState.events = [
      {
        id: EVENT_ID,
        locale: "Bristol",
        title: "Bristol CMO Breakfast — Q2",
        eventDate: new Date("2027-06-15T08:30:00.000Z"),
        venueName: "Harbour Hotel",
        totalCapacity: 4, // 2 attending hosts => 2 guest seats
        status: "inviting",
      },
    ];
    mockState.hosts = [
      { id: "h1", eventId: EVENT_ID, userId: FOUNDER_ID, attending: true },
      { id: "h2", eventId: EVENT_ID, userId: "host-2", attending: true },
    ];
    mockState.invitations = [];
    mockState.history = [];
    mockState.people = [
      {
        id: PERSON_A,
        folkPersonId: "per_a",
        folkCompanyLinkId: null,
        fullName: "Alice CMO",
        email: "alice@acme.com",
        jobTitle: "CMO",
        linkedinUrl: null,
        contactSuppressed: false,
        suppressionReason: null,
      },
      {
        id: PERSON_B,
        folkPersonId: "per_b",
        folkCompanyLinkId: null,
        fullName: "Bob VP",
        email: "bob@beta.com",
        jobTitle: "VP Marketing",
        linkedinUrl: null,
        contactSuppressed: false,
        suppressionReason: null,
      },
      {
        id: PERSON_DNC_COPY,
        folkPersonId: "per_dnc_dup",
        folkCompanyLinkId: null,
        fullName: "Carl Blocked",
        email: "carl@blocked.com",
        jobTitle: "CMO",
        linkedinUrl: null,
        contactSuppressed: false,
        suppressionReason: null,
      },
      {
        id: PERSON_DNC_SOURCE,
        folkPersonId: "per_dnc_main",
        folkCompanyLinkId: null,
        fullName: "Carl Blocked",
        email: "CARL@blocked.com ",
        jobTitle: "CMO",
        linkedinUrl: null,
        contactSuppressed: true,
        suppressionReason: "Opted out",
      },
    ];
    mockState.companies = [];
    mockState.feedback = [];
    mockState.referrals = [];
    mockState.messages = [];
    mockState.activities = [];
    mockState.founders = [
      { id: FOUNDER_ID, name: "Tim", email: "tim@committedcitizens.co.uk" },
    ];
  });

  it("Item 2a: editing chase, notes, or attendance on a confirmed guest never waitlists them or resets attendanceOutcome", async () => {
    const db = createFakeDb();
    // Guest A and B are both already confirmed (plus Guest C makes 3/2 confirmed to prove post-save check does not fire on non-seat edits)
    const invA = "inv-1111";
    const invB = "inv-2222";
    const invC = "inv-3333";
    mockState.invitations = [
      {
        id: invA,
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_A,
        responseStatus: "accepted",
        attendanceOutcome: "attended",
        waitlistStatus: "none",
        chaseStatus: "invited",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date(),
      },
      {
        id: invB,
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_B,
        responseStatus: "accepted",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "invited",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date(),
      },
      {
        id: invC,
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_DNC_COPY,
        responseStatus: "accepted",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "invited",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date(),
      },
    ];

    const res = await applyBreakfastInvitationUpdate(db, {
      eventId: EVENT_ID,
      invitationId: invA,
      actorUserId: FOUNDER_ID,
      actorType: "human",
      chaseStatus: "chased_1",
      dietaryNotes: "Vegetarian",
      attendanceOutcome: "attended",
    });

    expect(res.wasAutoWaitlisted).toBe(false);
    expect(res.invitation.waitlistStatus).toBe("none");
    expect(res.invitation.attendanceOutcome).toBe("attended");
    expect(res.invitation.chaseStatus).toBe("chased_1");
    expect(res.invitation.dietaryNotes).toBe("Vegetarian");
  });

  it("Item 2b: two overlapping accepts with 1 seat left recover cleanly so exactly 1 ends confirmed and 1 waitlisted", async () => {
    const db = createFakeDb();
    // 2 total guest seats, 1 already occupied -> 1 seat remaining
    mockState.invitations = [
      {
        id: "inv-existing",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_DNC_COPY,
        responseStatus: "accepted",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "invited",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date("2026-12-01T10:00:00.000Z"),
      },
      {
        id: "inv-a",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_A,
        responseStatus: "no_response",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "invited",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date("2026-12-01T10:00:00.000Z"),
      },
      {
        id: "inv-b",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_B,
        responseStatus: "no_response",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "invited",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date("2026-12-01T10:00:00.000Z"),
      },
    ];

    const [resA, resB] = await Promise.all([
      applyBreakfastInvitationUpdate(db, {
        eventId: EVENT_ID,
        invitationId: "inv-a",
        actorUserId: FOUNDER_ID,
        actorType: "human",
        responseStatus: "accepted",
      }),
      applyBreakfastInvitationUpdate(db, {
        eventId: EVENT_ID,
        invitationId: "inv-b",
        actorUserId: FOUNDER_ID,
        actorType: "human",
        responseStatus: "accepted",
      }),
    ]);

    const confirmedCount = mockState.invitations.filter(
      (i) => i.responseStatus === "accepted" && i.waitlistStatus === "none",
    ).length;
    const waitlistedCount = mockState.invitations.filter(
      (i) => i.waitlistStatus === "waitlisted",
    ).length;

    expect(confirmedCount).toBe(2);
    expect(waitlistedCount).toBe(1);
    expect(
      [resA.wasAutoWaitlisted, resB.wasAutoWaitlisted].filter(Boolean),
    ).toHaveLength(1);
  });

  it("Item 3: MCP report_message_execution auto-advances pre-event provisional invitee and skips replays and post-event messages", async () => {
    mockState.invitations = [
      {
        id: "inv-pre",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_A,
        responseStatus: "provisional",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "none",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date(),
      },
      {
        id: "inv-post",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_B,
        responseStatus: "provisional",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "none",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date(),
      },
    ];

    const preMsgId = randomUUID();
    const postMsgId = randomUUID();
    const tokenPre = "cc_msg_valid_pre_token";
    const tokenPost = "cc_msg_valid_post_token";
    mockState.messages = [
      {
        id: preMsgId,
        goldAccountId: null,
        breakfastEventId: EVENT_ID,
        folkPersonLinkId: PERSON_A,
        senderUserId: FOUNDER_ID,
        recipientName: "Alice CMO",
        recipientAddress: "alice@acme.com",
        channel: "email",
        subject: "Invitation: Bristol CMO Breakfast — Q2",
        body: "Hi Alice",
        contentHash: "hash1",
        proposedByAgentId: null,
        proposedByUserId: FOUNDER_ID,
        status: "approved",
        approvedByUserId: FOUNDER_ID,
        approvedAt: new Date(),
        approvalTokenHash: sha256Hex(tokenPre),
        executionIdempotencyKey: null,
        executedAt: null,
        executionNote: null,
        linkedActivityId: null,
        createdAt: new Date("2027-01-10T10:00:00.000Z"),
        updatedAt: new Date("2027-01-10T10:00:00.000Z"),
      },
      {
        id: postMsgId,
        goldAccountId: null,
        breakfastEventId: EVENT_ID,
        folkPersonLinkId: PERSON_B,
        senderUserId: FOUNDER_ID,
        recipientName: "Bob VP",
        recipientAddress: "bob@beta.com",
        channel: "email",
        subject: "Thank you for joining Bristol CMO Breakfast",
        body: "Great to see you",
        contentHash: "hash2",
        proposedByAgentId: null,
        proposedByUserId: FOUNDER_ID,
        status: "approved",
        approvedByUserId: FOUNDER_ID,
        approvedAt: new Date(),
        approvalTokenHash: sha256Hex(tokenPost),
        executionIdempotencyKey: null,
        executedAt: null,
        executionNote: null,
        linkedActivityId: null,
        createdAt: new Date("2027-06-16T10:00:00.000Z"),
        updatedAt: new Date("2027-06-16T10:00:00.000Z"),
      },
    ];

    const agent: AgentIdentityRecord = {
      id: randomUUID(),
      name: "Grok Bot",
      scopes: ["read:context", "report:execution"],
      revokedAt: null,
    };

    const firstRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "report_message_execution",
          arguments: {
            messageId: preMsgId,
            approvalToken: tokenPre,
            executionIdempotencyKey: "exec-key-1",
            outcome: "sent",
          },
        },
      },
      { agent },
    );

    const firstPayload = JSON.parse(
      (firstRes.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    );
    expect(firstPayload.replayed).toBe(false);
    expect(firstPayload.invitationUpdated).toEqual({
      invitationId: "inv-pre",
      responseStatus: "no_response",
      chaseStatus: "invited",
    });
    expect(mockState.invitations[0].responseStatus).toBe("no_response");
    expect(mockState.invitations[0].chaseStatus).toBe("invited");
    expect(mockState.history).toHaveLength(1);

    // Replay same execution key -> does not re-update or add duplicate history
    const replayRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "report_message_execution",
          arguments: {
            messageId: preMsgId,
            approvalToken: tokenPre,
            executionIdempotencyKey: "exec-key-1",
            outcome: "sent",
          },
        },
      },
      { agent },
    );
    const replayPayload = JSON.parse(
      (replayRes.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    );
    expect(replayPayload.replayed).toBe(true);
    expect(replayPayload.invitationUpdated).toBeNull();
    expect(mockState.history).toHaveLength(1);

    // Post-event message does not advance provisional invitee
    const postRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "report_message_execution",
          arguments: {
            messageId: postMsgId,
            approvalToken: tokenPost,
            executionIdempotencyKey: "exec-key-2",
            outcome: "sent",
          },
        },
      },
      { agent },
    );
    const postPayload = JSON.parse(
      (postRes.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    );
    expect(postPayload.invitationUpdated).toBeNull();
    expect(mockState.invitations[1].responseStatus).toBe("provisional");
  });

  it("Item 4: bulk_draft_invites matches button candidate count, skips DNC & sent/failed pairs, and creates zero duplicates on repeat calls", async () => {
    mockState.invitations = [
      {
        id: "inv-eligible",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_A,
        responseStatus: "provisional",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "none",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date(),
      },
      {
        id: "inv-sent-and-failed",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_B,
        responseStatus: "provisional",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "none",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date(),
      },
      {
        id: "inv-dnc-by-email",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_DNC_COPY,
        responseStatus: "provisional",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "none",
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date(),
      },
    ];

    // PERSON_B has an older 'sent' pre-event invite and a newer 'failed' one -> must be skipped
    mockState.messages = [
      {
        id: randomUUID(),
        breakfastEventId: EVENT_ID,
        folkPersonLinkId: PERSON_B,
        senderUserId: FOUNDER_ID,
        recipientName: "Bob VP",
        recipientAddress: "bob@beta.com",
        channel: "email",
        subject: "Invitation: Bristol CMO Breakfast — Q2",
        body: "Retry failed",
        contentHash: "hf",
        status: "failed",
        createdAt: new Date("2027-01-05T10:00:00.000Z"),
        updatedAt: new Date("2027-01-05T10:00:00.000Z"),
      },
      {
        id: randomUUID(),
        breakfastEventId: EVENT_ID,
        folkPersonLinkId: PERSON_B,
        senderUserId: FOUNDER_ID,
        recipientName: "Bob VP",
        recipientAddress: "bob@beta.com",
        channel: "email",
        subject: "Invitation: Bristol CMO Breakfast — Q2",
        body: "Sent previously",
        contentHash: "hs",
        status: "sent",
        createdAt: new Date("2027-01-01T10:00:00.000Z"),
        updatedAt: new Date("2027-01-01T10:00:00.000Z"),
      },
    ];

    const ws = await loadFullBreakfastWorkspace(createFakeDb(), EVENT_ID);
    const uiCandidates = selectBulkInviteDraftCandidates(ws.invitations);
    expect(uiCandidates.map((c) => c.id)).toEqual(["inv-eligible"]);

    const firstRes = await bulkInviteesPatch(
      new Request(`http://localhost/api/breakfasts/${EVENT_ID}/invitees`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bulk_draft_invites" }),
      }),
      { params: Promise.resolve({ id: EVENT_ID }) },
    );
    const firstJson = await firstRes.json();
    expect(firstRes.status).toBe(200);
    expect(firstJson.createdCount).toBe(uiCandidates.length);
    expect(firstJson.skippedCount).toBe(2);

    // Double-click / second invocation creates zero duplicates
    const secondRes = await bulkInviteesPatch(
      new Request(`http://localhost/api/breakfasts/${EVENT_ID}/invitees`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bulk_draft_invites" }),
      }),
      { params: Promise.resolve({ id: EVENT_ID }) },
    );
    const secondJson = await secondRes.json();
    expect(secondRes.status).toBe(200);
    expect(secondJson.createdCount).toBe(0);
    expect(mockState.messages).toHaveLength(3);
  });

  it("auto-stamps invitedAt when invited and lastChasedAt on chase progression without overwriting invitedAt", async () => {
    mockState.invitations = [
      {
        id: "inv-chase",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_A,
        responseStatus: "provisional",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "none",
        invitedAt: null,
        lastChasedAt: null,
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date("2026-12-01T10:00:00.000Z"),
      },
    ];

    const db = createFakeDb();

    // 1. Move to Invited (no reply) -> stamps invitedAt, leaves lastChasedAt null
    const invitedRes = await applyBreakfastInvitationUpdate(db, {
      eventId: EVENT_ID,
      invitationId: "inv-chase",
      actorUserId: FOUNDER_ID,
      actorType: "human",
      responseStatus: "no_response",
      chaseStatus: "invited",
    });
    const firstInvitedAt = (
      invitedRes.invitation as { invitedAt?: Date | null }
    ).invitedAt;
    expect(firstInvitedAt).toBeInstanceOf(Date);
    expect(
      (invitedRes.invitation as { lastChasedAt?: Date | null }).lastChasedAt ??
        null,
    ).toBeNull();

    // 2. Move to chased_1 -> stamps lastChasedAt while preserving invitedAt
    const chasedRes = await applyBreakfastInvitationUpdate(db, {
      eventId: EVENT_ID,
      invitationId: "inv-chase",
      actorUserId: FOUNDER_ID,
      actorType: "human",
      chaseStatus: "chased_1",
    });
    expect(
      (chasedRes.invitation as { invitedAt?: Date | null }).invitedAt,
    ).toEqual(firstInvitedAt);
    expect(
      (chasedRes.invitation as { lastChasedAt?: Date | null }).lastChasedAt,
    ).toBeInstanceOf(Date);
  });

  it("logs bounced email attempts without setting no_response/invitedAt, then allows LinkedIn resend with recalculated chase date", async () => {
    mockState.invitations = [
      {
        id: "inv-bounce",
        eventId: EVENT_ID,
        folkPersonLinkId: PERSON_A,
        responseStatus: "no_response",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "invited",
        inviteChannel: "email",
        emailBounced: false,
        invitedAt: new Date("2026-12-11T09:00:00.000Z"),
        lastChasedAt: null,
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
        carryForwardReason: null,
        carryForwardLocales: null,
        updatedAt: new Date("2026-12-11T09:00:00.000Z"),
      },
    ];

    const db = createFakeDb();

    // 1. Log email bounce -> marks emailBounced=true, reverts no_response->provisional and clears invitedAt
    const bounceRes = await applyBreakfastInvitationUpdate(db, {
      eventId: EVENT_ID,
      invitationId: "inv-bounce",
      actorUserId: FOUNDER_ID,
      actorType: "human",
      recordBouncedAttempt: true,
    });
    expect(bounceRes.invitation.emailBounced).toBe(true);
    expect(bounceRes.invitation.responseStatus).toBe("provisional");
    expect(bounceRes.invitation.chaseStatus).toBe("none");
    expect(bounceRes.invitation.invitedAt).toBeNull();
    expect(bounceRes.historyEntry?.note).toContain("bounced");

    // 2. Resend via LinkedIn on 16 Dec -> keeps emailBounced warning while activating invite schedule
    const linkedinRes = await applyBreakfastInvitationUpdate(db, {
      eventId: EVENT_ID,
      invitationId: "inv-bounce",
      actorUserId: FOUNDER_ID,
      actorType: "human",
      responseStatus: "no_response",
      chaseStatus: "invited",
      inviteChannel: "linkedin",
      invitedAt: "2026-12-16T09:00:00.000Z",
    });
    expect(linkedinRes.invitation.emailBounced).toBe(true);
    expect(linkedinRes.invitation.inviteChannel).toBe("linkedin");
    expect(linkedinRes.invitation.responseStatus).toBe("no_response");
    expect(
      (linkedinRes.invitation.invitedAt as Date).toISOString(),
    ).toBe("2026-12-16T09:00:00.000Z");
  });
});
