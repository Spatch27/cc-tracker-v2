import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { schema, type AppDatabase } from "@/db";
import type { FolkClientInterface } from "@/lib/folk/types";
import { syncAllActiveGoldAccountInteractions } from "@/lib/gold-lists/sync-interactions";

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
      update: () => ({
        set: () => ({
          where: async () => [],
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
            datetime: "2026-12-10T10:00:00Z",
            importedType: "email",
            user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
            title: "Already synced",
          },
          {
            id: "int_new_out",
            datetime: "2026-12-12T11:00:00Z",
            importedType: "email",
            user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
            title: "Breakfast follow-up",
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
    // int_dup skipped, int_new_out inserted.
    expect(result.insertedCount).toBe(1);
    expect(syncRunsInserted).toHaveLength(1);
  });
});
