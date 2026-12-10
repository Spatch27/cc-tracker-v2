import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  suppressed: true,
  createDraftSpy: vi.fn(),
}));

vi.mock("@/lib/api-auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-auth")>();
  return {
    ...actual,
    authenticateFounderOrAgent: vi.fn(async () => ({
      kind: "human" as const,
      founder: {
        userId: "11111111-1111-4111-8111-111111111111",
        email: "tim@committedcitizens.co.uk",
        name: "Tim",
        role: "founder",
      },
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
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: "22222222-2222-4222-8222-222222222222",
                fullName: "Blocked Prospect",
                contactSuppressed: state.suppressed,
              },
            ],
          }),
        }),
      }),
    }),
  };
});

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/governance/messages", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/governance/messages")>();
  return {
    ...actual,
    createDrizzleMessageStore: () => ({
      create: async (input: Record<string, unknown>) => ({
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
      }),
      getById: async () => null,
      findByExecutionKey: async () => null,
      update: async () => {
        throw new Error("not implemented");
      },
    }),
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

import { POST } from "@/app/api/messages/route";

describe("POST /api/messages Do Not Contact guard", () => {
  beforeEach(() => {
    state.createDraftSpy.mockClear();
  });

  it("rejects message draft creation for Do Not Contact contacts with HTTP 409", async () => {
    state.suppressed = true;
    const req = new Request("http://localhost/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        breakfastEventId: "33333333-3333-4333-8333-333333333333",
        folkPersonLinkId: "22222222-2222-4222-8222-222222222222",
        senderUserId: "11111111-1111-4111-8111-111111111111",
        recipientName: "Blocked Prospect",
        recipientAddress: "blocked@example.com",
        channel: "email",
        subject: "Invitation: London CMO Breakfast",
        body: "Hi there",
      }),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(409);
    expect(data.error).toContain("Do Not Contact");
    expect(state.createDraftSpy).not.toHaveBeenCalled();
  });

  it("allows draft creation for non-suppressed contacts", async () => {
    state.suppressed = false;
    const req = new Request("http://localhost/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        breakfastEventId: "33333333-3333-4333-8333-333333333333",
        folkPersonLinkId: "22222222-2222-4222-8222-222222222222",
        senderUserId: "11111111-1111-4111-8111-111111111111",
        recipientName: "Allowed Prospect",
        recipientAddress: "allowed@example.com",
        channel: "email",
        subject: "Invitation: London CMO Breakfast",
        body: "Hi there",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    expect(state.createDraftSpy).toHaveBeenCalledTimes(1);
  });
});
