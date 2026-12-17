import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AgentIdentityRecord } from "@/lib/agent-auth";
import type {
  MessageApprovalRecord,
  MessageStore,
} from "@/lib/governance/messages";

const stage4Mocks = vi.hoisted(() => {
  const messages: MessageApprovalRecord[] = [];
  const messageStore: MessageStore = {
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
      messages.push(rec);
      return rec;
    },
    async getById(id) {
      return messages.find((m) => m.id === id) ?? null;
    },
    async findByExecutionKey(key) {
      return messages.find((m) => m.executionIdempotencyKey === key) ?? null;
    },
    async update(id, patch) {
      const idx = messages.findIndex((m) => m.id === id);
      messages[idx] = { ...messages[idx], ...patch, updatedAt: new Date() };
      return messages[idx];
    },
  };

  return { messages, messageStore };
});

type MutableRow = Record<string, unknown>;

function toCamelKey(colName: string): string {
  return colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

function matchesCondition(row: MutableRow, cond: unknown): boolean {
  if (!cond || typeof cond !== "object") return true;
  const chunks = (cond as { queryChunks?: unknown[] }).queryChunks;
  if (!Array.isArray(chunks)) return true;

  const nestedSqls = chunks.filter(
    (c) => Boolean(c && typeof c === "object" && "queryChunks" in (c as object)),
  );
  const rawStrings = chunks
    .map((c) =>
      c && typeof c === "object" && Array.isArray((c as { value?: unknown[] }).value)
        ? (c as { value: string[] }).value.join(" ")
        : "",
    )
    .join(" ")
    .toLowerCase();

  if (nestedSqls.length >= 2 && rawStrings.includes(" or ")) {
    return nestedSqls.some((sub) => matchesCondition(row, sub));
  }
  if (nestedSqls.length >= 2 && rawStrings.includes(" and ")) {
    return nestedSqls.every((sub) => matchesCondition(row, sub));
  }

  let colKey: string | null = null;
  let sawIn = false;
  const paramValues: unknown[] = [];

  for (const chunk of chunks) {
    if (!chunk || typeof chunk !== "object") continue;
    const rec = chunk as {
      value?: unknown[];
      name?: string;
      table?: unknown;
      encoder?: unknown;
    };
    if ("name" in rec && "table" in rec && typeof rec.name === "string") {
      colKey = toCamelKey(rec.name);
      continue;
    }
    if (Array.isArray(rec.value)) {
      if (rec.value.join(" ").toLowerCase().includes(" in ")) sawIn = true;
      continue;
    }
    if ("encoder" in rec && "value" in rec) {
      paramValues.push(rec.value);
    }
  }

  if (!colKey || paramValues.length === 0) return true;
  if (sawIn) {
    return paramValues.includes(row[colKey]);
  }
  return row[colKey] === paramValues[0];
}

const seedState = vi.hoisted(() => ({
  users: [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Tim Burley",
      email: "tim@committedcitizens.co.uk",
      role: "admin",
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      name: "Ben Scoggins",
      email: "ben@committedcitizens.co.uk",
      role: "admin",
    },
  ] as MutableRow[],
  folkCompaniesLink: [
    {
      id: "00000000-0000-4000-8000-00000000c001",
      folkCompanyId: "cmp_retail",
      name: "Retail Brand",
      domain: "retailbrand.co.uk",
    },
  ] as MutableRow[],
  folkPeopleLink: [
    {
      id: "00000000-0000-4000-8000-00000000b001",
      folkPersonId: "per_cmo",
      folkCompanyLinkId: "00000000-0000-4000-8000-00000000c001",
      fullName: "Hannah CMO",
      email: "old@retailbrand.co.uk",
      bouncedEmailAddress: "old@retailbrand.co.uk",
      jobTitle: "CMO",
      linkedinUrl: "https://www.linkedin.com/in/hannah-cmo",
      contactSuppressed: false,
      lastInteractionsSyncAt: new Date("2026-12-17T08:00:00Z"),
      lastInteractionsSyncNote:
        "Synced 1 interaction(s); upcoming calendar coverage unavailable.",
      lastSyncedAt: new Date("2026-12-17T07:00:00Z"),
    },
    {
      id: "00000000-0000-4000-8000-00000000b002",
      folkPersonId: "per_warm",
      folkCompanyLinkId: "00000000-0000-4000-8000-00000000c001",
      fullName: "Sam Warm",
      email: "sam@retailbrand.co.uk",
      jobTitle: "Head of CRM",
      contactSuppressed: false,
    },
  ] as MutableRow[],
  goldAccounts: [
    {
      id: "00000000-0000-4000-8000-00000000d001",
      folkCompanyLinkId: "00000000-0000-4000-8000-00000000c001",
      ownerUserId: "00000000-0000-4000-8000-000000000001",
      status: "active",
    },
  ] as MutableRow[],
  goldAccountContacts: [
    {
      id: "00000000-0000-4000-8000-00000000e001",
      goldAccountId: "00000000-0000-4000-8000-00000000d001",
      folkPersonLinkId: "00000000-0000-4000-8000-00000000b001",
      roleCategory: "cmo",
      isPrimaryDecisionMaker: true,
      coverageStatus: "mapped",
      notes: null,
    },
  ] as MutableRow[],
  warmListItems: [
    {
      id: "00000000-0000-4000-8000-00000000f001",
      folkPersonLinkId: "00000000-0000-4000-8000-00000000b002",
      fullName: "Sam Warm",
      ownerUserId: "00000000-0000-4000-8000-000000000002",
      sharedWithBothFounders: false,
      relationshipType: "partner",
      temperature: "hot",
      status: "active",
      nextAction: "Ask about Retail Brand intro",
      nextFollowUpDate: null,
    },
  ] as MutableRow[],
  outreachActivities: [
    {
      id: "00000000-0000-4000-8000-00000000a001",
      goldAccountId: "00000000-0000-4000-8000-00000000d001",
      companyLinkIdAtTime: "00000000-0000-4000-8000-00000000c001",
      folkPersonLinkId: "00000000-0000-4000-8000-00000000b001",
      channel: "linkedin",
      direction: "inbound",
      ownerUserId: "00000000-0000-4000-8000-000000000002",
      subject: "Re: Breakfast",
      bodyPreview: "Sounds interesting, let us connect in Jan",
      sourceSystem: "folk_logged",
      activitySubtype: "genuine",
      visibilityRestricted: false,
      occurredAt: new Date(Date.now() - 2 * 86_400_000),
    },
  ] as MutableRow[],
  outreachActivityParticipants: [] as MutableRow[],
  breakfastEvents: [] as MutableRow[],
  breakfastInvitations: [] as MutableRow[],
  breakfastInvitationHistory: [] as MutableRow[],
  localeCarryForwardQueue: [] as MutableRow[],
  followUpActions: [] as MutableRow[],
  messageApprovals: [] as MutableRow[],
  changeProposals: [] as MutableRow[],
  warningAcknowledgements: [] as MutableRow[],
}));

