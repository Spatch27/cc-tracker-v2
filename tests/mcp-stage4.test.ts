import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AgentIdentityRecord } from "@/lib/agent-auth";
import type {
  MessageApprovalRecord,
  MessageStore,
} from "@/lib/governance/messages";

const stage4Mocks = vi.hoisted(() => {
  const messages: MessageApprovalRecord[] = [];
  let forceWarningError: string | null = null;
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

  return {
    messages,
    messageStore,
    setForceWarningError(msg: string | null) {
      forceWarningError = msg;
    },
    getForceWarningError() {
      return forceWarningError;
    },
  };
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

vi.mock("@/lib/relationships/warnings", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/relationships/warnings")>();
  return {
    ...actual,
    loadContactRelationshipWarnings: vi.fn(
      async (...args: Parameters<typeof actual.loadContactRelationshipWarnings>) => {
        const forcedErr = stage4Mocks.getForceWarningError();
        if (forcedErr) {
          throw new Error(forcedErr);
        }
        return actual.loadContactRelationshipWarnings(...args);
      },
    ),
  };
});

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
      insert: (table: unknown) => ({
        values: (vals: MutableRow) => ({
          returning: async () => {
            const target = rowsFor(table);
            const row: MutableRow = {
              id: randomUUID(),
              createdAt: new Date("2026-12-15T10:00:00Z"),
              updatedAt: new Date("2026-12-15T10:00:00Z"),
              ...vals,
            };
            target.push(row);
            return [row];
          },
        }),
      }),
      update: (table: unknown) => ({
        set: (patch: MutableRow) => ({
          where: async (cond: unknown) => {
            const target = rowsFor(table);
            for (const row of target) {
              if (matchesCondition(row, cond)) {
                Object.assign(row, patch);
              }
            }
          },
        }),
      }),
    }),
  };
});

import { handleMcpJsonRpc } from "@/lib/mcp/server";

