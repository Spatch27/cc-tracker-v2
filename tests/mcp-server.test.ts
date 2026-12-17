import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentIdentityRecord } from "@/lib/agent-auth";
import { handleMcpJsonRpc } from "@/lib/mcp/server";
import {
  ProposalGovernanceService,
  type ChangeProposalRecord,
  type ProposalStore,
} from "@/lib/governance/proposals";
import {
  MessageGovernanceService,
  type MessageApprovalRecord,
  type MessageStore,
} from "@/lib/governance/messages";

const routeMocks = vi.hoisted(() => {
  const proposals: ChangeProposalRecord[] = [];
  const proposalStore: ProposalStore = {
    async create(input) {
      const rec: ChangeProposalRecord = {
        ...input,
        id: randomUUID(),
        reviewedByUserId: null,
        reviewedAt: null,
        reviewNote: null,
        appliedAt: null,
        applyError: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      proposals.push(rec);
      return rec;
    },
    async getById(id) {
      return proposals.find((p) => p.id === id) ?? null;
    },
    async findByIdempotencyKey(key) {
      return proposals.find((p) => p.idempotencyKey === key) ?? null;
    },
    async update(id, patch) {
      const idx = proposals.findIndex((p) => p.id === id);
      proposals[idx] = { ...proposals[idx], ...patch, updatedAt: new Date() };
      return proposals[idx];
    },
  };

  return {
    proposals,
    proposalStore,
    eventId: "11111111-1111-4111-8111-111111111111",
    invitationId: "22222222-2222-4222-8222-222222222222",
    founderUserId: "33333333-3333-4333-8333-333333333333",
    shouldFailApply: false,
    inviteeState: {
      id: "22222222-2222-4222-8222-222222222222",
      eventId: "11111111-1111-4111-8111-111111111111",
      folkPersonLinkId: "44444444-4444-4444-8444-444444444444",
      responseStatus: "no_response",
      attendanceOutcome: "pending",
      waitlistStatus: "none",
      chaseStatus: "chased_1",
      carryForwardReason: null as string | null,
      carryForwardLocales: null as string[] | null,
    },
  };
});

vi.mock("@/lib/auth", () => ({
  requireFounderSession: vi.fn(async () => ({
    userId: routeMocks.founderUserId,
    email: "tim@committedcitizens.co.uk",
    name: "Tim",
    role: "founder",
  })),
}));

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

const goldMocks = vi.hoisted(() => ({
  mutateGoldAccountContact: vi.fn(async (_db: unknown, input: Record<string, unknown>) => ({
    contact: {
      id: "77777777-7777-4777-8777-777777777777",
      goldAccountId: input.goldAccountId,
      folkPersonLinkId: input.folkPersonLinkId ?? null,
      roleCategory: input.roleCategory ?? "cmo",
      isPrimaryDecisionMaker: input.coverageStatus === "former" ? false : true,
      coverageStatus: input.coverageStatus ?? "mapped",
      notes: input.notes ?? null,
    },
  })),
  recordGoldAccountSignal: vi.fn(async (_db: unknown, input: Record<string, unknown>) => ({
    signal: {
      id: "88888888-8888-4888-8888-888888888888",
      goldAccountId: input.goldAccountId,
      signalType: input.signalType,
      title: input.title,
    },
    deduplicated: false,
  })),
  recordGoldAccountIntel: vi.fn(async (_db: unknown, input: Record<string, unknown>) => ({
    intelligence: {
      id: "99999999-9999-4999-8999-999999999999",
      goldAccountId: input.goldAccountId,
      dimension: input.dimension,
      summary: input.summary,
    },
    deduplicated: false,
  })),
  mapContactToGoldAccount: vi.fn(async (_db: unknown, input: Record<string, unknown>) => ({
    contact: {
      id: "77777777-7777-4777-8777-777777777778",
      goldAccountId: input.goldAccountId,
      folkPersonLinkId: input.folkPersonLinkId ?? "44444444-4444-4444-8444-444444444444",
      roleCategory: input.roleCategory,
      isPrimaryDecisionMaker: Boolean(input.isPrimaryDecisionMaker),
      coverageStatus: "mapped",
    },
    person: {
      id: "44444444-4444-4444-8444-444444444444",
      folkPersonId: input.folkPersonId ?? "per_aparna",
      fullName: "Aparna Sarin",
      email: "aparna@hiscox.com",
      jobTitle: "CMO",
    },
    alreadyMapped: false,
  })),
  supersedeGoldAccountSignal: vi.fn(async (_db: unknown, input: Record<string, unknown>) => ({
    signal: {
      id: input.signalId,
      goldAccountId: input.goldAccountId,
      supersededAt: new Date().toISOString(),
      supersededReason: input.reason,
    },
    replacementSignal: null,
    alreadySuperseded: false,
  })),
  setGoldAccountHold: vi.fn(async (_db: unknown, input: Record<string, unknown>) => ({
    account: {
      id: input.goldAccountId,
      holdUntil: input.holdUntil,
      holdReason: input.holdReason ?? null,
    },
  })),
}));

vi.mock("@/lib/gold-lists/mutations", () => goldMocks);

vi.mock("@/lib/gold-lists/queries", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/gold-lists/queries")>();
  return {
    ...actual,
    getGoldAccountsNextActions: vi.fn(async () => ({
      generatedAt: "2026-12-15T14:30:00.000Z",
      totalActive: 74,
      totalOnHold: 4,
      returnedCount: 1,
      items: [
        {
          accountId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          companyName: "N Brown Group",
          cue: { label: "Former only", tone: "warning", priorityScore: 80 },
          isOnHold: false,
          needsVerification: true,
        },
      ],
    })),
  };
});

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  return {
    ...actual,
    isDatabaseConfigured: () => true,
    getDb: () => ({
      select: () => ({
        from: (table: unknown) => {
          if (table === actual.schema.changeProposals) {
            return {
              orderBy: () => ({
                limit: async (n: number) => routeMocks.proposals.slice(0, n),
              }),
              where: () => ({
                orderBy: () => ({
                  limit: async (n: number) => routeMocks.proposals.slice(0, n),
                }),
              }),
            };
          }
          return {
            where: () => ({
              limit: async () => [routeMocks.inviteeState],
            }),
          };
        },
      }),
    }),
  };
});

