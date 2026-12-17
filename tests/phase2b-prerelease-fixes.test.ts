import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "@/db";

type MutableRow = Record<string, unknown>;

function toCamelKey(colName: string): string {
  return colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

function matchesCondition(row: MutableRow, cond: unknown): boolean {
  if (!cond || typeof cond !== "object") return true;
  const chunks = (cond as { queryChunks?: unknown[] }).queryChunks;
  if (!Array.isArray(chunks)) return true;

  const nestedSqls = chunks.filter(
    (c) => Boolean(c && typeof c === "object" && "queryChunks" in (c as object)),
  );
  const rawStrings = chunks
    .map((c) =>
      c && typeof c === "object" && Array.isArray((c as { value?: unknown[] }).value)
        ? (c as { value: string[] }).value.join(" ")
        : "",
    )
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
  let sawIsNull = false;
  const paramValues: unknown[] = [];

  for (const chunk of chunks) {
    if (!chunk || typeof chunk !== "object") continue;
    const rec = chunk as {
      value?: unknown[];
      name?: string;
      table?: unknown;
      encoder?: unknown;
    };
    if ("name" in rec && "table" in rec && typeof rec.name === "string") {
      colKey = toCamelKey(rec.name);
      continue;
    }
    if (Array.isArray(rec.value)) {
      const joined = rec.value.join(" ").toLowerCase();
      if (joined.includes(" in ")) sawIn = true;
      if (joined.includes("is null")) sawIsNull = true;
      continue;
    }
    if ("encoder" in rec && "value" in rec) {
      paramValues.push(rec.value);
    }
  }

  if (!colKey) return true;
  if (sawIsNull && paramValues.length === 0) {
    return row[colKey] === null || row[colKey] === undefined;
  }
  if (paramValues.length === 0) return true;
  if (sawIn) {
    return paramValues.includes(row[colKey]);
  }
  return row[colKey] === paramValues[0];
}

const mockState = vi.hoisted(() => ({
  users: [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Tim Burley",
      email: "tim@committedcitizens.co.uk",
      role: "admin",
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      name: "Ben Scoggins",
      email: "ben@committedcitizens.co.uk",
      role: "admin",
    },
  ] as MutableRow[],
  folkCompaniesLink: [] as MutableRow[],
  folkPeopleLink: [] as MutableRow[],
  goldAccounts: [] as MutableRow[],
  goldAccountContacts: [] as MutableRow[],
  accountIntelligence: [] as MutableRow[],
  buyingSignals: [] as MutableRow[],
  warmListItems: [] as MutableRow[],
  outreachActivities: [] as MutableRow[],
  outreachActivityParticipants: [] as MutableRow[],
  breakfastEvents: [] as MutableRow[],
  breakfastInvitations: [] as MutableRow[],
  breakfastInvitationHistory: [] as MutableRow[],
  followUpActions: [] as MutableRow[],
  messageApprovals: [] as MutableRow[],
  changeProposals: [] as MutableRow[],
  warningAcknowledgements: [] as MutableRow[],
  syncStatusRuns: [] as MutableRow[],
}));

vi.mock("@/lib/auth", () => ({
  requireFounderSession: vi.fn(async () => ({
    userId: "00000000-0000-4000-8000-000000000001",
    email: "tim@committedcitizens.co.uk",
    name: "Tim Burley",
    role: "admin",
  })),
}));

