import { describe, expect, it } from "vitest";
import { flagActionsForInboundReply } from "@/lib/actions/follow-ups";
import {
  assertFounderGoldCap,
  classifyFollowUpActions,
  computeAccountMomentumCue,
  computeSignalStrengthScore,
  computeSuggestedNextMoves,
  deduplicateTimelineActivities,
  evaluateAccountFit,
  formatGoldRoleLabel,
  formatGoldSignalTypeLabel,
  GoldListRuleError,
  inferFolkInteractionDirection,
  isAccountOnHold,
  isAutomatedOrBounceInteraction,
  isRealOutreachActivity,
  MAX_GOLD_ACCOUNTS_PER_FOUNDER,
  normalizeFolkInteraction,
  selectLatestBuyingSignal,
} from "@/lib/gold-lists/rules";

describe("Gold-list domain rules & priority outreach acceptance scenario", () => {
  it("enforces the 50-company cap per founder on additions and reassignments", () => {
    expect(() =>
      assertFounderGoldCap({
        ownerUserId: "user_tim",
        ownerName: "Tim",
        activeCountForOwner: MAX_GOLD_ACCOUNTS_PER_FOUNDER,
        alreadyActiveUnderOwner: false,
      }),
    ).toThrow(GoldListRuleError);

    // Updating an account already active under Tim is allowed at 50/50
    expect(() =>
      assertFounderGoldCap({
        ownerUserId: "user_tim",
        ownerName: "Tim",
        activeCountForOwner: 50,
        alreadyActiveUnderOwner: true,
      }),
    ).not.toThrow();

    // Reassigning to Ben (who has 40) succeeds
    expect(() =>
      assertFounderGoldCap({
        ownerUserId: "user_ben",
        ownerName: "Ben",
        activeCountForOwner: 40,
        alreadyActiveUnderOwner: false,
      }),
    ).not.toThrow();
  });

  it("evaluates fit indicators independently of time-sensitive buying signals", () => {
    const strongFit = evaluateAccountFit({
      marketingTeamSize: 24,
      legacySetupNotes: "Monolithic legacy CMS + disconnected CRM",
    });
    expect(strongFit.meetsTeamSizeCriteria).toBe(true);
    expect(strongFit.hasLegacySetup).toBe(true);

    const smallTeam = evaluateAccountFit({
      marketingTeamSize: 6,
      legacySetupNotes: null,
    });
    expect(smallTeam.meetsTeamSizeCriteria).toBe(false);
    expect(smallTeam.hasLegacySetup).toBe(false);
  });

  it("priority acceptance scenario: Tim email + Ben LinkedIn + postcard appear once, retry deduplicates, reply flags matching follow-up, privacy restriction stays visible", () => {
    const timEmail = normalizeFolkInteraction(
      {
        id: "int_gmail_1",
        datetime: "2026-11-20T10:00:00Z",
        title: "Intro to Committed Citizens",
        content: "Hi Sarah...",
        importedType: "email",
        threadId: "thr_cmo_1",
        privacyRestricted: false,
      },
      {
        goldAccountId: "gold_acme",
        folkPersonLinkId: "per_cmo",
        ownerUserId: "user_tim",
      },
    );

    const benLinkedIn = {
      id: "act_li_1",
      folkInteractionId: "int_li_1",
      idempotencyKey: "li-1",
      channel: "linkedin" as const,
      direction: "outbound" as const,
      ownerUserId: "user_ben",
      conversationKey: "li_thread_1",
      sourceSystem: "folk_logged" as const,
      executionStatus: "logged" as const,
      visibilityRestricted: false,
      occurredAt: new Date("2026-11-22T14:00:00Z"),
    };

    const postcard = {
      id: "act_pc_1",
      folkInteractionId: null,
      idempotencyKey: "pc-1",
      channel: "postcard" as const,
      direction: "outbound" as const,
      ownerUserId: "user_tim",
      conversationKey: null,
      sourceSystem: "tracker_manual" as const,
      executionStatus: "outcome_unknown" as const,
      visibilityRestricted: false,
      occurredAt: new Date("2026-11-24T09:00:00Z"),
    };

    const restrictedFolkSync = normalizeFolkInteraction(
      {
        id: "int_restricted",
        datetime: "2026-11-25T11:00:00Z",
        importedType: "email",
        privacyRestricted: true,
        content: "Should be masked",
      },
      {
        goldAccountId: "gold_acme",
        folkPersonLinkId: "per_cmo",
        ownerUserId: "user_ben",
      },
    );
    expect(restrictedFolkSync.visibilityRestricted).toBe(true);
    expect(restrictedFolkSync.bodyPreview).toContain("Visibility restricted");

    // Simulate duplicate sync retry of int_gmail_1 and li-1
    const timeline = deduplicateTimelineActivities([
      { ...timEmail, id: "act_email_1" },
      { ...timEmail, id: "act_email_1_dup" },
      benLinkedIn,
      { ...benLinkedIn, id: "act_li_1_dup" },
      postcard,
      { ...restrictedFolkSync, id: "act_restricted_1" },
    ]);

    expect(timeline).toHaveLength(4);
    expect(timeline[0]?.id).toBe("act_restricted_1");
    expect(timeline[1]?.id).toBe("act_pc_1");

    // Inbound reply on thr_cmo_1 flags matching action without touching separate LinkedIn task
    const flagged = flagActionsForInboundReply(
      [
        {
          id: "fu_email",
          goldAccountId: "gold_acme",
          breakfastEventId: null,
          folkPersonLinkId: "per_cmo",
          activityId: "act_email_1",
          ownerUserId: "user_tim",
          title: "Chase Sarah on email reply",
          dueDate: new Date("2026-11-28T09:00:00Z"),
          status: "open",
          flaggedByReplyActivityId: null,
          snoozeHistoryJson: [],
          conversationKey: "thr_cmo_1",
        },
        {
          id: "fu_linkedin",
          goldAccountId: "gold_acme",
          breakfastEventId: null,
          folkPersonLinkId: "per_cmo",
          activityId: "act_li_1",
          ownerUserId: "user_ben",
          title: "Follow up LinkedIn DM",
          dueDate: new Date("2026-11-29T09:00:00Z"),
          status: "open",
          flaggedByReplyActivityId: null,
          snoozeHistoryJson: [],
          conversationKey: "li_thread_1",
        },
      ],
      {
        id: "act_reply_1",
        folkPersonLinkId: "per_cmo",
        goldAccountId: "gold_acme",
        conversationKey: "thr_cmo_1",
      },
    );

    expect(flagged[0]?.status).toBe("needs_review");
    expect(flagged[0]?.flaggedByReplyActivityId).toBe("act_reply_1");
    expect(flagged[1]?.status).toBe("open");
  });

  it("infers outbound vs inbound direction and maps founder emails on Folk interactions", () => {
    const founderEmails = ["tim@committedcitizens.co.uk", "ben@committedcitizens.co.uk"];

    const outboundDir = inferFolkInteractionDirection(
      {
        id: "int_out_1",
        importedType: "email",
        user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
      },
      founderEmails,
    );
    expect(outboundDir).toBe("outbound");

    const inboundNorm = normalizeFolkInteraction(
      {
        id: "int_in_1",
        importedType: "email",
        from: "cmo@prospect.co.uk",
        title: "Re: CMO Breakfast",
        threadId: "thr_99",
      },
      {
        goldAccountId: "gold_1",
        folkPersonLinkId: "per_1",
        founderEmails,
      },
    );
    expect(inboundNorm.direction).toBe("inbound");
    expect(inboundNorm.channel).toBe("email");
    expect(inboundNorm.conversationKey).toBe("thr_99");
  });

  it("classifies actions due today at 00:00 UTC as dueToday rather than overdue", () => {
    const now = new Date("2026-12-10T10:15:00.000Z");
    const classified = classifyFollowUpActions(
      [
        {
          id: "due-today-midnight",
          dueDate: new Date("2026-12-10T00:00:00.000Z"),
          status: "open",
        },
        {
          id: "overdue-yesterday",
          dueDate: new Date("2026-12-09T23:59:59.000Z"),
          status: "open",
        },
      ],
      now,
    );
    expect(classified.dueToday.map((a) => a.id)).toEqual(["due-today-midnight"]);
    expect(classified.overdue.map((a) => a.id)).toEqual(["overdue-yesterday"]);
  });
});

