import { describe, expect, it } from "vitest";
import { schema, type AppDatabase } from "@/db";
import {
  classifyMeetingActivitySubtype,
  extractBouncedEmailFromActivity,
  extractFolkInteractionFounderId,
  inferFolkInteractionChannel,
  inferFolkInteractionDirection,
  isRealOutreachActivity,
  normalizeFolkInteraction,
} from "@/lib/gold-lists/rules";
import { findBouncedEmailBlock } from "@/lib/governance/do-not-contact";
import {
  classifyOutreachActivityMeaning,
  summarizeMeaningfulInteractions,
} from "@/lib/relationships/meaningful-activity";
import { evaluateRelationshipWarnings } from "@/lib/relationships/warnings";
import type { FolkInteraction } from "@/lib/folk/types";

describe("Phase 2B Stage 2 — Live Folk probe field mapping", () => {
  const ctx = {
    founderByEmail: new Map([
      ["tim@committedcitizens.co.uk", "user_tim"],
      ["ben@committedcitizens.co.uk", "user_ben"],
    ]),
    folkUserIdToFounderId: new Map([
      ["usr_tim", "user_tim"],
      ["usr_ben", "user_ben"],
    ]),
  };

  it("extracts founder attribution and direction from Folk from/to user IDs and person IDs", () => {
    const outboundByTim: FolkInteraction = {
      id: "int_from_usr",
      type: "message",
      interactionType: "email",
      dateTime: "2026-12-16T09:00:00Z",
      from: { id: "usr_tim", email: null },
      to: [{ id: "per_prospect" }],
      content: { subject: "Gold outreach", snippet: "Hi" },
    };

    expect(extractFolkInteractionFounderId(outboundByTim, ctx)).toBe("user_tim");
    expect(
      inferFolkInteractionDirection(
        outboundByTim,
        ["tim@committedcitizens.co.uk", "ben@committedcitizens.co.uk"],
        ["usr_tim", "usr_ben"],
      ),
    ).toBe("outbound");

    const inboundToBen: FolkInteraction = {
      id: "int_to_usr",
      type: "message",
      interactionType: "email",
      dateTime: "2026-12-17T08:00:00Z",
      from: { id: "per_prospect" },
      to: [{ id: "usr_ben" }],
      content: { subject: "Re: Gold outreach", snippet: "Yes, let's chat" },
    };

    expect(extractFolkInteractionFounderId(inboundToBen, ctx)).toBe("user_ben");
    expect(
      inferFolkInteractionDirection(
        inboundToBen,
        ["tim@committedcitizens.co.uk", "ben@committedcitizens.co.uk"],
        ["usr_tim", "usr_ben"],
      ),
    ).toBe("inbound");
  });

  it("distinguishes calendar meetings using content.location and respects privacyLevel", () => {
    const calendarMeeting: FolkInteraction = {
      id: "int_cal_1",
      type: "message",
      dateTime: "2026-12-17T14:00:00Z",
      privacyLevel: "private",
      content: {
        subject: "Intro call — Committed Citizens",
        location: "https://meet.google.com/abc-def-ghi",
      },
      from: { id: "usr_tim" },
    };

    expect(inferFolkInteractionChannel(calendarMeeting)).toBe("meeting");
    const norm = normalizeFolkInteraction(calendarMeeting, {
      folkPersonLinkId: "link_1",
      founderEmails: ["tim@committedcitizens.co.uk"],
      folkFounderUserIds: ["usr_tim"],
      now: new Date("2026-12-17T12:00:00Z"),
    });
    expect(norm.channel).toBe("meeting");
    expect(norm.activitySubtype).toBe("meeting_scheduled");
    expect(norm.visibilityRestricted).toBe(true);
    expect(isRealOutreachActivity(norm)).toBe(false);
  });

  it("distinguishes meeting invitation, scheduled, accepted, cancelled, attendance unknown, and confirmed held meetings", () => {
    const fixedNow = new Date("2026-12-17T12:00:00Z");

    const invite = classifyMeetingActivitySubtype({
      subject: "Invitation: CMO Intro @ Tue 22 Dec",
      bodyPreview: "Calendar invite",
      occurredAt: new Date("2026-12-16T10:00:00Z"),
      now: fixedNow,
    });
    expect(invite).toBe("meeting_invitation");

    const scheduled = classifyMeetingActivitySubtype({
      subject: "Coffee with Ben",
      bodyPreview: "London",
      occurredAt: new Date("2026-12-20T10:00:00Z"),
      now: fixedNow,
    });
    expect(scheduled).toBe("meeting_scheduled");

    const accepted = classifyMeetingActivitySubtype({
      subject: "Accepted: Coffee with Ben",
      occurredAt: new Date("2026-12-16T10:00:00Z"),
      now: fixedNow,
    });
    expect(accepted).toBe("meeting_accepted");

    const cancelled = classifyMeetingActivitySubtype({
      subject: "Cancelled: CMO Catch-up",
      occurredAt: new Date("2026-12-16T10:00:00Z"),
      now: fixedNow,
    });
    expect(cancelled).toBe("meeting_cancelled");

    // Past Folk calendar event with location only and NO evidence of taking place
    const pastUnverified = classifyMeetingActivitySubtype({
      subject: "Discovery Call — Brand X",
      bodyPreview: "https://meet.google.com/xyz",
      sourceSystem: "folk_logged",
      occurredAt: new Date("2026-12-15T10:00:00Z"),
      now: fixedNow,
    });
    expect(pastUnverified).toBe("meeting_attendance_unknown");

    const confirmedHeld = classifyMeetingActivitySubtype({
      subject: "Discovery Call — Brand X",
      bodyPreview: "Meeting notes: great conversation, agreed next steps for Q1",
      sourceSystem: "folk_logged",
      occurredAt: new Date("2026-12-15T10:00:00Z"),
      now: fixedNow,
    });
    expect(confirmedHeld).toBe("meeting_held");

    // Unverified past & future calendar events must NEVER count as lastMeeting or lastMeaningfulInteraction
    const unverifiedSummary = summarizeMeaningfulInteractions({
      now: fixedNow,
      activities: [
        {
          id: "cal_past",
          channel: "meeting",
          direction: "outbound",
          sourceSystem: "folk_logged",
          ownerUserId: "user_tim",
          subject: "Intro Call",
          bodyPreview: "https://meet.google.com/xyz",
          occurredAt: new Date("2026-12-15T10:00:00Z"),
        },
        {
          id: "cal_future",
          channel: "meeting",
          direction: "outbound",
          sourceSystem: "folk_logged",
          ownerUserId: "user_tim",
          subject: "Upcoming Sync",
          bodyPreview: "London",
          occurredAt: new Date("2026-12-20T10:00:00Z"),
        },
      ],
    });
    expect(classifyOutreachActivityMeaning({
      id: "cal_past",
      channel: "meeting",
      direction: "outbound",
      sourceSystem: "folk_logged",
      subject: "Intro Call",
      bodyPreview: "https://meet.google.com/xyz",
      occurredAt: new Date("2026-12-15T10:00:00Z"),
    }, fixedNow)).toBe("meeting_attendance_unknown");
    expect(unverifiedSummary.lastMeeting).toBeNull();
    expect(unverifiedSummary.lastMeaningfulInteraction).toBeNull();
    expect(unverifiedSummary.upcomingScheduledMeeting?.kind).toBe("meeting_scheduled");
    expect(unverifiedSummary.hasUnverifiedMeetings).toBe(true);

    // Confirming a held meeting DOES populate lastMeeting and lastMeaningfulInteraction
    const heldSummary = summarizeMeaningfulInteractions({
      now: fixedNow,
      activities: [
        {
          id: "cal_held",
          channel: "meeting",
          direction: "outbound",
          sourceSystem: "folk_logged",
          ownerUserId: "user_tim",
          subject: "Intro Call",
          bodyPreview: "Meeting notes: discussed Q1 plan",
          activitySubtype: "meeting_held",
          occurredAt: new Date("2026-12-15T10:00:00Z"),
        },
      ],
    });
    expect(heldSummary.lastMeeting?.kind).toBe("meeting_held");
    expect(heldSummary.lastMeaningfulInteraction?.kind).toBe("meeting_held");
  });
});