vi.mock("@/lib/founders", () => ({
  ensureAllowlistedFounders: vi.fn(async () => mockState.users),
}));

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  const s = actual.schema;

  function rowsFor(table: unknown): MutableRow[] {
    switch (table) {
      case s.users:
        return mockState.users;
      case s.folkCompaniesLink:
        return mockState.folkCompaniesLink;
      case s.folkPeopleLink:
        return mockState.folkPeopleLink;
      case s.goldAccounts:
        return mockState.goldAccounts;
      case s.goldAccountContacts:
        return mockState.goldAccountContacts;
      case s.accountIntelligence:
        return mockState.accountIntelligence;
      case s.buyingSignals:
        return mockState.buyingSignals;
      case s.warmListItems:
        return mockState.warmListItems;
      case s.outreachActivities:
        return mockState.outreachActivities;
      case s.outreachActivityParticipants:
        return mockState.outreachActivityParticipants;
      case s.breakfastEvents:
        return mockState.breakfastEvents;
      case s.breakfastInvitations:
        return mockState.breakfastInvitations;
      case s.breakfastInvitationHistory:
        return mockState.breakfastInvitationHistory;
      case s.followUpActions:
        return mockState.followUpActions;
      case s.messageApprovals:
        return mockState.messageApprovals;
      case s.changeProposals:
        return mockState.changeProposals;
      case s.warningAcknowledgements:
        return mockState.warningAcknowledgements;
      default:
        return [];
    }
  }

  function makeQuery(rows: MutableRow[]) {
    const buildChain = (current: MutableRow[]) => {
      const p = Promise.resolve(current) as Promise<MutableRow[]> & {
        where: (cond: unknown) => ReturnType<typeof buildChain>;
        orderBy: (..._args: unknown[]) => ReturnType<typeof buildChain>;
        limit: (n: number) => ReturnType<typeof buildChain>;
        innerJoin: (table: unknown) => ReturnType<typeof buildChain>;
      };
      p.where = (cond: unknown) =>
        buildChain(current.filter((r) => matchesCondition(r, cond)));
      p.orderBy = () => {
        // Sort newest occurredAt first when present so Gold activity summaries match SQL desc ordering.
        const sorted = [...current].sort((a, b) => {
          const da = a.occurredAt instanceof Date ? a.occurredAt.getTime() : 0;
          const db = b.occurredAt instanceof Date ? b.occurredAt.getTime() : 0;
          return db - da;
        });
        return buildChain(sorted);
      };
      p.limit = (n: number) => buildChain(current.slice(0, n));
      p.innerJoin = (joinedTable: unknown) => {
        if (joinedTable === s.goldAccounts) {
          const gaMap = new Map(mockState.goldAccounts.map((g) => [g.id, g]));
          return buildChain(
            current
              .map((r) => {
                const ga = gaMap.get(r.goldAccountId);
                return ga
                  ? {
                      ...r,
                      goldAccountId: ga.id,
                      folkCompanyLinkId: ga.folkCompanyLinkId,
                      accountStatus: ga.status,
                      ownerUserId: ga.ownerUserId,
                    }
                  : null;
              })
              .filter((x): x is NonNullable<typeof x> => x !== null),
          );
        }
        return buildChain(current);
      };
      return p;
    };
    return buildChain(rows);
  }

  const fakeDb = {
    select: () => ({
      from: (table: unknown) => makeQuery([...rowsFor(table)]),
    }),
    insert: (table: unknown) => ({
      values: (vals: MutableRow) => ({
        returning: async () => {
          const target = rowsFor(table);
          const row: MutableRow = {
            id: randomUUID(),
            createdAt: new Date("2026-12-15T10:00:00Z"),
            updatedAt: new Date("2026-12-15T10:00:00Z"),
            ...vals,
          };
          target.push(row);
          return [row];
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: MutableRow) => ({
        where: async (cond: unknown) => {
          for (const row of rowsFor(table)) {
            if (matchesCondition(row, cond)) {
              Object.assign(row, patch);
            }
          }
        },
      }),
    }),
  };

  return {
    ...actual,
    isDatabaseConfigured: () => true,
    getDb: () => fakeDb,
  };
});

import { getDb } from "@/db";
import { POST as postGoldActivity } from "@/app/api/gold-lists/[id]/activities/route";
import { loadContactFullHistory } from "@/lib/contacts/queries";
import {
  getGoldAccountsNextActions,
  listGoldAccountsSummary,
  loadGoldAccountWorkspace,
} from "@/lib/gold-lists/queries";
import { isActivityReliablyAttributedToCompany } from "@/lib/gold-lists/rules";
import { loadCompanyRelationshipContext } from "@/lib/relationships/company-profile";
import { classifyOutreachActivityMeaning } from "@/lib/relationships/meaningful-activity";

