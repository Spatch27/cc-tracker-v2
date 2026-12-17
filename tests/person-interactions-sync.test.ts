import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { schema, type AppDatabase } from "@/db";

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/founders", () => ({
  ensureAllowlistedFounders: vi.fn(async () => [
    {
      id: "user_tim",
      email: "tim@committedcitizens.co.uk",
      name: "Tim Burley",
      role: "admin",
    },
    {
      id: "user_ben",
      email: "ben@committedcitizens.co.uk",
      name: "Ben Scoggins",
      role: "admin",
    },
  ]),
}));

import {
  extractFolkInteractionFounderId,
  inferFolkInteractionChannel,
  inferFolkInteractionDirection,
  isRealOutreachActivity,
  normalizeFolkInteraction,
} from "@/lib/gold-lists/rules";
import {
  summarizeMeaningfulInteractions,
} from "@/lib/relationships/meaningful-activity";
import {
  syncSinglePersonInteractions,
  syncTrackerContactsInteractions,
} from "@/lib/relationships/sync-person-interactions";
import type { FolkClientInterface, FolkInteraction, FolkPerson } from "@/lib/folk/types";

type MutableRow = Record<string, unknown>;

interface FakePersonSyncState {
  folkCompaniesLink: MutableRow[];
  folkPeopleLink: MutableRow[];
  goldAccounts: MutableRow[];
  goldAccountContacts: MutableRow[];
  breakfastInvitations: MutableRow[];
  warmListItems: MutableRow[];
  outreachActivities: MutableRow[];
  outreachActivityParticipants: MutableRow[];
  followUpActions: MutableRow[];
  syncRuns: MutableRow[];
}