describe("Phase 2B Stage 2 — Meaningful interaction summary", () => {
  it("never counts drafts, approved-unsent messages, admin updates, bounces, or OOO replies as meaningful outreach", () => {
    const summary = summarizeMeaningfulInteractions({
      activities: [
        {
          id: "act_bounce",
          channel: "email",
          direction: "inbound",
          sourceSystem: "folk_gmail",
          activitySubtype: "bounce",
          ownerUserId: "user_ben",
          ownerName: "Ben",
          subject: "Undeliverable",
          occurredAt: new Date("2026-12-16T12:00:00Z"),
        },
        {
          id: "act_ooo",
          channel: "email",
          direction: "inbound",
          sourceSystem: "folk_gmail",
          activitySubtype: "auto_reply",
          ownerUserId: "user_tim",
          ownerName: "Tim",
          subject: "Out of office until Jan",
          occurredAt: new Date("2026-12-16T11:00:00Z"),
        },
        {
          id: "act_note",
          channel: "other",
          direction: "note",
          sourceSystem: "tracker_manual",
          subject: "Updated team size",
          occurredAt: new Date("2026-12-17T09:00:00Z"),
        },
        {
          id: "act_real_out",
          channel: "linkedin",
          direction: "outbound",
          sourceSystem: "tracker_manual",
          ownerUserId: "user_ben",
          ownerName: "Ben",
          subject: "Sent LinkedIn note",
          occurredAt: new Date("2026-12-15T10:00:00Z"),
        },
      ],
      messages: [
        {
          id: "msg_approved_unsent",
          channel: "email",
          subject: "Follow up draft",
          status: "approved",
          senderUserId: "user_tim",
          senderName: "Tim",
          createdAt: new Date("2026-12-17T10:00:00Z"),
        },
      ],
      followUpActions: [
        {
          id: "fu_1",
          title: "Call after LinkedIn",
          dueDate: new Date("2026-12-20T09:00:00Z"),
          status: "open",
          ownerUserId: "user_ben",
          ownerName: "Ben",
        },
      ],
    });

    expect(summary.lastSuccessfulOutbound?.occurredAt).toBe("2026-12-15T10:00:00.000Z");
    expect(summary.lastSubstantiveInbound).toBeNull();
    expect(summary.lastAttemptedOutbound?.kind).toBe("inbound_bounce");
    expect(summary.latestAdminUpdate?.kind).toBe("draft_unsent");
    expect(summary.nextPlannedAction?.title).toBe("Call after LinkedIn");
  });

  it("counts subsequent LinkedIn invitation after historical email bounce as outbound activity while keeping email-only bounce failed", () => {
    const afterLinkedIn = summarizeMeaningfulInteractions({
      activities: [],
      invitations: [
        {
          id: "inv_li_after_bounce",
          eventId: "ev_lon",
          eventTitle: "London Feb '27",
          eventDate: new Date("2027-02-04T08:30:00Z"),
          responseStatus: "no_response",
          attendanceOutcome: "pending",
          inviteChannel: "linkedin",
          emailBounced: true,
          invitedAt: new Date("2026-12-16T09:00:00Z"),
          updatedAt: new Date("2026-12-16T09:00:00Z"),
        },
      ],
    });

    expect(afterLinkedIn.lastSuccessfulOutbound?.channel).toBe("linkedin");
    expect(afterLinkedIn.lastSuccessfulOutbound?.occurredAt).toBe(
      "2026-12-16T09:00:00.000Z",
    );
    expect(afterLinkedIn.lastSuccessfulOutbound?.summary).toContain(
      "linkedin after email bounce",
    );
    expect(afterLinkedIn.lastMeaningfulInteraction?.occurredAt).toBe(
      "2026-12-16T09:00:00.000Z",
    );

    const bouncedEmailOnly = summarizeMeaningfulInteractions({
      activities: [],
      invitations: [
        {
          id: "inv_email_bounced",
          eventId: "ev_lon",
          eventTitle: "London Feb '27",
          eventDate: new Date("2027-02-04T08:30:00Z"),
          responseStatus: "provisional",
          attendanceOutcome: "pending",
          inviteChannel: "email",
          emailBounced: true,
          invitedAt: new Date("2026-12-11T09:00:00Z"),
          updatedAt: new Date("2026-12-11T09:00:00Z"),
        },
      ],
    });
    expect(bouncedEmailOnly.lastSuccessfulOutbound).toBeNull();
    expect(bouncedEmailOnly.lastAttemptedOutbound?.kind).toBe("outbound_attempted");
  });

  it("uses acceptance transition timestamp from history instead of updatedAt when notes are edited, and leaves unknown acceptance dates null", () => {
    const withHistory = summarizeMeaningfulInteractions({
      activities: [],
      invitations: [
        {
          id: "inv_acc_hist",
          eventId: "ev_lon",
          eventTitle: "London Feb '27",
          eventDate: new Date("2027-02-04T08:30:00Z"),
          responseStatus: "accepted",
          attendanceOutcome: "pending",
          inviteChannel: "email",
          invitedAt: new Date("2026-12-12T09:00:00Z"),
          history: [
            {
              previousResponseStatus: "no_response",
              newResponseStatus: "accepted",
              createdAt: new Date("2026-12-17T10:15:00Z"),
            },
          ],
          // Administrative note edit two days later MUST NOT change reply date!
          updatedAt: new Date("2026-12-19T14:00:00Z"),
        },
      ],
    });

    expect(withHistory.lastSubstantiveInbound?.kind).toBe("breakfast_accepted");
    expect(withHistory.lastSubstantiveInbound?.occurredAt).toBe(
      "2026-12-17T10:15:00.000Z",
    );
    expect(withHistory.lastSubstantiveInbound?.isUncertain).toBe(false);

    const withoutHistory = summarizeMeaningfulInteractions({
      activities: [],
      invitations: [
        {
          id: "inv_acc_nohist",
          eventId: "ev_lon",
          eventTitle: "London Feb '27",
          eventDate: new Date("2027-02-04T08:30:00Z"),
          responseStatus: "accepted",
          attendanceOutcome: "pending",
          updatedAt: new Date("2026-12-19T14:00:00Z"),
        },
      ],
    });

    expect(withoutHistory.lastSubstantiveInbound?.kind).toBe("breakfast_accepted");
    expect(withoutHistory.lastSubstantiveInbound?.occurredAt).toBeNull();
    expect(withoutHistory.lastSubstantiveInbound?.isUncertain).toBe(true);
    expect(withoutHistory.lastSubstantiveInbound?.summary).toContain(
      "response date unknown",
    );
  });
});

