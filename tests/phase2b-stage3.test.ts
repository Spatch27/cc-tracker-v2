import { describe, expect, it, vi } from "vitest";
import { schema, type AppDatabase } from "@/db";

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

import { loadContactFullHistory } from "@/lib/contacts/queries";
import { loadCompanyRelationshipContext } from "@/lib/relationships/company-profile";
import {
  loadBatchContactRelationshipWarnings,
  loadContactRelationshipWarnings,
} from "@/lib/relationships/warnings";

type MutableRow = Record<string, unknown>;

interface FakeStage3State {
  users: MutableRow[];
  folkCompaniesLink: MutableRow[];
  folkPeopleLink: MutableRow[];
  goldAccounts: MutableRow[];
  goldAccountContacts: MutableRow[];
  warmListItems: MutableRow[];
  outreachActivities: MutableRow[];
  outreachActivityParticipants: MutableRow[];
  breakfastEvents: MutableRow[];
  breakfastInvitations: MutableRow[];
  breakfastInvitationHistory: MutableRow[];
  localeCarryForwardQueue: MutableRow[];
  followUpActions: MutableRow[];
  messageApprovals: MutableRow[];
  changeProposals: MutableRow[];
  warningAcknowledgements: MutableRow[];
}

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
  if (sawIsNull) return row[colKey] == null;
  if (paramValues.length === 0) return true;
  if (sawIn) {
    return paramValues.includes(row[colKey]);
  }
  return row[colKey] === paramValues[0];
}