vi.mock("@/lib/founders", () => ({
  ensureAllowlistedFounders: vi.fn(async () => seedState.users),
}));

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/governance/messages", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/governance/messages")>();
  return {
    ...actual,
    createDrizzleMessageStore: () => stage4Mocks.messageStore,
  };
});

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  const s = actual.schema;

  function rowsFor(table: unknown): MutableRow[] {
    switch (table) {
      case s.users:
        return seedState.users;
      case s.folkCompaniesLink:
        return seedState.folkCompaniesLink;
      case s.folkPeopleLink:
        return seedState.folkPeopleLink;
      case s.goldAccounts:
        return seedState.goldAccounts;
      case s.goldAccountContacts:
        return seedState.goldAccountContacts;
      case s.warmListItems:
        return seedState.warmListItems;
      case s.outreachActivities:
        return seedState.outreachActivities;
      case s.outreachActivityParticipants:
        return seedState.outreachActivityParticipants;
      case s.breakfastEvents:
        return seedState.breakfastEvents;
      case s.breakfastInvitations:
        return seedState.breakfastInvitations;
      case s.breakfastInvitationHistory:
        return seedState.breakfastInvitationHistory;
      case s.localeCarryForwardQueue:
        return seedState.localeCarryForwardQueue;
      case s.followUpActions:
        return seedState.followUpActions;
      case s.messageApprovals:
        return seedState.messageApprovals;
      case s.changeProposals:
        return seedState.changeProposals;
      case s.warningAcknowledgements:
        return seedState.warningAcknowledgements;
      default:
        return [];
    }
  }

  function makeQuery(rows: MutableRow[]) {
    const buildChain = (current: MutableRow[]) => {
      const p = Promise.resolve(current) as Promise<MutableRow[]> & {
        where: (cond: unknown) => ReturnType<typeof buildChain>;
        orderBy: (..._args: unknown[]) => ReturnType<typeof buildChain>;
        limit: (n: number) => ReturnType<typeof buildChain>;
        innerJoin: (table: unknown) => ReturnType<typeof buildChain>;
      };
      p.where = (cond: unknown) =>
        buildChain(current.filter((r) => matchesCondition(r, cond)));
      p.orderBy = () => buildChain(current);
      p.limit = (n: number) => buildChain(current.slice(0, n));
      p.innerJoin = (joinedTable: unknown) => {
        if (joinedTable === s.goldAccounts) {
          const gaMap = new Map(seedState.goldAccounts.map((g) => [g.id, g]));
          return buildChain(
            current
              .map((r) => {
                const ga = gaMap.get(r.goldAccountId);
                return ga
                  ? {
                      ...r,
                      goldAccountId: ga.id,
                      folkCompanyLinkId: ga.folkCompanyLinkId,
                      accountStatus: ga.status,
                      ownerUserId: ga.ownerUserId,
                    }
                  : null;
              })
              .filter((x): x is NonNullable<typeof x> => x !== null),
          );
        }
        if (joinedTable === s.folkCompaniesLink) {
          const coMap = new Map(seedState.folkCompaniesLink.map((c) => [c.id, c]));
          return buildChain(
            current
              .map((r) => {
                const co = coMap.get(r.folkCompanyLinkId);
                return co ? { ...r, companyName: co.name } : null;
              })
              .filter((x): x is NonNullable<typeof x> => x !== null),
          );
        }
        return buildChain(current);
      };
      return p;
    };
    return buildChain(rows);
  }

  return {
    ...actual,
    isDatabaseConfigured: () => true,
    getDb: () => ({
      select: () => ({
        from: (table: unknown) => makeQuery([...rowsFor(table)]),
      }),
    }),
  };
});