describe("Phase 2B Stage 2 — Cross-founder & cross-list warning engine", () => {
  const fixedNow = new Date("2026-12-17T12:00:00Z");

  it("alerts Tim when Ben invited a Gold prospect yesterday and alerts Ben when Tim got a reply this morning", () => {
    const warningsForTim = evaluateRelationshipWarnings({
      now: fixedNow,
      viewingFounderId: "user_tim",
      person: {
        id: "p_1",
        folkPersonId: "per_1",
        fullName: "Alex Robertson",
        email: "alex@mcarthurglen.com",
        companyName: "McArthurGlen",
        contactSuppressed: false,
        lastInteractionsSyncAt: new Date("2026-12-17T07:30:00Z"),
      },
      activities: [
        {
          id: "act_ben_inv",
          channel: "email",
          direction: "outbound",
          sourceSystem: "folk_gmail",
          ownerUserId: "user_ben",
          ownerName: "Ben Scoggins",
          subject: "London CMO Breakfast",
          occurredAt: new Date("2026-12-16T10:00:00Z"),
        },
      ],
      invitations: [
        {
          id: "inv_1",
          eventId: "ev_lon",
          eventTitle: "London Feb '27",
          eventDate: new Date("2027-02-04T08:30:00Z"),
          responseStatus: "no_response",
          attendanceOutcome: "pending",
          chaseStatus: "invited",
          invitedAt: new Date("2026-12-16T10:00:00Z"),
          updatedAt: new Date("2026-12-16T10:00:00Z"),
        },
      ],
      goldMemberships: [
        {
          goldAccountId: "ga_1",
          companyName: "McArthurGlen",
          accountStatus: "active",
          ownerUserId: "user_tim",
          ownerName: "Tim Burley",
        },
      ],
    });

    expect(warningsForTim.some((w) => w.code === "OTHER_FOUNDER_RECENT_CONTACT" && w.level === "review")).toBe(true);
    expect(warningsForTim.some((w) => w.code === "CROSS_LIST_MEMBERSHIP" && w.level === "info")).toBe(true);

    const warningsForBen = evaluateRelationshipWarnings({
      now: fixedNow,
      viewingFounderId: "user_ben",
      person: {
        id: "p_2",
        folkPersonId: "per_2",
        fullName: "Helen da Costa",
        companyName: "Exeter Brand",
        contactSuppressed: false,
        lastInteractionsSyncAt: new Date("2026-12-17T08:00:00Z"),
      },
      activities: [
        {
          id: "act_in",
          channel: "email",
          direction: "inbound",
          sourceSystem: "folk_gmail",
          ownerUserId: "user_tim",
          ownerName: "Tim Burley",
          subject: "RE: Catch up",
          occurredAt: new Date("2026-12-17T08:26:00Z"),
        },
      ],
      warmEntries: [
        {
          id: "w_1",
          status: "active",
          temperature: "hot",
          relationshipType: "lead",
          ownerUserId: "user_ben",
          ownerName: "Ben Scoggins",
        },
      ],
    });

    const replyWarn = warningsForBen.find((w) => w.code === "SUBSTANTIVE_INBOUND_REPLY");
    expect(replyWarn?.level).toBe("review");
    expect(replyWarn?.summary).toContain("today");
  });

  it("blocks bounced email address on email channel while allowing LinkedIn, surfaces warm intro routes, and flags stale/partial sync", () => {
    const emailChannelWarnings = evaluateRelationshipWarnings({
      now: fixedNow,
      intendedChannel: "email",
      intendedRecipientAddress: "mark@hollandandbarrett.com",
      person: {
        id: "p_mark",
        folkPersonId: "per_mark",
        fullName: "Mark Singleton",
        email: "mark@hollandandbarrett.com",
        companyName: "Holland & Barrett",
        contactSuppressed: false,
        bouncedEmailAddress: "mark@hollandandbarrett.com",
        emailBouncedAt: new Date("2026-12-11T10:00:00Z"),
        lastInteractionsSyncAt: new Date("2026-12-14T07:00:00Z"),
      },
      activities: [],
      companyWarmIntros: [
        {
          warmItemId: "w_sarah",
          personLinkId: "p_sarah",
          fullName: "Sarah Partner",
          jobTitle: "Trading Director",
          ownerName: "Ben Scoggins",
          temperature: "hot",
          relationshipType: "partner",
        },
      ],
    });

    expect(emailChannelWarnings.some((w) => w.code === "EMAIL_BOUNCED" && w.level === "block")).toBe(true);
    expect(emailChannelWarnings.some((w) => w.code === "WARM_INTRO_ROUTE" && w.summary.includes("Sarah Partner"))).toBe(true);
    expect(emailChannelWarnings.some((w) => w.code === "SYNC_STALE_OR_INCOMPLETE")).toBe(true);

    const linkedinChannelWarnings = evaluateRelationshipWarnings({
      now: fixedNow,
      intendedChannel: "linkedin",
      intendedRecipientAddress: "https://linkedin.com/in/mark-singleton",
      person: {
        id: "p_mark",
        folkPersonId: "per_mark",
        fullName: "Mark Singleton",
        email: "mark@hollandandbarrett.com",
        companyName: "Holland & Barrett",
        contactSuppressed: false,
        bouncedEmailAddress: "mark@hollandandbarrett.com",
        lastInteractionsSyncAt: fixedNow,
      },
      activities: [],
    });

    expect(linkedinChannelWarnings.some((w) => w.code === "EMAIL_BOUNCED")).toBe(false);
  });

  it("changes warning fingerprint when new evidence arrives so dismissed warnings re-surface automatically", () => {
    const first = evaluateRelationshipWarnings({
      now: fixedNow,
      person: {
        id: "p_1",
        fullName: "Alex",
        contactSuppressed: false,
        lastInteractionsSyncAt: fixedNow,
      },
      activities: [
        {
          id: "act_1",
          channel: "email",
          direction: "inbound",
          sourceSystem: "folk_gmail",
          occurredAt: new Date("2026-12-16T09:00:00Z"),
        },
      ],
    });
    const second = evaluateRelationshipWarnings({
      now: fixedNow,
      person: {
        id: "p_1",
        fullName: "Alex",
        contactSuppressed: false,
        lastInteractionsSyncAt: fixedNow,
      },
      activities: [
        {
          id: "act_2",
          channel: "email",
          direction: "inbound",
          sourceSystem: "folk_gmail",
          occurredAt: new Date("2026-12-17T09:00:00Z"),
        },
      ],
    });

    const fp1 = first.find((w) => w.code === "SUBSTANTIVE_INBOUND_REPLY")?.fingerprint;
    const fp2 = second.find((w) => w.code === "SUBSTANTIVE_INBOUND_REPLY")?.fingerprint;
    expect(fp1).toBeTruthy();
    expect(fp2).toBeTruthy();
    expect(fp1).not.toBe(fp2);
  });
});

