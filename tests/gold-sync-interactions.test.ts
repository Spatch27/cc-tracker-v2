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

  it("flags open follow-up when a re-synced interaction flips from outbound to genuine inbound, skips OOO, keeps retries idempotent, and does not stamp lastInteractionsSyncAt on contact errors", async () => {
    const existingActivities: Array<{
      id: string;
      folkInteractionId: string;
      direction: string;
      folkPersonLinkId: string;
      goldAccountId: string;
      conversationKey: string | null;
    }> = [
      {
        id: "act_flip",
        folkInteractionId: "int_flip_inbound",
        direction: "outbound",
        folkPersonLinkId: "per_link_1",
        goldAccountId: "acc_test",
        conversationKey: "thr_1",
      },
      {
        id: "act_already_in",
        folkInteractionId: "int_already_in",
        direction: "inbound",
        folkPersonLinkId: "per_link_1",
        goldAccountId: "acc_test",
        conversationKey: "thr_1",
      },
    ];
    const followUpActions = [
      {
        id: "fu_open",
        goldAccountId: "acc_test",
        breakfastEventId: null,
        folkPersonLinkId: "per_link_1",
        activityId: null,
        ownerUserId: "founder_tim",
        title: "Chase CMO reply",
        dueDate: new Date("2026-12-20T09:00:00Z"),
        createdAt: new Date("2026-12-01T09:00:00Z"),
        status: "open",
        flaggedByReplyActivityId: null,
        snoozeHistoryJson: [],
      },
    ];
    const actionUpdates: Array<Record<string, unknown>> = [];
    const goldAccountUpdates: Array<Record<string, unknown>> = [];

    const makeDb = (peopleList: Array<{ id: string; folkPersonId: string; fullName: string }>) =>
      ({
        select: () => ({
          from: (table: unknown) => ({
            where: () => {
              const rows = (() => {
                if (table === schema.goldAccounts) {
                  return [
                    {
                      id: "acc_test",
                      folkCompanyLinkId: "cmp_link_1",
                      status: "active",
                    },
                  ];
                }
                if (table === schema.goldAccountContacts) {
                  return peopleList.map((p) => ({
                    goldAccountId: "acc_test",
                    folkPersonLinkId: p.id,
                  }));
                }
                if (table === schema.folkPeopleLink) return peopleList;
                if (table === schema.outreachActivities) return existingActivities;
                if (table === schema.followUpActions) return followUpActions;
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
                    const exists = existingActivities.some(
                      (a) => a.folkInteractionId === val.folkInteractionId,
                    );
                    if (exists) return [];
                    const row = {
                      id: randomUUID(),
                      direction: val.direction as string,
                      folkPersonLinkId: val.folkPersonLinkId as string,
                      goldAccountId: val.goldAccountId as string,
                      conversationKey: val.conversationKey as string | null,
                    };
                    existingActivities.push({
                      ...row,
                      folkInteractionId: val.folkInteractionId as string,
                    });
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
              if (table === schema.followUpActions) {
                actionUpdates.push(patch);
              } else if (table === schema.goldAccounts) {
                goldAccountUpdates.push(patch);
              }
              return [];
            },
          }),
        }),
      }) as unknown as AppDatabase;

    const folkClient = {
      listUsers: vi.fn(async () => ({
        items: [{ id: "fu_tim", email: "tim@committedcitizens.co.uk" }],
        rawEnvelopeKeys: [],
      })),
      listInteractions: vi.fn(async () => ({
        items: [
          {
            id: "int_flip_inbound",
            dateTime: "2026-12-10T10:00:00Z",
            importedType: "email",
            from: "cmo@prospect.co.uk",
            threadId: "thr_1",
            content: {
              subject: "Re: Intro",
              snippet: "Yes, let us speak next week.",
            },
          },
          {
            id: "int_already_in",
            dateTime: "2026-12-09T10:00:00Z",
            importedType: "email",
            from: "cmo@prospect.co.uk",
            threadId: "thr_1",
            content: {
              subject: "Earlier reply",
              snippet: "Thanks!",
            },
          },
          {
            id: "int_ooo_new",
            dateTime: "2026-12-11T10:00:00Z",
            importedType: "email",
            from: "cmo@prospect.co.uk",
            threadId: "thr_1",
            content: {
              subject: "Automatic reply: Out of office",
              snippet: "Out of office until Jan 4",
            },
          },
        ],
        pagination: {},
        rawEnvelopeKeys: [],
      })),
    } as unknown as FolkClientInterface;

    const res = await syncGoldAccountInteractions(
      makeDb([{ id: "per_link_1", folkPersonId: "per_1", fullName: "Alex CMO" }]),
      folkClient,
      {
        goldAccountId: "acc_test",
        actorType: "human",
        actorUserId: "founder_tim",
      },
    );

    expect(res.ok).toBe(true);
    expect(res.actionsFlaggedForReview).toBe(1);
    expect(actionUpdates).toHaveLength(1);
    expect(actionUpdates[0]).toMatchObject({
      status: "needs_review",
      flaggedByReplyActivityId: "act_flip",
    });

    // Contact error prevents advancing lastInteractionsSyncAt on gold_accounts
    const failClient = {
      listUsers: folkClient.listUsers,
      listInteractions: vi.fn(async () => {
        throw new Error("Folk 429 rate limit");
      }),
    } as unknown as FolkClientInterface;
    goldAccountUpdates.length = 0;

    const failedRes = await syncGoldAccountInteractions(
      makeDb([{ id: "per_link_1", folkPersonId: "per_1", fullName: "Alex CMO" }]),
      failClient,
      {
        goldAccountId: "acc_test",
        actorType: "system",
      },
    );
    expect(failedRes.ok).toBe(false);
    expect(goldAccountUpdates[0]).not.toHaveProperty("lastInteractionsSyncAt");
  });

  it("marks incomplete bulk runs and lets the second automatic sweep finish remaining accounts without repeating completed ones", async () => {
    const accounts = [
      { id: "acc_1", status: "active", lastInteractionsSyncAt: null as Date | null },
      { id: "acc_2", status: "active", lastInteractionsSyncAt: null as Date | null },
    ];
    const syncedAccountIds: string[] = [];
    const syncRunWrites: Array<Record<string, unknown>> = [];

    const db = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            const rows =
              table === schema.goldAccounts
                ? accounts
                : table === schema.goldAccountContacts
                  ? []
                  : [];
            return Object.assign(Promise.resolve(rows), {
              limit: async (n: number) => rows.slice(0, n),
            });
          },
        }),
      }),
      insert: (table: unknown) => ({
        values: (val: Record<string, unknown>) => {
          if (table === schema.syncRuns) syncRunWrites.push(val);
          return Promise.resolve([]);
        },
      }),
      update: (table: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            if (table === schema.goldAccounts && patch.lastInteractionsSyncAt) {
              const target = accounts.find((a) => !a.lastInteractionsSyncAt);
              if (target) {
                target.lastInteractionsSyncAt = patch.lastInteractionsSyncAt as Date;
                syncedAccountIds.push(target.id);
              }
            }
            return [];
          },
        }),
      }),
    } as unknown as AppDatabase;

    const folkClient = {
      listUsers: vi.fn(async () => ({ items: [], rawEnvelopeKeys: [] })),
      listInteractions: vi.fn(async () => ({ items: [], pagination: {}, rawEnvelopeKeys: [] })),
    } as unknown as FolkClientInterface;

    const firstSweep = await syncAllActiveGoldAccountInteractions(db, folkClient, {
      actorType: "system",
      triggerMode: "automatic",
      batchSize: 1,
      staleAfterMinutes: 120,
    });
    expect(firstSweep.status).toBe("incomplete");
    expect(firstSweep.accountsProcessed).toBe(1);
    expect(firstSweep.remainingCount).toBe(1);
    expect(syncRunWrites[0]?.status).toBe("incomplete");
    expect(syncRunWrites[0]?.accountsRemaining).toBe(1);

    const secondSweep = await syncAllActiveGoldAccountInteractions(db, folkClient, {
      actorType: "system",
      triggerMode: "automatic",
      batchSize: 1,
      staleAfterMinutes: 120,
    });
    expect(secondSweep.status).toBe("succeeded");
    expect(secondSweep.accountsProcessed).toBe(1);
    expect(secondSweep.remainingCount).toBe(0);
    expect(syncedAccountIds).toEqual(["acc_1", "acc_2"]);
  });

  it("does not advance sync timestamp when 0-contact refresh fails and prevents repeated failures from starving healthy accounts", async () => {
    function withLimit<T>(rows: T[]) {
      return Object.assign(Promise.resolve(rows), {
        limit: async (n: number) => rows.slice(0, n),
      });
    }

    function sqlHasValue(node: unknown, target: string): boolean {
      if (!node || typeof node !== "object") return false;
      const chunks = (node as { queryChunks?: unknown[] }).queryChunks;
      if (!Array.isArray(chunks)) {
        return (node as { value?: unknown }).value === target;
      }
      return chunks.some((chunk) => sqlHasValue(chunk, target));
    }

    // Part 1: Failed refresh on a 0-contact account must NOT stamp lastInteractionsSyncAt
    const goldAccountUpdates: Array<Record<string, unknown>> = [];
    const zeroContactDb = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            if (table === schema.goldAccountContacts) {
              return withLimit([]);
            }
            if (table === schema.goldAccounts) {
              return withLimit([
                {
                  id: "acc_zero",
                  folkCompanyLinkId: "cmp_1",
                  folkCompanyId: "cmp_folk_1",
                  status: "active",
                  lastInteractionsSyncAt: null,
                  lastInteractionsSyncNote: null,
                },
              ]);
            }
            if (table === schema.folkCompaniesLink) {
              return withLimit([
                {
                  id: "cmp_1",
                  folkCompanyId: "cmp_folk_1",
                  name: "Zero Co",
                  domain: null,
                  syncStatus: "synced",
                },
              ]);
            }
            return withLimit([]);
          },
        }),
      }),
      update: (table: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            if (table === schema.goldAccounts) goldAccountUpdates.push(patch);
            return [];
          },
        }),
      }),
    } as unknown as AppDatabase;

    const failingFolkClient = {
      getCompany: vi.fn(async () => {
        throw new Error("Folk 503 outage");
      }),
      listUsers: vi.fn(async () => ({ items: [], rawEnvelopeKeys: [] })),
      listInteractions: vi.fn(async () => ({ items: [], pagination: {}, rawEnvelopeKeys: [] })),
    } as unknown as FolkClientInterface;

    const zeroResult = await syncGoldAccountInteractions(
      zeroContactDb,
      failingFolkClient,
      {
        goldAccountId: "acc_zero",
        actorType: "system",
        refreshRecords: true,
        recordPerAccountAudit: false,
      },
    );
    expect(zeroResult.ok).toBe(false);
    expect(zeroResult.errors.length).toBeGreaterThan(0);
    expect(goldAccountUpdates[0]?.lastInteractionsSyncAt).toBeUndefined();
    expect(String(goldAccountUpdates[0]?.lastInteractionsSyncNote ?? "")).toContain(
      "Failed Folk refresh",
    );

    // Part 2: Previously-failed account is deprioritized behind healthy unattempted account
    // yet stays eligible for retry in a subsequent sweep once healthy accounts succeed
    const accountRows = [
      {
        id: "acc_failing",
        lastInteractionsSyncAt: null as Date | null,
        lastInteractionsSyncNote: "Failed sync: prior timeout",
        updatedAt: new Date("2026-12-17T07:00:00.000Z"),
      },
      {
        id: "acc_healthy",
        lastInteractionsSyncAt: null as Date | null,
        lastInteractionsSyncNote: null as string | null,
        updatedAt: new Date("2026-12-16T07:00:00.000Z"),
      },
    ];
    const processedOrder: string[] = [];
    const syncRunPayloads: Array<Record<string, unknown>> = [];

    const starvationDb = {
      select: () => ({
        from: (table: unknown) => ({
          where: (cond: unknown) => {
            if (table === schema.goldAccounts) {
              const matched = sqlHasValue(cond, "acc_healthy")
                ? [accountRows[1]]
                : sqlHasValue(cond, "acc_failing")
                  ? [accountRows[0]]
                  : accountRows;
              return withLimit(matched);
            }
            return withLimit([]);
          },
        }),
      }),
      insert: (table: unknown) => ({
        values: async (val: Record<string, unknown>) => {
          if (table === schema.syncRuns) syncRunPayloads.push(val);
          return [];
        },
      }),
      update: (table: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: async (cond: unknown) => {
            if (table === schema.goldAccounts && patch.lastInteractionsSyncAt) {
              const updatedId = sqlHasValue(cond, "acc_healthy")
                ? "acc_healthy"
                : sqlHasValue(cond, "acc_failing")
                  ? "acc_failing"
                  : null;
              if (updatedId) {
                processedOrder.push(updatedId);
                const row = accountRows.find((a) => a.id === updatedId);
                if (row) {
                  row.lastInteractionsSyncAt = patch.lastInteractionsSyncAt as Date;
                }
              }
            }
            return [];
          },
        }),
      }),
    } as unknown as AppDatabase;

    const okFolkClient = {
      listUsers: vi.fn(async () => ({ items: [], rawEnvelopeKeys: [] })),
      listInteractions: vi.fn(async () => ({
        items: [],
        pagination: {},
        rawEnvelopeKeys: [],
      })),
    } as unknown as FolkClientInterface;

    const batchOneRes = await syncAllActiveGoldAccountInteractions(
      starvationDb,
      okFolkClient,
      {
        actorType: "system",
        triggerMode: "automatic",
        batchSize: 1,
        staleAfterMinutes: 120,
      },
    );

    // Unattempted healthy account ran first instead of repeating the broken account
    expect(processedOrder).toEqual(["acc_healthy"]);
    expect(batchOneRes.accountsSucceeded).toBe(1);
    expect(batchOneRes.accountsFailed).toBe(0);
    expect(batchOneRes.accountsUnattempted).toBe(1);
    expect(batchOneRes.status).toBe("incomplete");

    // Next sweep picks up the still-eligible previously failed account
    const batchTwoRes = await syncAllActiveGoldAccountInteractions(
      starvationDb,
      okFolkClient,
      {
        actorType: "system",
        triggerMode: "automatic",
        batchSize: 1,
        staleAfterMinutes: 120,
      },
    );
    expect(processedOrder).toEqual(["acc_healthy", "acc_failing"]);
    expect(batchTwoRes.accountsSucceeded).toBe(1);
    expect(batchTwoRes.status).toBe("succeeded");

    // Part 3: When every account in a sweep fails, bulk status must report "failed"
    const brokenRows = [
      {
        id: "acc_broken_1",
        lastInteractionsSyncAt: null,
        lastInteractionsSyncNote: null,
        updatedAt: new Date("2026-12-17T06:00:00.000Z"),
      },
      {
        id: "acc_broken_2",
        lastInteractionsSyncAt: null,
        lastInteractionsSyncNote: null,
        updatedAt: new Date("2026-12-17T06:00:00.000Z"),
      },
    ];
    const allFailDb = {
      select: () => ({
        from: (table: unknown) => ({
          where: (cond: unknown) => {
            if (table === schema.goldAccounts) {
              if (sqlHasValue(cond, "acc_broken_1")) return withLimit([brokenRows[0]]);
              if (sqlHasValue(cond, "acc_broken_2")) return withLimit([brokenRows[1]]);
              return withLimit(brokenRows);
            }
            if (table === schema.goldAccountContacts) {
              return withLimit([{ folkPersonLinkId: "ppl_1", isPrimary: true }]);
            }
            if (table === schema.folkPeopleLink) {
              return withLimit([
                {
                  id: "ppl_1",
                  folkPersonId: "per_1",
                  fullName: "Broken Contact",
                  email: "broken@example.com",
                },
              ]);
            }
            return withLimit([]);
          },
        }),
      }),
      insert: (table: unknown) => ({
        values: async (val: Record<string, unknown>) => {
          if (table === schema.syncRuns) syncRunPayloads.push(val);
          return [];
        },
      }),
      update: () => ({
        set: () => ({
          where: async () => [],
        }),
      }),
    } as unknown as AppDatabase;

    const allFailRes = await syncAllActiveGoldAccountInteractions(
      allFailDb,
      {
        listUsers: vi.fn(async () => ({ items: [], rawEnvelopeKeys: [] })),
        listInteractions: vi.fn(async () => {
          throw new Error("Folk 500 error");
        }),
      } as unknown as FolkClientInterface,
      {
        actorType: "system",
        triggerMode: "automatic",
      },
    );

    expect(allFailRes.status).toBe("failed");
    expect(allFailRes.accountsSucceeded).toBe(0);
    expect(allFailRes.accountsFailed).toBe(2);
    expect(allFailRes.remainingCount).toBe(2);
    expect(syncRunPayloads.at(-1)?.status).toBe("failed");
    expect(syncRunPayloads.at(-1)?.accountsRemaining).toBe(2);
  });

  it("reports upcoming calendar unavailability and 20-item truncation consistently on Gold account sync", async () => {
    const personNotes: string[] = [];
    const baseDb = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            const rows =
              table === schema.goldAccounts
                ? [{ id: "acc_up", folkCompanyLinkId: "cmp_up", status: "active" }]
                : table === schema.goldAccountContacts
                  ? [{ goldAccountId: "acc_up", folkPersonLinkId: "link_up" }]
                  : table === schema.folkPeopleLink
                    ? [{ id: "link_up", folkPersonId: "per_up", fullName: "Alex Exec" }]
                    : [];
            return Object.assign(Promise.resolve(rows), {
              limit: async (n: number) => rows.slice(0, n),
            });
          },
        }),
      }),
      insert: () => ({
        values: () => ({
          onConflictDoNothing: () => ({ returning: async () => [] }),
        }),
      }),
      update: (table: unknown) => ({
        set: (patch: { lastInteractionsSyncNote: string }) => ({
          where: async () => {
            if (table === schema.folkPeopleLink) personNotes.push(patch.lastInteractionsSyncNote);
          },
        }),
      }),
    } as unknown as AppDatabase;

    const unavailRes = await syncGoldAccountInteractions(
      baseDb,
      {
        listUsers: vi.fn(async () => ({ items: [], rawEnvelopeKeys: [] })),
        listInteractions: vi.fn(async ({ timeframe }) => {
          if (timeframe === "upcoming") {
            throw new Error("Upcoming disabled");
          }
          return { items: [], pagination: {}, rawEnvelopeKeys: [] };
        }),
      } as unknown as FolkClientInterface,
      {
        goldAccountId: "acc_up",
        actorType: "human",
        actorUserId: "user_tim",
        recordPerAccountSyncRun: false,
        recordPerAccountAudit: false,
      },
    );
    expect(unavailRes.ok).toBe(true);
    expect(personNotes[0]).toContain("upcoming calendar coverage unavailable");
    expect(unavailRes.upcomingSyncAvailable).toBe(false);
    expect(unavailRes.syncNote).toContain("upcoming calendar coverage unavailable");

    const truncRes = await syncGoldAccountInteractions(
      baseDb,
      {
        listUsers: vi.fn(async () => ({ items: [], rawEnvelopeKeys: [] })),
        listInteractions: vi.fn(async ({ timeframe }) => {
          if (timeframe === "upcoming") {
            return {
              items: [],
              pagination: { nextCursor: "next_up" },
              rawEnvelopeKeys: [],
            };
          }
          return { items: [], pagination: {}, rawEnvelopeKeys: [] };
        }),
      } as unknown as FolkClientInterface,
      {
        goldAccountId: "acc_up",
        actorType: "human",
        actorUserId: "user_tim",
        recordPerAccountSyncRun: false,
        recordPerAccountAudit: false,
      },
    );
    expect(truncRes.ok).toBe(true);
    expect(truncRes.upcomingSyncAvailable).toBe(true);
    expect(personNotes[1]).toContain("truncated at 20-item limit");
    expect(truncRes.upcomingTruncated).toBe(true);
    expect(truncRes.syncNote).toContain("truncated at 20-item limit");
  });
});