const readAgent: AgentIdentityRecord = {
  id: "agent-stage4",
  name: "Relationship Reader",
  scopes: ["read:context", "draft:message", "log:activity", "manage:actions"],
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
    expect(allowedPayload.advisoryWarningsStatus).toBe("evaluated");
    expect(allowedPayload.advisoryWarningsError).toBeNull();
    expect(
      allowedPayload.advisoryWarnings.some(
        (w: { code: string }) => w.code === "SUBSTANTIVE_INBOUND_REPLY",
      ),
    ).toBe(true);
  });

  it("distinguishes evaluated (0 warnings), skipped_unlinked, and evaluation_failed states on MCP drafts and actions while preserving mandatory blocks", async () => {
    // 1. Unlinked draft (no folkPersonLinkId) -> skipped_unlinked
    const unlinkedRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 22,
        method: "tools/call",
        params: {
          name: "submit_message_draft",
          arguments: {
            senderUserId: "00000000-0000-4000-8000-000000000001",
            recipientName: "Unlinked Prospect",
            recipientAddress: "prospect@example.com",
            channel: "email",
            subject: "Hello",
            body: "Hi there",
          },
        },
      },
      { agent: readAgent },
    );
    const unlinkedPayload = JSON.parse(
      (unlinkedRes.body?.result as { content: Array<{ text: string }> }).content[0].text,
    );
    expect(unlinkedPayload.advisoryWarnings).toEqual([]);
    expect(unlinkedPayload.advisoryWarningsStatus).toBe("skipped_unlinked");
    expect(unlinkedPayload.advisoryWarningsError).toBeNull();

    // 2. Clean linked evaluation with 0 warnings on create action -> evaluated
    const cleanPersonId = "00000000-0000-4000-8000-00000000b099";
    seedState.folkPeopleLink.push({
      id: cleanPersonId,
      folkPersonId: "per_clean",
      folkCompanyLinkId: null,
      fullName: "Clean Contact",
      email: "clean@otherco.co.uk",
      contactSuppressed: false,
      lastInteractionsSyncAt: new Date(),
      lastInteractionsSyncNote: "Synced 0 interactions",
    });
    const cleanActionRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 23,
        method: "tools/call",
        params: {
          name: "manage_follow_up_action",
          arguments: {
            operation: "create",
            ownerUserId: "00000000-0000-4000-8000-000000000001",
            folkPersonLinkId: cleanPersonId,
            title: "Initial follow-up",
            dueDate: "2026-12-20T09:00:00Z",
          },
        },
      },
      { agent: readAgent },
    );
    const cleanActionPayload = JSON.parse(
      (cleanActionRes.body?.result as { content: Array<{ text: string }> }).content[0].text,
    );
    expect(cleanActionPayload.advisoryWarnings).toEqual([]);
    expect(cleanActionPayload.advisoryWarningsStatus).toBe("evaluated");
    expect(cleanActionPayload.advisoryWarningsError).toBeNull();

    // 3. Simulated warning evaluation failure -> evaluation_failed (not confused with evaluated 0 warnings)
    stage4Mocks.setForceWarningError("Warning query timed out");
    try {
      const failedDraftRes = await handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 24,
          method: "tools/call",
          params: {
            name: "submit_message_draft",
            arguments: {
              folkPersonLinkId: "00000000-0000-4000-8000-00000000b001",
              senderUserId: "00000000-0000-4000-8000-000000000001",
              recipientName: "Hannah CMO",
              recipientAddress: "https://www.linkedin.com/in/hannah-cmo",
              channel: "linkedin",
              body: "Hi Hannah",
            },
          },
        },
        { agent: readAgent },
      );
      const failedDraftPayload = JSON.parse(
        (failedDraftRes.body?.result as { content: Array<{ text: string }> }).content[0].text,
      );
      expect(failedDraftPayload.advisoryWarnings).toEqual([]);
      expect(failedDraftPayload.advisoryWarningsStatus).toBe("evaluation_failed");
      expect(failedDraftPayload.advisoryWarningsError).toBe("Warning query timed out");

      const failedActionRes = await handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 25,
          method: "tools/call",
          params: {
            name: "manage_follow_up_action",
            arguments: {
              operation: "create",
              ownerUserId: "00000000-0000-4000-8000-000000000001",
              folkPersonLinkId: cleanPersonId,
              title: "Retry follow-up",
              dueDate: "2026-12-21T09:00:00Z",
            },
          },
        },
        { agent: readAgent },
      );
      const failedActionPayload = JSON.parse(
        (failedActionRes.body?.result as { content: Array<{ text: string }> }).content[0].text,
      );
      expect(failedActionPayload.advisoryWarnings).toEqual([]);
      expect(failedActionPayload.advisoryWarningsStatus).toBe("evaluation_failed");
      expect(failedActionPayload.advisoryWarningsError).toBe("Warning query timed out");

      // Mandatory bounced-email block still rejects even while warning evaluator fails
      const mandatoryBlockRes = await handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 26,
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
              body: "Should still block",
            },
          },
        },
        { agent: readAgent },
      );
      expect((mandatoryBlockRes.body?.result as { isError: boolean }).isError).toBe(true);
    } finally {
      stage4Mocks.setForceWarningError(null);
    }
  });

  it("prevents false follow-up review flags via MCP log_outreach_activity across stale replies, OOO, bounces, and unrelated contacts", async () => {
    const goldAccId = "00000000-0000-4000-8000-00000000d001";
    const hannahId = "00000000-0000-4000-8000-00000000b001";
    const samId = "00000000-0000-4000-8000-00000000b002";

    const origActId = "00000000-0000-4000-8000-00000000a050";
    const otherConvActId = "00000000-0000-4000-8000-00000000a051";
    seedState.outreachActivities.push(
      {
        id: origActId,
        goldAccountId: goldAccId,
        folkPersonLinkId: hannahId,
        channel: "email",
        direction: "outbound",
        conversationKey: "conv-hannah-1",
        sourceSystem: "agent",
        occurredAt: new Date("2026-12-09T09:00:00Z"),
      },
      {
        id: otherConvActId,
        goldAccountId: goldAccId,
        folkPersonLinkId: hannahId,
        channel: "email",
        direction: "outbound",
        conversationKey: "conv-hannah-other",
        sourceSystem: "agent",
        occurredAt: new Date("2026-12-14T09:00:00Z"),
      },
    );

    const targetActionId = "00000000-0000-4000-8000-00000000f101";
    const unrelatedActionId = "00000000-0000-4000-8000-00000000f102";
    const otherConvActionId = "00000000-0000-4000-8000-00000000f103";

    seedState.followUpActions.push(
      {
        id: targetActionId,
        goldAccountId: goldAccId,
        breakfastEventId: null,
        folkPersonLinkId: hannahId,
        activityId: origActId,
        ownerUserId: "00000000-0000-4000-8000-000000000001",
        title: "Chase Hannah",
        dueDate: new Date("2026-12-20T09:00:00Z"),
        status: "open",
        flaggedByReplyActivityId: null,
        snoozeHistoryJson: [],
        createdAt: new Date("2026-12-15T10:00:00Z"),
      },
      {
        id: unrelatedActionId,
        goldAccountId: goldAccId,
        breakfastEventId: null,
        folkPersonLinkId: samId,
        activityId: null,
        ownerUserId: "00000000-0000-4000-8000-000000000001",
        title: "Chase Sam",
        dueDate: new Date("2026-12-20T09:00:00Z"),
        status: "open",
        flaggedByReplyActivityId: null,
        snoozeHistoryJson: [],
        createdAt: new Date("2026-12-15T10:00:00Z"),
      },
      {
        id: otherConvActionId,
        goldAccountId: goldAccId,
        breakfastEventId: null,
        folkPersonLinkId: hannahId,
        activityId: otherConvActId,
        ownerUserId: "00000000-0000-4000-8000-000000000001",
        title: "Chase Hannah other thread",
        dueDate: new Date("2026-12-20T09:00:00Z"),
        status: "open",
        flaggedByReplyActivityId: null,
        snoozeHistoryJson: [],
        createdAt: new Date("2026-12-15T10:00:00Z"),
      },
    );

    const callLog = async (id: number, args: Record<string, unknown>) => {
      const res = await handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name: "log_outreach_activity", arguments: args },
        },
        { agent: readAgent },
      );
      return JSON.parse(
        (res.body?.result as { content: Array<{ text: string }> }).content[0].text,
      );
    };

    // 1. Historical genuine reply (10 Dec) before follow-up created (15 Dec) -> no flag
    const stale = await callLog(30, {
      goldAccountId: goldAccId,
      folkPersonLinkId: hannahId,
      channel: "email",
      direction: "inbound",
      conversationKey: "conv-hannah-1",
      subject: "Re: Intro",
      bodyPreview: "Happy to talk next week",
      occurredAt: "2026-12-10T12:00:00Z",
    });
    expect(stale.flaggedActionIds).toEqual([]);
    expect(stale.activity.activitySubtype).toBe("genuine");
    expect(stale.activity.companyLinkIdAtTime).toBe(
      "00000000-0000-4000-8000-00000000c001",
    );

    // 2. Out-of-office reply (16 Dec) -> no flag
    const ooo = await callLog(31, {
      goldAccountId: goldAccId,
      folkPersonLinkId: hannahId,
      channel: "email",
      direction: "inbound",
      conversationKey: "conv-hannah-1",
      subject: "Automatic reply: Out of office",
      bodyPreview: "I am on annual leave until January.",
      occurredAt: "2026-12-16T09:00:00Z",
    });
    expect(ooo.flaggedActionIds).toEqual([]);
    expect(ooo.activity.activitySubtype).toBe("auto_reply");

    // 3. Bounce / NDR (16 Dec) -> no flag
    const bounce = await callLog(32, {
      goldAccountId: goldAccId,
      folkPersonLinkId: hannahId,
      channel: "email",
      direction: "inbound",
      conversationKey: "conv-hannah-1",
      subject: "Undeliverable: Intro",
      bodyPreview: "Delivery failed to hannah@retailbrand.co.uk",
      occurredAt: "2026-12-16T10:00:00Z",
    });
    expect(bounce.flaggedActionIds).toEqual([]);
    expect(bounce.activity.activitySubtype).toBe("bounce");

    // All three follow-ups remain open
    expect(
      seedState.followUpActions.find((a) => a.id === targetActionId)?.status,
    ).toBe("open");

    // 4. Genuine substantive reply (16 Dec) -> flags ONLY targetActionId
    const realReply = await callLog(33, {
      goldAccountId: goldAccId,
      folkPersonLinkId: hannahId,
      channel: "email",
      direction: "inbound",
      conversationKey: "conv-hannah-1",
      subject: "Re: Intro",
      bodyPreview: "Yes, let us meet on Tuesday.",
      occurredAt: "2026-12-16T14:00:00Z",
    });
    expect(realReply.flaggedActionIds).toEqual([targetActionId]);
    expect(
      seedState.followUpActions.find((a) => a.id === targetActionId)?.status,
    ).toBe("needs_review");
    expect(
      seedState.followUpActions.find((a) => a.id === targetActionId)
        ?.flaggedByReplyActivityId,
    ).toBe(realReply.activity.id);
    expect(
      seedState.followUpActions.find((a) => a.id === unrelatedActionId)?.status,
    ).toBe("open");
    expect(
      seedState.followUpActions.find((a) => a.id === otherConvActionId)?.status,
    ).toBe("open");
  });
});