describe("Gold-list formatting, next moves & momentum cues", () => {
  it("formats role categories and signal types in plain English", () => {
    expect(formatGoldRoleLabel("cmo")).toBe("CMO");
    expect(formatGoldRoleLabel("vp_marketing")).toBe("VP Marketing");
    expect(formatGoldRoleLabel("marketing_director")).toBe("Marketing Director");
    expect(formatGoldRoleLabel("marketing_ops")).toBe("Marketing Ops");
    expect(formatGoldRoleLabel(null)).toBe("Other");

    expect(formatGoldSignalTypeLabel("leadership_change")).toBe("Leadership change");
    expect(formatGoldSignalTypeLabel("consolidation")).toBe("Brand consolidation");
    expect(formatGoldSignalTypeLabel(undefined)).toBe("Signal");
  });

  it("suggests reply review, overdue action, and mapping a replacement when only former contacts remain, capped at 3", () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const moves = computeSuggestedNextMoves(
      {
        contacts: [
          {
            id: "c_former",
            folkPersonLinkId: "per_old",
            roleCategory: "cmo",
            isPrimaryDecisionMaker: true,
            coverageStatus: "former",
            fullName: "Steven Taylor",
            email: "staylor@example.com",
          },
        ],
        signals: [],
        activities: [],
        actions: [
          {
            id: "act_review",
            title: "Check reply from agency",
            status: "needs_review",
            dueDate: new Date("2026-12-16T09:00:00.000Z"),
          },
          {
            id: "act_overdue",
            title: "Follow up on postcard",
            status: "open",
            dueDate: new Date("2026-12-10T09:00:00.000Z"),
          },
        ],
        coveredDimensions: [],
        marketingTeamSize: null,
        hasUpcomingBreakfastInvite: false,
        hasAvailableUpcomingBreakfasts: true,
      },
      now,
    );

    expect(moves).toHaveLength(3);
    expect(moves.map((m) => m.actionKind)).toEqual([
      "review_reply",
      "overdue_action",
      "map_contact",
    ]);
    expect(moves[2]?.badge).toBe("Former only");
    expect(moves[1]?.badge).toBe("4d overdue");
  });

  it("suggests intro draft on recent leadership change, breakfast invite, quiet nudge, and thin TPDT picture", () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const primary = {
      id: "c_active",
      folkPersonLinkId: "per_new",
      roleCategory: "cmo",
      isPrimaryDecisionMaker: true,
      coverageStatus: "mapped" as const,
      fullName: "Alex Robertson",
      email: "alex@mcarthurglen.com",
      contactSuppressed: false,
    };

    const movesWithLeader = computeSuggestedNextMoves(
      {
        contacts: [primary],
        signals: [
          {
            signalType: "leadership_change",
            title: "Appointed CMO at McArthurGlen",
            signalDate: new Date("2026-12-01T00:00:00.000Z"),
            observedAt: new Date("2026-12-02T00:00:00.000Z"),
          },
        ],
        activities: [
          {
            direction: "outbound",
            occurredAt: new Date("2026-10-01T00:00:00.000Z"),
          },
        ],
        actions: [],
        coveredDimensions: ["team"],
        marketingTeamSize: 25,
        hasUpcomingBreakfastInvite: false,
        hasAvailableUpcomingBreakfasts: true,
      },
      now,
    );

    expect(movesWithLeader.map((m) => m.actionKind)).toEqual([
      "draft_message",
      "invite_breakfast",
      "log_activity",
    ]);
    expect(movesWithLeader[0]?.badge).toBe("New leader");
    expect(movesWithLeader[2]?.badge).toBe("75d quiet");

    const buildPictureOnly = computeSuggestedNextMoves(
      {
        contacts: [primary],
        signals: [],
        activities: [
          {
            direction: "outbound",
            occurredAt: new Date("2026-12-10T00:00:00.000Z"),
          },
        ],
        actions: [],
        coveredDimensions: ["team"],
        marketingTeamSize: 25,
        hasUpcomingBreakfastInvite: true,
        hasAvailableUpcomingBreakfasts: true,
      },
      now,
    );

    expect(buildPictureOnly).toHaveLength(1);
    expect(buildPictureOnly[0]?.actionKind).toBe("add_intel");
    expect(buildPictureOnly[0]?.missingDimensions).toEqual([
      "process",
      "data",
      "tech",
    ]);
  });

  it("suppresses outreach, breakfast invite, and activity prompts when the primary contact is Do Not Contact", () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const moves = computeSuggestedNextMoves(
      {
        contacts: [
          {
            id: "c_dnc",
            folkPersonLinkId: "per_dnc",
            roleCategory: "cmo",
            isPrimaryDecisionMaker: true,
            coverageStatus: "mapped",
            fullName: "Opted Out CMO",
            email: "optout@example.com",
            contactSuppressed: true,
          },
        ],
        signals: [
          {
            signalType: "leadership_change",
            title: "Joined recently",
            signalDate: new Date("2026-12-01T00:00:00.000Z"),
            observedAt: new Date("2026-12-01T00:00:00.000Z"),
          },
        ],
        activities: [],
        actions: [],
        coveredDimensions: ["team", "tech"],
        marketingTeamSize: 20,
        hasUpcomingBreakfastInvite: false,
        hasAvailableUpcomingBreakfasts: true,
      },
      now,
    );

    expect(moves).toEqual([]);
  });

  it("orders account momentum cues by founder priority", () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const base = {
      mappedContactsCount: 1,
      formerContactsCount: 0,
      needsReviewActionsCount: 0,
      overdueActionsCount: 0,
      latestSignal: null,
      lastActivityAt: new Date("2026-12-10T00:00:00.000Z"),
      upcomingBreakfastLabel: null,
      dimensionsCoveredCount: 2,
    };

    const replyCue = computeAccountMomentumCue(
      { ...base, needsReviewActionsCount: 1, overdueActionsCount: 2 },
      now,
    );
    const overdueCue = computeAccountMomentumCue(
      { ...base, overdueActionsCount: 1, mappedContactsCount: 0 },
      now,
    );
    const formerCue = computeAccountMomentumCue(
      { ...base, mappedContactsCount: 0, formerContactsCount: 1 },
      now,
    );
    const leaderCue = computeAccountMomentumCue(
      {
        ...base,
        latestSignal: {
          signalType: "leadership_change",
          signalDate: new Date("2026-12-01T00:00:00.000Z"),
        },
      },
      now,
    );
    const untouchedCue = computeAccountMomentumCue(
      { ...base, lastActivityAt: null },
      now,
    );
    const quietCue = computeAccountMomentumCue(
      { ...base, lastActivityAt: new Date("2026-11-01T00:00:00.000Z") },
      now,
    );
    const breakfastCue = computeAccountMomentumCue(
      { ...base, upcomingBreakfastLabel: "London Feb '27" },
      now,
    );
    const pictureCue = computeAccountMomentumCue(
      { ...base, dimensionsCoveredCount: 1 },
      now,
    );
    const activeCue = computeAccountMomentumCue(base, now);

    expect(replyCue).toEqual({ label: "Reply arrived", tone: "warning", priorityScore: 100 });
    expect(overdueCue).toEqual({ label: "Overdue action", tone: "danger", priorityScore: 90 });
    expect(formerCue).toEqual({ label: "Former only", tone: "warning", priorityScore: 80 });
    expect(leaderCue).toEqual({ label: "New leader", tone: "accent", priorityScore: 70 });
    expect(untouchedCue).toEqual({ label: "No outreach", tone: "muted", priorityScore: 60 });
    expect(quietCue).toEqual({ label: "44d quiet", tone: "warning", priorityScore: 50 });
    expect(breakfastCue).toEqual({ label: "Breakfast: London Feb '27", tone: "success", priorityScore: 30 });
    expect(pictureCue).toEqual({ label: "Build picture", tone: "muted", priorityScore: 25 });
    expect(activeCue).toEqual({ label: "Active", tone: "success", priorityScore: 10 });
  });

  it("pauses proactive moves and lowers cue priority while an account is on hold, while preserving reply reviews", () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const holdUntil = new Date("2027-01-31T00:00:00.000Z");

    expect(isAccountOnHold(holdUntil, now)).toBe(true);
    expect(isAccountOnHold(new Date("2026-12-14T23:59:59.000Z"), now)).toBe(false);

    const movesOnHoldWithReply = computeSuggestedNextMoves(
      {
        contacts: [],
        signals: [],
        activities: [],
        actions: [
          {
            id: "act_reply",
            title: "Reply from CMO",
            status: "needs_review",
            dueDate: new Date("2026-12-16T00:00:00.000Z"),
          },
          {
            id: "act_overdue",
            title: "Overdue chase",
            status: "open",
            dueDate: new Date("2026-12-10T00:00:00.000Z"),
          },
        ],
        coveredDimensions: [],
        marketingTeamSize: null,
        hasUpcomingBreakfastInvite: false,
        hasAvailableUpcomingBreakfasts: true,
        holdUntil,
        holdReason: "Paused until Jan",
      },
      now,
    );

    expect(movesOnHoldWithReply.map((m) => m.actionKind)).toEqual(["review_reply"]);

    const holdCue = computeAccountMomentumCue(
      {
        mappedContactsCount: 0,
        formerContactsCount: 1,
        needsReviewActionsCount: 0,
        overdueActionsCount: 2,
        latestSignal: null,
        lastActivityAt: null,
        upcomingBreakfastLabel: null,
        dimensionsCoveredCount: 0,
        holdUntil,
        holdReason: "Paused until Jan",
      },
      now,
    );
    expect(holdCue).toEqual({
      label: "On hold until 31 Jan",
      tone: "muted",
      priorityScore: 5,
    });
  });

  it("flags Check due when lastVerifiedAt is >= 30 days ago and ignores null lastVerifiedAt", () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const recentActivity = new Date("2026-12-10T00:00:00.000Z");

    const staleCheckCue = computeAccountMomentumCue(
      {
        mappedContactsCount: 1,
        formerContactsCount: 0,
        needsReviewActionsCount: 0,
        overdueActionsCount: 0,
        latestSignal: null,
        lastActivityAt: recentActivity,
        upcomingBreakfastLabel: null,
        dimensionsCoveredCount: 3,
        lastVerifiedAt: new Date("2026-11-10T00:00:00.000Z"),
      },
      now,
    );
    expect(staleCheckCue).toEqual({
      label: "Check due (35d)",
      tone: "muted",
      priorityScore: 28,
    });

    const unverifiedStillActive = computeAccountMomentumCue(
      {
        mappedContactsCount: 1,
        formerContactsCount: 0,
        needsReviewActionsCount: 0,
        overdueActionsCount: 0,
        latestSignal: null,
        lastActivityAt: recentActivity,
        upcomingBreakfastLabel: null,
        dimensionsCoveredCount: 3,
        lastVerifiedAt: null,
      },
      now,
    );
    expect(unverifiedStillActive).toEqual({
      label: "Active",
      tone: "success",
      priorityScore: 10,
    });
  });

  it("counts only real outreach & replies as activity, ignoring manual notes and channel=other", () => {
    expect(
      isRealOutreachActivity({
        channel: "email",
        direction: "outbound",
        sourceSystem: "folk_gmail",
      }),
    ).toBe(true);
    expect(
      isRealOutreachActivity({
        channel: "linkedin",
        direction: "inbound",
        sourceSystem: "tracker_manual",
      }),
    ).toBe(true);
    expect(
      isRealOutreachActivity({
        channel: "postcard",
        direction: "outbound",
        sourceSystem: "tracker_manual",
      }),
    ).toBe(true);
    expect(
      isRealOutreachActivity({
        channel: "email",
        direction: "note",
        sourceSystem: "folk_gmail",
      }),
    ).toBe(true);
    expect(
      isRealOutreachActivity({
        channel: "other",
        direction: "note",
        sourceSystem: "tracker_manual",
      }),
    ).toBe(false);
    expect(
      isRealOutreachActivity({
        channel: "other",
        direction: "outbound",
        sourceSystem: "tracker_manual",
      }),
    ).toBe(false);
    expect(
      isRealOutreachActivity({
        channel: "email",
        direction: "note",
        sourceSystem: "tracker_manual",
      }),
    ).toBe(false);

    const now = new Date("2026-12-15T12:00:00.000Z");
    const movesWithOnlyNote = computeSuggestedNextMoves(
      {
        contacts: [
          {
            id: "c1",
            folkPersonLinkId: "per_1",
            roleCategory: "cmo",
            isPrimaryDecisionMaker: true,
            coverageStatus: "mapped",
            fullName: "The AA CMO",
            email: "cmo@theaa.com",
          },
        ],
        signals: [],
        activities: [
          {
            channel: "other",
            direction: "note",
            sourceSystem: "tracker_manual",
            occurredAt: new Date("2026-12-15T10:00:00.000Z"),
          },
        ],
        actions: [],
        coveredDimensions: ["team", "tech"],
        marketingTeamSize: 30,
        hasUpcomingBreakfastInvite: true,
        hasAvailableUpcomingBreakfasts: true,
      },
      now,
    );
    expect(movesWithOnlyNote[0]?.badge).toBe("No outreach");
  });

  it("picks newest dated active signal skipping superseded & correction titles, and scores trigger strength properly", () => {
    const now = new Date("2026-12-15T12:00:00.000Z");

    const picked = selectLatestBuyingSignal(
      [
        {
          id: "s_undated",
          signalType: "other",
          title: "PE-owned, refinancing",
          factType: "verified",
          signalDate: null,
          observedAt: new Date("2026-12-15T11:00:00.000Z"),
          supersededAt: null,
        },
        {
          id: "s_correction",
          signalType: "leadership_change",
          title: "Correction: Jo Monro appointed Feb 2024",
          factType: "verified",
          signalDate: new Date("2026-12-15T00:00:00.000Z"),
          observedAt: new Date("2026-12-15T10:00:00.000Z"),
          supersededAt: null,
        },
        {
          id: "s_superseded",
          signalType: "leadership_change",
          title: "Old superseded headline",
          factType: "verified",
          signalDate: new Date("2026-12-14T00:00:00.000Z"),
          observedAt: new Date("2026-12-14T10:00:00.000Z"),
          supersededAt: new Date("2026-12-15T00:00:00.000Z"),
        },
        {
          id: "s_dated",
          signalType: "leadership_change",
          title: "Christina Rees joined as Head of Marketing",
          factType: "verified",
          signalDate: new Date("2026-11-15T00:00:00.000Z"),
          observedAt: new Date("2026-12-15T09:00:00.000Z"),
          supersededAt: null,
        },
      ],
      now,
    );

    expect(picked?.id).toBe("s_dated");

    const strongDated = computeSignalStrengthScore(
      {
        signalType: "leadership_change",
        title: "New CMO appointed",
        factType: "verified",
        signalDate: new Date("2026-12-01T00:00:00.000Z"),
      },
      now,
    );
    const undatedWeak = computeSignalStrengthScore(
      {
        signalType: "other",
        title: "Legacy spreadsheet headline",
        factType: "verified",
        signalDate: null,
      },
      now,
    );
    const correctionZero = computeSignalStrengthScore(
      {
        signalType: "leadership_change",
        title: "Correction: Jo Monro",
        factType: "verified",
        signalDate: new Date("2026-12-15T00:00:00.000Z"),
      },
      now,
    );

    expect(strongDated).toBeGreaterThan(undatedWeak);
    expect(correctionZero).toBe(0);
  });

  it("normalizes Folk manual postcards, message interactions, dateTime, and object email content", () => {
    const founderEmails = ["tim@committedcitizens.co.uk"];

    // 1. Folk manual postcard interaction logged with type: "message" and capital dateTime
    const postcard = normalizeFolkInteraction(
      {
        id: "int_postcard_1",
        type: "message",
        dateTime: "2026-12-07T12:00:00Z",
        title: "Postcard sent",
        content: "Mailed Q4 CMO postcard",
        user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
      },
      {
        goldAccountId: "gold_1",
        folkPersonLinkId: "per_1",
        founderEmails,
      },
    );
    expect(postcard.channel).toBe("postcard");
    expect(postcard.direction).toBe("outbound");
    expect(postcard.occurredAt.toISOString()).toBe("2026-12-07T12:00:00.000Z");
    expect(isRealOutreachActivity(postcard)).toBe(true);

    // 2. Folk manual logged message without explicit postcard/call/meeting keywords
    const manualMessage = normalizeFolkInteraction(
      {
        id: "int_msg_1",
        type: "message",
        dateTime: "2026-12-08T15:30:00Z",
        title: "Follow-up sent",
        user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
      },
      {
        goldAccountId: "gold_1",
        folkPersonLinkId: "per_1",
        founderEmails,
      },
    );
    expect(manualMessage.channel).toBe("email");
    expect(manualMessage.direction).toBe("outbound");
    expect(isRealOutreachActivity(manualMessage)).toBe(true);

    // 3. Folk synced email with content object { subject, snippet } and dateTime
    const emailObj = normalizeFolkInteraction(
      {
        id: "int_email_obj_1",
        type: "email",
        importedType: "email",
        dateTime: "2026-12-09T09:15:00Z",
        content: {
          subject: "Breakfast invite",
          snippet: "Hi Patricia, hope you are well...",
        },
        user: { id: "fu_tim", email: "tim@committedcitizens.co.uk" },
      },
      {
        goldAccountId: "gold_1",
        folkPersonLinkId: "per_1",
        founderEmails,
      },
    );
    expect(emailObj.channel).toBe("email");
    expect(emailObj.sourceSystem).toBe("folk_gmail");
    expect(emailObj.subject).toBe("Breakfast invite");
    expect(emailObj.bodyPreview).toBe("Hi Patricia, hope you are well...");
    expect(emailObj.occurredAt.toISOString()).toBe("2026-12-09T09:15:00.000Z");
    expect(isRealOutreachActivity(emailObj)).toBe(true);
  });

  it("distinguishes OOO auto-replies and bounces from genuine personal replies", () => {
    expect(
      isAutomatedOrBounceInteraction({
        subject: "Automatic reply: CMO Breakfast Invite",
        bodyPreview: "I am out of office until 5 January.",
      }),
    ).toBe(true);
    expect(
      isAutomatedOrBounceInteraction({
        subject: "Undeliverable: Delivery Status Notification (Failure)",
        bodyPreview: "550 mailbox unavailable",
      }),
    ).toBe(true);
    expect(
      isAutomatedOrBounceInteraction({
        subject: "Re: CMO Breakfast Invite",
        bodyPreview: "Thanks Tim, count me in for February!",
      }),
    ).toBe(false);
  });
});
