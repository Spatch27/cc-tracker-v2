import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { FolkApiError } from "@/lib/folk/client";
import {
  isAuthorizedCronRequest,
  isBlankOnlyDriftConflict,
  runFolkReconciliation,
} from "@/lib/folk/reconcile";
import type { FolkClientInterface, FolkCompany, FolkPerson } from "@/lib/folk/types";
import type { ChangeProposalRecord, ProposalStore } from "@/lib/governance/proposals";

function createInMemoryProposalStore(): {
  store: ProposalStore;
  rows: ChangeProposalRecord[];
} {
  const rows: ChangeProposalRecord[] = [];
  const store: ProposalStore = {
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
      rows.push(record);
      return record;
    },
    async getById(id) {
      return rows.find((r) => r.id === id) ?? null;
    },
    async findByIdempotencyKey(key) {
      return rows.find((r) => r.idempotencyKey === key) ?? null;
    },
    async update(id, patch) {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx === -1) throw new Error("Not found");
      rows[idx] = { ...rows[idx], ...patch, updatedAt: new Date() };
      return rows[idx];
    },
  };
  return { store, rows };
}

function makeFakeFolkClient(overrides: {
  getPerson?: FolkClientInterface["getPerson"];
  getCompany?: FolkClientInterface["getCompany"];
}): FolkClientInterface {
  return {
    listUsers: vi.fn(),
    listGroups: vi.fn(),
    listGroupCustomFields: vi.fn(),
    listPeople: vi.fn(),
    getPerson: overrides.getPerson ?? vi.fn(),
    listCompanies: vi.fn(),
    getCompany: overrides.getCompany ?? vi.fn(),
    listNotes: vi.fn(),
    listInteractions: vi.fn(),
    getInteraction: vi.fn(),
    createPerson: vi.fn(),
    updatePerson: vi.fn(),
    updateCompany: vi.fn(),
    createNote: vi.fn(),
    createInteraction: vi.fn(),
  };
}

