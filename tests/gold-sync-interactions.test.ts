import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { schema, type AppDatabase } from "@/db";
import type { FolkClientInterface } from "@/lib/folk/types";
import type { ChangeProposalRecord, ProposalStore } from "@/lib/governance/proposals";
import {
  syncAllActiveGoldAccountInteractions,
  syncGoldAccountInteractions,
} from "@/lib/gold-lists/sync-interactions";

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/founders", () => ({
  ensureAllowlistedFounders: vi.fn(async () => [
    {
      id: "founder_tim",
      email: "tim@committedcitizens.co.uk",
      name: "Tim",
      role: "founder",
    },
    {
      id: "founder_ben",
      email: "ben@committedcitizens.co.uk",
      name: "Ben",
      role: "founder",
    },
  ]),
}));

describe("Bulk Gold-list Folk interaction sync", () => {
  it("fetches Folk workspace users once, skips recently synced accounts, deduplicates interactions, and tracks remainingCount", async () => {
    const now = new Date();
    const recent = new Date(now.getTime() - 60_000); // 1 min ago

    const accounts = [
      { id: "acc_unsynced", status: "active", lastInteractionsSyncAt: null as Date | null },
      { id: "acc_stale", status: "active", lastInteractionsSyncAt: new Date("2026-12-01T00:00:00Z") },
      { id: "acc_fresh", status: "active", lastInteractionsSyncAt: recent },
    ];
    const contacts = [
      { goldAccountId: "acc_unsynced", folkPersonLinkId: "link_1" },
      { goldAccountId: "acc_stale", folkPersonLinkId: "link_2" },
      { goldAccountId: "acc_fresh", folkPersonLinkId: "link_3" },
    ];
    const people = [
      { id: "link_1", folkPersonId: "per_1", fullName: "Alice CMO" },
      { id: "link_2", folkPersonId: "per_2", fullName: "Bob CMO" },
      { id: "link_3", folkPersonId: "per_3", fullName: "Carol CMO" },
    ];
    const seenFolkInteractionIds = new Set<string>(["int_dup"]);
    const insertedActivities: Array<{ id: string; folkInteractionId: string }> = [];
    const updatedActivities: Array<Record<string, unknown>> = [];
    const syncRunsInserted: unknown[] = [];

    const db = {
      select: (selection?: Record<string, unknown>) => ({
        from: (table: unknown) => ({
          where: () => {
            // Very lightweight filter helper for the unit test
            const rows = (() => {
              if (table === schema.goldAccounts) {
                return selection && "status" in selection === false
                  ? accounts
                  : accounts;
              }
              if (table === schema.goldAccountContacts) return contacts;
              if (table === schema.folkPeopleLink) return people;
              return [];
            })();
            // Note: single-account lookup runs on each account in batch; pick sequentially or match
            return Object.assign(Promise.resolve(rows), {
              limit: async (n: number) => rows.slice(0, n),
            });
          },
        }),
      }),
      insert: (table: unknown) => ({
        values: (val: Record<string, unknown>) => {
          if (table === schema.outreachActivities) {
            return {
              onConflictDoNothing: () => ({
                returning: async () => {
                  const interactionId = val.folkInteractionId as string;
                  if (seenFolkInteractionIds.has(interactionId)) {
                    return [];
                  }
                  seenFolkInteractionIds.add(interactionId);
                  const row = {
                    id: randomUUID(),
                    direction: val.direction as string,
                    folkPersonLinkId: val.folkPersonLinkId as string,
                    goldAccountId: val.goldAccountId as string,
                    conversationKey: val.conversationKey as string | null,
                    folkInteractionId: interactionId,
                  };
                  insertedActivities.push(row);
                  return [row];
                },
              }),
            };
          }
          if (table === schema.syncRuns) {
            syncRunsInserted.push(val);
            return Promise.resolve([]);
          }
          return Promise.resolve([]);
        },
      }),
      update: (table: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            if (table === schema.outreachActivities) {
              updatedActivities.push(patch);
            }
            return [];
          },
        }),
      }),
    } as unknown as AppDatabase;

    const folkClient = {
      listUsers: vi.fn(async () => ({
        items: [
          { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
        ],
        rawEnvelopeKeys: [],
      })),
      listInteractions: vi.fn(async () => ({
        items: [
          {
            id: "int_dup",
            dateTime: "2026-12-07T12:00:00Z",
            type: "message",
            user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
            title: "Postcard sent",
            content: "Q4 postcard",
          },
          {
            id: "int_new_out",
            dateTime: "2026-12-12T11:00:00Z",
            importedType: "email",
            user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
            content: {
              subject: "Breakfast follow-up",
              snippet: "Checking in on Feb breakfast",
            },
          },
        ],
        pagination: {},
        rawEnvelopeKeys: [],
      })),
    } as unknown as FolkClientInterface;

    const result = await syncAllActiveGoldAccountInteractions(db, folkClient, {
      actorType: "human",
      actorUserId: "founder_tim",
      batchSize: 1,
      staleAfterMinutes: 5,
      maxPagesPerContact: 1,
    });

    // Only acc_unsynced + acc_stale are eligible (acc_fresh was synced 1 min ago).
    // With batchSize=1, 1 account runs now and 1 remains.
    expect(result.totalEligible).toBe(2);
    expect(result.accountsProcessed).toBe(1);
    expect(result.remainingCount).toBe(1);
    // Folk workspace users fetched ONCE total across the whole batch.
    expect(folkClient.listUsers).toHaveBeenCalledTimes(1);
    // int_new_out inserted once on first encounter; int_dup + subsequent encounters refreshed (1 + 5 = 6 read).
    expect(result.insertedCount).toBe(1);
    expect(result.updatedCount).toBe(5);
    expect(updatedActivities).toHaveLength(5);
    expect(updatedActivities[0]).toMatchObject({
      channel: "postcard",
      direction: "outbound",
      subject: "Postcard sent",
      bodyPreview: "Q4 postcard",
    });
    expect((updatedActivities[0]?.occurredAt as Date).toISOString()).toBe(
      "2026-12-07T12:00:00.000Z",
    );
    expect(syncRunsInserted).toHaveLength(1);
  });
});