vi.mock("@/lib/governance/proposals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/governance/proposals")>();
  return {
    ...actual,
    createDrizzleProposalStore: () => routeMocks.proposalStore,
  };
});

vi.mock("@/lib/breakfasts/mutations", () => ({
  applyBreakfastInvitationUpdate: vi.fn(
    async (_db: unknown, input: Record<string, unknown>) => {
      if (routeMocks.shouldFailApply) {
        throw new Error("Transient database write error");
      }
      routeMocks.inviteeState = {
        ...routeMocks.inviteeState,
        responseStatus:
          (input.responseStatus as string | undefined) ??
          routeMocks.inviteeState.responseStatus,
        chaseStatus:
          (input.chaseStatus as string | undefined) ??
          routeMocks.inviteeState.chaseStatus,
        carryForwardReason:
          "carryForwardReason" in input
            ? ((input.carryForwardReason as string | null) ?? null)
            : routeMocks.inviteeState.carryForwardReason,
        carryForwardLocales:
          "carryForwardLocales" in input
            ? ((input.carryForwardLocales as string[] | null) ?? null)
            : routeMocks.inviteeState.carryForwardLocales,
      };
      return {
        invitation: routeMocks.inviteeState,
        capacity: {
          totalCapacity: 14,
          attendingHostCount: 2,
          guestCapacity: 12,
          confirmedGuestCount: 4,
          waitlistedCount: 0,
          offeredPlaceCount: 0,
          availableGuestPlaces: 8,
          isFull: false,
          hasFreedPlaceForWaitlist: false,
        },
        historyEntry: null,
        wasAutoWaitlisted: false,
        carryForwardAction: "carried_or_queued",
        carryForward: {
          carriedEvents: [
            {
              eventId: "55555555-5555-4555-8555-555555555555",
              title: "London CMO Breakfast — Q2",
              locale: "London",
            },
          ],
          queuedLocales: ["Bristol"],
          removedEvents: [],
          removedQueuedLocales: [],
        },
      };
    },
  ),
}));

import { applyBreakfastInvitationUpdate } from "@/lib/breakfasts/mutations";
import { POST as reviewProposalPost } from "@/app/api/proposals/[id]/review/route";

function createTestAgent(scopes: string[]): AgentIdentityRecord {
  return {
    id: randomUUID(),
    name: "Claude Test Agent",
    scopes,
    revokedAt: null,
  };
}