describe("Folk reconciliation engine (Phase 4)", () => {
  it("reports succeeded with 0 conflicts when Tracker matches live Folk", async () => {
    const { store, rows } = createInMemoryProposalStore();
    const livePerson: FolkPerson = {
      id: "per_1",
      fullName: "Jane Doe",
      emails: ["jane@acme.co.uk"],
      phones: [],
      jobTitle: "CMO",
      urls: ["https://www.linkedin.com/in/janedoe"],
      companies: [],
      groups: [],
    };
    const liveCompany: FolkCompany = {
      id: "cmp_1",
      name: "Acme Ltd",
      urls: ["https://acme.co.uk"],
      industries: [],
      groups: [],
    };

    const folkClient = makeFakeFolkClient({
      getPerson: vi.fn(async () => livePerson),
      getCompany: vi.fn(async () => liveCompany),
    });

    const summary = await runFolkReconciliation({
      peopleLinks: [
        {
          id: "link_p1",
          folkPersonId: "per_1",
          fullName: "Jane Doe",
          email: "jane@acme.co.uk",
          jobTitle: "CMO",
          linkedinUrl: "https://www.linkedin.com/in/janedoe",
        },
      ],
      companyLinks: [
        {
          id: "link_c1",
          folkCompanyId: "cmp_1",
          name: "Acme Ltd",
          domain: "acme.co.uk",
        },
      ],
      folkClient,
      proposalStore: store,
    });

    expect(summary.status).toBe("succeeded");
    expect(summary.recordsChecked).toBe(2);
    expect(summary.conflictsCreated).toBe(0);
    expect(rows).toHaveLength(0);
    expect(folkClient.updatePerson).not.toHaveBeenCalled();
    expect(folkClient.updateCompany).not.toHaveBeenCalled();
  });

  it("creates conflict proposals without overwriting either system and deduplicates re-runs", async () => {
    const { store, rows } = createInMemoryProposalStore();
    const folkClient = makeFakeFolkClient({
      getPerson: vi.fn(async () => ({
        id: "per_2",
        fullName: "Sam Smith",
        emails: ["sam.new@brand.com"],
        phones: [],
        jobTitle: "VP Brand",
        urls: [],
        companies: [],
        groups: [],
      })),
      getCompany: vi.fn(async () => ({
        id: "cmp_2",
        name: "Brand Group Ltd",
        urls: ["https://brandgroup.com"],
        industries: [],
        groups: [],
      })),
    });

    const deps = {
      peopleLinks: [
        {
          id: "link_p2",
          folkPersonId: "per_2",
          fullName: "Sam Smith",
          email: "sam@brand.com",
          jobTitle: "Head of Brand",
          linkedinUrl: null,
        },
      ],
      companyLinks: [
        {
          id: "link_c2",
          folkCompanyId: "cmp_2",
          name: "Brand Co",
          domain: "brand.com",
        },
      ],
      folkClient,
      proposalStore: store,
    };

    const first = await runFolkReconciliation(deps);
    expect(first.status).toBe("succeeded");
    expect(first.conflictsCreated).toBe(2);
    expect(rows.every((r) => r.status === "conflict")).toBe(true);
    expect(rows.every((r) => r.targetSystem === "tracker")).toBe(true);

    const second = await runFolkReconciliation(deps);
    expect(second.conflictsCreated).toBe(0);
    expect(second.conflictsAlreadyOpen).toBe(2);
    expect(rows).toHaveLength(2);
  });

  it("reports partial when one fetch fails and failed when all fetches fail (never claims in sync)", async () => {
    const { store } = createInMemoryProposalStore();

    const partialClient = makeFakeFolkClient({
      getPerson: vi.fn(async (id) => {
        if (id === "per_bad") throw new Error("Folk HTTP 502");
        return {
          id,
          fullName: "Good Person",
          emails: ["good@co.uk"],
          phones: [],
          jobTitle: "CMO",
          urls: [],
          companies: [],
          groups: [],
        };
      }),
    });

    const partialSummary = await runFolkReconciliation({
      peopleLinks: [
        {
          id: "l1",
          folkPersonId: "per_good",
          fullName: "Good Person",
          email: "good@co.uk",
          jobTitle: "CMO",
          linkedinUrl: null,
        },
        {
          id: "l2",
          folkPersonId: "per_bad",
          fullName: "Bad Person",
          email: null,
          jobTitle: null,
          linkedinUrl: null,
        },
      ],
      companyLinks: [],
      folkClient: partialClient,
      proposalStore: store,
    });

    expect(partialSummary.status).toBe("partial");
    expect(partialSummary.recordsChecked).toBe(1);
    expect(partialSummary.errors).toHaveLength(1);

    const failedClient = makeFakeFolkClient({
      getPerson: vi.fn(async () => {
        throw new Error("Folk HTTP 503");
      }),
    });

    const failedSummary = await runFolkReconciliation({
      peopleLinks: [
        {
          id: "l2",
          folkPersonId: "per_bad",
          fullName: "Bad Person",
          email: null,
          jobTitle: null,
          linkedinUrl: null,
        },
      ],
      companyLinks: [],
      folkClient: failedClient,
      proposalStore: store,
    });

    expect(failedSummary.status).toBe("failed");
    expect(failedSummary.recordsChecked).toBe(0);
    expect(failedSummary.errors).toHaveLength(1);
  });

  it("enforces fail-closed timing-safe CRON_SECRET verification on reconcile route", () => {
    const prevSecret = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      expect(
        isAuthorizedCronRequest(
          new Request("https://example.com/api/folk/reconcile", {
            method: "POST",
            headers: { authorization: "Bearer anything" },
          }),
        ),
      ).toBe(false);

      process.env.CRON_SECRET = "super-secret-cron-token-1234";
      expect(
        isAuthorizedCronRequest(
          new Request("https://example.com/api/folk/reconcile", {
            method: "POST",
          }),
        ),
      ).toBe(false);
      expect(
        isAuthorizedCronRequest(
          new Request("https://example.com/api/folk/reconcile", {
            method: "POST",
            headers: { authorization: "Bearer wrong-token" },
          }),
        ),
      ).toBe(false);
      expect(
        isAuthorizedCronRequest(
          new Request("https://example.com/api/folk/reconcile", {
            method: "POST",
            headers: {
              authorization: "Bearer super-secret-cron-token-1234",
            },
          }),
        ),
      ).toBe(true);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.CRON_SECRET;
      } else {
        process.env.CRON_SECRET = prevSecret;
      }
    }
  });

  it("creates a deduplicated broken_folk_link conflict when Folk returns HTTP 404", async () => {
    const { store, rows } = createInMemoryProposalStore();
    const folkClient = makeFakeFolkClient({
      getPerson: vi.fn(async (id) => {
        if (id === "per_deleted") {
          throw new FolkApiError(
            "Folk API GET /people/per_deleted failed with HTTP 404",
            404,
            "/people/per_deleted",
          );
        }
        return {
          id,
          fullName: "Ok Person",
          emails: ["ok@co.uk"],
          phones: [],
          jobTitle: "CMO",
          urls: [],
          companies: [],
          groups: [],
        };
      }),
    });

    const deps = {
      peopleLinks: [
        {
          id: "link_ok",
          folkPersonId: "per_ok",
          fullName: "Ok Person",
          email: "ok@co.uk",
          jobTitle: "CMO",
          linkedinUrl: null,
        },
        {
          id: "link_deleted",
          folkPersonId: "per_deleted",
          fullName: "Chris Doe",
          email: "chris.doe@pilgrimseurope.com",
          jobTitle: "CMO",
          linkedinUrl: null,
        },
      ],
      companyLinks: [],
      folkClient,
      proposalStore: store,
    };

    const first = await runFolkReconciliation(deps);
    expect(first.status).toBe("partial");
    expect(first.recordsChecked).toBe(1);
    expect(first.conflictsCreated).toBe(1);
    expect(first.errors).toHaveLength(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "conflict",
      targetSystem: "tracker",
      entityType: "person",
      entityId: "link_deleted",
      folkRecordId: "per_deleted",
      proposedChangesJson: {
        _operation: "broken_folk_link",
        folkRecordId: "per_deleted",
      },
      baseSnapshotJson: {
        fullName: "Chris Doe",
        email: "chris.doe@pilgrimseurope.com",
      },
    });

    const second = await runFolkReconciliation(deps);
    expect(second.conflictsCreated).toBe(0);
    expect(second.conflictsAlreadyOpen).toBe(1);
    expect(rows).toHaveLength(1);
  });

  it("reconciles multiple people and companies cleanly with bounded concurrency", async () => {
    const { store, rows } = createInMemoryProposalStore();
    let inFlight = 0;
    let maxInFlight = 0;

    const folkClient = makeFakeFolkClient({
      getPerson: vi.fn(async (id) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 15));
        inFlight -= 1;
        return {
          id,
          fullName: `Person ${id}`,
          emails: [`${id}@co.uk`],
          phones: [],
          jobTitle: "CMO",
          urls: [],
          companies: [],
          groups: [],
        };
      }),
      getCompany: vi.fn(async (id) => {
        await new Promise((r) => setTimeout(r, 10));
        return {
          id,
          name: `Company ${id}`,
          urls: [],
          industries: [],
          groups: [],
        };
      }),
    });

    const peopleLinks = Array.from({ length: 8 }, (_, idx) => ({
      id: `link_${idx}`,
      folkPersonId: `per_${idx}`,
      fullName: `Person per_${idx}`,
      email: `per_${idx}@co.uk`,
      jobTitle: "CMO",
      linkedinUrl: null,
    }));
    const companyLinks = Array.from({ length: 4 }, (_, idx) => ({
      id: `cmp_link_${idx}`,
      folkCompanyId: `cmp_${idx}`,
      name: `Company cmp_${idx}`,
      domain: null,
    }));

    const summary = await runFolkReconciliation({
      peopleLinks,
      companyLinks,
      folkClient,
      proposalStore: store,
      concurrency: 3,
    });

    expect(summary.status).toBe("succeeded");
    expect(summary.recordsChecked).toBe(12);
    expect(summary.conflictsCreated).toBe(0);
    expect(rows).toHaveLength(0);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(3);
  });

  it("auto-fills blank Tracker cache fields from live Folk without creating conflicts or writing to Folk", async () => {
    const { store, rows } = createInMemoryProposalStore();
    const autoFillPerson = vi.fn(async () => {});
    const autoFillCompany = vi.fn(async () => {});

    const folkClient = makeFakeFolkClient({
      getPerson: vi.fn(async () => ({
        id: "per_blank",
        fullName: "Gabby Tomlinson",
        emails: ["gtomlinson@tortilla.co.uk"],
        phones: [],
        jobTitle: "Marketing Director",
        urls: ["https://www.linkedin.com/in/gabby-tomlinson"],
        companies: [],
        groups: [],
      })),
      getCompany: vi.fn(async () => ({
        id: "cmp_blank",
        name: "Tortilla",
        urls: ["https://www.tortillagroup.co.uk"],
        industries: [],
        groups: [],
      })),
    });

    const summary = await runFolkReconciliation({
      peopleLinks: [
        {
          id: "link_p_blank",
          folkPersonId: "per_blank",
          fullName: "Gabby Tomlinson",
          email: "gtomlinson@tortilla.co.uk",
          jobTitle: null,
          linkedinUrl: null,
        },
      ],
      companyLinks: [
        {
          id: "link_c_blank",
          folkCompanyId: "cmp_blank",
          name: "Tortilla",
          domain: null,
        },
      ],
      folkClient,
      proposalStore: store,
      onAutoFillPerson: autoFillPerson,
      onAutoFillCompany: autoFillCompany,
    });

    expect(summary.status).toBe("succeeded");
    expect(summary.conflictsCreated).toBe(0);
    expect(summary.autoFilledRecords).toBe(2);
    expect(summary.autoFilledFieldsCount).toBe(3);
    expect(rows).toHaveLength(0);
    expect(autoFillPerson).toHaveBeenCalledWith("link_p_blank", {
      jobTitle: "Marketing Director",
      linkedinUrl: "https://www.linkedin.com/in/gabby-tomlinson",
    });
    expect(autoFillCompany).toHaveBeenCalledWith("link_c_blank", {
      domain: "tortillagroup.co.uk",
    });
    expect(folkClient.updatePerson).not.toHaveBeenCalled();
    expect(folkClient.updateCompany).not.toHaveBeenCalled();
  });

  it("auto-fills blank fields while raising a conflict ONLY for genuinely differing non-empty fields", async () => {
    const { store, rows } = createInMemoryProposalStore();
    const autoFillCompany = vi.fn(async () => {});

    const folkClient = makeFakeFolkClient({
      getCompany: vi.fn(async () => ({
        id: "cmp_mix",
        name: "Tortilla Mexican Grill",
        urls: ["https://tortillagroup.co.uk"],
        industries: [],
        groups: [],
      })),
    });

    const summary = await runFolkReconciliation({
      peopleLinks: [],
      companyLinks: [
        {
          id: "link_c_mix",
          folkCompanyId: "cmp_mix",
          name: "Tortilla",
          domain: null,
        },
      ],
      folkClient,
      proposalStore: store,
      onAutoFillCompany: autoFillCompany,
    });

    expect(summary.autoFilledRecords).toBe(1);
    expect(summary.autoFilledFieldsCount).toBe(1);
    expect(summary.conflictsCreated).toBe(1);
    expect(autoFillCompany).toHaveBeenCalledWith("link_c_mix", {
      domain: "tortillagroup.co.uk",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].baseSnapshotJson).toEqual({ name: "Tortilla" });
    expect(rows[0].proposedChangesJson).toEqual({
      name: "Tortilla Mexican Grill",
    });
  });

  it("still creates a conflict when Folk clears a non-empty Tracker value to null", async () => {
    const { store, rows } = createInMemoryProposalStore();
    const folkClient = makeFakeFolkClient({
      getCompany: vi.fn(async () => ({
        id: "cmp_cleared",
        name: "Tortilla",
        urls: [],
        industries: [],
        groups: [],
      })),
    });

    const summary = await runFolkReconciliation({
      peopleLinks: [],
      companyLinks: [
        {
          id: "link_c_cleared",
          folkCompanyId: "cmp_cleared",
          name: "Tortilla",
          domain: "tortillagroup.co.uk",
        },
      ],
      folkClient,
      proposalStore: store,
    });

    expect(summary.autoFilledRecords).toBe(0);
    expect(summary.conflictsCreated).toBe(1);
    expect(rows[0].baseSnapshotJson).toEqual({ domain: "tortillagroup.co.uk" });
    expect(rows[0].proposedChangesJson).toEqual({ domain: null });
  });

  it("detects blank-only automated Folk drift conflicts for cleanup without touching real conflicts", () => {
    expect(
      isBlankOnlyDriftConflict({
        targetSystem: "tracker",
        status: "conflict",
        sourceNote: "Automated Folk reconciliation comparison",
        baseSnapshotJson: { domain: null },
        proposedChangesJson: { domain: "tortillagroup.co.uk" },
      }),
    ).toBe(true);

    expect(
      isBlankOnlyDriftConflict({
        targetSystem: "tracker",
        status: "conflict",
        sourceNote: "Automated Folk reconciliation comparison",
        baseSnapshotJson: { domain: "tortilla.co.uk" },
        proposedChangesJson: { domain: "tortillagroup.co.uk" },
      }),
    ).toBe(false);

    expect(
      isBlankOnlyDriftConflict({
        targetSystem: "tracker",
        status: "conflict",
        sourceNote: "Automated Folk reconciliation comparison",
        baseSnapshotJson: { fullName: "Chris Doe" },
        proposedChangesJson: { _operation: "broken_folk_link", folkRecordId: "per_1" },
      }),
    ).toBe(false);
  });
});