function createFakeStage3Db(seed: Partial<FakeStage3State>): AppDatabase {
  const state: FakeStage3State = {
    users: seed.users ?? [
      { id: "user_tim", name: "Tim Burley", email: "tim@committedcitizens.co.uk" },
      { id: "user_ben", name: "Ben Scoggins", email: "ben@committedcitizens.co.uk" },
    ],
    folkCompaniesLink: seed.folkCompaniesLink ?? [],
    folkPeopleLink: seed.folkPeopleLink ?? [],
    goldAccounts: seed.goldAccounts ?? [],
    goldAccountContacts: seed.goldAccountContacts ?? [],
    warmListItems: seed.warmListItems ?? [],
    outreachActivities: seed.outreachActivities ?? [],
    outreachActivityParticipants: seed.outreachActivityParticipants ?? [],
    breakfastEvents: seed.breakfastEvents ?? [],
    breakfastInvitations: seed.breakfastInvitations ?? [],
    breakfastInvitationHistory: seed.breakfastInvitationHistory ?? [],
    localeCarryForwardQueue: seed.localeCarryForwardQueue ?? [],
    followUpActions: seed.followUpActions ?? [],
    messageApprovals: seed.messageApprovals ?? [],
    changeProposals: seed.changeProposals ?? [],
    warningAcknowledgements: seed.warningAcknowledgements ?? [],
  };

  function rowsFor(table: unknown): MutableRow[] {
    switch (table) {
      case schema.users:
        return state.users;
      case schema.folkCompaniesLink:
        return state.folkCompaniesLink;
      case schema.folkPeopleLink:
        return state.folkPeopleLink;
      case schema.goldAccounts:
        return state.goldAccounts;
      case schema.goldAccountContacts:
        return state.goldAccountContacts;
      case schema.warmListItems:
        return state.warmListItems;
      case schema.outreachActivities:
        return state.outreachActivities;
      case schema.outreachActivityParticipants:
        return state.outreachActivityParticipants;
      case schema.breakfastEvents:
        return state.breakfastEvents;
      case schema.breakfastInvitations:
        return state.breakfastInvitations;
      case schema.breakfastInvitationHistory:
        return state.breakfastInvitationHistory;
      case schema.localeCarryForwardQueue:
        return state.localeCarryForwardQueue;
      case schema.followUpActions:
        return state.followUpActions;
      case schema.messageApprovals:
        return state.messageApprovals;
      case schema.changeProposals:
        return state.changeProposals;
      case schema.warningAcknowledgements:
        return state.warningAcknowledgements;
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
      p.orderBy = () => buildChain(current);
      p.limit = (n: number) => buildChain(current.slice(0, n));
      p.innerJoin = (joinedTable: unknown) => {
        if (joinedTable === schema.goldAccounts) {
          const gaMap = new Map(state.goldAccounts.map((g) => [g.id, g]));
          const joined = current
            .map((r) => {
              const ga = gaMap.get(r.goldAccountId);
              if (!ga) return null;
              return {
                ...r,
                goldAccountId: ga.id,
                folkCompanyLinkId: ga.folkCompanyLinkId,
                accountStatus: ga.status,
                ownerUserId: ga.ownerUserId,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);
          return buildChain(joined);
        }
        if (joinedTable === schema.folkCompaniesLink) {
          const coMap = new Map(state.folkCompaniesLink.map((c) => [c.id, c]));
          const joined = current
            .map((r) => {
              const co = coMap.get(r.folkCompanyLinkId);
              if (!co) return null;
              return {
                ...r,
                companyName: co.name,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);
          return buildChain(joined);
        }
        return buildChain(current);
      };
      return p;
    };
    return buildChain(rows);
  }

  return {
    select: () => ({
      from: (table: unknown) => makeQuery([...rowsFor(table)]),
    }),
  } as unknown as AppDatabase;
}

describe("Phase 2B Stage 3 — Unified company context, batch warnings & unified contact profile", () => {
  it("separates former contacts, isolates prior-employer activity on job moves, and surfaces only confirmed active warm intro routes", async () => {
    const db = createFakeStage3Db({
      folkCompaniesLink: [
        { id: "cmp_old", folkCompanyId: "f_cmp_old", name: "Old Co", domain: "old.co" },
        { id: "cmp_new", folkCompanyId: "f_cmp_new", name: "New Co", domain: "new.co" },
      ],
      goldAccounts: [
        {
          id: "gold_new",
          folkCompanyLinkId: "cmp_new",
          ownerUserId: "user_tim",
          status: "active",
        },
      ],
      folkPeopleLink: [
        {
          id: "p_sarah",
          folkPersonId: "per_sarah",
          folkCompanyLinkId: "cmp_new",
          fullName: "Sarah Active",
          jobTitle: "VP Brand",
          email: "sarah@new.co",
          linkedinUrl: null,
          strongestConnectionUserId: "user_ben",
          contactSuppressed: false,
        },
        {
          id: "p_parked",
          folkPersonId: "per_parked",
          folkCompanyLinkId: "cmp_new",
          fullName: "Paul Parked",
          jobTitle: "Head of Digital",
          email: "paul@new.co",
          linkedinUrl: null,
          strongestConnectionUserId: null,
          contactSuppressed: false,
        },
        {
          id: "p_mover",
          folkPersonId: "per_mover",
          folkCompanyLinkId: "cmp_new",
          fullName: "Alex Mover",
          jobTitle: "CMO",
          email: "alex@new.co",
          linkedinUrl: null,
          strongestConnectionUserId: "user_tim",
          contactSuppressed: false,
        },
        {
          id: "p_former",
          folkPersonId: "per_former",
          folkCompanyLinkId: "cmp_new",
          fullName: "Fiona Former",
          jobTitle: "Ex-CMO",
          email: "fiona@new.co",
          linkedinUrl: null,
          strongestConnectionUserId: null,
          contactSuppressed: false,
        },
      ],
      goldAccountContacts: [
        {
          id: "gc_mover",
          goldAccountId: "gold_new",
          folkPersonLinkId: "p_mover",
          roleCategory: "cmo",
          isPrimaryDecisionMaker: true,
          coverageStatus: "mapped",
          notes: null,
        },
        {
          id: "gc_former",
          goldAccountId: "gold_new",
          folkPersonLinkId: "p_former",
          roleCategory: "cmo",
          isPrimaryDecisionMaker: false,
          coverageStatus: "former",
          notes: null,
        },
      ],
      warmListItems: [
        {
          id: "warm_sarah",
          folkPersonLinkId: "p_sarah",
          fullName: "Sarah Active",
          ownerUserId: "user_ben",
          sharedWithBothFounders: false,
          relationshipType: "partner",
          temperature: "hot",
          status: "active",
          nextAction: "Ask for intro",
          nextFollowUpDate: null,
        },
        {
          id: "warm_parked",
          folkPersonLinkId: "p_parked",
          fullName: "Paul Parked",
          ownerUserId: "user_tim",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "cold",
          status: "parked",
          nextAction: null,
          nextFollowUpDate: null,
        },
      ],
      outreachActivities: [
        {
          id: "act_old_employer",
          goldAccountId: null,
          breakfastEventId: null,
          warmListItemId: null,
          companyLinkIdAtTime: "cmp_old",
          folkPersonLinkId: "p_mover",
          channel: "email",
          direction: "outbound",
          ownerUserId: "user_tim",
          subject: "Old Co campaign",
          bodyPreview: "Discussing Old Co budget",
          sourceSystem: "folk_gmail",
          folkInteractionId: "int_old",
          visibilityRestricted: false,
          occurredAt: new Date("2026-10-05T10:00:00Z"),
        },
        {
          id: "act_new_co",
          goldAccountId: "gold_new",
          breakfastEventId: null,
          warmListItemId: null,
          companyLinkIdAtTime: "cmp_new",
          folkPersonLinkId: "p_mover",
          channel: "linkedin",
          direction: "outbound",
          ownerUserId: "user_tim",
          subject: "Congrats on the New Co CMO role",
          bodyPreview: "Saw your announcement",
          sourceSystem: "tracker_manual",
          folkInteractionId: null,
          visibilityRestricted: false,
          occurredAt: new Date("2026-12-16T10:00:00Z"),
        },
      ],
    });

    const ctx = await loadCompanyRelationshipContext(db, "cmp_new", {
      excludePersonLinkId: "p_mover",
      now: new Date("2026-12-17T12:00:00Z"),
    });

    expect(ctx).not.toBeNull();
    expect(ctx!.currentContacts.map((c) => c.fullName)).toEqual([
      "Sarah Active",
      "Paul Parked",
      "Alex Mover",
    ]);
    expect(ctx!.formerContacts.map((c) => c.fullName)).toEqual(["Fiona Former"]);

    // Only Sarah Active (active Warm List) qualifies as an intro route; Paul Parked is excluded, Alex Mover excluded
    expect(ctx!.warmIntroRoutes).toHaveLength(1);
    expect(ctx!.warmIntroRoutes[0]?.fullName).toBe("Sarah Active");
    expect(ctx!.warmIntroRoutes[0]?.explanation).toContain("Ben Scoggins");

    // Prior-employer activity (`companyLinkIdAtTime: "cmp_old"`) is strictly excluded from New Co's feed
    expect(ctx!.recentCompanyActivities.map((a) => a.id)).toEqual(["act_new_co"]);
  });

  it("matches single-contact warnings in batch mode for both founders and respects per-founder dismissals & bounced email channel scoping", async () => {
    const fixedNow = new Date("2026-12-17T12:00:00Z");
    const db = createFakeStage3Db({
      folkCompaniesLink: [{ id: "cmp_1", folkCompanyId: "f_c1", name: "Retail Co" }],
      folkPeopleLink: [
        {
          id: "p_1",
          folkPersonId: "per_1",
          folkCompanyLinkId: "cmp_1",
          fullName: "Jane Retail",
          email: "old@retail.co",
          bouncedEmailAddress: "old@retail.co",
          contactSuppressed: false,
          lastInteractionsSyncAt: new Date("2026-12-17T08:00:00Z"),
        },
      ],
      outreachActivities: [
        {
          id: "act_ben_email",
          folkPersonLinkId: "p_1",
          companyLinkIdAtTime: "cmp_1",
          channel: "email",
          direction: "outbound",
          ownerUserId: "user_ben",
          subject: "Breakfast intro",
          sourceSystem: "folk_gmail",
          visibilityRestricted: false,
          occurredAt: new Date("2026-12-16T09:00:00Z"),
        },
      ],
      warmListItems: [
        {
          id: "warm_1",
          folkPersonLinkId: "p_1",
          fullName: "Jane Retail",
          ownerUserId: "user_tim",
          status: "active",
          temperature: "hot",
          relationshipType: "lead",
        },
      ],
    });

    const singleForTim = await loadContactRelationshipWarnings(db, {
      folkPersonLinkId: "p_1",
      viewingFounderId: "user_tim",
      intendedChannel: "email",
      intendedRecipientAddress: "old@retail.co",
      now: fixedNow,
    });
    const batchForTim = await loadBatchContactRelationshipWarnings(db, {
      items: [
        {
          key: "msg_1",
          folkPersonLinkId: "p_1",
          intendedChannel: "email",
          intendedRecipientAddress: "old@retail.co",
        },
      ],
      viewingFounderId: "user_tim",
      now: fixedNow,
    });

    expect(batchForTim.get("msg_1")?.warnings).toEqual(singleForTim.warnings);
    expect(
      batchForTim
        .get("msg_1")
        ?.warnings.some((w) => w.code === "EMAIL_BOUNCED" && w.level === "block"),
    ).toBe(true);
    expect(
      batchForTim
        .get("msg_1")
        ?.warnings.some((w) => w.code === "OTHER_FOUNDER_RECENT_CONTACT"),
    ).toBe(true);

    // Same contact via LinkedIn should NOT hit EMAIL_BOUNCED
    const batchLinkedIn = await loadBatchContactRelationshipWarnings(db, {
      items: [
        {
          key: "msg_li",
          folkPersonLinkId: "p_1",
          intendedChannel: "linkedin",
          intendedRecipientAddress: "https://linkedin.com/in/jane",
        },
      ],
      viewingFounderId: "user_ben",
      now: fixedNow,
    });
    expect(
      batchLinkedIn.get("msg_li")?.warnings.some((w) => w.code === "EMAIL_BOUNCED"),
    ).toBe(false);
    // Viewing as Ben should NOT warn about Ben's own recent contact
    expect(
      batchLinkedIn
        .get("msg_li")
        ?.warnings.some((w) => w.code === "OTHER_FOUNDER_RECENT_CONTACT"),
    ).toBe(false);
  });

  it("deduplicates executed message_approvals via linkedActivityId, keeps drafts/admin separate, includes participant activities, and attaches non-Gold companyContext", async () => {
    const fixedNow = new Date("2026-12-17T12:00:00Z");
    const db = createFakeStage3Db({
      folkCompaniesLink: [
        { id: "cmp_non_gold", folkCompanyId: "f_ng", name: "Agency Partners", domain: "agency.co" },
      ],
      folkPeopleLink: [
        {
          id: "00000000-0000-4000-8000-000000000101",
          folkPersonId: "per_lead",
          folkCompanyLinkId: "cmp_non_gold",
          fullName: "Sam Partner",
          email: "sam@agency.co",
          jobTitle: "MD",
          linkedinUrl: "linkedin.com/in/sam-partner",
          contactSuppressed: false,
          lastInteractionsSyncAt: new Date("2026-12-17T08:00:00Z"),
        },
        {
          id: "00000000-0000-4000-8000-000000000102",
          folkPersonId: "per_col",
          folkCompanyLinkId: "cmp_non_gold",
          fullName: "Claire Colleague",
          email: "claire@agency.co",
          jobTitle: "Director",
          linkedinUrl: null,
          contactSuppressed: false,
        },
      ],
      outreachActivities: [
        {
          id: "act_sent_via_approval",
          folkPersonLinkId: "00000000-0000-4000-8000-000000000101",
          companyLinkIdAtTime: "cmp_non_gold",
          channel: "email",
          direction: "outbound",
          ownerUserId: "user_tim",
          subject: "Intro coffee",
          bodyPreview: "Lovely catching up",
          sourceSystem: "tracker_manual",
          visibilityRestricted: false,
          occurredAt: new Date("2026-12-14T10:00:00Z"),
        },
        {
          id: "act_multi_cc",
          folkPersonLinkId: "00000000-0000-4000-8000-000000000102",
          companyLinkIdAtTime: "cmp_non_gold",
          channel: "email",
          direction: "inbound",
          ownerUserId: "user_ben",
          subject: "Re: Joint partner catch-up",
          bodyPreview: "Count Sam and me in",
          sourceSystem: "folk_gmail",
          folkInteractionId: "int_shared_thread",
          visibilityRestricted: false,
          occurredAt: new Date("2026-12-16T11:00:00Z"),
        },
      ],
      outreachActivityParticipants: [
        {
          id: "part_1",
          activityId: "act_multi_cc",
          folkPersonLinkId: "00000000-0000-4000-8000-000000000101",
        },
      ],
      messageApprovals: [
        {
          id: "msg_executed",
          folkPersonLinkId: "00000000-0000-4000-8000-000000000101",
          senderUserId: "user_tim",
          channel: "email",
          subject: "Intro coffee",
          body: "Lovely catching up",
          status: "sent",
          linkedActivityId: "act_sent_via_approval",
          createdAt: new Date("2026-12-14T09:50:00Z"),
          executedAt: new Date("2026-12-14T10:00:00Z"),
        },
        {
          id: "msg_draft",
          folkPersonLinkId: "00000000-0000-4000-8000-000000000101",
          senderUserId: "user_ben",
          channel: "email",
          subject: "Follow up draft",
          body: "Draft body not yet sent",
          status: "approved",
          linkedActivityId: null,
          createdAt: new Date("2026-12-17T09:00:00Z"),
          executedAt: null,
        },
      ],
    });

    const history = await loadContactFullHistory(
      db,
      "00000000-0000-4000-8000-000000000101",
      { viewingFounderId: "user_tim", now: fixedNow },
    );

    expect(history).not.toBeNull();
    // Non-Gold company context is still populated with colleague Claire Colleague
    expect(history!.companyContext?.company.name).toBe("Agency Partners");
    expect(history!.companyContext?.company.goldAccountId).toBeNull();
    expect(
      history!.companyContext?.currentContacts.map((c) => c.fullName),
    ).toContain("Claire Colleague");

    // Multi-contact participant thread appears on Sam's timeline without duplicating executed message_approval
    const timelineIds = history!.unifiedTimeline.map((e) => e.id);
    expect(timelineIds).toContain("act:act_multi_cc");
    expect(timelineIds).toContain("act:act_sent_via_approval");
    expect(timelineIds).not.toContain("msg:msg_executed");

    // Unsent approved draft is tagged as category "draft" and excluded from lastSuccessfulOutbound
    const draftEntry = history!.unifiedTimeline.find((e) => e.id === "msg:msg_draft");
    expect(draftEntry?.category).toBe("draft");
    expect(history!.meaningfulSummary.lastSuccessfulOutbound?.occurredAt).toBe(
      "2026-12-14T10:00:00.000Z",
    );
    expect(history!.meaningfulSummary.lastSubstantiveInbound?.occurredAt).toBe(
      "2026-12-16T11:00:00.000Z",
    );
  });

  it("keeps unattributed historical activities (null companyLinkIdAtTime and null goldAccountId) on the person's profile while excluding them from current employer history and colleague warnings", async () => {
    const fixedNow = new Date("2026-12-17T12:00:00Z");
    const moverId = "00000000-0000-4000-8000-000000000201";
    const colleagueId = "00000000-0000-4000-8000-000000000202";
    const db = createFakeStage3Db({
      folkCompaniesLink: [
        { id: "cmp_new", folkCompanyId: "fcmp_new", name: "New Co", domain: "new.co" },
      ],
      folkPeopleLink: [
        {
          id: moverId,
          folkPersonId: "per_mover",
          folkCompanyLinkId: "cmp_new",
          fullName: "Taylor Mover",
          email: "taylor@new.co",
          contactSuppressed: false,
          lastInteractionsSyncAt: new Date("2026-12-17T08:00:00Z"),
        },
        {
          id: colleagueId,
          folkPersonId: "per_colleague",
          folkCompanyLinkId: "cmp_new",
          fullName: "Pat Colleague",
          email: "pat@new.co",
          contactSuppressed: false,
          lastInteractionsSyncAt: new Date("2026-12-17T08:00:00Z"),
        },
      ],
      outreachActivities: [
        {
          id: "act_historical_null_company",
          goldAccountId: null,
          breakfastEventId: null,
          warmListItemId: null,
          companyLinkIdAtTime: null,
          folkPersonLinkId: moverId,
          channel: "email",
          direction: "outbound",
          ownerUserId: "user_ben",
          subject: "Old Co pitch",
          bodyPreview: "Reaching out while at Old Co",
          sourceSystem: "folk_gmail",
          folkInteractionId: "int_old_null_company",
          visibilityRestricted: false,
          occurredAt: new Date("2026-12-15T10:00:00Z"),
        },
      ],
    });

    const personHistory = await loadContactFullHistory(db, moverId, {
      viewingFounderId: "user_tim",
      now: fixedNow,
    });
    expect(personHistory).not.toBeNull();
    expect(personHistory!.unifiedTimeline.map((t) => t.id)).toContain(
      "act:act_historical_null_company",
    );

    const companyCtx = await loadCompanyRelationshipContext(db, "cmp_new", {
      now: fixedNow,
    });
    expect(companyCtx).not.toBeNull();
    expect(companyCtx!.recentCompanyActivities).toHaveLength(0);

    const colleagueWarnings = await loadContactRelationshipWarnings(db, {
      folkPersonLinkId: colleagueId,
      viewingFounderId: "user_tim",
      now: fixedNow,
    });
    expect(
      colleagueWarnings.warnings.some((w) => w.code === "COMPANY_RECENT_ACTIVITY"),
    ).toBe(false);
  });

  it("aligns LinkedIn resend timeline entries with summary, ignores administrative breakfast edits on accepted rows, and marks Warm List lastContactedAt as unverified direction/founder", async () => {
    const fixedNow = new Date("2026-12-17T12:00:00Z");
    const personId = "00000000-0000-4000-8000-000000000301";
    const db = createFakeStage3Db({
      folkPeopleLink: [
        {
          id: personId,
          folkPersonId: "per_li",
          folkCompanyLinkId: null,
          fullName: "Mark Singleton",
          email: "mark@brand.co",
          contactSuppressed: false,
          lastInteractionsSyncAt: new Date("2026-12-17T08:00:00Z"),
        },
      ],
      breakfastEvents: [
        {
          id: "ev_feb",
          title: "London Feb 2027",
          locale: "London",
          eventDate: new Date("2027-02-04T08:30:00Z"),
          status: "inviting",
          venueName: "The Ivy",
        },
      ],
      breakfastInvitations: [
        {
          id: "inv_li_after_bounce",
          eventId: "ev_feb",
          folkPersonLinkId: personId,
          responseStatus: "accepted",
          attendanceOutcome: "pending",
          waitlistStatus: "none",
          chaseStatus: "none",
          inviteChannel: "linkedin",
          emailBounced: true,
          invitedAt: new Date("2026-12-16T09:00:00Z"),
          lastChasedAt: null,
          createdAt: new Date("2026-12-11T09:00:00Z"),
          updatedAt: new Date("2026-12-17T11:00:00Z"),
        },
      ],
      breakfastInvitationHistory: [
        {
          id: "hist_real_accept",
          invitationId: "inv_li_after_bounce",
          changedByUserId: "user_ben",
          previousResponseStatus: "no_response",
          newResponseStatus: "accepted",
          previousAttendanceOutcome: "pending",
          newAttendanceOutcome: "pending",
          previousWaitlistStatus: "none",
          newWaitlistStatus: "none",
          note: "Accepted via LinkedIn",
          createdAt: new Date("2026-12-16T15:00:00Z"),
        },
        {
          id: "hist_admin_note_edit",
          invitationId: "inv_li_after_bounce",
          changedByUserId: "user_tim",
          previousResponseStatus: "accepted",
          newResponseStatus: "accepted",
          previousAttendanceOutcome: "pending",
          newAttendanceOutcome: "pending",
          previousWaitlistStatus: "none",
          newWaitlistStatus: "none",
          note: "Updated dietary preference",
          createdAt: new Date("2026-12-17T11:00:00Z"),
        },
      ],
      warmListItems: [
        {
          id: "warm_uncertain",
          folkPersonLinkId: personId,
          fullName: "Mark Singleton",
          ownerUserId: "user_tim",
          sharedWithBothFounders: false,
          relationshipType: "lead",
          temperature: "warm",
          status: "active",
          lastContactedAt: new Date("2026-12-10T12:00:00Z"),
          lastTouchpointSummary: "Catch-up logged in Warm List",
          notes: null,
          agentBriefingNote: null,
          nextFollowUpDate: null,
          nextAction: null,
        },
      ],
    });

    const history = await loadContactFullHistory(db, personId, {
      viewingFounderId: "user_tim",
      now: fixedNow,
    });
    expect(history).not.toBeNull();

    // 1. LinkedIn invite after earlier email bounce agrees across summary and timeline
    expect(history!.meaningfulSummary.lastSuccessfulOutbound?.channel).toBe("linkedin");
    const inviteEntry = history!.unifiedTimeline.find(
      (t) => t.id === "inv-sent:inv_li_after_bounce",
    );
    expect(inviteEntry?.meaningClass).toBe("breakfast_invite");
    expect(inviteEntry?.channel).toBe("linkedin");
    expect(inviteEntry?.isUncertain).toBe(false);
    expect(inviteEntry?.summary).toContain("Invited via linkedin after earlier email bounce");
    expect(inviteEntry?.summary).not.toBe("Email invite bounced");

    // 2. Administrative edit on an already-accepted invite is NOT classified as breakfast_accepted
    const realAccept = history!.unifiedTimeline.find(
      (t) => t.id === "inv-hist:hist_real_accept",
    );
    const adminEdit = history!.unifiedTimeline.find(
      (t) => t.id === "inv-hist:hist_admin_note_edit",
    );
    expect(realAccept?.meaningClass).toBe("breakfast_accepted");
    expect(realAccept?.category).toBe("breakfast");
    expect(adminEdit?.meaningClass).toBe("admin_update");
    expect(adminEdit?.category).toBe("admin");
    expect(adminEdit?.direction).toBe("system");

    // 3. Warm List lastContactedAt is NOT misrepresented as outbound_sent by Tim
    const warmEntry = history!.unifiedTimeline.find(
      (t) => t.id === "warm:warm_uncertain",
    );
    expect(warmEntry?.meaningClass).toBe("uncertain_communication");
    expect(warmEntry?.direction).toBe("note");
    expect(warmEntry?.founderUserId).toBeNull();
    expect(warmEntry?.founderName).toBeNull();
    expect(warmEntry?.isUncertain).toBe(true);
  });
});