describe("Tracker MCP server (Phase 4)", () => {
  it("filters tools/list to granted scopes and blocks out-of-scope tools/call", async () => {
    const readOnlyAgent = createTestAgent(["read:context"]);
    const auditSpy = vi.fn(async () => {});
    const draftSpy = vi.fn(async () => ({ ok: true }));

    const listRes = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { agent: readOnlyAgent, recordAudit: auditSpy },
    );

    const listedNames = (
      (listRes.body?.result as { tools: Array<{ name: string }> })?.tools ?? []
    ).map((t) => t.name);

    expect(listedNames).toContain("get_breakfast_preread_context");
    expect(listedNames).toContain("list_breakfast_invitees");
    expect(listedNames).toContain("list_gold_accounts");
    expect(listedNames).not.toContain("submit_message_draft");
    expect(listedNames).not.toContain("submit_research_proposal");
    expect(listedNames).not.toContain("propose_invitee_status_change");

    const deniedRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "submit_message_draft",
          arguments: { recipientName: "Alex" },
        },
      },
      {
        agent: readOnlyAgent,
        handlers: { submit_message_draft: draftSpy },
        recordAudit: auditSpy,
      },
    );

    expect((deniedRes.body?.error as { code: number })?.code).toBe(-32003);
    expect(draftSpy).not.toHaveBeenCalled();
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "mcp_tool_denied",
        outcome: "denied",
      }),
    );
  });

  it("delivers breakfast preread context for Ben's Claude workflow", async () => {
    const agent = createTestAgent(["read:context"]);
    const auditSpy = vi.fn(async () => {});
    const prereadPayload = {
      eventId: "evt_london_1",
      title: "London CMO Breakfast",
      markdown: "# Claude Preread Context — London CMO Breakfast\n\n- **Jane Doe**",
      confirmedGuestsCount: 1,
    };

    const res = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "get_breakfast_preread_context",
          arguments: { eventId: "evt_london_1" },
        },
      },
      {
        agent,
        handlers: {
          get_breakfast_preread_context: async () => prereadPayload,
        },
        recordAudit: auditSpy,
      },
    );

    const contentText = (
      res.body?.result as { content: Array<{ text: string }> }
    ).content[0]?.text;
    const parsed = JSON.parse(contentText);
    expect(parsed.eventId).toBe("evt_london_1");
    expect(parsed.markdown).toContain("London CMO Breakfast");
  });

  it("queues MCP research proposals in pending_review and enforces message execution tokens", async () => {
    const proposals: ChangeProposalRecord[] = [];
    const proposalStore: ProposalStore = {
      async create(input) {
        const rec: ChangeProposalRecord = {
          ...input,
          id: randomUUID(),
          reviewedByUserId: null,
          reviewedAt: null,
          reviewNote: null,
          appliedAt: null,
          applyError: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        proposals.push(rec);
        return rec;
      },
      async getById(id) {
        return proposals.find((p) => p.id === id) ?? null;
      },
      async findByIdempotencyKey(key) {
        return proposals.find((p) => p.idempotencyKey === key) ?? null;
      },
      async update(id, patch) {
        const idx = proposals.findIndex((p) => p.id === id);
        proposals[idx] = { ...proposals[idx], ...patch, updatedAt: new Date() };
        return proposals[idx];
      },
    };
    const proposalService = new ProposalGovernanceService(proposalStore);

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
    const msgService = new MessageGovernanceService(messageStore);

    const agent = createTestAgent([
      "read:context",
      "propose:research",
      "draft:message",
      "report:execution",
    ]);
    const auditSpy = vi.fn(async () => {});

    const propRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "submit_research_proposal",
          arguments: {
            targetSystem: "folk",
            entityType: "person",
            entityId: "per_5",
            folkRecordId: "per_5",
            summary: "Updated role",
            proposedChangesJson: { jobTitle: "CMO" },
            baseSnapshotJson: { jobTitle: "VP Marketing" },
          },
        },
      },
      {
        agent,
        handlers: {
          submit_research_proposal: async (args) => {
            const p = await proposalService.createProposal({
              targetSystem: args.targetSystem as "folk" | "tracker",
              entityType: args.entityType as "person",
              entityId: args.entityId as string,
              folkRecordId: args.folkRecordId as string,
              proposedByAgentId: agent.id,
              summary: args.summary as string,
              proposedChangesJson: args.proposedChangesJson as Record<string, unknown>,
              baseSnapshotJson: args.baseSnapshotJson as Record<string, unknown>,
            });
            return { proposal: p };
          },
        },
        recordAudit: auditSpy,
      },
    );

    const createdProp = JSON.parse(
      (propRes.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    ).proposal;
    expect(createdProp.status).toBe("pending_review");

    // Draft + approve message, then report execution via MCP
    const draft = await msgService.createDraft({
      senderUserId: "user_ben",
      recipientName: "Alex Brand",
      recipientAddress: "alex@brand.co.uk",
      channel: "email",
      subject: "Bristol Breakfast",
      body: "Hi Alex, hope you can join us.",
      proposedByAgentId: agent.id,
    });
    const { approvalToken } = await msgService.approveMessage({
      messageId: draft.id,
      approverUserId: "user_ben",
      actorType: "human",
    });

    const execHandler = async (args: Record<string, unknown>) =>
      msgService.recordExecutionOutcome({
        messageId: args.messageId as string,
        approvalToken: args.approvalToken as string,
        executionIdempotencyKey: args.executionIdempotencyKey as string,
        outcome: args.outcome as "sent" | "failed" | "outcome_unknown",
      });

    const firstExec = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "report_message_execution",
          arguments: {
            messageId: draft.id,
            approvalToken,
            executionIdempotencyKey: "mcp-send-1",
            outcome: "sent",
          },
        },
      },
      { agent, handlers: { report_message_execution: execHandler }, recordAudit: auditSpy },
    );

    const parsedExec = JSON.parse(
      (firstExec.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    );
    expect(parsedExec.replayed).toBe(false);
    expect(parsedExec.message.status).toBe("sent");

    const retryExec = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "report_message_execution",
          arguments: {
            messageId: draft.id,
            approvalToken,
            executionIdempotencyKey: "mcp-send-1",
            outcome: "sent",
          },
        },
      },
      { agent, handlers: { report_message_execution: execHandler }, recordAudit: auditSpy },
    );
    const parsedRetry = JSON.parse(
      (retryExec.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    );
    expect(parsedRetry.replayed).toBe(true);
  });

  beforeEach(() => {
    routeMocks.proposals.length = 0;
    routeMocks.shouldFailApply = false;
    routeMocks.inviteeState = {
      id: routeMocks.invitationId,
      eventId: routeMocks.eventId,
      folkPersonLinkId: "44444444-4444-4444-8444-444444444444",
      responseStatus: "no_response",
      attendanceOutcome: "pending",
      waitlistStatus: "none",
      chaseStatus: "chased_1",
      carryForwardReason: null,
      carryForwardLocales: null,
    };
  });

  it("supports list_breakfast_invitees -> propose_invitee_status_change -> real Review Queue route (retry & stale check)", async () => {
    const auditSpy = vi.fn(async () => {});
    const proposalService = new ProposalGovernanceService(
      routeMocks.proposalStore,
    );

    const readOnlyAgent = createTestAgent(["read:context"]);
    const researchAgent = createTestAgent(["read:context", "propose:research"]);

    const listRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "list_breakfast_invitees",
          arguments: { eventId: routeMocks.eventId },
        },
      },
      {
        agent: readOnlyAgent,
        handlers: {
          list_breakfast_invitees: async () => ({
            eventId: routeMocks.eventId,
            invitees: [
              {
                invitationId: routeMocks.invitationId,
                name: "Jane CMO",
                email: "jane@acme.co.uk",
                company: "Acme",
                folkPersonLinkId: routeMocks.inviteeState.folkPersonLinkId,
                responseStatus: routeMocks.inviteeState.responseStatus,
                attendanceOutcome: routeMocks.inviteeState.attendanceOutcome,
                waitlistStatus: routeMocks.inviteeState.waitlistStatus,
                chaseCount: 1,
                carryForwardReason: routeMocks.inviteeState.carryForwardReason,
                carryForwardLocales: routeMocks.inviteeState.carryForwardLocales,
                lastActivityAt: "2026-12-09T10:00:00.000Z",
              },
            ],
          }),
        },
        recordAudit: auditSpy,
      },
    );
    const listed = JSON.parse(
      (listRes.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    );
    expect(listed.invitees).toHaveLength(1);
    expect(listed.invitees[0].chaseCount).toBe(1);

    // read:context agent cannot propose status change
    const deniedProposal = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "propose_invitee_status_change",
          arguments: {
            eventId: routeMocks.eventId,
            invitationId: routeMocks.invitationId,
            responseStatus: "interested_next_time",
          },
        },
      },
      { agent: readOnlyAgent, recordAudit: auditSpy },
    );
    expect((deniedProposal.body?.error as { code: number })?.code).toBe(-32003);

    // propose:research agent queues pending_review proposal without mutating invitee
    const queuedRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 22,
        method: "tools/call",
        params: {
          name: "propose_invitee_status_change",
          arguments: {
            eventId: routeMocks.eventId,
            invitationId: routeMocks.invitationId,
            responseStatus: "interested_next_time",
            carryForwardReason: "no travel budget",
            carryForwardLocales: ["Bristol", "London"],
            sourceNote: "Email reply",
            factType: "verified",
          },
        },
      },
      {
        agent: researchAgent,
        handlers: {
          propose_invitee_status_change: async (args) => {
            const p = await proposalService.createProposal({
              targetSystem: "tracker",
              entityType: "breakfast_event",
              entityId: args.invitationId as string,
              proposedByAgentId: researchAgent.id,
              summary: "Update Jane CMO on Bristol Breakfast",
              proposedChangesJson: {
                _operation: "update_breakfast_invitation_status",
                _eventId: args.eventId,
                _invitationId: args.invitationId,
                responseStatus: args.responseStatus,
                carryForwardReason: args.carryForwardReason,
                carryForwardLocales: args.carryForwardLocales,
              },
              baseSnapshotJson: {
                responseStatus: routeMocks.inviteeState.responseStatus,
              },
              sourceNote: args.sourceNote as string,
              factType: "verified",
            });
            return { proposal: p };
          },
        },
        recordAudit: auditSpy,
      },
    );

    const queuedProp = JSON.parse(
      (queuedRes.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    ).proposal as ChangeProposalRecord;
    expect(queuedProp.status).toBe("pending_review");
    expect(routeMocks.inviteeState.responseStatus).toBe("no_response");

    // 1. Apply failure keeps proposal approved + retryable via real review route
    routeMocks.shouldFailApply = true;
    const failedApplyRes = await reviewProposalPost(
      new Request(`http://localhost/api/proposals/${queuedProp.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "approve_and_apply",
          expectedPayloadHash: queuedProp.payloadHash,
        }),
      }),
      { params: Promise.resolve({ id: queuedProp.id }) },
    );
    const failedBody = await failedApplyRes.json();
    expect(failedApplyRes.status).toBe(409);
    expect(failedBody.proposal.status).toBe("approved");
    expect(failedBody.proposal.applyError).toBe("Transient database write error");
    expect(routeMocks.inviteeState.responseStatus).toBe("no_response");

    // 2. Retry with decision: "apply" updates invitee & carries copies forward
    routeMocks.shouldFailApply = false;
    const retryRes = await reviewProposalPost(
      new Request(`http://localhost/api/proposals/${queuedProp.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "apply" }),
      }),
      { params: Promise.resolve({ id: queuedProp.id }) },
    );
    const retryBody = await retryRes.json();
    expect(retryRes.status).toBe(200);
    expect(retryBody.outcome).toBe("applied");
    expect(retryBody.proposal.status).toBe("applied");
    expect(retryBody.trackerEffect.carryForward.carriedEvents).toHaveLength(1);
    expect(routeMocks.inviteeState.responseStatus).toBe("interested_next_time");
    expect(routeMocks.inviteeState.carryForwardReason).toBe("no travel budget");
    expect(routeMocks.inviteeState.carryForwardLocales).toEqual([
      "Bristol",
      "London",
    ]);

    // 3. Stale check: proposal with outdated baseSnapshotJson is flagged as conflict
    routeMocks.inviteeState.responseStatus = "accepted";
    const staleProp = await proposalService.createProposal({
      targetSystem: "tracker",
      entityType: "breakfast_event",
      entityId: routeMocks.invitationId,
      proposedByAgentId: researchAgent.id,
      summary: "Stale decline update",
      proposedChangesJson: {
        _operation: "update_breakfast_invitation_status",
        _eventId: routeMocks.eventId,
        _invitationId: routeMocks.invitationId,
        responseStatus: "declined",
      },
      baseSnapshotJson: { responseStatus: "provisional" },
    });

    const staleRes = await reviewProposalPost(
      new Request(`http://localhost/api/proposals/${staleProp.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "approve_and_apply",
          expectedPayloadHash: staleProp.payloadHash,
        }),
      }),
      { params: Promise.resolve({ id: staleProp.id }) },
    );
    const staleBody = await staleRes.json();
    expect(staleRes.status).toBe(409);
    expect(staleBody.outcome).toBe("conflict");
    expect(staleBody.proposal.status).toBe("conflict");
    expect(staleBody.proposal.applyError).toContain("Invitee changed since proposed");
    expect(routeMocks.inviteeState.responseStatus).toBe("accepted");
  });

  it("allows propose:research agents to directly update invitee response, chaseStatus, and notes via update_breakfast_invitee and batch_update_breakfast_invitees", async () => {
    const readOnlyAgent = createTestAgent(["read:context"]);
    const researchAgent = createTestAgent(["read:context", "propose:research"]);
    const auditSpy = vi.fn(async () => {});

    const listRes = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 30, method: "tools/list" },
      { agent: researchAgent, recordAudit: auditSpy },
    );
    const listedTools = (
      listRes.body?.result as { tools: Array<{ name: string }> }
    ).tools.map((t) => t.name);
    expect(listedTools).toContain("update_breakfast_invitee");
    expect(listedTools).toContain("batch_update_breakfast_invitees");

    const deniedRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 31,
        method: "tools/call",
        params: {
          name: "update_breakfast_invitee",
          arguments: {
            eventId: routeMocks.eventId,
            invitationId: routeMocks.invitationId,
            chaseStatus: "invited",
          },
        },
      },
      { agent: readOnlyAgent, recordAudit: auditSpy },
    );
    expect((deniedRes.body?.error as { code: number })?.code).toBe(-32003);

    vi.mocked(applyBreakfastInvitationUpdate).mockClear();
    routeMocks.inviteeState.responseStatus = "provisional";
    routeMocks.inviteeState.chaseStatus = "none";

    const updateRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 32,
        method: "tools/call",
        params: {
          name: "update_breakfast_invitee",
          arguments: {
            eventId: routeMocks.eventId,
            invitationId: routeMocks.invitationId,
            responseStatus: "no_response",
            chaseStatus: "invited",
            notes: "Ben sent LinkedIn invite",
            sourceNote: "Invite confirmed sent",
          },
        },
      },
      { agent: researchAgent, recordAudit: auditSpy },
    );

    expect(updateRes.status).toBe(200);
    const updatePayload = JSON.parse(
      (updateRes.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    );
    expect(updatePayload.invitation.responseStatus).toBe("no_response");
    expect(updatePayload.invitation.chaseStatus).toBe("invited");
    expect(applyBreakfastInvitationUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventId: routeMocks.eventId,
        invitationId: routeMocks.invitationId,
        actorUserId: null,
        actorAgentId: researchAgent.id,
        actorType: "agent",
        responseStatus: "no_response",
        chaseStatus: "invited",
        specialRequests: "Ben sent LinkedIn invite",
      }),
    );

    vi.mocked(applyBreakfastInvitationUpdate).mockClear();
    const batchRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 33,
        method: "tools/call",
        params: {
          name: "batch_update_breakfast_invitees",
          arguments: {
            eventId: routeMocks.eventId,
            updates: [
              {
                invitationId: routeMocks.invitationId,
                chaseStatus: "chased_1",
              },
              {
                invitationId: "66666666-6666-4666-8666-666666666666",
                responseStatus: "accepted",
                chaseStatus: "invited",
              },
            ],
          },
        },
      },
      { agent: researchAgent, recordAudit: auditSpy },
    );

    expect(batchRes.status).toBe(200);
    const batchPayload = JSON.parse(
      (batchRes.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    );
    expect(batchPayload.succeededCount).toBe(2);
    expect(batchPayload.failedCount).toBe(0);
    expect(applyBreakfastInvitationUpdate).toHaveBeenCalledTimes(2);
  });

  it("allows propose:research agents to update Gold List contacts, log buying signals, and add TPDT intel via tracker-only tools", async () => {
    const readOnlyAgent = createTestAgent(["read:context"]);
    const researchAgent = createTestAgent(["read:context", "propose:research"]);
    const goldAccountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const contactId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    const readList = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 40, method: "tools/list" },
      { agent: readOnlyAgent },
    );
    const readTools = (
      readList.body?.result as { tools: Array<{ name: string }> }
    ).tools.map((t) => t.name);
    expect(readTools).not.toContain("update_gold_account_contact");
    expect(readTools).not.toContain("add_gold_account_signal");
    expect(readTools).not.toContain("add_gold_account_intel");

    for (const toolName of [
      "update_gold_account_contact",
      "add_gold_account_signal",
      "add_gold_account_intel",
    ]) {
      const denied = await handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 41,
          method: "tools/call",
          params: { name: toolName, arguments: { goldAccountId } },
        },
        { agent: readOnlyAgent },
      );
      expect((denied.body?.error as { code?: number } | undefined)?.code).toBe(-32003);
    }

    const contactRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 42,
        method: "tools/call",
        params: {
          name: "update_gold_account_contact",
          arguments: {
            goldAccountId,
            contactId,
            coverageStatus: "former",
            notes: "Arfan Sabir no longer at N Brown Group",
          },
        },
      },
      { agent: researchAgent },
    );
    expect(contactRes.status).toBe(200);
    const contactPayload = JSON.parse(
      (contactRes.body?.result as { content: Array<{ text: string }> }).content[0]
        .text,
    );
    expect(contactPayload.contact.coverageStatus).toBe("former");
    expect(contactPayload.contact.isPrimaryDecisionMaker).toBe(false);

    const signalRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 43,
        method: "tools/call",
        params: {
          name: "add_gold_account_signal",
          arguments: {
            goldAccountId,
            signalType: "leadership_change",
            title: "Arfan Sabir left N Brown Group",
          },
        },
      },
      { agent: researchAgent },
    );
    expect(signalRes.status).toBe(200);

    const intelRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 44,
        method: "tools/call",
        params: {
          name: "add_gold_account_intel",
          arguments: {
            goldAccountId,
            dimension: "team",
            summary: "Interim marketing leadership transition underway",
          },
        },
      },
      { agent: researchAgent },
    );
    expect(intelRes.status).toBe(200);
    expect(goldMocks.mutateGoldAccountContact).toHaveBeenCalledTimes(1);
    expect(goldMocks.recordGoldAccountSignal).toHaveBeenCalledTimes(1);
    expect(goldMocks.recordGoldAccountIntel).toHaveBeenCalledTimes(1);
  });

  it("exposes map_contact_to_account, supersede_gold_account_signal, set_gold_account_hold (propose:research), and list_proposals (read:context)", async () => {
    const readOnlyAgent = createTestAgent(["read:context"]);
    const researchAgent = createTestAgent(["read:context", "propose:research"]);
    const goldAccountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const signalId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

    const readList = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 50, method: "tools/list" },
      { agent: readOnlyAgent },
    );
    const readTools = (
      readList.body?.result as { tools: Array<{ name: string }> }
    ).tools.map((t) => t.name);
    expect(readTools).toContain("list_proposals");
    expect(readTools).not.toContain("map_contact_to_account");
    expect(readTools).not.toContain("supersede_gold_account_signal");
    expect(readTools).not.toContain("set_gold_account_hold");

    const mapRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 51,
        method: "tools/call",
        params: {
          name: "map_contact_to_account",
          arguments: {
            goldAccountId,
            folkPersonId: "per_aparna",
            roleCategory: "cmo",
            isPrimaryDecisionMaker: true,
          },
        },
      },
      { agent: researchAgent },
    );
    expect(mapRes.status).toBe(200);
    expect(goldMocks.mapContactToGoldAccount).toHaveBeenCalledTimes(1);

    const supRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 52,
        method: "tools/call",
        params: {
          name: "supersede_gold_account_signal",
          arguments: {
            goldAccountId,
            signalId,
            reason: "Outdated headline from old spreadsheet",
          },
        },
      },
      { agent: researchAgent },
    );
    expect(supRes.status).toBe(200);
    expect(goldMocks.supersedeGoldAccountSignal).toHaveBeenCalledTimes(1);

    const holdRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 53,
        method: "tools/call",
        params: {
          name: "set_gold_account_hold",
          arguments: {
            goldAccountId,
            holdUntil: "2027-01-31",
            holdReason: "Revisit in late January",
          },
        },
      },
      { agent: researchAgent },
    );
    expect(holdRes.status).toBe(200);
    expect(goldMocks.setGoldAccountHold).toHaveBeenCalledTimes(1);

    // Seed a proposal via submit_research_proposal and verify list_proposals reads it
    await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 54,
        method: "tools/call",
        params: {
          name: "submit_research_proposal",
          arguments: {
            targetSystem: "folk",
            entityType: "person",
            entityId: "per_1",
            folkRecordId: "per_1",
            summary: "Update CMO note",
            proposedChangesJson: { description: "Verified CMO note" },
          },
        },
      },
      { agent: researchAgent },
    );

    const listPropsRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 55,
        method: "tools/call",
        params: {
          name: "list_proposals",
          arguments: { status: "pending_review", limit: 20 },
        },
      },
      { agent: readOnlyAgent },
    );
    expect(listPropsRes.status).toBe(200);
    const listPropsPayload = JSON.parse(
      (listPropsRes.body?.result as { content: Array<{ text: string }> })
        .content[0].text,
    );
    expect(listPropsPayload.count).toBeGreaterThanOrEqual(1);
    expect(listPropsPayload.proposals[0]?.summary).toBe("Update CMO note");
  });

  it("exposes get_next_actions (read:context), batch_add_signals, batch_add_intel, and contact verify (propose:research)", async () => {
    const readOnlyAgent = createTestAgent(["read:context"]);
    const researchAgent = createTestAgent(["read:context", "propose:research"]);
    const goldAccountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const contactId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    const readList = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 60, method: "tools/list" },
      { agent: readOnlyAgent },
    );
    const readTools = (
      readList.body?.result as { tools: Array<{ name: string }> }
    ).tools.map((t) => t.name);
    expect(readTools).toContain("get_next_actions");
    expect(readTools).not.toContain("batch_add_signals");
    expect(readTools).not.toContain("batch_add_intel");

    for (const toolName of ["batch_add_signals", "batch_add_intel"]) {
      const denied = await handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 61,
          method: "tools/call",
          params: { name: toolName, arguments: { items: [] } },
        },
        { agent: readOnlyAgent },
      );
      expect((denied.body?.error as { code?: number } | undefined)?.code).toBe(-32003);
    }

    const nextActionsRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 62,
        method: "tools/call",
        params: {
          name: "get_next_actions",
          arguments: { ownerEmail: "tim@committedcitizens.co.uk", limit: 10 },
        },
      },
      { agent: readOnlyAgent },
    );
    expect(nextActionsRes.status).toBe(200);
    const nextPayload = JSON.parse(
      (nextActionsRes.body?.result as { content: Array<{ text: string }> })
        .content[0].text,
    );
    expect(nextPayload.totalOnHold).toBe(4);
    expect(nextPayload.items[0]?.companyName).toBe("N Brown Group");

    goldMocks.recordGoldAccountSignal.mockClear();
    goldMocks.recordGoldAccountSignal
      .mockResolvedValueOnce({
        signal: {
          id: "sig_1",
          goldAccountId,
          signalType: "leadership_change",
          title: "New CMO appointed",
        },
        deduplicated: false,
      })
      .mockResolvedValueOnce({
        signal: {
          id: "sig_1",
          goldAccountId,
          signalType: "leadership_change",
          title: "New CMO appointed",
        },
        deduplicated: true,
      });

    const batchSignalsRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 63,
        method: "tools/call",
        params: {
          name: "batch_add_signals",
          arguments: {
            items: [
              {
                goldAccountId,
                signalType: "leadership_change",
                title: "New CMO appointed",
              },
              {
                goldAccountId,
                signalType: "leadership_change",
                title: "New CMO appointed",
              },
            ],
          },
        },
      },
      { agent: researchAgent },
    );
    expect(batchSignalsRes.status).toBe(200);
    const batchSignalsPayload = JSON.parse(
      (batchSignalsRes.body?.result as { content: Array<{ text: string }> })
        .content[0].text,
    );
    expect(batchSignalsPayload.succeededCount).toBe(2);
    expect(batchSignalsPayload.deduplicatedCount).toBe(1);
    expect(batchSignalsPayload.failedCount).toBe(0);

    goldMocks.recordGoldAccountIntel.mockClear();
    const batchIntelRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 64,
        method: "tools/call",
        params: {
          name: "batch_add_intel",
          arguments: {
            items: [
              {
                goldAccountId,
                dimension: "tech",
                summary: "Migrating from legacy monolith to composable stack",
              },
            ],
          },
        },
      },
      { agent: researchAgent },
    );
    expect(batchIntelRes.status).toBe(200);
    const batchIntelPayload = JSON.parse(
      (batchIntelRes.body?.result as { content: Array<{ text: string }> })
        .content[0].text,
    );
    expect(batchIntelPayload.succeededCount).toBe(1);

    goldMocks.mutateGoldAccountContact.mockClear();
    const verifyRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 65,
        method: "tools/call",
        params: {
          name: "update_gold_account_contact",
          arguments: {
            goldAccountId,
            operation: "verify",
            contactId,
            sourceNote: "Monthly LinkedIn check confirmed",
          },
        },
      },
      { agent: researchAgent },
    );
    expect(verifyRes.status).toBe(200);
    expect(goldMocks.mutateGoldAccountContact).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        goldAccountId,
        operation: "verify",
        contactId,
      }),
    );

    const { getGoldAccountsNextActions } = await import("@/lib/gold-lists/queries");
    const founderUuid = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const byIdRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 66,
        method: "tools/call",
        params: {
          name: "get_next_actions",
          arguments: { ownerUserId: founderUuid, limit: 15 },
        },
      },
      { agent: readOnlyAgent },
    );
    expect(byIdRes.status).toBe(200);
    expect(getGoldAccountsNextActions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        ownerUserId: founderUuid,
        limit: 15,
      }),
    );
  });

  it("exposes get_weekly_briefing and list_warm_list (read:context), plus upsert_warm_list_item and update_warm_list_item (propose:research)", async () => {
    const readOnlyAgent = createTestAgent(["read:context"]);
    const researchAgent = createTestAgent(["read:context", "propose:research"]);

    const readList = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 70, method: "tools/list" },
      { agent: readOnlyAgent },
    );
    const readTools = (
      readList.body?.result as { tools: Array<{ name: string }> }
    ).tools.map((t) => t.name);
    expect(readTools).toContain("get_weekly_briefing");
    expect(readTools).toContain("list_warm_list");
    expect(readTools).toContain("get_warm_list_reconciliation");
    expect(readTools).not.toContain("upsert_warm_list_item");
    expect(readTools).not.toContain("update_warm_list_item");

    const researchList = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 71, method: "tools/list" },
      { agent: researchAgent },
    );
    const researchTools = (
      researchList.body?.result as { tools: Array<{ name: string }> }
    ).tools.map((t) => t.name);
    expect(researchTools).toContain("get_weekly_briefing");
    expect(researchTools).toContain("list_warm_list");
    expect(researchTools).toContain("get_warm_list_reconciliation");
    expect(researchTools).toContain("upsert_warm_list_item");
    expect(researchTools).toContain("update_warm_list_item");

    for (const toolName of ["upsert_warm_list_item", "update_warm_list_item"]) {
      const denied = await handleMcpJsonRpc(
        {
          jsonrpc: "2.0",
          id: 72,
          method: "tools/call",
          params: {
            name: toolName,
            arguments:
              toolName === "upsert_warm_list_item"
                ? { fullName: "Pete Markey" }
                : { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
          },
        },
        { agent: readOnlyAgent },
      );
      expect((denied.body?.error as { code?: number } | undefined)?.code).toBe(-32003);
    }
  });
});