const OLD_CO_ID = "00000000-0000-4000-8000-00000000c101";
const NEW_CO_ID = "00000000-0000-4000-8000-00000000c102";
const GOLD_ACC_ID = "00000000-0000-4000-8000-00000000d102";
const PERSON_A_ID = "00000000-0000-4000-8000-00000000b101";
const PERSON_B_ID = "00000000-0000-4000-8000-00000000b102";
const TIM_ID = "00000000-0000-4000-8000-000000000001";

beforeEach(() => {
  mockState.folkCompaniesLink = [
    { id: OLD_CO_ID, folkCompanyId: "cmp_old", name: "Old Co", domain: "oldco.example" },
    { id: NEW_CO_ID, folkCompanyId: "cmp_new", name: "New Co", domain: "newco.example" },
  ];
  mockState.folkPeopleLink = [
    {
      id: PERSON_A_ID,
      folkPersonId: "per_alice",
      folkCompanyLinkId: NEW_CO_ID,
      fullName: "Alice Mover",
      email: "alice@newco.example",
      jobTitle: "CMO",
      contactSuppressed: false,
    },
    {
      id: PERSON_B_ID,
      folkPersonId: "per_bob",
      folkCompanyLinkId: NEW_CO_ID,
      fullName: "Bob Unrelated",
      email: "bob@newco.example",
      jobTitle: "VP Brand",
      contactSuppressed: false,
    },
  ];
  mockState.goldAccounts = [
    {
      id: GOLD_ACC_ID,
      folkCompanyLinkId: NEW_CO_ID,
      ownerUserId: TIM_ID,
      status: "active",
      marketingTeamSize: 20,
      fitNotes: null,
      legacySetupNotes: null,
      holdUntil: null,
      lastVerifiedAt: new Date("2026-12-10T09:00:00Z"),
      createdAt: new Date("2026-12-01T09:00:00Z"),
      updatedAt: new Date("2026-12-10T09:00:00Z"),
    },
  ];
  mockState.goldAccountContacts = [
    {
      id: "00000000-0000-4000-8000-00000000e101",
      goldAccountId: GOLD_ACC_ID,
      folkPersonLinkId: PERSON_A_ID,
      roleCategory: "cmo",
      isPrimaryDecisionMaker: true,
      coverageStatus: "mapped",
      notes: null,
    },
  ];
  mockState.accountIntelligence = [];
  mockState.buyingSignals = [];
  mockState.warmListItems = [];
  mockState.outreachActivities = [];
  mockState.outreachActivityParticipants = [];
  mockState.breakfastEvents = [];
  mockState.breakfastInvitations = [];
  mockState.breakfastInvitationHistory = [];
  mockState.followUpActions = [];
  mockState.messageApprovals = [];
  mockState.changeProposals = [];
  mockState.warningAcknowledgements = [];
  mockState.syncStatusRuns = [];
});