function toCamelKey(colName: string): string {
  return colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

function matchesCondition(row: MutableRow, cond: unknown): boolean {
  if (!cond || typeof cond !== "object") return true;
  const chunks = (cond as { queryChunks?: unknown[] }).queryChunks;
  if (!Array.isArray(chunks)) return true;

  // Handle nested OR(...) chunks cleanly
  const nestedSqls = chunks.filter(
    (c) => Boolean(c && typeof c === "object" && "queryChunks" in (c as object)),
  );
  const rawStrings = chunks
    .map((c) => (c && typeof c === "object" && Array.isArray((c as { value?: unknown[] }).value) ? (c as { value: string[] }).value.join(" ") : ""))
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
    const rec = chunk as { value?: unknown[]; name?: string; table?: unknown; encoder?: unknown };
    if ("name" in rec && "table" in rec && typeof rec.name === "string") {
      colKey = toCamelKey(rec.name);
      continue;
    }
    if (Array.isArray(rec.value)) {
      if (rec.value.join(" ").toLowerCase().includes(" in ")) {
        sawIn = true;
      }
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

function createFakePersonSyncDb(seed: Partial<FakePersonSyncState>): {
  db: AppDatabase;
  state: FakePersonSyncState;
} {
  const state: FakePersonSyncState = {
    folkCompaniesLink: seed.folkCompaniesLink ?? [],
    folkPeopleLink: seed.folkPeopleLink ?? [],
    goldAccounts: seed.goldAccounts ?? [],
    goldAccountContacts: seed.goldAccountContacts ?? [],
    breakfastInvitations: seed.breakfastInvitations ?? [],
    warmListItems: seed.warmListItems ?? [],
    outreachActivities: seed.outreachActivities ?? [],
    outreachActivityParticipants: seed.outreachActivityParticipants ?? [],
    followUpActions: seed.followUpActions ?? [],
    syncRuns: seed.syncRuns ?? [],
  };

  function rowsFor(table: unknown): MutableRow[] {
    switch (table) {
      case schema.folkCompaniesLink:
        return state.folkCompaniesLink;
      case schema.folkPeopleLink:
        return state.folkPeopleLink;
      case schema.goldAccounts:
        return state.goldAccounts;
      case schema.goldAccountContacts:
        return state.goldAccountContacts;
      case schema.breakfastInvitations:
        return state.breakfastInvitations;
      case schema.warmListItems:
        return state.warmListItems;
      case schema.outreachActivities:
        return state.outreachActivities;
      case schema.outreachActivityParticipants:
        return state.outreachActivityParticipants;
      case schema.followUpActions:
        return state.followUpActions;
      case schema.syncRuns:
        return state.syncRuns;
      default:
        return [];
    }
  }

  const db = {
    select: () => ({
      from: (table: unknown) => {
        const all = [...rowsFor(table)];
        const makePromise = (rows: MutableRow[]) => {
          const p = Promise.resolve(rows) as Promise<MutableRow[]> & {
            where: (c: unknown) => Promise<MutableRow[]> & { limit: (n: number) => Promise<MutableRow[]> };
            limit: (n: number) => Promise<MutableRow[]>;
          };
          p.where = (c: unknown) => {
            const matched = rows.filter((r) => matchesCondition(r, c));
            const wp = Promise.resolve(matched) as Promise<MutableRow[]> & {
              limit: (n: number) => Promise<MutableRow[]>;
            };
            wp.limit = (n: number) => Promise.resolve(matched.slice(0, n));
            return wp;
          };
          p.limit = (n: number) => Promise.resolve(rows.slice(0, n));
          return p;
        };
        return makePromise(all);
      },
    }),
    insert: (table: unknown) => ({
      values: (val: MutableRow) => {
        const list = rowsFor(table);
        const row: MutableRow = {
          id: (val.id as string | undefined) ?? randomUUID(),
          createdAt: val.createdAt ?? new Date(),
          ...val,
        };

        const hasConflict = () => {
          if (table === schema.outreachActivities && row.folkInteractionId) {
            return list.some((r) => r.folkInteractionId === row.folkInteractionId);
          }
          if (table === schema.outreachActivityParticipants) {
            return list.some(
              (r) =>
                r.activityId === row.activityId &&
                r.folkPersonLinkId === row.folkPersonLinkId,
            );
          }
          return false;
        };

        return {
          onConflictDoNothing: () => {
            const executeInsert = () => {
              if (!hasConflict()) {
                list.push(row);
                return [row];
              }
              return [];
            };
            const p = Promise.resolve().then(() => executeInsert()) as Promise<MutableRow[]> & {
              returning: () => Promise<MutableRow[]>;
            };
            p.returning = async () => executeInsert();
            return p;
          },
          returning: async () => {
            list.push(row);
            return [row];
          },
          then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) => {
            list.push(row);
            return Promise.resolve([row]).then(onFulfilled, onRejected);
          },
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: MutableRow) => ({
        where: async (cond: unknown) => {
          const list = rowsFor(table);
          for (const r of list) {
            if (matchesCondition(r, cond)) {
              Object.assign(r, patch);
            }
          }
          return [];
        },
      }),
    }),
  } as unknown as AppDatabase;

  return { db, state };
}

function makeMockFolkClient(params: {
  interactionsByPersonId: Record<string, Array<{ items: FolkInteraction[]; nextCursor?: string | null }>>;
  peopleById?: Record<string, FolkPerson>;
}): FolkClientInterface {
  return {
    listUsers: vi.fn(async () => ({
      items: [
        { id: "fu_tim", email: "tim@committedcitizens.co.uk", fullName: "Tim Burley" },
        { id: "fu_ben", email: "ben@committedcitizens.co.uk", fullName: "Ben Scoggins" },
      ],
      pagination: { nextCursor: null },
    })),
    getPerson: vi.fn(async (id: string) => {
      return (
        params.peopleById?.[id] ?? {
          id,
          fullName: "Test Person",
          emails: [],
          phones: [],
          urls: [],
          companies: [],
          groups: [],
        }
      );
    }),
    listInteractions: vi.fn(async ({ entityId, cursor } = {}) => {
      const pages = params.interactionsByPersonId[entityId ?? ""] ?? [];
      const idx = cursor ? Number(cursor.replace("cur_", "")) : 0;
      const page = pages[idx] ?? { items: [], nextCursor: null };
      return {
        items: page.items,
        pagination: { nextCursor: page.nextCursor ?? null },
      };
    }),
  } as unknown as FolkClientInterface;
}

describe("Phase 2B Stage 1 — Folk interaction channel/founder parsing", () => {
  it("classifies Folk synced breakfast Gmail threads as email/folk_gmail instead of meeting, while keeping postcards as postcard", () => {
    const breakfastInviteEmail: FolkInteraction = {
      id: "int_bk_email",
      type: "message",
      dateTime: "2026-12-16T09:55:18.989Z",
      content: {
        subject: "RE: Committed Citizens' CMO Breakfast - The Ivy Exeter, Friday 5th Feb",
        snippet: "OFFICIAL Thanks Ben, sounds good and that's much appreciated.",
      },
      user: { id: "fu_ben", email: "ben@committedcitizens.co.uk" },
    };

    expect(inferFolkInteractionChannel(breakfastInviteEmail)).toBe("email");
    const normEmail = normalizeFolkInteraction(breakfastInviteEmail, {
      folkPersonLinkId: "link_1",
      founderEmails: ["tim@committedcitizens.co.uk", "ben@committedcitizens.co.uk"],
    });
    expect(normEmail.channel).toBe("email");
    expect(normEmail.sourceSystem).toBe("folk_gmail");
    expect(normEmail.direction).toBe("outbound");
    expect(normEmail.activitySubtype).toBe("genuine");

    const postcardMessage: FolkInteraction = {
      id: "int_postcard",
      type: "message",
      dateTime: "2026-12-07T12:00:00Z",
      title: "Sent personalised postcard from Tim",
      content: "Posted Q4 postcard on marketing alignment.",
    };
    expect(inferFolkInteractionChannel(postcardMessage)).toBe("postcard");
    expect(inferFolkInteractionDirection(postcardMessage)).toBe("outbound");
  });

  it("extracts unambiguous founder attribution from sender/recipient/createdBy metadata and leaves ambiguous threads null", () => {
    const ctx = {
      founderByEmail: new Map([
        ["tim@committedcitizens.co.uk", "user_tim"],
        ["ben@committedcitizens.co.uk", "user_ben"],
      ]),
      folkUserIdToFounderId: new Map([
        ["fu_tim", "user_tim"],
        ["fu_ben", "user_ben"],
      ]),
    };

    const inboundToBen: FolkInteraction = {
      id: "int_in_ben",
      type: "email",
      content: {
        subject: "Re: London Breakfast",
        snippet: "Yes I would love to join!",
        from: { email: "cmo@brand.co.uk" },
        to: [{ email: "ben@committedcitizens.co.uk" }],
      },
    };
    expect(extractFolkInteractionFounderId(inboundToBen, ctx)).toBe("user_ben");

    const multiFounderGroup: FolkInteraction = {
      id: "int_both",
      type: "email",
      content: {
        subject: "Intro",
        from: { email: "cmo@brand.co.uk" },
        to: [
          { email: "tim@committedcitizens.co.uk" },
          { email: "ben@committedcitizens.co.uk" },
        ],
      },
    };
    expect(extractFolkInteractionFounderId(multiFounderGroup, ctx)).toBeNull();
  });

  it("separates bounce and auto-reply subtypes from genuine outreach and flags uncertain direction notes", () => {
    const bounce = normalizeFolkInteraction(
      {
        id: "int_bounce",
        type: "email",
        from: "mailer-daemon@googlemail.com",
        content: {
          subject: "Delivery Status Notification (Failure)",
          snippet: "Address not found: mark@hollandandbarrett.com",
        },
      } as FolkInteraction,
      { folkPersonLinkId: "link_1", founderEmails: ["ben@committedcitizens.co.uk"] },
    );
    expect(bounce.activitySubtype).toBe("bounce");
    expect(isRealOutreachActivity(bounce)).toBe(false);

    const ooo = normalizeFolkInteraction(
      {
        id: "int_ooo",
        type: "email",
        from: "alice@brand.co.uk",
        content: {
          subject: "Automatic reply: Committed Citizens Breakfast",
          snippet: "I am currently out of office on annual leave.",
        },
      } as FolkInteraction,
      { folkPersonLinkId: "link_1", founderEmails: ["ben@committedcitizens.co.uk"] },
    );
    expect(ooo.activitySubtype).toBe("auto_reply");
    expect(isRealOutreachActivity(ooo)).toBe(false);

    const unattributedEmail = normalizeFolkInteraction(
      {
        id: "int_uncertain",
        type: "message",
        content: {
          subject: "Re: Catch up",
          snippet: "Sounds good",
        },
      },
      { folkPersonLinkId: "link_1", founderEmails: ["tim@committedcitizens.co.uk"] },
    );
    expect(unattributedEmail.direction).toBe("note");
    expect(unattributedEmail.activitySubtype).toBe("uncertain");
  });
});

describe("Phase 2B Stage 1 — Person-level sync, multi-contact dedup & job move preservation", () => {
  it("syncs Folk interactions for Warm-only and Breakfast-only contacts without Gold membership, records strongestConnection & bounce, and deduplicates multi-contact interactions", async () => {
    const { db, state } = createFakePersonSyncDb({
      folkPeopleLink: [
        {
          id: "link_warm_only",
          folkPersonId: "per_warm",
          folkCompanyLinkId: "cmp_warm",
          fullName: "Sarah Partner",
          email: "sarah@partner.co.uk",
          jobTitle: "CMO",
          strongestConnectionUserId: null,
          bouncedEmailAddress: null,
          emailBouncedAt: null,
          lastInteractionsSyncAt: null,
          lastInteractionsSyncNote: null,
        },
        {
          id: "link_breakfast_only",
          folkPersonId: "per_bk",
          folkCompanyLinkId: "cmp_warm",
          fullName: "Mark Invite",
          email: "mark@hb.com",
          jobTitle: "CMO",
          strongestConnectionUserId: null,
          bouncedEmailAddress: null,
          emailBouncedAt: null,
          lastInteractionsSyncAt: null,
          lastInteractionsSyncNote: null,
        },
        {
          id: "link_unlisted",
          folkPersonId: "per_unlisted",
          folkCompanyLinkId: null,
          fullName: "Random Folk Contact",
          email: "random@other.co.uk",
          lastInteractionsSyncAt: null,
        },
      ],
      warmListItems: [{ id: "warm_1", folkPersonLinkId: "link_warm_only" }],
      breakfastInvitations: [{ id: "bi_1", folkPersonLinkId: "link_breakfast_only" }],
      followUpActions: [
        {
          id: "fu_warm_open",
          folkPersonLinkId: "link_warm_only",
          goldAccountId: null,
          activityId: null,
          ownerUserId: "user_ben",
          title: "Follow up Sarah",
          dueDate: new Date("2026-12-20T09:00:00Z"),
          status: "open",
          flaggedByReplyActivityId: null,
          snoozeHistoryJson: [],
          createdAt: new Date("2026-12-10T09:00:00Z"),
        },
      ],
    });

    const sharedEmail: FolkInteraction = {
      id: "int_shared_meeting",
      type: "email",
      dateTime: "2026-12-16T10:00:00Z",
      from: "sarah@partner.co.uk",
      to: [{ email: "ben@committedcitizens.co.uk" }],
      content: { subject: "Intro via Sarah", snippet: "Introducing Mark to Ben" },
    } as FolkInteraction;

    const bounceEmail: FolkInteraction = {
      id: "int_hb_bounce",
      type: "email",
      dateTime: "2026-12-16T11:00:00Z",
      from: "mailer-daemon@googlemail.com",
      content: {
        subject: "Mail Delivery Subsystem: Undeliverable",
        snippet: "550 Address not found for mark@hb.com",
      },
    } as FolkInteraction;

    const folkClient = makeMockFolkClient({
      peopleById: {
        per_warm: {
          id: "per_warm",
          fullName: "Sarah Partner",
          emails: ["sarah@partner.co.uk"],
          phones: [],
          urls: [],
          companies: [],
          groups: [],
          strongestConnection: { user: { id: "fu_ben", email: "ben@committedcitizens.co.uk" } },
        },
      },
      interactionsByPersonId: {
        per_warm: [{ items: [sharedEmail], nextCursor: null }],
        per_bk: [{ items: [sharedEmail, bounceEmail], nextCursor: null }],
        per_unlisted: [{ items: [{ id: "int_should_not_sync", type: "email" }], nextCursor: null }],
      },
    });

    // Bulk tracker sync must process Sarah & Mark but NEVER query per_unlisted
    const bulkRes = await syncTrackerContactsInteractions(db, folkClient, {
      actorType: "system",
      triggerMode: "automatic",
    });

    expect(bulkRes.ok).toBe(true);
    expect(bulkRes.contactsSucceeded).toBe(2);
    expect(folkClient.listInteractions).not.toHaveBeenCalledWith(
      expect.objectContaining({ entityId: "per_unlisted" }),
    );

    // One shared activity row, linked to BOTH participants via outreach_activity_participants!
    expect(state.outreachActivities).toHaveLength(2);
    const sharedParticipants = state.outreachActivityParticipants.filter(
      (p) => p.folkPersonLinkId === "link_warm_only" || p.folkPersonLinkId === "link_breakfast_only",
    );
    expect(sharedParticipants).toHaveLength(3); // Sarah on sharedEmail + Mark on sharedEmail & bounceEmail

    // Inbound genuine email from Sarah flagged her open Warm List follow-up for review
    expect(state.followUpActions[0]?.status).toBe("needs_review");

    // Mark's bounce recorded known invalid email on folk_people_link
    const markRow = state.folkPeopleLink.find((p) => p.id === "link_breakfast_only");
    expect(markRow?.bouncedEmailAddress).toBe("mark@hb.com");
    expect(markRow?.lastInteractionsSyncAt).toBeInstanceOf(Date);

    // Single-person on-demand refresh captures strongestConnectionUserId for Sarah
    const singleRes = await syncSinglePersonInteractions(db, folkClient, {
      folkPersonLinkId: "link_warm_only",
      actorType: "human",
      actorUserId: "user_ben",
      refreshPersonRecord: true,
    });
    expect(singleRes.ok).toBe(true);
    expect(singleRes.strongestConnectionUserId).toBe("user_ben");
    // Re-sync remained idempotent — still only 2 outreach_activities total
    expect(state.outreachActivities).toHaveLength(2);
  });

  it("preserves companyLinkIdAtTime across job moves and fails closed on repeated cursors without advancing lastInteractionsSyncAt", async () => {
    const { db, state } = createFakePersonSyncDb({
      folkPeopleLink: [
        {
          id: "link_mover",
          folkPersonId: "per_mover",
          folkCompanyLinkId: "cmp_new_co",
          fullName: "Mover Exec",
          email: "mover@newco.co.uk",
          lastInteractionsSyncAt: null,
          lastInteractionsSyncNote: null,
        },
        {
          id: "link_loop",
          folkPersonId: "per_loop",
          folkCompanyLinkId: "cmp_new_co",
          fullName: "Loop Contact",
          email: "loop@co.uk",
          lastInteractionsSyncAt: null,
          lastInteractionsSyncNote: null,
        },
      ],
      outreachActivities: [
        {
          id: "act_old_company",
          goldAccountId: "gold_old",
          companyLinkIdAtTime: "cmp_old_co",
          folkPersonLinkId: "link_mover",
          channel: "email",
          direction: "outbound",
          ownerUserId: null,
          subject: "Old employer pitch",
          bodyPreview: "Hi",
          sourceSystem: "folk_gmail",
          folkInteractionId: "int_old_employer",
          idempotencyKey: "folk_int_int_old_employer",
          visibilityRestricted: false,
          occurredAt: new Date("2026-10-01T10:00:00Z"),
        },
      ],
    });

    const folkClient = makeMockFolkClient({
      interactionsByPersonId: {
        per_mover: [
          {
            items: [
              {
                id: "int_old_employer",
                type: "email",
                dateTime: "2026-10-01T10:00:00Z",
                user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
                content: { subject: "Old employer pitch", snippet: "Hi" },
              },
            ],
            nextCursor: null,
          },
        ],
        per_loop: [
          { items: [{ id: "int_l1", type: "email" }], nextCursor: "cur_1" },
          { items: [{ id: "int_l2", type: "email" }], nextCursor: "cur_1" },
        ],
      },
    });

    const moverRes = await syncSinglePersonInteractions(db, folkClient, {
      folkPersonLinkId: "link_mover",
      actorType: "human",
      actorUserId: "user_tim",
    });
    expect(moverRes.ok).toBe(true);
    // Old activity retains historical companyLinkIdAtTime ("cmp_old_co") and backfills ownerUserId ("user_tim")
    expect(state.outreachActivities[0]?.companyLinkIdAtTime).toBe("cmp_old_co");
    expect(state.outreachActivities[0]?.ownerUserId).toBe("user_tim");

    const loopRes = await syncSinglePersonInteractions(db, folkClient, {
      folkPersonLinkId: "link_loop",
      actorType: "system",
    });
    expect(loopRes.ok).toBe(false);
    expect(loopRes.errors[0]).toContain("repeated cursor");
    expect(state.folkPeopleLink.find((p) => p.id === "link_loop")?.lastInteractionsSyncAt).toBeNull();
  });

  it("records historical bounce against old@example.org without marking replacement new@example.org as bounced", async () => {
    const { db, state } = createFakePersonSyncDb({
      folkPeopleLink: [
        {
          id: "link_replaced",
          folkPersonId: "per_replaced",
          folkCompanyLinkId: null,
          fullName: "Replaced Exec",
          email: "new@example.org",
          bouncedEmailAddress: null,
          emailBouncedAt: null,
          lastInteractionsSyncAt: null,
          lastInteractionsSyncNote: null,
        },
      ],
    });

    const historicalBounce: FolkInteraction = {
      id: "int_old_bounce",
      type: "email",
      dateTime: "2026-12-11T10:00:00Z",
      from: "mailer-daemon@googlemail.com",
      content: {
        subject: "Delivery Status Notification (Failure)",
        snippet: "Address not found when sending to old@example.org",
      },
    } as FolkInteraction;

    const folkClient = makeMockFolkClient({
      interactionsByPersonId: {
        per_replaced: [{ items: [historicalBounce], nextCursor: null }],
      },
    });

    const res = await syncSinglePersonInteractions(db, folkClient, {
      folkPersonLinkId: "link_replaced",
      actorType: "system",
    });
    expect(res.ok).toBe(true);
    expect(state.folkPeopleLink[0]?.bouncedEmailAddress).toBe("old@example.org");
    expect(state.folkPeopleLink[0]?.email).toBe("new@example.org");
  });

  it("syncs upcoming Folk calendar items via timeframe='upcoming' as meeting_scheduled and degrades gracefully if upcoming fails", async () => {
    const { db, state } = createFakePersonSyncDb({
      folkPeopleLink: [
        {
          id: "link_up",
          folkPersonId: "per_up",
          folkCompanyLinkId: null,
          fullName: "Future Meeting Exec",
          email: "exec@example.org",
          bouncedEmailAddress: null,
          emailBouncedAt: null,
          lastInteractionsSyncAt: null,
          lastInteractionsSyncNote: null,
        },
        {
          id: "link_up_fail",
          folkPersonId: "per_up_fail",
          folkCompanyLinkId: null,
          fullName: "Unsupported Upcoming Exec",
          email: "other@example.org",
          bouncedEmailAddress: null,
          emailBouncedAt: null,
          lastInteractionsSyncAt: null,
          lastInteractionsSyncNote: null,
        },
      ],
    });

    const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const folkClient = {
      listUsers: vi.fn(async () => ({
        items: [
          { id: "fu_tim", email: "tim@committedcitizens.co.uk", fullName: "Tim Burley" },
        ],
        pagination: { nextCursor: null },
      })),
      listInteractions: vi.fn(async ({ entityId, timeframe }) => {
        if (entityId === "per_up" && timeframe === "upcoming") {
          return {
            items: [
              {
                id: "int_future_cal",
                type: "meeting",
                dateTime: futureDate,
                from: { id: "fu_tim" },
                content: {
                  subject: "Intro coffee with Future Meeting Exec",
                  location: "London",
                },
              } as FolkInteraction,
            ],
            pagination: { nextCursor: null },
            rawEnvelopeKeys: [],
          };
        }
        if (entityId === "per_up_fail" && timeframe === "upcoming") {
          throw new Error("Folk 400 upcoming not enabled");
        }
        return {
          items: [
            {
              id: `int_past_${entityId}`,
              type: "email",
              dateTime: "2026-12-10T10:00:00Z",
              from: { id: "fu_tim" },
              content: { subject: "Past note", snippet: "Hello" },
            } as FolkInteraction,
          ],
          pagination: { nextCursor: null },
          rawEnvelopeKeys: [],
        };
      }),
    } as unknown as FolkClientInterface;

    const okRes = await syncSinglePersonInteractions(db, folkClient, {
      folkPersonLinkId: "link_up",
      actorType: "human",
      actorUserId: "user_tim",
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.upcomingSyncAvailable).toBe(true);
    expect(okRes.upcomingRecordsRead).toBe(1);
    const futureAct = state.outreachActivities.find(
      (a) => a.folkInteractionId === "int_future_cal",
    );
    expect(futureAct?.activitySubtype).toBe("meeting_scheduled");

    const summary = summarizeMeaningfulInteractions({
      activities: state.outreachActivities.filter(
        (a) => a.folkPersonLinkId === "link_up",
      ) as unknown as Parameters<typeof summarizeMeaningfulInteractions>[0]["activities"],
    });
    expect(summary.upcomingScheduledMeeting?.kind).toBe("meeting_scheduled");
    expect(summary.lastMeeting).toBeNull();

    // Non-fatal fallback if upcoming endpoint errors
    const fallbackRes = await syncSinglePersonInteractions(db, folkClient, {
      folkPersonLinkId: "link_up_fail",
      actorType: "human",
      actorUserId: "user_tim",
    });
    expect(fallbackRes.ok).toBe(true);
    expect(fallbackRes.upcomingSyncAvailable).toBe(false);
    expect(fallbackRes.upcomingTruncated).toBe(false);
    expect(fallbackRes.syncNote).toContain("upcoming calendar coverage unavailable");
  });

  it("corroborates companyLinkIdAtTime on historical Folk imports and reports 20-item upcoming calendar truncation", async () => {
    const { db, state } = createFakePersonSyncDb({
      folkCompaniesLink: [
        {
          id: "cmp_new",
          folkCompanyId: "fcmp_new",
          name: "New Co",
          domain: "new.co",
        },
      ],
      folkPeopleLink: [
        {
          id: "link_job_mover",
          folkPersonId: "per_job_mover",
          folkCompanyLinkId: "cmp_new",
          fullName: "Jordan Mover",
          email: "jordan@new.co",
          bouncedEmailAddress: null,
          emailBouncedAt: null,
          lastInteractionsSyncAt: null,
          lastInteractionsSyncNote: null,
        },
      ],
    });

    const folkClient = {
      listUsers: vi.fn(async () => ({
        items: [
          { id: "fu_tim", email: "tim@committedcitizens.co.uk", fullName: "Tim Burley" },
        ],
        pagination: { nextCursor: null },
      })),
      listInteractions: vi.fn(async ({ timeframe }) => {
        if (timeframe === "upcoming") {
          return {
            items: [
              {
                id: "int_up_1",
                type: "meeting",
                dateTime: new Date(Date.now() + 86_400_000).toISOString(),
                from: { id: "fu_tim" },
                content: { subject: "Upcoming review", location: "London" },
              } as FolkInteraction,
            ],
            pagination: { nextCursor: "more_upcoming_cursor" },
            rawEnvelopeKeys: [],
          };
        }
        return {
          items: [
            {
              id: "int_hist_old_co",
              type: "email",
              dateTime: "2026-09-01T10:00:00Z",
              from: "jordan@old.co",
              to: ["tim@committedcitizens.co.uk"],
              content: { subject: "Old Co thread", snippet: "Prior role" },
            } as FolkInteraction,
            {
              id: "int_hist_new_co",
              type: "email",
              dateTime: "2026-12-01T10:00:00Z",
              from: "jordan@new.co",
              to: ["tim@committedcitizens.co.uk"],
              content: { subject: "New Co thread", snippet: "Current role" },
            } as FolkInteraction,
          ],
          pagination: { nextCursor: null },
          rawEnvelopeKeys: [],
        };
      }),
    } as unknown as FolkClientInterface;

    const res = await syncSinglePersonInteractions(db, folkClient, {
      folkPersonLinkId: "link_job_mover",
      actorType: "human",
      actorUserId: "user_tim",
    });

    expect(res.ok).toBe(true);
    expect(res.upcomingSyncAvailable).toBe(true);
    expect(res.upcomingTruncated).toBe(true);
    expect(res.syncNote).toContain("truncated at 20-item limit");

    const oldAct = state.outreachActivities.find(
      (a) => a.folkInteractionId === "int_hist_old_co",
    );
    const newAct = state.outreachActivities.find(
      (a) => a.folkInteractionId === "int_hist_new_co",
    );
    // Old employer email is NOT stamped onto New Co
    expect(oldAct?.companyLinkIdAtTime).toBeNull();
    // Corroborated new.co email domain IS attributed to New Co
    expect(newAct?.companyLinkIdAtTime).toBe("cmp_new");
  });
});
