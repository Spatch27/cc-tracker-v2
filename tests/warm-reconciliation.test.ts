import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { schema, type AppDatabase } from "@/db";

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

import {
  classifyWarmReconciliationRow,
  companiesShareSignificantToken,
  extractEmailDomainCompanyToken,
  type FullFolkDirectoryPerson,
} from "@/lib/warm-list/matching";
import {
  clearWarmReconciliationCache,
  confirmWarmFolkMatches,
  listFullFolkDirectoryForReconciliation,
  proposeNewFolkContactFromWarm,
  runFullWarmFolkReconciliation,
  updateWarmReconciliationDecision,
} from "@/lib/warm-list/reconcile-folk";
import type { FolkClientInterface, FolkPerson } from "@/lib/folk/types";

type MutableRow = Record<string, unknown>;

interface FakeDbState {
  warmListItems: MutableRow[];
  users: MutableRow[];
  folkPeopleLink: MutableRow[];
  folkCompaniesLink: MutableRow[];
  goldAccountContacts: MutableRow[];
  goldAccounts: MutableRow[];
  breakfastInvitees: MutableRow[];
  breakfastEvents: MutableRow[];
  changeProposals: MutableRow[];
}

function toCamelKey(columnName: string): string {
  return columnName.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

/**
 * Evaluates simple Drizzle `eq(col, val)` and `inArray(col, vals)` expressions
 * against in-memory test rows without requiring a live Postgres instance.
 */
function matchesDrizzleWhere(row: MutableRow, condition: unknown): boolean {
  if (!condition || typeof condition !== "object") return true;
  const chunks = (condition as { queryChunks?: unknown[] }).queryChunks;
  if (!Array.isArray(chunks)) return true;

  let colKey: string | null = null;
  let sawIn = false;
  const paramValues: unknown[] = [];

  for (const chunk of chunks) {
    if (!chunk || typeof chunk !== "object") continue;
    const maybeString = chunk as { value?: unknown[]; name?: string; table?: unknown };
    if ("name" in maybeString && "table" in maybeString && typeof maybeString.name === "string") {
      colKey = toCamelKey(maybeString.name);
      continue;
    }
    if (Array.isArray(maybeString.value)) {
      const joined = maybeString.value.join(" ").toLowerCase();
      if (joined.includes(" in ")) {
        sawIn = true;
      }
      continue;
    }
    const maybeParam = chunk as { value?: unknown; encoder?: unknown };
    if ("encoder" in maybeParam && "value" in maybeParam) {
      paramValues.push(maybeParam.value);
    }
  }

  if (!colKey || paramValues.length === 0) return true;
  if (sawIn) {
    return paramValues.includes(row[colKey]);
  }
  return row[colKey] === paramValues[0];
}

function createFakeReconcileDb(seed: Partial<FakeDbState>): {
  db: AppDatabase;
  state: FakeDbState;
} {
  const state: FakeDbState = {
    warmListItems: seed.warmListItems ?? [],
    users: seed.users ?? [],
    folkPeopleLink: seed.folkPeopleLink ?? [],
    folkCompaniesLink: seed.folkCompaniesLink ?? [],
    goldAccountContacts: seed.goldAccountContacts ?? [],
    goldAccounts: seed.goldAccounts ?? [],
    breakfastInvitees: seed.breakfastInvitees ?? [],
    breakfastEvents: seed.breakfastEvents ?? [],
    changeProposals: seed.changeProposals ?? [],
  };

  function rowsForTable(table: unknown): MutableRow[] {
    switch (table) {
      case schema.warmListItems:
        return state.warmListItems;
      case schema.users:
        return state.users;
      case schema.folkPeopleLink:
        return state.folkPeopleLink;
      case schema.folkCompaniesLink:
        return state.folkCompaniesLink;
      case schema.goldAccountContacts:
        return state.goldAccountContacts;
      case schema.goldAccounts:
        return state.goldAccounts;
      case schema.breakfastInvitations:
        return state.breakfastInvitees;
      case schema.breakfastEvents:
        return state.breakfastEvents;
      case schema.changeProposals:
        return state.changeProposals;
      default:
        return [];
    }
  }

  const db = {
    select: () => ({
      from: (table: unknown) => {
        const allRows = () => [...rowsForTable(table)];
        const makeResult = (filtered: MutableRow[]) => {
          const p = Promise.resolve(filtered) as Promise<MutableRow[]> & {
            where: (cond: unknown) => Promise<MutableRow[]> & { limit: (n: number) => Promise<MutableRow[]> };
            limit: (n: number) => Promise<MutableRow[]>;
          };
          p.where = (cond: unknown) => {
            const matched = filtered.filter((r) => matchesDrizzleWhere(r, cond));
            const wp = Promise.resolve(matched) as Promise<MutableRow[]> & {
              limit: (n: number) => Promise<MutableRow[]>;
            };
            wp.limit = (n: number) => Promise.resolve(matched.slice(0, n));
            return wp;
          };
          p.limit = (n: number) => Promise.resolve(filtered.slice(0, n));
          return p;
        };
        return makeResult(allRows());
      },
    }),
    insert: (table: unknown) => ({
      values: (val: MutableRow) => {
        const list = rowsForTable(table);
        const inserted: MutableRow = {
          id: (val.id as string | undefined) ?? randomUUID(),
          createdAt: val.createdAt ?? new Date(),
          updatedAt: val.updatedAt ?? new Date(),
          ...val,
        };
        let conflictTargetHit = false;
        if (table === schema.folkPeopleLink) {
          conflictTargetHit = list.some((r) => r.folkPersonId === inserted.folkPersonId);
        } else if (table === schema.folkCompaniesLink) {
          conflictTargetHit = list.some((r) => r.folkCompanyId === inserted.folkCompanyId);
        }

        const commitIfNoConflict = () => {
          if (!conflictTargetHit) {
            list.push(inserted);
            return [inserted];
          }
          return [];
        };

        const chain = {
          onConflictDoNothing: () => ({
            returning: async () => commitIfNoConflict(),
          }),
          returning: async () => {
            list.push(inserted);
            return [inserted];
          },
          then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) => {
            list.push(inserted);
            return Promise.resolve([inserted]).then(onFulfilled, onRejected);
          },
        };
        return chain;
      },
    }),
    update: (table: unknown) => ({
      set: (patch: MutableRow) => ({
        where: (cond: unknown) => {
          const list = rowsForTable(table);
          const updated: MutableRow[] = [];
          for (const row of list) {
            if (matchesDrizzleWhere(row, cond)) {
              Object.assign(row, patch);
              updated.push(row);
            }
          }
          const wp = Promise.resolve(updated) as Promise<MutableRow[]> & {
            returning: () => Promise<MutableRow[]>;
          };
          wp.returning = async () => updated;
          return wp;
        },
      }),
    }),
  } as unknown as AppDatabase;

  return { db, state };
}