import { handleMcpJsonRpc } from "@/lib/mcp/server";

const readAgent: AgentIdentityRecord = {
  id: "agent-stage4",
  name: "Relationship Reader",
  scopes: ["read:context", "draft:message", "write:tracker"],
  revokedAt: null,
};

const restrictedAgent: AgentIdentityRecord = {
  id: "agent-restricted",
  name: "No Context Agent",
  scopes: ["propose:folk"],
  revokedAt: null,
};

describe("Phase 2B Stage 4 — MCP relationship context & warnings integration", () => {
  it("gates Stage 4 relationship tools strictly behind read:context scope", async () => {
    const allowedList = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      { agent: readAgent },
    );
    const allowedNames = (
      (allowedList.body?.result as { tools: Array<{ name: string }> }).tools
    ).map((t) => t.name);
    expect(allowedNames).toContain("get_contact_relationship_context");
    expect(allowedNames).toContain("get_company_relationship_context");
    expect(allowedNames).toContain("get_contact_warnings");

    const deniedList = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      { agent: restrictedAgent },
    );
    const deniedNames = (
      (deniedList.body?.result as { tools: Array<{ name: string }> }).tools
    ).map((t) => t.name);
    expect(deniedNames).not.toContain("get_contact_relationship_context");

    const deniedCall = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "get_contact_warnings",
          arguments: {
            folkPersonLinkId: "00000000-0000-4000-8000-00000000b001",
          },
        },
      },
      { agent: restrictedAgent },
    );
    expect((deniedCall.body?.error as { code: number }).code).toBe(-32003);
  });

  it("retrieves unified contact context, company warm intro routes, warnings, and explicit limitations via shared loaders", async () => {
    const auditFn = vi.fn(async () => {});

    const contactRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "get_contact_relationship_context",
          arguments: {
            folkPersonId: "per_cmo",
            viewingFounderEmail: "tim@committedcitizens.co.uk",
          },
        },
      },
      { agent: readAgent, recordAudit: auditFn },
    );

    const contactPayload = JSON.parse(
      (
        contactRes.body?.result as {
          content: Array<{ text: string }>;
        }
      ).content[0].text,
    );
    expect(contactPayload.person.fullName).toBe("Hannah CMO");
    expect(contactPayload.memberships.goldMemberships).toHaveLength(1);
    expect(contactPayload.limitations.upcomingCalendarCoverage).toBe("unavailable");
    expect(contactPayload.companyContext.warmIntroRoutes).toHaveLength(1);
    expect(contactPayload.companyContext.warmIntroRoutes[0].fullName).toBe(
      "Sam Warm",
    );
    expect(
      contactPayload.warnings.some(
        (w: { code: string }) => w.code === "SUBSTANTIVE_INBOUND_REPLY",
      ),
    ).toBe(true);
    expect(auditFn).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "mcp_tool_called",
        entityId: "get_contact_relationship_context",
        outcome: "succeeded",
      }),
    );

    const companyRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "get_company_relationship_context",
          arguments: {
            goldAccountId: "00000000-0000-4000-8000-00000000d001",
            viewingFounderId: "00000000-0000-4000-8000-000000000001",
          },
        },
      },
      { agent: readAgent, recordAudit: auditFn },
    );
    const companyPayload = JSON.parse(
      (companyRes.body?.result as { content: Array<{ text: string }> }).content[0].text,
    );
    expect(companyPayload.company.name).toBe("Retail Brand");
    expect(companyPayload.warmIntroRoutes).toHaveLength(1);
    expect(companyPayload.limitations.historicalAttributionRule).toContain(
      "companyLinkIdAtTime",
    );

    const warnRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "get_contact_warnings",
          arguments: {
            folkPersonLinkId: "00000000-0000-4000-8000-00000000b001",
            viewingFounderId: "00000000-0000-4000-8000-000000000001",
            intendedChannel: "email",
            intendedRecipientAddress: "old@retailbrand.co.uk",
          },
        },
      },
      { agent: readAgent },
    );
    const warnPayload = JSON.parse(
      (warnRes.body?.result as { content: Array<{ text: string }> }).content[0].text,
    );
    expect(warnPayload.hasBlockingWarnings).toBe(true);
    expect(warnPayload.blockCount).toBe(1);
  });

  it("enforces server-side bounced email blocks on submit_message_draft while surfacing advisoryWarnings for LinkedIn drafts", async () => {
    const blockedRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "submit_message_draft",
          arguments: {
            folkPersonLinkId: "00000000-0000-4000-8000-00000000b001",
            senderUserId: "00000000-0000-4000-8000-000000000001",
            recipientName: "Hannah CMO",
            recipientAddress: "old@retailbrand.co.uk",
            channel: "email",
            subject: "Follow up",
            body: "Hi Hannah",
          },
        },
      },
      { agent: readAgent },
    );
    expect((blockedRes.body?.result as { isError: boolean }).isError).toBe(true);
    expect(
      (blockedRes.body?.result as { content: Array<{ text: string }> }).content[0].text,
    ).toContain("bounced");

    const allowedRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "submit_message_draft",
          arguments: {
            folkPersonLinkId: "00000000-0000-4000-8000-00000000b001",
            senderUserId: "00000000-0000-4000-8000-000000000001",
            recipientName: "Hannah CMO",
            recipientAddress: "https://www.linkedin.com/in/hannah-cmo",
            channel: "linkedin",
            body: "Hi Hannah on LinkedIn",
          },
        },
      },
      { agent: readAgent },
    );
    const allowedPayload = JSON.parse(
      (allowedRes.body?.result as { content: Array<{ text: string }> }).content[0].text,
    );
    expect(allowedPayload.message.status).toBe("awaiting_approval");
    expect(
      allowedPayload.advisoryWarnings.some(
        (w: { code: string }) => w.code === "SUBSTANTIVE_INBOUND_REPLY",
      ),
    ).toBe(true);
  });
});
