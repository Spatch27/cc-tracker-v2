import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "@/db";
import type { FolkClientInterface, FolkCompany, FolkPerson } from "@/lib/folk/types";
import {
  ApprovalRequiredError,
  ApprovalStaleError,
  detectFolkFieldConflicts,
  DisallowedFolkFieldError,
  ForbiddenGovernanceActionError,
  isCreatePersonProposal,
  ProposalConflictError,
  ProposalGovernanceService,
  UnsupportedTrackerProposalError,
  type ChangeProposalRecord,
  type ProposalStore,
} from "@/lib/governance/proposals";
import { applyTrackerProposalMutation } from "@/lib/governance/tracker-apply";

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

function createInMemoryProposalStore(): ProposalStore {
  const rows = new Map<string, ChangeProposalRecord>();
  return {
    async create(input) {
      const now = new Date();
      const record: ChangeProposalRecord = {
        ...input,
        id: randomUUID(),
        reviewedByUserId: null,
        reviewedAt: null,
        reviewNote: null,
        appliedAt: null,
        applyError: null,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(record.id, record);
      return record;
    },
    async getById(id) {
      return rows.get(id) ?? null;
    },
    async findByIdempotencyKey(key) {
      for (const r of rows.values()) {
        if (r.idempotencyKey === key) return r;
      }
      return null;
    },
    async update(id, patch) {
      const existing = rows.get(id);
      if (!existing) throw new Error("Not found");
      const updated = { ...existing, ...patch, updatedAt: new Date() };
      rows.set(id, updated);
      return updated;
    },
  };
}

function createFakeFolkClient(
  person: FolkPerson,
  overrides?: {
    listPeople?: FolkClientInterface["listPeople"];
    getCompany?: FolkClientInterface["getCompany"];
    updateCompany?: FolkClientInterface["updateCompany"];
  },
): FolkClientInterface {
  let currentPerson = { ...person };
  return {
    listUsers: vi.fn(),
    listGroups: vi.fn(),
    listGroupCustomFields: vi.fn(),
    listPeople:
      overrides?.listPeople ??
      vi.fn(async () => ({ items: [], rawEnvelopeKeys: [] })),
    getPerson: vi.fn(async () => currentPerson),
    listCompanies: vi.fn(),
    getCompany: overrides?.getCompany ?? vi.fn(),
    listNotes: vi.fn(),
    listInteractions: vi.fn(),
    getInteraction: vi.fn(),
    createPerson: vi.fn(async (input) => ({
      id: "per_created_999",
      firstName: input.firstName ?? null,
      lastName: input.lastName ?? null,
      fullName: input.fullName ?? "Created Person",
      emails: input.emails ?? [],
      phones: [],
      jobTitle: input.jobTitle ?? null,
      urls: input.urls ?? [],
      companies: [],
      groups: [],
    })),
    updatePerson: vi.fn(async (_id, patch) => {
      currentPerson = { ...currentPerson, ...patch };
      return currentPerson;
    }),
    updateCompany:
      overrides?.updateCompany ??
      vi.fn(async (id, patch) => ({
        id,
        name: patch.name ?? "Acme Ltd",
        description: patch.description ?? null,
        urls: patch.urls ?? [],
        industries: patch.industries ?? [],
        groups: [],
      })),
    createNote: vi.fn(),
    createInteraction: vi.fn(),
  };
}

describe("proposal governance (Phase 1 exit check)", () => {
  const basePerson: FolkPerson = {
    id: "per_123",
    firstName: "Jane",
    lastName: "Doe",
    fullName: "Jane Doe",
    emails: ["jane@acme.com"],
    phones: [],
    jobTitle: "Head of Marketing",
    urls: [],
    companies: [],
    groups: [],
  };

  it("blocks Folk writes until a human founder explicitly approves", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const folkClient = createFakeFolkClient(basePerson);

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "per_123",
      folkRecordId: "per_123",
      proposedByAgentId: "agent_1",
      summary: "Promoted to CMO",
      proposedChangesJson: { jobTitle: "Chief Marketing Officer" },
      baseSnapshotJson: { jobTitle: "Head of Marketing" },
    });

    expect(proposal.status).toBe("pending_review");

    await expect(
      service.approveProposal({
        proposalId: proposal.id,
        approverUserId: "agent_1",
        actorType: "agent",
      }),
    ).rejects.toBeInstanceOf(ForbiddenGovernanceActionError);

    await expect(
      service.applyApprovedProposal({
        proposalId: proposal.id,
        folkClient,
      }),
    ).rejects.toBeInstanceOf(ApprovalRequiredError);

    expect(folkClient.updatePerson).not.toHaveBeenCalled();
  });

  it("invalidates approval when proposal changes are edited and checks expected hash", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "per_123",
      folkRecordId: "per_123",
      summary: "Update title",
      proposedChangesJson: { jobTitle: "VP Marketing" },
      baseSnapshotJson: { jobTitle: "Head of Marketing" },
    });

    const approved = await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
      expectedPayloadHash: proposal.payloadHash,
    });
    expect(approved.status).toBe("approved");

    const edited = await service.editProposal(proposal.id, {
      proposedChangesJson: { jobTitle: "CMO" },
    });
    expect(edited.status).toBe("pending_review");
    expect(edited.reviewedByUserId).toBeNull();

    await expect(
      service.approveProposal({
        proposalId: proposal.id,
        approverUserId: "founder_tim",
        actorType: "human",
        expectedPayloadHash: proposal.payloadHash,
      }),
    ).rejects.toBeInstanceOf(ApprovalStaleError);
  });

  it("routes live Folk drift to conflict without overwriting Folk", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const driftedPerson: FolkPerson = {
      ...basePerson,
      jobTitle: "SVP Marketing", // changed in Folk since proposal snapshot
    };
    const folkClient = createFakeFolkClient(driftedPerson);

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "per_123",
      folkRecordId: "per_123",
      summary: "Update title to CMO",
      proposedChangesJson: { jobTitle: "CMO" },
      baseSnapshotJson: { jobTitle: "Head of Marketing" },
    });

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_ben",
      actorType: "human",
    });

    const result = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
      idempotencyKey: "apply-1",
    });

    expect(result.outcome).toBe("conflict");
    expect(result.proposal.status).toBe("conflict");
    expect(result.conflicts?.[0]?.liveFolkValue).toBe("SVP Marketing");
    expect(folkClient.updatePerson).not.toHaveBeenCalled();
  });

  it("applies approved non-conflicting change once and deduplicates retries", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const folkClient = createFakeFolkClient(basePerson);

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "per_123",
      folkRecordId: "per_123",
      summary: "Update title to CMO",
      proposedChangesJson: { jobTitle: "CMO" },
      baseSnapshotJson: { jobTitle: "Head of Marketing" },
    });

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });

    const first = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
      idempotencyKey: "idem-123",
    });
    expect(first.outcome).toBe("applied");
    expect(folkClient.updatePerson).toHaveBeenCalledTimes(1);

    const retry = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
      idempotencyKey: "idem-123",
    });
    expect(retry.outcome).toBe("already_applied");
    expect(folkClient.updatePerson).toHaveBeenCalledTimes(1);
  });

  it("gates create_person proposals until founder approval and creates Folk contact with read-back", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const folkClient = createFakeFolkClient(basePerson);

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "new:bristol-invitee-1",
      folkRecordId: null,
      proposedByAgentId: "agent_1",
      summary: "Create Folk person: Alex Candidate",
      proposedChangesJson: {
        _operation: "create_person",
        _targetBreakfastEventId: "evt_bristol",
        fullName: "Alex Candidate",
        jobTitle: "CMO",
        emails: ["alex@example.com"],
      },
      baseSnapshotJson: {},
    });

    await expect(
      service.applyApprovedProposal({
        proposalId: proposal.id,
        folkClient,
      }),
    ).rejects.toBeInstanceOf(ApprovalRequiredError);
    expect(folkClient.createPerson).not.toHaveBeenCalled();

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });

    const applied = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
      idempotencyKey: "create-1",
    });
    expect(applied.outcome).toBe("applied");
    expect(applied.createdFolkId).toBe("per_created_999");
    expect(applied.proposal.folkRecordId).toBe("per_created_999");
    expect(folkClient.createPerson).toHaveBeenCalledTimes(1);
    expect(folkClient.createPerson).toHaveBeenCalledWith({
      fullName: "Alex Candidate",
      jobTitle: "CMO",
      emails: ["alex@example.com"],
    });
    expect(folkClient.getPerson).toHaveBeenCalledWith("per_created_999");
  });

  it("resolves a conflicted Folk proposal using refreshed snapshot and applies cleanly", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const driftedPerson: FolkPerson = {
      ...basePerson,
      jobTitle: "SVP Marketing",
    };
    const folkClient = createFakeFolkClient(driftedPerson);

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "per_123",
      folkRecordId: "per_123",
      summary: "Update title",
      proposedChangesJson: { jobTitle: "Chief Marketing Officer" },
      baseSnapshotJson: { jobTitle: "Head of Marketing" },
    });

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });
    const firstTry = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
    });
    expect(firstTry.outcome).toBe("conflict");

    const resolved = await service.resolveConflictAndApply({
      proposalId: proposal.id,
      approverUserId: "founder_ben",
      actorType: "human",
      resolvedChangesJson: { jobTitle: "Chief Marketing Officer" },
      refreshedBaseSnapshotJson: { jobTitle: "SVP Marketing" },
      folkClient,
      idempotencyKey: "resolve-1",
    });

    expect(resolved.outcome).toBe("applied");
    expect(resolved.proposal.status).toBe("applied");
    expect(folkClient.updatePerson).toHaveBeenCalledWith("per_123", {
      jobTitle: "Chief Marketing Officer",
    });
  });

  it("keeps proposal approved when tracker apply fails and succeeds on retry", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const folkClient = createFakeFolkClient(basePerson);

    const proposal = await service.createProposal({
      targetSystem: "tracker",
      entityType: "breakfast_event",
      entityId: "inv_123",
      summary: "Mark as interested next time",
      proposedChangesJson: {
        eventId: "evt_1",
        invitationId: "inv_123",
        responseStatus: "interested_next_time",
      },
      baseSnapshotJson: {
        responseStatus: "invited",
      },
    });

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });

    await expect(
      service.applyApprovedProposal({
        proposalId: proposal.id,
        folkClient,
        applyTrackerChange: async () => {
          throw new Error("Simulated invitee update failure");
        },
      }),
    ).rejects.toThrow("Simulated invitee update failure");

    const afterFailure = await store.getById(proposal.id);
    expect(afterFailure?.status).toBe("approved");
    expect(afterFailure?.appliedAt).toBeNull();
    expect(afterFailure?.applyError).toBe("Simulated invitee update failure");

    const applyTrackerChange = vi.fn(async () => ({ applied: true }));
    const retried = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
      applyTrackerChange,
    });

    expect(applyTrackerChange).toHaveBeenCalledTimes(1);
    expect(retried.outcome).toBe("applied");
    expect(retried.proposal.status).toBe("applied");
    expect(retried.proposal.applyError).toBeNull();
  });

  it("flags ProposalConflictError as status conflict without mutating tracker state", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const folkClient = createFakeFolkClient(basePerson);

    const proposal = await service.createProposal({
      targetSystem: "tracker",
      entityType: "breakfast_event",
      entityId: "inv_stale",
      summary: "Update stale invitee",
      proposedChangesJson: {
        _operation: "update_breakfast_invitation_status",
        _eventId: "evt_1",
        _invitationId: "inv_stale",
        responseStatus: "interested_next_time",
      },
      baseSnapshotJson: {
        responseStatus: "no_response",
      },
    });

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });

    const result = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
      applyTrackerChange: async () => {
        throw new ProposalConflictError(
          "Invitee changed since proposed (was no_response, now accepted)",
          [
            {
              field: "responseStatus",
              baseValue: "no_response",
              liveFolkValue: "accepted",
              proposedValue: "interested_next_time",
            },
          ],
        );
      },
    });

    expect(result.outcome).toBe("conflict");
    expect(result.proposal.status).toBe("conflict");
    expect(result.proposal.applyError).toContain("Invitee changed since proposed");
    expect(result.conflicts?.[0]?.liveFolkValue).toBe("accepted");
  });

  it("blocks duplicate create_person by email and flags conflict with duplicateMatches", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const existingMatch: FolkPerson = {
      ...basePerson,
      id: "per_existing_email",
      fullName: "Jane Doe",
      emails: ["jane@acme.com"],
      companies: [{ id: "cmp_1", name: "Acme Ltd" }],
      urls: ["https://www.linkedin.com/in/janedoe"],
    };
    const folkClient = createFakeFolkClient(basePerson, {
      listPeople: vi.fn(async () => ({
        items: [existingMatch],
        rawEnvelopeKeys: [],
      })),
    });

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "new:dup-email",
      folkRecordId: null,
      summary: "Create Jane Doe",
      proposedChangesJson: {
        _operation: "create_person",
        fullName: "J. Doe",
        emails: ["JANE@acme.com"],
      },
      baseSnapshotJson: {},
    });

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });

    const result = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
    });

    expect(result.outcome).toBe("conflict");
    expect(result.proposal.status).toBe("conflict");
    expect(result.duplicateMatches).toHaveLength(1);
    expect(result.duplicateMatches?.[0]).toMatchObject({
      folkPersonId: "per_existing_email",
      matchReason: "email",
      companyName: "Acme Ltd",
    });
    expect(folkClient.createPerson).not.toHaveBeenCalled();
  });

  it("blocks duplicate create_person by full name unless allowDuplicateCreate is explicitly passed", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const existingMatch: FolkPerson = {
      ...basePerson,
      id: "per_existing_name",
      fullName: "Alex Mercer",
      emails: [],
    };
    const folkClient = createFakeFolkClient(basePerson, {
      listPeople: vi.fn(async () => ({
        items: [existingMatch],
        rawEnvelopeKeys: [],
      })),
    });

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "new:dup-name",
      folkRecordId: null,
      summary: "Create Alex Mercer",
      proposedChangesJson: {
        _operation: "create_person",
        fullName: "  alex   mercer ",
        jobTitle: "CMO",
      },
      baseSnapshotJson: {},
    });

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_ben",
      actorType: "human",
    });

    const blocked = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
    });
    expect(blocked.outcome).toBe("conflict");
    expect(blocked.duplicateMatches?.[0]?.matchReason).toBe("fullName");
    expect(folkClient.createPerson).not.toHaveBeenCalled();

    const overridden = await service.resolveConflictAndApply({
      proposalId: proposal.id,
      approverUserId: "founder_ben",
      actorType: "human",
      resolvedChangesJson: proposal.proposedChangesJson,
      refreshedBaseSnapshotJson: {},
      folkClient,
      allowDuplicateCreate: true,
    });
    expect(overridden.outcome).toBe("applied");
    expect(overridden.createdFolkId).toBe("per_created_999");
    expect(folkClient.createPerson).toHaveBeenCalledTimes(1);
  });

  it("rejects disallowed Folk fields on createProposal, editProposal, and legacy approved records", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const folkClient = createFakeFolkClient(basePerson);

    await expect(
      service.createProposal({
        targetSystem: "folk",
        entityType: "person",
        entityId: "per_123",
        folkRecordId: "per_123",
        summary: "Disallowed custom field",
        proposedChangesJson: { customFieldValues: { tier: "Gold" } },
        baseSnapshotJson: {},
      }),
    ).rejects.toBeInstanceOf(DisallowedFolkFieldError);

    await expect(
      service.createProposal({
        targetSystem: "folk",
        entityType: "company",
        entityId: "cmp_1",
        folkRecordId: "cmp_1",
        summary: "Disallowed warning key",
        proposedChangesJson: { sourceTab: "Tim ABM" },
        baseSnapshotJson: {},
      }),
    ).rejects.toBeInstanceOf(DisallowedFolkFieldError);

    const valid = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "per_123",
      folkRecordId: "per_123",
      summary: "Valid title change",
      proposedChangesJson: { jobTitle: "CMO" },
      baseSnapshotJson: { jobTitle: "Head of Marketing" },
    });

    await expect(
      service.editProposal(valid.id, {
        proposedChangesJson: { customFieldValues: { sneaky: true } },
      }),
    ).rejects.toBeInstanceOf(DisallowedFolkFieldError);

    // Simulate a pre-existing approved record bypassing create-time checks
    const legacyBad = await store.create({
      targetSystem: "folk",
      entityType: "person",
      entityId: "per_123",
      folkRecordId: "per_123",
      proposedByAgentId: "agent_1",
      proposedByUserId: null,
      summary: "Legacy invalid field",
      proposedChangesJson: { customFieldValues: { bad: 1 } },
      baseSnapshotJson: {},
      payloadHash:
        "badhash",
      sourceUrl: null,
      sourceNote: null,
      factType: "verified",
      evidenceDate: null,
      observedAt: new Date(),
      status: "approved",
      idempotencyKey: null,
    });
    // Ensure hash check passes so validation check itself runs on apply
    const editedForHash = {
      ...legacyBad,
      payloadHash: (
        await import("@/lib/governance/hashing")
      ).computeProposalHash({
        targetSystem: "folk",
        entityType: "person",
        entityId: "per_123",
        folkRecordId: "per_123",
        proposedChangesJson: { customFieldValues: { bad: 1 } },
      }),
    };
    await store.update(legacyBad.id, { payloadHash: editedForHash.payloadHash });

    await expect(
      service.applyApprovedProposal({
        proposalId: legacyBad.id,
        folkClient,
      }),
    ).rejects.toBeInstanceOf(DisallowedFolkFieldError);

    expect(folkClient.updatePerson).not.toHaveBeenCalled();
    expect(folkClient.updateCompany).not.toHaveBeenCalled();
  });

  it("allows valid Folk company updates with only allowlisted fields", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const liveCompany: FolkCompany = {
      id: "cmp_55",
      name: "Northwind Ltd",
      description: "Old desc",
      urls: ["https://northwind.test"],
      industries: ["Retail"],
      groups: [],
    };
    const updateCompany = vi.fn(async (_id, patch) => ({
      ...liveCompany,
      ...patch,
    }));
    const folkClient = createFakeFolkClient(basePerson, {
      getCompany: vi.fn(async () => liveCompany),
      updateCompany,
    });

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "company",
      entityId: "cmp_55",
      folkRecordId: "cmp_55",
      summary: "Update company industries and description",
      proposedChangesJson: {
        description: "Updated B2C group",
        industries: ["Retail", "Consumer"],
      },
      baseSnapshotJson: {
        description: "Old desc",
        industries: ["Retail"],
      },
    });

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });

    const res = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
    });

    expect(res.outcome).toBe("applied");
    expect(updateCompany).toHaveBeenCalledWith("cmp_55", {
      description: "Updated B2C group",
      industries: ["Retail", "Consumer"],
    });
  });

  it("refuses to mark tracker proposals as applied if no apply handler or no DB change occurred", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const folkClient = createFakeFolkClient(basePerson);

    const p1 = await service.createProposal({
      targetSystem: "tracker",
      entityType: "breakfast_event",
      entityId: "11111111-1111-4111-8111-111111111111",
      summary: "Update Bristol venue booking",
      proposedChangesJson: { venueName: "Harbour Hotel" },
      baseSnapshotJson: {},
    });
    await service.approveProposal({
      proposalId: p1.id,
      approverUserId: "founder_ben",
      actorType: "human",
    });

    await expect(
      service.applyApprovedProposal({ proposalId: p1.id, folkClient }),
    ).rejects.toBeInstanceOf(UnsupportedTrackerProposalError);
    const afterMissingHandler = await store.getById(p1.id);
    expect(afterMissingHandler?.status).toBe("approved");
    expect(afterMissingHandler?.appliedAt).toBeNull();
    expect(afterMissingHandler?.applyError).toContain("No tracker apply handler");

    await expect(
      service.applyApprovedProposal({
        proposalId: p1.id,
        folkClient,
        applyTrackerChange: async () => null,
      }),
    ).rejects.toBeInstanceOf(UnsupportedTrackerProposalError);
    const afterNoop = await store.getById(p1.id);
    expect(afterNoop?.status).toBe("approved");
    expect(afterNoop?.appliedAt).toBeNull();
    expect(afterNoop?.applyError).toContain("made no database changes");
  });

  it("applies breakfast_event venue & booking proposals cleanly and rejects unsupported fields", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const eventId = "11111111-1111-4111-8111-111111111111";

    const updateSetSpy = vi.fn(() => ({
      where: vi.fn(async () => []),
    }));
    const fakeDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: eventId }],
          }),
        }),
      }),
      update: vi.fn(() => ({
        set: updateSetSpy,
      })),
    } as unknown as AppDatabase;

    const bookingProposal = await service.createProposal({
      targetSystem: "tracker",
      entityType: "breakfast_event",
      entityId: eventId,
      summary: "Update Bristol venue booking & deposit",
      proposedChangesJson: {
        venueName: "Harbour Hotel Bristol",
        venueAddress: "55 Corn St, Bristol",
        bookingStatus: "confirmed",
        depositAmountPence: 50000,
        depositPaid: true,
      },
      baseSnapshotJson: {
        venueName: null,
        bookingStatus: "unconfirmed",
      },
    });

    const effect = await applyTrackerProposalMutation(fakeDb, {
      proposal: bookingProposal,
      founderUserId: "founder_ben",
    });

    expect(effect).toEqual({
      entityType: "breakfast_event",
      eventId,
      updatedFields: [
        "venueName",
        "venueAddress",
        "bookingStatus",
        "depositAmountPence",
        "depositPaid",
      ],
    });
    expect(updateSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        venueName: "Harbour Hotel Bristol",
        venueAddress: "55 Corn St, Bristol",
        bookingStatus: "confirmed",
        depositAmountPence: 50000,
        depositPaid: true,
      }),
    );

    const badEventProposal = await service.createProposal({
      targetSystem: "tracker",
      entityType: "breakfast_event",
      entityId: eventId,
      summary: "Unsupported field",
      proposedChangesJson: { unknownVenueColumn: "bad" },
      baseSnapshotJson: {},
    });

    await expect(
      applyTrackerProposalMutation(fakeDb, {
        proposal: badEventProposal,
        founderUserId: "founder_ben",
      }),
    ).rejects.toBeInstanceOf(UnsupportedTrackerProposalError);

    const badGoldProposal = await service.createProposal({
      targetSystem: "tracker",
      entityType: "gold_account",
      entityId: "22222222-2222-4222-8222-222222222222",
      summary: "Unsupported gold field",
      proposedChangesJson: { randomField: 123 },
      baseSnapshotJson: {},
    });

    await expect(
      applyTrackerProposalMutation(fakeDb, {
        proposal: badGoldProposal,
        founderUserId: "founder_ben",
      }),
    ).rejects.toBeInstanceOf(UnsupportedTrackerProposalError);
  });

  it("treats equivalent empty values and whitespace as no drift, while still catching real Folk notes", async () => {
    // 1. missing/null description in baseSnapshot vs empty/whitespace string in live Folk -> 0 conflicts
    expect(
      detectFolkFieldConflicts({
        proposedChanges: { description: "New note from Grok Bot" },
        baseSnapshot: {},
        liveRecord: { description: "   " },
      }),
    ).toEqual([]);

    expect(
      detectFolkFieldConflicts({
        proposedChanges: { description: "New note from Grok Bot" },
        baseSnapshot: { description: null },
        liveRecord: { description: "" },
      }),
    ).toEqual([]);

    // 2. missing/null emails vs empty array [] in live Folk -> 0 conflicts
    expect(
      detectFolkFieldConflicts({
        proposedChanges: { emails: ["new@example.com"] },
        baseSnapshot: {},
        liveRecord: { emails: [] },
      }),
    ).toEqual([]);

    expect(
      detectFolkFieldConflicts({
        proposedChanges: { emails: ["new@example.com"] },
        baseSnapshot: { emails: null },
        liveRecord: { emails: [] },
      }),
    ).toEqual([]);

    // 3. trailing whitespace differences -> 0 conflicts
    expect(
      detectFolkFieldConflicts({
        proposedChanges: { jobTitle: "CMO" },
        baseSnapshot: { jobTitle: "Head of Marketing" },
        liveRecord: { jobTitle: "Head of Marketing " },
      }),
    ).toEqual([]);

    // 4. End-to-end applyApprovedProposal succeeds when snapshot omitted empty description vs live Folk ""
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const emptyDescPerson: FolkPerson = {
      ...basePerson,
      description: "",
    };
    const folkClient = createFakeFolkClient(emptyDescPerson);

    const cleanProposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "per_123",
      folkRecordId: "per_123",
      summary: "Jo Monro note update",
      proposedChangesJson: { description: "15 Dec 2026: Head of Marketing" },
      baseSnapshotJson: { fullName: "Jo Monro", jobTitle: "Head of Marketing" },
    });
    await service.approveProposal({
      proposalId: cleanProposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });
    const applied = await service.applyApprovedProposal({
      proposalId: cleanProposal.id,
      folkClient,
    });
    expect(applied.outcome).toBe("applied");
    expect(folkClient.updatePerson).toHaveBeenCalledWith("per_123", {
      description: "15 Dec 2026: Head of Marketing",
    });

    // 5. Real drift (non-empty note in Folk) still flags a conflict and does not overwrite Folk
    const existingNotePerson: FolkPerson = {
      ...basePerson,
      description: "Existing Folk note",
    };
    const conflictFolkClient = createFakeFolkClient(existingNotePerson);
    const conflictProposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "per_123",
      folkRecordId: "per_123",
      summary: "Note update when Folk already has a note",
      proposedChangesJson: { description: "New note" },
      baseSnapshotJson: {},
    });
    await service.approveProposal({
      proposalId: conflictProposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });
    const conflicted = await service.applyApprovedProposal({
      proposalId: conflictProposal.id,
      folkClient: conflictFolkClient,
    });
    expect(conflicted.outcome).toBe("conflict");
    expect(conflicted.conflicts?.[0]?.liveFolkValue).toBe("Existing Folk note");
    expect(conflicted.liveRecord).toMatchObject({
      id: "per_123",
      description: "Existing Folk note",
    });
    expect(conflicted.proposal.applyError).toContain("Notes / Description");
    expect(conflictFolkClient.updatePerson).not.toHaveBeenCalled();

    // Appending new notes to existing live Folk description succeeds with refreshed liveRecord
    const appended = await service.resolveConflictAndApply({
      proposalId: conflictProposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
      resolvedChangesJson: {
        description: "Existing Folk note\n\nNew note",
      },
      refreshedBaseSnapshotJson: conflicted.liveRecord!,
      folkClient: conflictFolkClient,
    });
    expect(appended.outcome).toBe("applied");
    expect(conflictFolkClient.updatePerson).toHaveBeenCalledWith("per_123", {
      description: "Existing Folk note\n\nNew note",
    });
  });

  it("treats entityId 'new' and placeholder folkRecordId 'new' as create-person proposals instead of calling GET /people/new", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const folkClient = createFakeFolkClient(basePerson);

    const proposal = await service.createProposal({
      targetSystem: "folk",
      entityType: "person",
      entityId: "new",
      folkRecordId: "new",
      summary: "Create Niki Ratcliffe at N Brown Group",
      proposedChangesJson: {
        fullName: "Niki Ratcliffe",
        jobTitle: "CMO",
        emails: ["niki@nbrowngroup.co.uk"],
        companies: [{ id: "cmp_nbrown", name: "N Brown Group" }],
      },
      baseSnapshotJson: {},
    });

    expect(proposal.folkRecordId).toBeNull();
    expect(isCreatePersonProposal(proposal)).toBe(true);

    await service.approveProposal({
      proposalId: proposal.id,
      approverUserId: "founder_tim",
      actorType: "human",
    });

    const applied = await service.applyApprovedProposal({
      proposalId: proposal.id,
      folkClient,
    });

    expect(applied.outcome).toBe("applied");
    expect(applied.createdFolkId).toBe("per_created_999");
    expect(folkClient.createPerson).toHaveBeenCalledWith({
      fullName: "Niki Ratcliffe",
      jobTitle: "CMO",
      emails: ["niki@nbrowngroup.co.uk"],
      companies: [{ id: "cmp_nbrown", name: "N Brown Group" }],
    });
    expect(folkClient.getPerson).not.toHaveBeenCalledWith("new");
    expect(folkClient.getPerson).toHaveBeenCalledWith("per_created_999");
  });

  it("relinks gold_account folkCompanyLinkId by UUID or Folk ID and detects conflicts", async () => {
    const store = createInMemoryProposalStore();
    const service = new ProposalGovernanceService(store);
    const goldAccountId = "33333333-3333-4333-8333-333333333333";
    const oldCompanyLinkId = "44444444-4444-4444-8444-444444444444";
    const newCompanyLinkId = "55555555-5555-4555-8555-555555555555";
    const fetchedCompanyLinkId = "66666666-6666-4666-8666-666666666666";

    function makeFakeDb(
      selectQueue: unknown[][],
      insertReturningRow?: { id: string; name: string; folkCompanyId: string },
    ) {
      const updateSetSpy = vi.fn(() => ({
        where: vi.fn(async () => []),
      }));
      const insertValuesSpy = vi.fn(() => ({
        onConflictDoUpdate: vi.fn(() => ({
          returning: vi.fn(async () =>
            insertReturningRow ? [insertReturningRow] : [],
          ),
        })),
      }));
      const fakeDb = {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => selectQueue.shift() ?? [],
            }),
          }),
        }),
        insert: vi.fn(() => ({
          values: insertValuesSpy,
        })),
        update: vi.fn(() => ({
          set: updateSetSpy,
        })),
      } as unknown as AppDatabase;
      return { fakeDb, updateSetSpy, insertValuesSpy };
    }

    // 1. Relinking by local folk_companies_link UUID succeeds
    const { fakeDb: db1, updateSetSpy: update1 } = makeFakeDb([
      [{ id: goldAccountId, folkCompanyLinkId: oldCompanyLinkId }],
      [
        {
          id: newCompanyLinkId,
          name: "Liberty London",
          folkCompanyId: "cmp_liberty_london",
        },
      ],
      [], // no other gold account uses newCompanyLinkId
    ]);

    const uuidProposal = await service.createProposal({
      targetSystem: "tracker",
      entityType: "gold_account",
      entityId: goldAccountId,
      summary: "Switch Liberty to Liberty London",
      proposedChangesJson: { folkCompanyLinkId: newCompanyLinkId },
      baseSnapshotJson: { folkCompanyLinkId: oldCompanyLinkId },
    });

    const uuidEffect = await applyTrackerProposalMutation(db1, {
      proposal: uuidProposal,
      founderUserId: "founder_tim",
    });

    expect(uuidEffect).toEqual({
      entityType: "gold_account",
      goldAccountId,
      updatedFields: ["folkCompanyLinkId"],
    });
    expect(update1).toHaveBeenCalledWith(
      expect.objectContaining({
        folkCompanyLinkId: newCompanyLinkId,
      }),
    );

    // 2. Relinking by Folk cmp_... ID fetches from Folk and upserts locally when uncached
    const liveLibertyLondon: FolkCompany = {
      id: "cmp_liberty_live",
      name: "Liberty London",
      urls: ["https://www.libertylondon.com"],
      industries: [],
      groups: [],
    };
    const folkClient = createFakeFolkClient(basePerson, {
      getCompany: vi.fn(async () => liveLibertyLondon),
    });
    const { fakeDb: db2, updateSetSpy: update2, insertValuesSpy: insert2 } =
      makeFakeDb(
        [
          [{ id: goldAccountId, folkCompanyLinkId: oldCompanyLinkId }],
          [], // not cached yet in folk_companies_link
          [], // no conflicting gold account
        ],
        {
          id: fetchedCompanyLinkId,
          name: "Liberty London",
          folkCompanyId: "cmp_liberty_live",
        },
      );

    const folkIdProposal = await service.createProposal({
      targetSystem: "tracker",
      entityType: "gold_account",
      entityId: goldAccountId,
      summary: "Switch to Liberty London by Folk ID",
      proposedChangesJson: { folkCompanyLinkId: "cmp_liberty_live" },
      baseSnapshotJson: { folkCompanyLinkId: oldCompanyLinkId },
    });

    const folkIdEffect = await applyTrackerProposalMutation(db2, {
      proposal: folkIdProposal,
      founderUserId: "founder_tim",
      folkClient,
    });

    expect(folkClient.getCompany).toHaveBeenCalledWith("cmp_liberty_live");
    expect(insert2).toHaveBeenCalledWith(
      expect.objectContaining({
        folkCompanyId: "cmp_liberty_live",
        name: "Liberty London",
        domain: "libertylondon.com",
      }),
    );
    expect(update2).toHaveBeenCalledWith(
      expect.objectContaining({
        folkCompanyLinkId: fetchedCompanyLinkId,
      }),
    );
    expect(folkIdEffect).toEqual({
      entityType: "gold_account",
      goldAccountId,
      updatedFields: ["folkCompanyLinkId"],
    });

    // 3. Relinking when another gold account already owns the target company rejects with ProposalConflictError
    const otherGoldAccountId = "77777777-7777-4777-8777-777777777777";
    const { fakeDb: db3, updateSetSpy: update3 } = makeFakeDb([
      [{ id: goldAccountId, folkCompanyLinkId: oldCompanyLinkId }],
      [
        {
          id: newCompanyLinkId,
          name: "Liberty London",
          folkCompanyId: "cmp_liberty_london",
        },
      ],
      [{ id: otherGoldAccountId }],
    ]);

    await expect(
      applyTrackerProposalMutation(db3, {
        proposal: uuidProposal,
        founderUserId: "founder_tim",
      }),
    ).rejects.toBeInstanceOf(ProposalConflictError);
    expect(update3).not.toHaveBeenCalled();

    // 4. Relinking to an unknown UUID rejects cleanly with UnsupportedTrackerProposalError
    const { fakeDb: db4 } = makeFakeDb([
      [{ id: goldAccountId, folkCompanyLinkId: oldCompanyLinkId }],
      [],
    ]);
    const missingProposal = await service.createProposal({
      targetSystem: "tracker",
      entityType: "gold_account",
      entityId: goldAccountId,
      summary: "Unknown UUID",
      proposedChangesJson: {
        folkCompanyLinkId: "88888888-8888-4888-8888-888888888888",
      },
      baseSnapshotJson: {},
    });

    await expect(
      applyTrackerProposalMutation(db4, {
        proposal: missingProposal,
        founderUserId: "founder_tim",
      }),
    ).rejects.toBeInstanceOf(UnsupportedTrackerProposalError);
  });
});