function createFakeProposalStore(): {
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

function createSingleAccountMockDb(options: {
  account: { id: string; folkCompanyLinkId: string; status: "active" | "archived" };
  company: {
    id: string;
    folkCompanyId: string;
    name: string;
    domain: string | null;
    syncStatus: string;
  };
  contacts: Array<{
    id: string;
    goldAccountId: string;
    folkPersonLinkId: string | null;
    roleCategory: string;
    isPrimaryDecisionMaker: boolean;
    coverageStatus: string;
  }>;
  people: Array<{
    id: string;
    folkPersonId: string;
    folkCompanyLinkId: string | null;
    fullName: string;
    email: string | null;
    jobTitle: string | null;
    linkedinUrl: string | null;
    syncStatus: string;
  }>;
}) {
  const companyUpdates: Array<Record<string, unknown>> = [];
  const personUpdates: Array<Record<string, unknown>> = [];
  const insertedActivities: Array<Record<string, unknown>> = [];

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const rows = (() => {
            if (table === schema.goldAccounts) return [options.account];
            if (table === schema.goldAccountContacts) return options.contacts;
            if (table === schema.folkCompaniesLink) return [options.company];
            if (table === schema.folkPeopleLink) return options.people;
            return [];
          })();
          return Object.assign(Promise.resolve(rows), {
            limit: async (n: number) => rows.slice(0, n),
          });
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (val: Record<string, unknown>) => {
        if (table === schema.outreachActivities) {
          return {
            onConflictDoNothing: () => ({
              returning: async () => {
                const row = {
                  id: randomUUID(),
                  direction: val.direction as string,
                  folkPersonLinkId: val.folkPersonLinkId as string,
                  goldAccountId: val.goldAccountId as string,
                  conversationKey: val.conversationKey as string | null,
                  ...val,
                };
                insertedActivities.push(row);
                return [row];
              },
            }),
          };
        }
        return Promise.resolve([]);
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: async () => {
          if (table === schema.folkCompaniesLink) {
            companyUpdates.push(patch);
          } else if (table === schema.folkPeopleLink) {
            personUpdates.push(patch);
          }
          return [];
        },
      }),
    }),
  } as unknown as AppDatabase;

  return { db, companyUpdates, personUpdates, insertedActivities };
}

