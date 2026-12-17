import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "@/db";
import { FolkApiError } from "@/lib/folk/client";
import {
  inferMarketingRoleCategory,
  isAuthorizedCronRequest,
  isBlankOnlyDriftConflict,
  runFolkReconciliation,
} from "@/lib/folk/reconcile";
import {
  acquireSyncLock,
  classifyBulkSyncStatus,
  summarizeSyncHealth,
} from "@/lib/folk/sync-status";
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
  listPeople?: FolkClientInterface["listPeople"];
}): FolkClientInterface {
  return {
    listUsers: vi.fn(),
    listGroups: vi.fn(),
    listGroupCustomFields: vi.fn(),
    listPeople: overrides.listPeople ?? vi.fn(),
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

  it("infers marketing leadership roles and skips non-marketing titles", () => {
    expect(inferMarketingRoleCategory("CMO")).toBe("cmo");
    expect(inferMarketingRoleCategory("Chief Marketing Officer")).toBe("cmo");
    expect(inferMarketingRoleCategory("VP of Brand & Growth")).toBe(
      "vp_marketing",
    );
    expect(inferMarketingRoleCategory("Marketing Director")).toBe(
      "marketing_director",
    );
    expect(inferMarketingRoleCategory("Head of Brand")).toBe(
      "marketing_director",
    );
    expect(inferMarketingRoleCategory("Head of Marketing Operations")).toBe(
      "marketing_ops",
    );
    expect(inferMarketingRoleCategory("Finance Controller")).toBeNull();
    expect(inferMarketingRoleCategory(null)).toBeNull();
  });

  it("flags a deduplicated Company Move conflict when a tracked Gold List contact moves company in Folk", async () => {
    const { store, rows } = createInMemoryProposalStore();
    const folkClient = makeFakeFolkClient({
      getPerson: vi.fn(async () => ({
        id: "per_steven",
        fullName: "Steven Taylor",
        emails: ["steven.taylor@newcastleunited.com"],
        phones: [],
        jobTitle: "Chief Commercial Officer",
        urls: [],
        companies: [{ id: "cmp_nufc", name: "Newcastle United" }],
        groups: [],
      })),
    });

    const deps = {
      peopleLinks: [
        {
          id: "link_steven",
          folkPersonId: "per_steven",
          fullName: "Steven Taylor",
          email: "steven.taylor@mcarthurglen.com",
          jobTitle: "CMO",
          linkedinUrl: null,
          companyLinkId: "link_cmp_mg",
          folkCompanyId: "cmp_mg",
          companyName: "McArthurGlen",
          mappedGoldAccounts: [
            {
              goldAccountId: "ga_mg",
              goldAccountContactId: "gac_steven",
              folkCompanyId: "cmp_mg",
              companyName: "McArthurGlen",
              roleCategory: "cmo",
              isPrimaryDecisionMaker: true,
            },
          ],
        },
      ],
      companyLinks: [],
      folkClient,
      proposalStore: store,
    };

    const first = await runFolkReconciliation(deps);
    expect(first.status).toBe("succeeded");
    expect(first.companyMovesCreated).toBe(1);
    expect(first.conflictsCreated).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "conflict",
      targetSystem: "tracker",
      entityType: "person",
      entityId: "link_steven",
      folkRecordId: "per_steven",
      summary: "Company move: Steven Taylor (McArthurGlen → Newcastle United)",
      baseSnapshotJson: {
        companyName: "McArthurGlen",
        email: "steven.taylor@mcarthurglen.com",
        jobTitle: "CMO",
      },
      proposedChangesJson: {
        _operation: "person_company_move",
        _previousCompanyName: "McArthurGlen",
        _newFolkCompanyId: "cmp_nufc",
        _newCompanyName: "Newcastle United",
        companyName: "Newcastle United",
        email: "steven.taylor@newcastleunited.com",
        jobTitle: "Chief Commercial Officer",
      },
    });
    expect(folkClient.updatePerson).not.toHaveBeenCalled();

    const second = await runFolkReconciliation(deps);
    expect(second.companyMovesCreated).toBe(0);
    expect(second.conflictsAlreadyOpen).toBe(1);
    expect(rows).toHaveLength(1);
  });

  it("does not flag a Company Move when live Folk still lists the cached/Gold List company", async () => {
    const { store, rows } = createInMemoryProposalStore();
    const folkClient = makeFakeFolkClient({
      getPerson: vi.fn(async () => ({
        id: "per_advisor",
        fullName: "Jane Advisor",
        emails: ["jane@mcarthurglen.com"],
        phones: [],
        jobTitle: "CMO",
        urls: [],
        companies: [
          { id: "cmp_board", name: "Advisory Board" },
          { id: "cmp_mg", name: "McArthurGlen" },
        ],
        groups: [],
      })),
    });

    const summary = await runFolkReconciliation({
      peopleLinks: [
        {
          id: "link_advisor",
          folkPersonId: "per_advisor",
          fullName: "Jane Advisor",
          email: "jane@mcarthurglen.com",
          jobTitle: "CMO",
          linkedinUrl: null,
          companyLinkId: "link_cmp_mg",
          folkCompanyId: "cmp_mg",
          companyName: "McArthurGlen",
          mappedGoldAccounts: [
            {
              goldAccountId: "ga_mg",
              goldAccountContactId: "gac_advisor",
              folkCompanyId: "cmp_mg",
              companyName: "McArthurGlen",
              roleCategory: "cmo",
              isPrimaryDecisionMaker: true,
            },
          ],
        },
      ],
      companyLinks: [],
      folkClient,
      proposalStore: store,
    });

    expect(summary.companyMovesCreated).toBe(0);
    expect(summary.conflictsCreated).toBe(0);
    expect(rows).toHaveLength(0);
  });

  it("discovers new unmapped marketing leaders in Folk for active Gold List companies and deduplicates", async () => {
    const { store, rows } = createInMemoryProposalStore();
    const folkClient = makeFakeFolkClient({
      listPeople: vi.fn(async () => ({
        items: [
          {
            id: "per_steven_former",
            fullName: "Steven Taylor",
            emails: ["steven@mcarthurglen.com"],
            phones: [],
            jobTitle: "CMO",
            urls: [],
            companies: [{ id: "cmp_mg", name: "McArthurGlen" }],
            groups: [],
          },
          {
            id: "per_alex",
            fullName: "Alex Robertson",
            emails: ["alex.robertson@mcarthurglen.com"],
            phones: [],
            jobTitle: "Chief Marketing Officer",
            urls: ["https://www.linkedin.com/in/alex-robertson"],
            companies: [{ id: "cmp_mg", name: "McArthurGlen" }],
            groups: [],
          },
          {
            id: "per_finance",
            fullName: "Pat Finance",
            emails: ["pat@mcarthurglen.com"],
            phones: [],
            jobTitle: "Finance Controller",
            urls: [],
            companies: [{ id: "cmp_mg", name: "McArthurGlen" }],
            groups: [],
          },
          {
            id: "per_unrelated",
            fullName: "Wrong Company Person",
            emails: ["x@other.com"],
            phones: [],
            jobTitle: "CMO",
            urls: [],
            companies: [{ id: "cmp_other", name: "Other Co" }],
            groups: [],
          },
        ],
        rawEnvelopeKeys: ["items"],
      })),
    });

    const deps = {
      peopleLinks: [],
      companyLinks: [],
      goldAccounts: [
        {
          goldAccountId: "ga_mg",
          companyLinkId: "link_cmp_mg",
          folkCompanyId: "cmp_mg",
          companyName: "McArthurGlen",
          mappedFolkPersonIds: ["per_existing_vp"],
          allKnownGoldFolkPersonIds: ["per_existing_vp", "per_steven_former"],
        },
      ],
      folkClient,
      proposalStore: store,
    };

    const first = await runFolkReconciliation(deps);
    expect(first.status).toBe("succeeded");
    expect(first.newGoldContactsCreated).toBe(1);
    expect(first.conflictsCreated).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "conflict",
      targetSystem: "tracker",
      entityType: "gold_account",
      entityId: "ga_mg",
      folkRecordId: "per_alex",
      summary:
        "New Gold List contact in Folk: Alex Robertson (Chief Marketing Officer) at McArthurGlen",
      proposedChangesJson: {
        _operation: "new_gold_list_contact",
        _goldAccountId: "ga_mg",
        _folkPersonId: "per_alex",
        _inferredRoleCategory: "cmo",
        fullName: "Alex Robertson",
        jobTitle: "Chief Marketing Officer",
        email: "alex.robertson@mcarthurglen.com",
        roleCategory: "cmo",
      },
    });

    const second = await runFolkReconciliation(deps);
    expect(second.newGoldContactsCreated).toBe(0);
    expect(second.conflictsAlreadyOpen).toBe(1);
    expect(rows).toHaveLength(1);
  });

  it("classifies bulk sync runs, separates auto vs manual health, and manages stale vs active locks", async () => {
    expect(
      classifyBulkSyncStatus({
        accountsProcessed: 20,
        remainingCount: 54,
        errorCount: 0,
      }),
    ).toBe("incomplete");
    expect(
      classifyBulkSyncStatus({
        accountsSucceeded: 18,
        accountsFailed: 2,
        accountsUnattempted: 0,
        errorCount: 2,
      }),
    ).toBe("partial");
    expect(
      classifyBulkSyncStatus({
        accountsSucceeded: 0,
        accountsFailed: 2,
        accountsUnattempted: 0,
        errorCount: 2,
      }),
    ).toBe("failed");
    expect(
      classifyBulkSyncStatus({
        accountsProcessed: 20,
        remainingCount: 0,
        errorCount: 0,
      }),
    ).toBe("succeeded");

    const now = new Date("2026-12-17T11:00:00.000Z");
    const health = summarizeSyncHealth(
      [
        {
          id: "run_partial_with_remaining",
          status: "partial",
          triggerMode: "manual",
          recordsRead: 40,
          accountsRemaining: 30,
          startedAt: "2026-12-17T09:00:00.000Z",
          finishedAt: "2026-12-17T09:00:40.000Z",
          visibilityGapNote: null,
          errorSummary: "1 failed",
        },
        {
          id: "run_historical_unknown",
          status: "succeeded",
          triggerMode: null,
          recordsRead: 25,
          accountsRemaining: 0,
          startedAt: "2026-12-16T12:00:00.000Z",
          finishedAt: "2026-12-16T12:00:15.000Z",
          visibilityGapNote: null,
          errorSummary: null,
        },
        {
          id: "run_auto_stale",
          status: "succeeded",
          triggerMode: "automatic",
          recordsRead: 100,
          accountsRemaining: 0,
          startedAt: "2026-12-15T07:30:00.000Z",
          finishedAt: "2026-12-15T07:30:35.000Z",
          visibilityGapNote: null,
          errorSummary: null,
        },
      ],
      { now },
    );

    expect(health.lastManualRun?.id).toBe("run_partial_with_remaining");
    expect(health.lastUnknownTriggerRun?.id).toBe("run_historical_unknown");
    expect(health.lastAutoRun?.id).toBe("run_auto_stale");
    expect(health.hasIncompleteRun).toBe(true);
    expect(health.accountsRemaining).toBe(30);
    expect(health.isOverdue).toBe(false);
    expect(health.isAutoOverdue).toBe(true);

    // Null-trigger historical row alone is never misclassified as a manual run
    const historicalOnlyHealth = summarizeSyncHealth(
      [
        {
          id: "run_legacy_null",
          status: "succeeded",
          triggerMode: null,
          recordsRead: 12,
          accountsRemaining: 0,
          startedAt: "2026-12-17T08:00:00.000Z",
          finishedAt: "2026-12-17T08:00:10.000Z",
          visibilityGapNote: null,
          errorSummary: null,
        },
      ],
      { now },
    );
    expect(historicalOnlyHealth.lastManualRun).toBeNull();
    expect(historicalOnlyHealth.lastAutoRun).toBeNull();
    expect(historicalOnlyHealth.lastUnknownTriggerRun?.id).toBe("run_legacy_null");

    // Concurrent atomic lock acquisition race: simulated Postgres partial unique index (status='running')
    let activeLockRow: {
      id: string;
      startedAt: Date;
      triggerMode: string | null;
      status: string;
    } | null = null;
    const raceFakeDb = {
      update: () => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            if (
              activeLockRow &&
              activeLockRow.startedAt.getTime() < now.getTime() - 5 * 60_000
            ) {
              activeLockRow = {
                ...activeLockRow,
                status: String(patch.status ?? "failed"),
              };
            }
            return [];
          },
        }),
      }),
      insert: () => ({
        values: (val: Record<string, unknown>) => ({
          onConflictDoNothing: () => ({
            returning: async () => {
              // Simulate atomic partial unique index check at DB level
              if (activeLockRow && activeLockRow.status === "running") {
                return [];
              }
              activeLockRow = {
                id: `lock_${Math.random().toString(36).slice(2, 8)}`,
                startedAt: (val.startedAt as Date) ?? now,
                triggerMode: (val.triggerMode as string | null) ?? "automatic",
                status: "running",
              };
              return [{ id: activeLockRow.id }];
            },
          }),
        }),
      }),
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: async () =>
              activeLockRow && activeLockRow.status === "running"
                ? [activeLockRow]
                : [],
          }),
        }),
      }),
    } as unknown as AppDatabase;

    const [raceA, raceB] = await Promise.all([
      acquireSyncLock(raceFakeDb, {
        source: "folk_rest",
        scope: "gold_accounts_bulk",
        triggerMode: "automatic",
        now,
      }),
      acquireSyncLock(raceFakeDb, {
        source: "folk_rest",
        scope: "gold_accounts_bulk",
        triggerMode: "manual",
        now,
      }),
    ]);

    expect([raceA.acquired, raceB.acquired].filter(Boolean)).toHaveLength(1);
    expect([raceA.acquired, raceB.acquired].filter((x) => !x)).toHaveLength(1);

    // Stale running lock (>5 min) is cleared atomically and a fresh lock is acquired
    activeLockRow = {
      id: "lock_stale",
      startedAt: new Date(now.getTime() - 10 * 60_000),
      triggerMode: "automatic",
      status: "running",
    };

    const reacquired = await acquireSyncLock(raceFakeDb, {
      source: "folk_rest",
      scope: "gold_accounts_bulk",
      triggerMode: "automatic",
      now,
    });
    expect(reacquired.acquired).toBe(true);
    expect(reacquired.acquired && reacquired.runId).not.toBe("lock_stale");
  });
});