function makeFolkPerson(overrides: Partial<FolkPerson> & { id: string }): FolkPerson {
  const { id, ...rest } = overrides;
  return {
    id,
    fullName: "Example Person",
    firstName: "Example",
    lastName: "Person",
    jobTitle: null,
    emails: [],
    phones: [],
    urls: [],
    companies: [],
    groups: [],
    ...rest,
  };
}

function makeMockFolkClient(
  pages: Array<{ items: FolkPerson[]; nextCursor?: string | null }>,
  options?: { throwOnPageIndex?: number },
): FolkClientInterface & { writeCalls: string[] } {
  const writeCalls: string[] = [];
  const allPeople = pages.flatMap((p) => p.items);

  return {
    writeCalls,
    listPeople: vi.fn(async ({ cursor } = {}) => {
      const idx = cursor ? Number(cursor.replace("cur_", "")) : 0;
      if (options?.throwOnPageIndex !== undefined && idx === options.throwOnPageIndex) {
        throw new Error("Folk API rate limited");
      }
      const page = pages[idx] ?? { items: [], nextCursor: null };
      return {
        items: page.items,
        pagination: { nextCursor: page.nextCursor ?? null },
      };
    }),
    getPerson: vi.fn(async (id: string) => {
      const found = allPeople.find((p) => p.id === id);
      if (!found) throw new Error(`Folk person ${id} not found`);
      return found;
    }),
    searchPeople: vi.fn(async () => ({ items: [], pagination: { nextCursor: null } })),
    listCompanies: vi.fn(async () => ({ items: [], pagination: { nextCursor: null } })),
    getCompany: vi.fn(async () => {
      throw new Error("Not implemented");
    }),
    listInteractions: vi.fn(async () => ({ items: [], pagination: { nextCursor: null } })),
    listNotes: vi.fn(async () => ({ items: [], pagination: { nextCursor: null } })),
    updatePerson: vi.fn(async () => {
      writeCalls.push("updatePerson");
      throw new Error("Write should never be called");
    }),
    createPerson: vi.fn(async () => {
      writeCalls.push("createPerson");
      throw new Error("Write should never be called");
    }),
    updateCompany: vi.fn(async () => {
      writeCalls.push("updateCompany");
      throw new Error("Write should never be called");
    }),
    createCompany: vi.fn(async () => {
      writeCalls.push("createCompany");
      throw new Error("Write should never be called");
    }),
    createNote: vi.fn(async () => {
      writeCalls.push("createNote");
      throw new Error("Write should never be called");
    }),
  } as unknown as FolkClientInterface & { writeCalls: string[] };
}