describe("Phase 2B Stage 2 — findBouncedEmailBlock channel enforcement", () => {
  it("blocks email drafts to bounced addresses while allowing LinkedIn drafts", async () => {
    const fakeDb = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            limit: async () => {
              if (table === schema.folkPeopleLink) {
                return [
                  {
                    id: "p_mark",
                    fullName: "Mark Singleton",
                    email: "mark@hollandandbarrett.com",
                    bouncedEmailAddress: "mark@hollandandbarrett.com",
                  },
                ];
              }
              return [];
            },
          }),
        }),
      }),
    } as unknown as AppDatabase;

    const emailHit = await findBouncedEmailBlock(fakeDb, {
      folkPersonLinkId: "p_mark",
      recipientAddress: "mark@hollandandbarrett.com",
      channel: "email",
    });
    expect(emailHit?.bouncedEmail).toBe("mark@hollandandbarrett.com");

    const linkedinHit = await findBouncedEmailBlock(fakeDb, {
      folkPersonLinkId: "p_mark",
      recipientAddress: "https://linkedin.com/in/mark",
      channel: "linkedin",
    });
    expect(linkedinHit).toBeNull();
  });

  it("allows sending to a replacement email address when only the old address bounced, in both warnings and findBouncedEmailBlock", async () => {
    expect(
      extractBouncedEmailFromActivity(
        {
          subject: "Delivery Status Notification (Failure)",
          bodyPreview: "550 5.1.1 Address not found: old@example.org",
        },
        {
          founderEmails: ["ben@committedcitizens.co.uk"],
          currentPersonEmail: "new@example.org",
        },
      ),
    ).toBe("old@example.org");

    const replacementWarnings = evaluateRelationshipWarnings({
      now: new Date("2026-12-17T12:00:00Z"),
      intendedChannel: "email",
      intendedRecipientAddress: "new@example.org",
      person: {
        id: "p_rep",
        folkPersonId: "per_rep",
        fullName: "Mark Singleton",
        email: "new@example.org",
        bouncedEmailAddress: "old@example.org",
        emailBouncedAt: new Date("2026-12-11T10:00:00Z"),
        contactSuppressed: false,
        lastInteractionsSyncAt: new Date("2026-12-17T08:00:00Z"),
      },
      activities: [],
      invitations: [
        {
          id: "inv_hist_bounce",
          eventId: "ev_lon",
          eventTitle: "London Feb '27",
          eventDate: new Date("2027-02-04T08:30:00Z"),
          responseStatus: "provisional",
          attendanceOutcome: "pending",
          chaseStatus: "none",
          inviteChannel: "email",
          emailBounced: true,
          invitedAt: new Date("2026-12-11T10:00:00Z"),
          updatedAt: new Date("2026-12-11T10:00:00Z"),
        },
      ],
    });
    expect(replacementWarnings.some((w) => w.code === "EMAIL_BOUNCED")).toBe(false);

    const oldAddressWarnings = evaluateRelationshipWarnings({
      now: new Date("2026-12-17T12:00:00Z"),
      intendedChannel: "email",
      intendedRecipientAddress: "old@example.org",
      person: {
        id: "p_rep",
        folkPersonId: "per_rep",
        fullName: "Mark Singleton",
        email: "new@example.org",
        bouncedEmailAddress: "old@example.org",
        contactSuppressed: false,
        lastInteractionsSyncAt: new Date("2026-12-17T08:00:00Z"),
      },
      activities: [],
    });
    expect(oldAddressWarnings.some((w) => w.code === "EMAIL_BOUNCED" && w.level === "block")).toBe(true);

    const fakeReplacementDb = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            limit: async () => {
              if (table === schema.folkPeopleLink) {
                return [
                  {
                    id: "p_rep",
                    fullName: "Mark Singleton",
                    email: "new@example.org",
                    bouncedEmailAddress: "old@example.org",
                  },
                ];
              }
              if (table === schema.breakfastInvitations) {
                return [{ id: "inv_hist_bounce", emailBounced: true }];
              }
              return [];
            },
          }),
        }),
      }),
    } as unknown as AppDatabase;

    const newAddrBlock = await findBouncedEmailBlock(fakeReplacementDb, {
      folkPersonLinkId: "p_rep",
      recipientAddress: "new@example.org",
      channel: "email",
    });
    expect(newAddrBlock).toBeNull();
  });

  it("prioritizes explicit failed-recipient evidence over current/suggested replacement addresses and fails closed on ambiguous multi-address bounces", () => {
    const forwardingHintBounce = {
      subject: "Delivery Status Notification (Failure)",
      bodyPreview: "Delivery failed to old@example.org. Please use new@example.org instead.",
    };
    expect(
      extractBouncedEmailFromActivity(forwardingHintBounce, {
        founderEmails: ["ben@committedcitizens.co.uk"],
        currentPersonEmail: "new@example.org",
      }),
    ).toBe("old@example.org");

    // Ambiguous bounce with multiple addresses and no explicit failed recipient -> null (do not auto-block)
    expect(
      extractBouncedEmailFromActivity(
        {
          subject: "Undeliverable",
          bodyPreview: "Bounce report referencing alpha@example.org and beta@example.org",
        },
        {
          currentPersonEmail: "beta@example.org",
        },
      ),
    ).toBeNull();

    // Multiple explicit failed recipients -> null (ambiguous)
    expect(
      extractBouncedEmailFromActivity({
        subject: "Undeliverable",
        bodyPreview:
          "Delivery failed to first@example.org and failed to deliver to second@example.org",
      }),
    ).toBeNull();
  });

  it("classifies past calendar entries with generic agenda text like 'Agenda: recap and action items' as meeting_attendance_unknown", () => {
    const fixedNow = new Date("2026-12-17T12:00:00Z");
    const agendaOnly = classifyMeetingActivitySubtype({
      subject: "Quarterly Sync",
      bodyPreview: "Agenda: recap and action items",
      sourceSystem: "folk_logged",
      occurredAt: new Date("2026-12-15T10:00:00Z"),
      now: fixedNow,
    });
    expect(agendaOnly).toBe("meeting_attendance_unknown");

    const agendaSummary = summarizeMeaningfulInteractions({
      now: fixedNow,
      activities: [
        {
          id: "cal_agenda_past",
          channel: "meeting",
          direction: "outbound",
          sourceSystem: "folk_logged",
          ownerUserId: "user_tim",
          subject: "Quarterly Sync",
          bodyPreview: "Agenda: recap and action items",
          occurredAt: new Date("2026-12-15T10:00:00Z"),
        },
      ],
    });
    expect(agendaSummary.lastMeeting).toBeNull();
    expect(agendaSummary.lastMeaningfulInteraction).toBeNull();
    expect(agendaSummary.hasUnverifiedMeetings).toBe(true);
  });
});