describe("Phase 2B pre-release fixes — false follow-up flags & historical company attribution", () => {
  it("prevents false follow-up review flags via POST /api/gold-lists/[id]/activities", async () => {
    const convActId = "00000000-0000-4000-8000-00000000a201";
    const otherConvActId = "00000000-0000-4000-8000-00000000a202";
    mockState.outreachActivities.push(
      {
        id: convActId,
        goldAccountId: GOLD_ACC_ID,
        companyLinkIdAtTime: NEW_CO_ID,
        folkPersonLinkId: PERSON_A_ID,
        channel: "email",
        direction: "outbound",
        conversationKey: "conv-alice-1",
        sourceSystem: "tracker_manual",
        occurredAt: new Date("2026-12-09T10:00:00Z"),
      },
      {
        id: otherConvActId,
        goldAccountId: GOLD_ACC_ID,
        companyLinkIdAtTime: NEW_CO_ID,
        folkPersonLinkId: PERSON_A_ID,
        channel: "email",
        direction: "outbound",
        conversationKey: "conv-alice-2",
        sourceSystem: "tracker_manual",
        occurredAt: new Date("2026-12-14T10:00:00Z"),
      },
    );

    const targetActionId = "00000000-0000-4000-8000-00000000f201";
    const unrelatedContactActionId = "00000000-0000-4000-8000-00000000f202";
    const otherConvActionId = "00000000-0000-4000-8000-00000000f203";
    mockState.followUpActions.push(
      {
        id: targetActionId,
        goldAccountId: GOLD_ACC_ID,
        breakfastEventId: null,
        folkPersonLinkId: PERSON_A_ID,
        activityId: convActId,
        ownerUserId: TIM_ID,
        title: "Follow up Alice on conv 1",
        dueDate: new Date("2026-12-20T09:00:00Z"),
        status: "open",
        flaggedByReplyActivityId: null,
        snoozeHistoryJson: [],
        createdAt: new Date("2026-12-15T10:00:00Z"),
      },
      {
        id: unrelatedContactActionId,
        goldAccountId: GOLD_ACC_ID,
        breakfastEventId: null,
        folkPersonLinkId: PERSON_B_ID,
        activityId: null,
        ownerUserId: TIM_ID,
        title: "Follow up Bob",
        dueDate: new Date("2026-12-20T09:00:00Z"),
        status: "open",
        flaggedByReplyActivityId: null,
        snoozeHistoryJson: [],
        createdAt: new Date("2026-12-15T10:00:00Z"),
      },
      {
        id: otherConvActionId,
        goldAccountId: GOLD_ACC_ID,
        breakfastEventId: null,
        folkPersonLinkId: PERSON_A_ID,
        activityId: otherConvActId,
        ownerUserId: TIM_ID,
        title: "Follow up Alice on conv 2",
        dueDate: new Date("2026-12-20T09:00:00Z"),
        status: "open",
        flaggedByReplyActivityId: null,
        snoozeHistoryJson: [],
        createdAt: new Date("2026-12-15T10:00:00Z"),
      },
    );

    const callPost = async (body: Record<string, unknown>) => {
      const req = new Request(
        `http://localhost/api/gold-lists/${GOLD_ACC_ID}/activities`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const res = await postGoldActivity(req, {
        params: Promise.resolve({ id: GOLD_ACC_ID }),
      });
      expect(res.status).toBe(201);
      return res.json();
    };

    // 1. Genuine reply dated 10 Dec must NOT flag a follow-up created 15 Dec
    const dec10 = await callPost({
      folkPersonLinkId: PERSON_A_ID,
      channel: "email",
      direction: "inbound",
      conversationKey: "conv-alice-1",
      subject: "Re: Intro",
      bodyPreview: "Thanks, speak next week",
      occurredAt: "2026-12-10T11:00:00Z",
    });
    expect(dec10.flaggedActionIds).toEqual([]);
    expect(dec10.activity.companyLinkIdAtTime).toBe(NEW_CO_ID);
    expect(dec10.activity.activitySubtype).toBe("genuine");

    // 2. Automatic OOO response dated 16 Dec must NOT flag the follow-up
    const dec16Ooo = await callPost({
      folkPersonLinkId: PERSON_A_ID,
      channel: "email",
      direction: "inbound",
      conversationKey: "conv-alice-1",
      subject: "Automatic reply: Out of office",
      bodyPreview: "I am away from the office returning in January.",
      occurredAt: "2026-12-16T08:00:00Z",
    });
    expect(dec16Ooo.flaggedActionIds).toEqual([]);
    expect(dec16Ooo.activity.activitySubtype).toBe("auto_reply");

    // 3. Bounce / delivery notification dated 16 Dec must NOT flag the follow-up
    const dec16Bounce = await callPost({
      folkPersonLinkId: PERSON_A_ID,
      channel: "email",
      direction: "inbound",
      conversationKey: "conv-alice-1",
      subject: "Mail delivery subsystem: Undeliverable",
      bodyPreview: "Delivery failed to alice@newco.example — address not found",
      occurredAt: "2026-12-16T09:00:00Z",
    });
    expect(dec16Bounce.flaggedActionIds).toEqual([]);
    expect(dec16Bounce.activity.activitySubtype).toBe("bounce");

    // Confirm target follow-up is still open before genuine 16 Dec reply
    expect(
      mockState.followUpActions.find((a) => a.id === targetActionId)?.status,
    ).toBe("open");

    // 4. Genuine substantive reply dated 16 Dec flags ONLY the matching follow-up
    const dec16Real = await callPost({
      folkPersonLinkId: PERSON_A_ID,
      channel: "email",
      direction: "inbound",
      conversationKey: "conv-alice-1",
      subject: "Re: Intro",
      bodyPreview: "Thursday morning works well for a call.",
      occurredAt: "2026-12-16T15:00:00Z",
    });
    expect(dec16Real.flaggedActionIds).toEqual([targetActionId]);
    expect(
      mockState.followUpActions.find((a) => a.id === targetActionId)?.status,
    ).toBe("needs_review");
    expect(
      mockState.followUpActions.find((a) => a.id === targetActionId)
        ?.flaggedByReplyActivityId,
    ).toBe(dec16Real.activity.id);
    expect(
      mockState.followUpActions.find((a) => a.id === unrelatedContactActionId)
        ?.status,
    ).toBe("open");
    expect(
      mockState.followUpActions.find((a) => a.id === otherConvActionId)?.status,
    ).toBe("open");
  });

  it("classifies unflagged inbound OOO and bounce text consistently in classifyOutreachActivityMeaning", () => {
    expect(
      classifyOutreachActivityMeaning({
        id: "1",
        channel: "email",
        direction: "inbound",
        sourceSystem: "tracker_manual",
        activitySubtype: null,
        subject: "Out of office",
        bodyPreview: "On annual leave",
        occurredAt: new Date("2026-12-16T12:00:00Z"),
      }),
    ).toBe("inbound_auto_reply");

    expect(
      classifyOutreachActivityMeaning({
        id: "2",
        channel: "email",
        direction: "inbound",
        sourceSystem: "tracker_manual",
        activitySubtype: null,
        subject: "Undeliverable",
        bodyPreview: "Permanent error: mailbox unavailable",
        occurredAt: new Date("2026-12-16T12:00:00Z"),
      }),
    ).toBe("inbound_bounce");
  });

  it("shows only the latest eligible Folk touch for a currently mapped contact", async () => {
    const db = getDb() as unknown as AppDatabase;
    const touch = {
      id: "eligible", goldAccountId: null, folkPersonLinkId: PERSON_A_ID,
      companyLinkIdAtTime: null, channel: "email", direction: "outbound",
      activitySubtype: "genuine", sourceSystem: "folk_gmail",
      occurredAt: new Date("2025-01-02T00:00:00Z"),
    };
    const summary = async () => (await listGoldAccountsSummary(db)).accounts[0];
    expect((await summary()).unverifiedContactActivity).toBeNull();
    mockState.outreachActivities.push(
      touch,
      { ...touch, id: "older", occurredAt: new Date("2025-01-01") },
      ...[
        { activitySubtype: "auto_reply" }, { activitySubtype: "bounce" },
        { channel: "meeting", activitySubtype: "meeting_attendance_unknown" },
        { visibilityRestricted: true }, { executionStatus: "failed" },
        { folkPersonLinkId: PERSON_B_ID }, { goldAccountId: "different" },
        { companyLinkIdAtTime: OLD_CO_ID }, { sourceSystem: "tracker_manual" },
        { occurredAt: new Date("2099-01-01") },
      ].map((patch, index) => ({
        ...touch, id: String(index), occurredAt: new Date("2025-01-03"), ...patch,
      })),
    );
    expect(await summary()).toMatchObject({
      lastActivityAt: null,
      unverifiedContactActivity: {
        personId: PERSON_A_ID, fullName: "Alice Mover", occurredAt: touch.occurredAt,
      },
    });
    mockState.goldAccountContacts[0].coverageStatus = "former";
    expect((await summary()).unverifiedContactActivity).toBeNull();
    mockState.goldAccountContacts[0].coverageStatus = "mapped";
    mockState.folkPeopleLink[0].folkCompanyLinkId = OLD_CO_ID;
    expect((await summary()).unverifiedContactActivity).toBeNull();
  });

  it("excludes unverified/job-move historical Folk emails from Gold List summaries & workspaces while preserving corroborated and manual/agent account activity", async () => {
    const db = getDb() as unknown as AppDatabase;

    const jobMoveAct = {
      id: "00000000-0000-4000-8000-00000000a301",
      goldAccountId: GOLD_ACC_ID,
      companyLinkIdAtTime: OLD_CO_ID,
      folkPersonLinkId: PERSON_A_ID,
      channel: "email",
      direction: "outbound",
      ownerUserId: TIM_ID,
      subject: "Old Co pitch",
      bodyPreview: "Spoke when you were at Old Co",
      sourceSystem: "folk_gmail",
      activitySubtype: "genuine",
      visibilityRestricted: false,
      occurredAt: new Date("2026-12-17T08:00:00Z"),
    };
    const unverifiedHistoricalAct = {
      id: "00000000-0000-4000-8000-00000000a302",
      goldAccountId: GOLD_ACC_ID,
      companyLinkIdAtTime: null,
      folkPersonLinkId: PERSON_A_ID,
      channel: "email",
      direction: "outbound",
      ownerUserId: TIM_ID,
      subject: "Historical ambiguous Folk email",
      bodyPreview: "No companyLinkIdAtTime evidence",
      sourceSystem: "folk_gmail",
      activitySubtype: "genuine",
      visibilityRestricted: false,
      occurredAt: new Date("2026-12-16T12:00:00Z"),
    };

    mockState.outreachActivities.push(jobMoveAct, unverifiedHistoricalAct);

    expect(
      isActivityReliablyAttributedToCompany(jobMoveAct, {
        folkCompanyLinkId: NEW_CO_ID,
        goldAccountId: GOLD_ACC_ID,
      }),
    ).toBe(false);
    expect(
      isActivityReliablyAttributedToCompany(unverifiedHistoricalAct, {
        folkCompanyLinkId: NEW_CO_ID,
        goldAccountId: GOLD_ACC_ID,
      }),
    ).toBe(false);

    // 1. Both unverified & job-move activities MUST NOT count toward New Co Gold List summary, next actions, Gold workspace, or company profile
    const summaryBefore = await listGoldAccountsSummary(db);
    const accBefore = summaryBefore.accounts.find((a) => a.id === GOLD_ACC_ID)!;
    expect(accBefore.lastActivityAt).toBeNull();
    expect(accBefore.unverifiedContactActivity?.personId).toBe(PERSON_A_ID);

    const nextBefore = await getGoldAccountsNextActions(db);
    const nextAccBefore = nextBefore.items.find((a) => a.accountId === GOLD_ACC_ID)!;
    expect(nextAccBefore.daysSinceActivity).toBeNull();
    expect(nextAccBefore.cue.label).toBe("No outreach");

    const wsBefore = await loadGoldAccountWorkspace(db, GOLD_ACC_ID);
    expect(wsBefore.activities).toHaveLength(0);

    const coBefore = await loadCompanyRelationshipContext(db, NEW_CO_ID);
    expect(coBefore?.recentCompanyActivities).toHaveLength(0);

    // Individual contact timeline MUST still retain historical interactions
    const contactHistory = await loadContactFullHistory(db, PERSON_A_ID);
    const timelineActivityIds =
      contactHistory?.unifiedTimeline.map((e) => e.id).sort() ?? [];
    expect(timelineActivityIds).toEqual(
      [`act:${jobMoveAct.id}`, `act:${unverifiedHistoricalAct.id}`].sort(),
    );

    // 2. Legitimate manual & agent account activity (even with companyLinkIdAtTime: null) IS preserved
    const manualDate = new Date("2026-12-12T10:00:00Z");
    const manualAct = {
      id: "00000000-0000-4000-8000-00000000a303",
      goldAccountId: GOLD_ACC_ID,
      companyLinkIdAtTime: null,
      folkPersonLinkId: PERSON_A_ID,
      channel: "postcard",
      direction: "outbound",
      ownerUserId: TIM_ID,
      subject: "Sent Gold postcard",
      bodyPreview: "Posted to New Co HQ",
      sourceSystem: "tracker_manual",
      activitySubtype: "genuine",
      visibilityRestricted: false,
      occurredAt: manualDate,
    };
    const agentAct = {
      id: "00000000-0000-4000-8000-00000000a304",
      goldAccountId: GOLD_ACC_ID,
      companyLinkIdAtTime: null,
      folkPersonLinkId: PERSON_A_ID,
      channel: "linkedin",
      direction: "outbound",
      ownerUserId: TIM_ID,
      subject: "Agent logged DM",
      bodyPreview: "Sent intro on LinkedIn",
      sourceSystem: "agent",
      activitySubtype: "genuine",
      visibilityRestricted: false,
      occurredAt: new Date("2026-12-11T10:00:00Z"),
    };
    mockState.outreachActivities.push(manualAct, agentAct);

    const summaryManual = await listGoldAccountsSummary(db);
    expect(
      summaryManual.accounts.find((a) => a.id === GOLD_ACC_ID)?.lastActivityAt?.toISOString(),
    ).toBe(manualDate.toISOString());

    expect(summaryManual.accounts[0].unverifiedContactActivity?.occurredAt)
      .toEqual(unverifiedHistoricalAct.occurredAt);
    const wsManual = await loadGoldAccountWorkspace(db, GOLD_ACC_ID);
    expect(wsManual.activities.map((a) => a.id)).toEqual([
      manualAct.id,
      agentAct.id,
    ]);

    const coManual = await loadCompanyRelationshipContext(db, NEW_CO_ID);
    expect(coManual?.recentCompanyActivities.map((a) => a.id)).toEqual([
      manualAct.id,
      agentAct.id,
    ]);

    // 3. Corroborated Folk email (companyLinkIdAtTime === NEW_CO_ID, even with goldAccountId: null) IS included
    const corroboratedDate = new Date("2026-12-15T14:00:00Z");
    const corroboratedAct = {
      id: "00000000-0000-4000-8000-00000000a305",
      goldAccountId: null,
      companyLinkIdAtTime: NEW_CO_ID,
      folkPersonLinkId: PERSON_A_ID,
      channel: "email",
      direction: "inbound",
      ownerUserId: TIM_ID,
      subject: "Re: New Co breakfast",
      bodyPreview: "From @newco.example",
      sourceSystem: "folk_gmail",
      activitySubtype: "genuine",
      visibilityRestricted: false,
      occurredAt: corroboratedDate,
    };
    mockState.outreachActivities.push(corroboratedAct);

    const summaryCorroborated = await listGoldAccountsSummary(db);
    expect(
      summaryCorroborated.accounts
        .find((a) => a.id === GOLD_ACC_ID)
        ?.lastActivityAt?.toISOString(),
    ).toBe(corroboratedDate.toISOString());

    const wsCorroborated = await loadGoldAccountWorkspace(db, GOLD_ACC_ID);
    expect(wsCorroborated.activities.map((a) => a.id)).toEqual([
      corroboratedAct.id,
      manualAct.id,
      agentAct.id,
    ]);

    const coCorroborated = await loadCompanyRelationshipContext(db, NEW_CO_ID);
    expect(coCorroborated?.recentCompanyActivities.map((a) => a.id)).toEqual([
      corroboratedAct.id,
      manualAct.id,
      agentAct.id,
    ]);
  });
});