describe("Phase 2A — Warm List matching refinements & 7-tier classifier", () => {
  it("handles compound company tokens (Water Wipes vs WaterWipes) and avoids noisy token false positives", () => {
    expect(companiesShareSignificantToken("CMO  Water Wipes", "WaterWipes")).toBe(true);
    expect(companiesShareSignificantToken("consultant", "The Cmo Coach")).toBe(false);
    expect(companiesShareSignificantToken("Brand Advisor", "Brand Partnership Co")).toBe(false);
    expect(extractEmailDomainCompanyToken("carleen@foodsconnected.com")).toBe("foodsconnected");
    expect(extractEmailDomainCompanyToken("ben@gmail.com")).toBeNull();
  });

  it("flags company moves and duplicate Folk names as needs_investigation on linked records", () => {
    const folkDir: FullFolkDirectoryPerson[] = [
      {
        folkPersonId: "per_mays",
        folkPersonLinkId: "link_mays",
        fullName: "Mays Elansari",
        email: "mays@stonegategroup.co.uk",
        allEmails: ["mays@stonegategroup.co.uk"],
        linkedinUrl: null,
        jobTitle: "CMO",
        companyName: "Stonegate Group",
        folkCompanyId: "cmp_stonegate",
        allCompanyNames: ["Stonegate Group"],
        description: "Previously marketing director at Wasabi",
        trackerMemberships: { goldAccounts: [], breakfasts: [], otherWarmItems: [] },
      },
      {
        folkPersonId: "per_nicki_1",
        folkPersonLinkId: "link_nicki",
        fullName: "Nicki Ramsbottom",
        email: "nicki@brandone.co.uk",
        allEmails: ["nicki@brandone.co.uk"],
        linkedinUrl: null,
        jobTitle: "Marketing Director",
        companyName: "Brand One",
        folkCompanyId: "cmp_b1",
        allCompanyNames: ["Brand One"],
        description: null,
        trackerMemberships: { goldAccounts: [], breakfasts: [], otherWarmItems: [] },
      },
      {
        folkPersonId: "per_nicki_2",
        folkPersonLinkId: null,
        fullName: "Nicki Ramsbottom",
        email: "nicki@brandtwo.co.uk",
        allEmails: ["nicki@brandtwo.co.uk"],
        linkedinUrl: null,
        jobTitle: "Consultant",
        companyName: "Brand Two",
        folkCompanyId: "cmp_b2",
        allCompanyNames: ["Brand Two"],
        description: null,
        trackerMemberships: { goldAccounts: [], breakfasts: [], otherWarmItems: [] },
      },
    ];

    const folkCountByName = new Map<string, number>([
      ["mays elansari", 1],
      ["nicki ramsbottom", 2],
    ]);

    const maysRes = classifyWarmReconciliationRow({
      warmItem: {
        id: "warm_mays",
        fullName: "Mays Elansari",
        companyOrRole: "Wasabi",
        folkPersonLinkId: "link_mays",
      },
      directoryPeople: folkDir,
      folkCountByName,
      duplicateCompanyNames: new Set(),
      searchIncomplete: false,
    });
    expect(maysRes.classification).toBe("needs_investigation");
    expect(maysRes.reason).toContain("Wasabi");
    expect(maysRes.reason).toContain("Stonegate Group");

    const nickiRes = classifyWarmReconciliationRow({
      warmItem: {
        id: "warm_nicki",
        fullName: "Nicki Ramsbottom",
        companyOrRole: "Brand One",
        folkPersonLinkId: "link_nicki",
      },
      directoryPeople: folkDir,
      folkCountByName,
      duplicateCompanyNames: new Set(),
      searchIncomplete: false,
    });
    expect(nickiRes.classification).toBe("needs_investigation");
    expect(nickiRes.candidates.map((c) => c.folkPersonId)).toEqual([
      "per_nicki_1",
      "per_nicki_2",
    ]);
  });

  it("never classifies unlinked name-only matches as high_confidence and preserves missing search completeness", () => {
    const dir: FullFolkDirectoryPerson[] = [
      {
        folkPersonId: "per_alex_1",
        folkPersonLinkId: null,
        fullName: "Alex Taylor",
        email: "alex@alpha.co.uk",
        allEmails: ["alex@alpha.co.uk"],
        linkedinUrl: null,
        jobTitle: "CMO",
        companyName: "Alpha Retail",
        folkCompanyId: "cmp_alpha",
        allCompanyNames: ["Alpha Retail"],
        description: null,
        trackerMemberships: { goldAccounts: [], breakfasts: [], otherWarmItems: [] },
      },
      {
        folkPersonId: "per_alex_2",
        folkPersonLinkId: null,
        fullName: "Alex Taylor",
        email: "alex@beta.co.uk",
        allEmails: ["alex@beta.co.uk"],
        linkedinUrl: null,
        jobTitle: "Director",
        companyName: "Beta Group",
        folkCompanyId: "cmp_beta",
        allCompanyNames: ["Beta Group"],
        description: null,
        trackerMemberships: { goldAccounts: [], breakfasts: [], otherWarmItems: [] },
      },
    ];

    const multi = classifyWarmReconciliationRow({
      warmItem: {
        id: "warm_alex_no_co",
        fullName: "Alex Taylor",
        companyOrRole: null,
        folkPersonLinkId: null,
      },
      directoryPeople: dir,
      folkCountByName: new Map([["alex taylor", 2]]),
      duplicateCompanyNames: new Set(),
      searchIncomplete: false,
    });
    expect(multi.classification).toBe("multiple_candidates");
    expect(multi.tier).toBe(6);

    const missingIncomplete = classifyWarmReconciliationRow({
      warmItem: {
        id: "warm_unmatched",
        fullName: "Unfound Contact",
        companyOrRole: "Acme",
        folkPersonLinkId: null,
      },
      directoryPeople: dir,
      folkCountByName: new Map([["alex taylor", 2]]),
      duplicateCompanyNames: new Set(),
      searchIncomplete: true,
    });
    expect(missingIncomplete.classification).toBe("search_incomplete");
    expect(missingIncomplete.tier).toBe(7);
  });
});