describe("Single Gold account Refresh from Folk", () => {
  it("auto-fills blank company domain from Folk even when zero contacts are mapped", async () => {
    const { store, rows: proposals } = createFakeProposalStore();
    const { db, companyUpdates } = createSingleAccountMockDb({
      account: {
        id: "acc_beazley",
        folkCompanyLinkId: "comp_link_beazley",
        status: "active",
      },
      company: {
        id: "comp_link_beazley",
        folkCompanyId: "cmp_beazley",
        name: "Beazley",
        domain: null,
        syncStatus: "linked",
      },
      contacts: [],
      people: [],
    });

    const folkClient = {
      getCompany: vi.fn(async () => ({
        id: "cmp_beazley",
        name: "Beazley",
        urls: ["https://beazley.com"],
        industries: [],
        groups: [],
      })),
      listPeople: vi.fn(async () => ({
        items: [],
        pagination: {},
        rawEnvelopeKeys: [],
      })),
    } as unknown as FolkClientInterface;

    const result = await syncGoldAccountInteractions(db, folkClient, {
      goldAccountId: "acc_beazley",
      actorType: "human",
      actorUserId: "founder_tim",
      refreshRecords: true,
      proposalStore: store,
    });

    expect(result.ok).toBe(true);
    expect(result.autoFilledFields).toContain("domain");
    expect(companyUpdates).toHaveLength(1);
    expect(companyUpdates[0].domain).toBe("beazley.com");
    expect(result.syncNote).toContain("domain");
    expect(proposals).toHaveLength(0);
  });

  it("refreshes company domain, mapped contact fields, and interactions together", async () => {
    const { store, rows: proposals } = createFakeProposalStore();
    const { db, companyUpdates, personUpdates, insertedActivities } =
      createSingleAccountMockDb({
        account: {
          id: "acc_beazley",
          folkCompanyLinkId: "comp_link_beazley",
          status: "active",
        },
        company: {
          id: "comp_link_beazley",
          folkCompanyId: "cmp_beazley",
          name: "Beazley",
          domain: null,
          syncStatus: "linked",
        },
        contacts: [
          {
            id: "gc_1",
            goldAccountId: "acc_beazley",
            folkPersonLinkId: "per_link_1",
            roleCategory: "cmo",
            isPrimaryDecisionMaker: true,
            coverageStatus: "mapped",
          },
        ],
        people: [
          {
            id: "per_link_1",
            folkPersonId: "per_1",
            folkCompanyLinkId: "comp_link_beazley",
            fullName: "Georgina Peters Venzano",
            email: null,
            jobTitle: "CMO",
            linkedinUrl: null,
            syncStatus: "linked",
          },
        ],
      });

    const folkClient = {
      getCompany: vi.fn(async () => ({
        id: "cmp_beazley",
        name: "Beazley",
        urls: ["https://beazley.com"],
        industries: [],
        groups: [],
      })),
      getPerson: vi.fn(async () => ({
        id: "per_1",
        fullName: "Georgina Peters Venzano",
        emails: ["georgina@beazley.com"],
        phones: [],
        jobTitle: "CMO",
        urls: [],
        companies: [{ id: "cmp_beazley", name: "Beazley" }],
        groups: [],
      })),
      listPeople: vi.fn(async () => ({
        items: [
          {
            id: "per_1",
            fullName: "Georgina Peters Venzano",
            emails: ["georgina@beazley.com"],
            phones: [],
            jobTitle: "CMO",
            urls: [],
            companies: [{ id: "cmp_beazley", name: "Beazley" }],
            groups: [],
          },
        ],
        pagination: {},
        rawEnvelopeKeys: [],
      })),
      listUsers: vi.fn(async () => ({
        items: [{ id: "fu_tim", email: "tim@committedcitizens.co.uk" }],
        rawEnvelopeKeys: [],
      })),
      listInteractions: vi.fn(async () => ({
        items: [
          {
            id: "int_beazley_1",
            datetime: "2026-12-14T09:30:00Z",
            importedType: "email",
            user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
            title: "Breakfast invite",
          },
        ],
        pagination: {},
        rawEnvelopeKeys: [],
      })),
    } as unknown as FolkClientInterface;

    const result = await syncGoldAccountInteractions(db, folkClient, {
      goldAccountId: "acc_beazley",
      actorType: "human",
      actorUserId: "founder_tim",
      refreshRecords: true,
      proposalStore: store,
    });

    expect(result.ok).toBe(true);
    expect(result.autoFilledFields).toEqual(
      expect.arrayContaining(["domain", "email"]),
    );
    expect(companyUpdates[0].domain).toBe("beazley.com");
    expect(personUpdates[0].email).toBe("georgina@beazley.com");
    expect(result.insertedCount).toBe(1);
    expect(insertedActivities).toHaveLength(1);
    expect(proposals).toHaveLength(0);
  });
});