describe("Phase 2A — Full Folk directory pagination, caching & reconciliation service", () => {
  beforeEach(() => {
    clearWarmReconciliationCache();
  });

  it("paginates multi-page Folk responses, deduplicates contacts, caches complete scans, and does not cache truncated scans", async () => {
    const p1 = makeFolkPerson({ id: "per_1", fullName: "Carleen Hughes" });
    const p2 = makeFolkPerson({ id: "per_2", fullName: "Sam Smith" });
    const client = makeMockFolkClient([
      { items: [p1], nextCursor: "cur_1" },
      { items: [p1, p2], nextCursor: null },
    ]);

    const first = await listFullFolkDirectoryForReconciliation(client);
    expect(first.cacheHit).toBe(false);
    expect(first.snapshot.truncated).toBe(false);
    expect(first.snapshot.pagesFetched).toBe(2);
    expect(first.snapshot.people.map((p) => p.id)).toEqual(["per_1", "per_2"]);

    const second = await listFullFolkDirectoryForReconciliation(client);
    expect(second.cacheHit).toBe(true);
    expect(client.listPeople).toHaveBeenCalledTimes(2);

    clearWarmReconciliationCache();
    const truncatedClient = makeMockFolkClient([
      { items: [p1], nextCursor: "cur_1" },
      { items: [p2], nextCursor: null },
    ]);
    const capped = await listFullFolkDirectoryForReconciliation(truncatedClient, {
      maxPages: 1,
    });
    expect(capped.snapshot.truncated).toBe(true);
    expect(capped.snapshot.pagesFetched).toBe(1);

    // Truncated scan must NOT be cached, so subsequent call queries Folk again
    const retry = await listFullFolkDirectoryForReconciliation(truncatedClient);
    expect(retry.cacheHit).toBe(false);
    expect(retry.snapshot.truncated).toBe(false);
    expect(retry.snapshot.people).toHaveLength(2);
  });

  it("surfaces all 7 classifications, duplicate People/Companies, and Gold/Breakfast memberships with zero writes", async () => {
    const pConfirmed = makeFolkPerson({
      id: "per_conf",
      fullName: "Georgina Venzano",
      companies: [{ id: "cmp_zurich", name: "Zurich Insurance" }],
      emails: ["georgina@zurich.co.uk"],
      jobTitle: "CMO",
    });
    const pHigh = makeFolkPerson({
      id: "per_high",
      fullName: "Carleen Hughes",
      companies: [{ id: "cmp_foods", name: "Foods Connected Ltd" }],
      emails: ["carleen@foodsconnected.com"],
      jobTitle: "Head of Marketing",
    });
    const pPossible = makeFolkPerson({
      id: "per_poss",
      fullName: "Jordan Patel",
      companies: [{ id: "cmp_old", name: "Old Co" }],
    });
    const pMulti1 = makeFolkPerson({
      id: "per_m1",
      fullName: "Chris Jones",
      companies: [{ id: "cmp_a", name: "Alpha Ltd" }],
    });
    const pMulti2 = makeFolkPerson({
      id: "per_m2",
      fullName: "Chris Jones",
      companies: [{ id: "cmp_b", name: "Alpha Group" }],
    });
    const pMoved = makeFolkPerson({
      id: "per_moved",
      fullName: "Mays Elansari",
      companies: [{ id: "cmp_stonegate", name: "Stonegate Group" }],
    });

    const folkClient = makeMockFolkClient([
      {
        items: [pConfirmed, pHigh, pPossible, pMulti1, pMulti2, pMoved],
        nextCursor: null,
      },
    ]);

    const { db, state } = createFakeReconcileDb({
      users: [
        { id: "u_tim", name: "Tim Burley", email: "tim@committedcitizens.co.uk" },
        { id: "u_ben", name: "Ben Scoggins", email: "ben@committedcitizens.co.uk" },
      ],
      folkCompaniesLink: [
        { id: "lcmp_zurich", folkCompanyId: "cmp_zurich", name: "Zurich Insurance" },
        { id: "lcmp_stonegate", folkCompanyId: "cmp_stonegate", name: "Stonegate Group" },
      ],
      folkPeopleLink: [
        {
          id: "lper_conf",
          folkPersonId: "per_conf",
          folkCompanyLinkId: "lcmp_zurich",
          fullName: "Georgina Venzano",
          email: "georgina@zurich.co.uk",
          linkedinUrl: null,
          jobTitle: "CMO",
        },
        {
          id: "lper_moved",
          folkPersonId: "per_moved",
          folkCompanyLinkId: "lcmp_stonegate",
          fullName: "Mays Elansari",
          email: null,
          linkedinUrl: null,
          jobTitle: "CMO",
        },
      ],
      goldAccounts: [
        { id: "ga_1", folkCompanyLinkId: "lcmp_zurich", ownerUserId: "u_tim" },
      ],
      goldAccountContacts: [
        { goldAccountId: "ga_1", folkPersonLinkId: "lper_conf" },
      ],
      breakfastEvents: [
        { id: "ev_1", title: "London CMO Breakfast" },
      ],
      breakfastInvitees: [
        { eventId: "ev_1", folkPersonLinkId: "lper_conf", responseStatus: "accepted" },
      ],
      warmListItems: [
        {
          id: "w_conf",
          fullName: "Georgina Venzano",
          companyOrRole: "Zurich",
          ownerUserId: "u_tim",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "hot",
          status: "active",
          folkPersonLinkId: "lper_conf",
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
        {
          id: "w_high",
          fullName: "Carleen Hughes",
          companyOrRole: "Foods Connected",
          ownerUserId: "u_tim",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "warm",
          status: "active",
          folkPersonLinkId: null,
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
        {
          id: "w_poss",
          fullName: "Jordan Patel",
          companyOrRole: "New Co",
          ownerUserId: "u_ben",
          sharedWithBothFounders: false,
          relationshipType: "partner",
          temperature: "warm",
          status: "active",
          folkPersonLinkId: null,
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
        {
          id: "w_multi",
          fullName: "Chris Jones",
          companyOrRole: null,
          ownerUserId: "u_ben",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "cold",
          status: "active",
          folkPersonLinkId: null,
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
        {
          id: "w_inv",
          fullName: "Mays Elansari",
          companyOrRole: "Wasabi",
          ownerUserId: "u_ben",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "warm",
          status: "active",
          folkPersonLinkId: "lper_moved",
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
        {
          id: "w_none",
          fullName: "Completely Unlinked Person",
          companyOrRole: "Stealth Co",
          ownerUserId: "u_tim",
          sharedWithBothFounders: true,
          relationshipType: "lead",
          temperature: "hot",
          status: "active",
          folkPersonLinkId: null,
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
      ],
    });

    const report = await runFullWarmFolkReconciliation(db, folkClient);

    expect(report.searchComplete).toBe(true);
    expect(report.summary.totalWarmItems).toBe(6);
    expect(report.summary.confirmedCount).toBe(1);
    expect(report.summary.highConfidenceCount).toBe(1);
    expect(report.summary.possibleCount).toBe(1);
    expect(report.summary.multipleCandidatesCount).toBe(1);
    expect(report.summary.needsInvestigationCount).toBe(1);
    expect(report.summary.noMatchCount).toBe(1);

    // Detects duplicate Folk people ("Chris Jones") and duplicate companies ("Alpha Ltd" vs "Alpha Group")
    expect(report.duplicateFolkPeople).toHaveLength(1);
    expect(report.duplicateFolkPeople[0]?.displayName).toBe("Chris Jones");
    expect(report.duplicateFolkCompanies.some((c) => c.names.includes("Alpha Ltd") && c.names.includes("Alpha Group"))).toBe(true);

    // Attaches Gold & Breakfast memberships onto confirmed candidate
    const confItem = report.items.find((i) => i.warmItemId === "w_conf");
    expect(confItem?.linkedPerson?.trackerMemberships.goldAccounts[0]?.companyName).toBe("Zurich Insurance");
    expect(confItem?.linkedPerson?.trackerMemberships.breakfasts[0]?.responseStatus).toBe("accepted");

    // Read-only guarantee: no Folk writes and no local warmListItems mutations
    expect(folkClient.writeCalls).toEqual([]);
    expect(state.warmListItems.find((w) => w.id === "w_high")?.folkPersonLinkId).toBeNull();
  });

  it("confirms selected Folk matches locally, caches Folk metadata read-only, preserves existing confirmed links unless allowRelink, and supports dismiss/restore/keep-unlinked/propose", async () => {
    const pNew = makeFolkPerson({
      id: "per_carleen",
      fullName: "Carleen Hughes",
      emails: ["carleen@foodsconnected.com"],
      jobTitle: "CMO",
      companies: [{ id: "cmp_fc", name: "Foods Connected" }],
    });
    const pOther = makeFolkPerson({
      id: "per_other",
      fullName: "Other Candidate",
      companies: [{ id: "cmp_other", name: "Other Co" }],
    });
    const folkClient = makeMockFolkClient([{ items: [pNew, pOther], nextCursor: null }]);

    const { db, state } = createFakeReconcileDb({
      folkCompaniesLink: [],
      folkPeopleLink: [
        {
          id: "existing_link_1",
          folkPersonId: "per_existing",
          fullName: "Georgina Venzano",
        },
      ],
      warmListItems: [
        {
          id: "w_high",
          fullName: "Carleen Hughes",
          companyOrRole: "Foods Connected",
          ownerUserId: "u_tim",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "warm",
          status: "active",
          folkPersonLinkId: null,
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
        {
          id: "w_existing",
          fullName: "Georgina Venzano",
          companyOrRole: "Zurich",
          ownerUserId: "u_tim",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "hot",
          status: "active",
          folkPersonLinkId: "existing_link_1",
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
        {
          id: "w_dismiss",
          fullName: "Other Candidate",
          companyOrRole: "Other Co",
          ownerUserId: "u_ben",
          sharedWithBothFounders: false,
          relationshipType: "partner",
          temperature: "warm",
          status: "active",
          folkPersonLinkId: null,
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
      ],
    });

    // 1) Batch confirm: links w_high via read-only getPerson, skips w_existing because allowRelink is false
    const confirmRes = await confirmWarmFolkMatches(db, folkClient, {
      matches: [
        { warmItemId: "w_high", folkPersonId: "per_carleen" },
        { warmItemId: "w_existing", folkPersonId: "per_other" },
      ],
      actorUserId: "u_tim",
    });
    expect(confirmRes.confirmedCount).toBe(1);
    expect(confirmRes.skippedCount).toBe(1);
    expect(confirmRes.results[1]?.reason).toContain("Existing confirmed Folk identity preserved");
    expect(folkClient.writeCalls).toEqual([]);
    expect(state.folkCompaniesLink).toHaveLength(1);
    expect(state.folkPeopleLink).toHaveLength(2);
    expect(state.warmListItems.find((w) => w.id === "w_high")?.folkPersonLinkId).toBeTruthy();
    expect(state.warmListItems.find((w) => w.id === "w_existing")?.folkPersonLinkId).toBe("existing_link_1");

    // 2) Dismiss candidate hides suggestion on scan, restore brings it back, keep_unlinked marks intentional unlinked
    await updateWarmReconciliationDecision(db, {
      warmItemId: "w_dismiss",
      action: "dismiss_candidate",
      folkPersonId: "per_other",
      actorUserId: "u_ben",
    });
    const afterDismiss = await runFullWarmFolkReconciliation(db, folkClient);
    const dismissedRow = afterDismiss.items.find((i) => i.warmItemId === "w_dismiss");
    expect(dismissedRow?.classification).toBe("no_match");
    expect(dismissedRow?.dismissedCount).toBe(1);

    await updateWarmReconciliationDecision(db, {
      warmItemId: "w_dismiss",
      action: "restore_dismissed",
      folkPersonId: "per_other",
      actorUserId: "u_ben",
    });
    await updateWarmReconciliationDecision(db, {
      warmItemId: "w_dismiss",
      action: "keep_unlinked",
      actorUserId: "u_ben",
    });
    const afterKeep = await runFullWarmFolkReconciliation(db, folkClient);
    expect(afterKeep.summary.keptUnlinkedCount).toBe(1);
    const keptRow = afterKeep.items.find((i) => i.warmItemId === "w_dismiss");
    expect(keptRow?.classification).toBe("high_confidence");
    expect(keptRow?.reconciliationKeepUnlinked).toBe(true);

    // 3) Propose new Folk contact queues pending_review proposal (zero direct Folk writes)
    const proposal = await proposeNewFolkContactFromWarm(db, {
      warmItemId: "w_dismiss",
      fullName: "Brand New Lead",
      companyName: "Stealth Brand Ltd",
      jobTitle: "Marketing Director",
      email: "lead@stealthbrand.co.uk",
      linkedinUrl: "linkedin.com/in/brand-new-lead",
      actorUserId: "u_ben",
    });
    expect(proposal.status).toBe("pending_review");
    expect(proposal.targetSystem).toBe("folk");
    expect(proposal.entityType).toBe("person");
    expect(proposal.entityId).toBe("new");
    expect(proposal.proposedChangesJson).toMatchObject({
      fullName: "Brand New Lead",
      firstName: "Brand",
      lastName: "New Lead",
      jobTitle: "Marketing Director",
      emails: ["lead@stealthbrand.co.uk"],
      urls: ["https://linkedin.com/in/brand-new-lead"],
      companies: [{ name: "Stealth Brand Ltd" }],
    });
    expect(folkClient.writeCalls).toEqual([]);
  });

  it("never claims directory-wide uniqueness or high_confidence when searchIncomplete is true across email, LinkedIn, and name+company tiers", () => {
    const partialDir: FullFolkDirectoryPerson[] = [
      {
        folkPersonId: "per_p1",
        folkPersonLinkId: null,
        fullName: "Carleen Hughes",
        email: "carleen@foodsconnected.com",
        allEmails: ["carleen@foodsconnected.com"],
        linkedinUrl: "https://www.linkedin.com/in/carleen-hughes",
        jobTitle: "CMO",
        companyName: "Foods Connected",
        folkCompanyId: "cmp_fc",
        allCompanyNames: ["Foods Connected"],
        description: null,
        trackerMemberships: { goldAccounts: [], breakfasts: [], otherWarmItems: [] },
      },
    ];

    const tier2Incomplete = classifyWarmReconciliationRow({
      warmItem: {
        id: "w_email",
        fullName: "Carleen Hughes",
        companyOrRole: "Foods Connected",
        folkPersonLinkId: null,
        email: "carleen@foodsconnected.com",
      },
      directoryPeople: partialDir,
      folkCountByName: new Map([["carleen hughes", 1]]),
      duplicateCompanyNames: new Set(),
      searchIncomplete: true,
    });
    expect(tier2Incomplete.classification).toBe("possible");
    expect(tier2Incomplete.tier).toBe(2);
    expect(tier2Incomplete.reason).toContain("partial Folk scan");
    expect(tier2Incomplete.candidates).toHaveLength(1);

    const tier3Incomplete = classifyWarmReconciliationRow({
      warmItem: {
        id: "w_li",
        fullName: "Different Name",
        companyOrRole: null,
        folkPersonLinkId: null,
        linkedinUrl: "linkedin.com/in/carleen-hughes",
      },
      directoryPeople: partialDir,
      folkCountByName: new Map([["carleen hughes", 1]]),
      duplicateCompanyNames: new Set(),
      searchIncomplete: true,
    });
    expect(tier3Incomplete.classification).toBe("possible");
    expect(tier3Incomplete.tier).toBe(3);
    expect(tier3Incomplete.reason).toContain("partial Folk scan");
    expect(tier3Incomplete.candidates).toHaveLength(1);

    const tier4Incomplete = classifyWarmReconciliationRow({
      warmItem: {
        id: "w_name_co",
        fullName: "Carleen Hughes",
        companyOrRole: "Foods Connected",
        folkPersonLinkId: null,
      },
      directoryPeople: partialDir,
      folkCountByName: new Map([["carleen hughes", 1]]),
      duplicateCompanyNames: new Set(),
      searchIncomplete: true,
    });
    expect(tier4Incomplete.classification).toBe("possible");
    expect(tier4Incomplete.tier).toBe(4);
    expect(tier4Incomplete.reason).toContain("partial Folk scan");
    expect(tier4Incomplete.candidates[0]?.folkPersonId).toBe("per_p1");

    const tier4Complete = classifyWarmReconciliationRow({
      warmItem: {
        id: "w_name_co",
        fullName: "Carleen Hughes",
        companyOrRole: "Foods Connected",
        folkPersonLinkId: null,
      },
      directoryPeople: partialDir,
      folkCountByName: new Map([["carleen hughes", 1]]),
      duplicateCompanyNames: new Set(),
      searchIncomplete: false,
    });
    expect(tier4Complete.classification).toBe("high_confidence");
    expect(tier4Complete.tier).toBe(4);
  });

  it("treats repeated pagination cursors as an incomplete scan, skips caching, and blocks batch confirmation while retaining individual confirmation", async () => {
    const p1 = makeFolkPerson({
      id: "per_repeat_1",
      fullName: "Carleen Hughes",
      companies: [{ id: "cmp_fc", name: "Foods Connected" }],
    });
    const p2 = makeFolkPerson({
      id: "per_repeat_2",
      fullName: "Sam Smith",
      companies: [{ id: "cmp_ss", name: "Smith Retail" }],
    });
    // Page 2 returns the exact same nextCursor ("cur_1") again — cursor loop must fail closed as incomplete
    const loopClient = makeMockFolkClient([
      { items: [p1], nextCursor: "cur_1" },
      { items: [p2], nextCursor: "cur_1" },
    ]);

    const scanRes = await listFullFolkDirectoryForReconciliation(loopClient);
    expect(scanRes.snapshot.truncated).toBe(true);
    expect(scanRes.snapshot.error).toContain("repeated cursor");

    const { db, state } = createFakeReconcileDb({
      folkCompaniesLink: [],
      folkPeopleLink: [],
      warmListItems: [
        {
          id: "w_r1",
          fullName: "Carleen Hughes",
          companyOrRole: "Foods Connected",
          ownerUserId: "u_tim",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "warm",
          status: "active",
          folkPersonLinkId: null,
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
        {
          id: "w_r2",
          fullName: "Sam Smith",
          companyOrRole: "Smith Retail",
          ownerUserId: "u_tim",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "warm",
          status: "active",
          folkPersonLinkId: null,
          reconciliationKeepUnlinked: false,
          reconciliationDismissedFolkIds: [],
        },
      ],
    });

    const report = await runFullWarmFolkReconciliation(db, loopClient);
    expect(report.searchComplete).toBe(false);
    expect(report.cacheHit).toBe(false);
    expect(report.summary.highConfidenceCount).toBe(0);
    expect(report.summary.possibleCount).toBe(2);
    expect(report.items.every((i) => i.classification === "possible")).toBe(true);

    // Batch confirmation must be rejected when searchComplete is false
    await expect(
      confirmWarmFolkMatches(db, loopClient, {
        matches: [
          { warmItemId: "w_r1", folkPersonId: "per_repeat_1" },
          { warmItemId: "w_r2", folkPersonId: "per_repeat_2" },
        ],
        actorUserId: "u_tim",
        isBatch: true,
        searchComplete: false,
      }),
    ).rejects.toThrow(/Batch confirmation is disabled/i);

    await expect(
      confirmWarmFolkMatches(db, loopClient, {
        matches: [{ warmItemId: "w_r1", folkPersonId: "per_repeat_1" }],
        actorUserId: "u_tim",
        isBatch: true,
        searchComplete: false,
      }),
    ).rejects.toThrow(/Batch confirmation is disabled/i);

    // Individual manual confirmation remains available during incomplete scans (zero Folk writes)
    const singleConfirm = await confirmWarmFolkMatches(db, loopClient, {
      matches: [{ warmItemId: "w_r1", folkPersonId: "per_repeat_1" }],
      actorUserId: "u_tim",
      isBatch: false,
      searchComplete: false,
    });
    expect(singleConfirm.confirmedCount).toBe(1);
    expect(state.warmListItems.find((w) => w.id === "w_r1")?.folkPersonLinkId).toBeTruthy();
    expect(state.warmListItems.find((w) => w.id === "w_r2")?.folkPersonLinkId).toBeNull();
    expect(loopClient.writeCalls).toEqual([]);
  });
});
