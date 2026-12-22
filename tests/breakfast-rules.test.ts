import { describe, expect, it } from "vitest";
import {
  BreakfastRuleError,
  buildInviteDraftMessage,
  calculateBreakfastCapacity,
  computeInviteeLastActivityAt,
  deriveChaseCount,
  deriveInvitationPatchForSentMessage,
  evaluateBreakfastChaseSchedule,
  evaluateCancellation,
  evaluateInvitationAcceptance,
  evaluateManualWaitlistConfirm,
  evaluateManualWaitlistOffer,
  isActiveOrSentPreEventInviteDraft,
  isPaymentOverdue,
  isPostEventActivity,
  isPostEventMessage,
  partitionBreakfastEvents,
  partitionConsumableQueueRows,
  planCarryForwardDiff,
  removeLocaleFromCarryForward,
  selectAutomaticCarryForwardCandidates,
  selectBulkInviteDraftCandidates,
  selectDeterministicSeatWinnerId,
  shouldDemoteForOverbooking,
  shouldRunCarryForwardSync,
  shouldRunPostSaveCapacityCheck,
} from "@/lib/breakfasts/rules";

describe("CMO Breakfast domain rules (Phase 2 exit checks)", () => {
  it("calculates guest capacity by subtracting attending hosts from room capacity (14 - 2 = 12)", () => {
    const cap = calculateBreakfastCapacity({
      totalCapacity: 14,
      attendingHostCount: 2,
      invitations: [
        { responseStatus: "accepted", attendanceOutcome: "pending", waitlistStatus: "none" },
        { responseStatus: "accepted", attendanceOutcome: "attended", waitlistStatus: "none" },
        { responseStatus: "maybe", attendanceOutcome: "pending", waitlistStatus: "none" },
        { responseStatus: "no_response", attendanceOutcome: "pending", waitlistStatus: "none" },
      ],
    });

    expect(cap.guestCapacity).toBe(12);
    expect(cap.confirmedGuestCount).toBe(2);
    expect(cap.availableGuestPlaces).toBe(10);
    expect(cap.isFull).toBe(false);
  });

  it("prevents overbooking by placing extra acceptances on waitlist and requires manual offer + confirm on cancellation", () => {
    const fullInvitations = Array.from({ length: 12 }, () => ({
      responseStatus: "accepted",
      attendanceOutcome: "pending",
      waitlistStatus: "none",
    }));

    const fullCapacity = calculateBreakfastCapacity({
      totalCapacity: 14,
      attendingHostCount: 2,
      invitations: fullInvitations,
    });
    expect(fullCapacity.availableGuestPlaces).toBe(0);
    expect(fullCapacity.isFull).toBe(true);

    // 13th guest accepting goes to waitlist rather than overbooking
    const thirteenth = evaluateInvitationAcceptance(fullCapacity);
    expect(thirteenth.waitlistStatus).toBe("waitlisted");
    expect(thirteenth.wasWaitlisted).toBe(true);

    // One confirmed guest cancels in advance (preserving their earlier acceptance response)
    const cancelled = evaluateCancellation(fullInvitations[0]!);
    expect(cancelled.responseStatus).toBe("accepted");
    expect(cancelled.attendanceOutcome).toBe("cancelled_in_advance");

    const updatedInvitations = [
      cancelled,
      ...fullInvitations.slice(1),
      thirteenth,
    ];
    const afterCancelCapacity = calculateBreakfastCapacity({
      totalCapacity: 14,
      attendingHostCount: 2,
      invitations: updatedInvitations,
    });

    expect(afterCancelCapacity.availableGuestPlaces).toBe(1);
    expect(afterCancelCapacity.waitlistedCount).toBe(1);
    expect(afterCancelCapacity.hasFreedPlaceForWaitlist).toBe(true);

    // Agent cannot auto-offer or auto-confirm waitlist places
    expect(() =>
      evaluateManualWaitlistOffer(afterCancelCapacity, thirteenth, "agent"),
    ).toThrow(BreakfastRuleError);

    // Founder must manually offer first, then manually confirm replacement
    expect(() =>
      evaluateManualWaitlistConfirm(afterCancelCapacity, thirteenth, "human"),
    ).toThrow(BreakfastRuleError);

    const offered = evaluateManualWaitlistOffer(
      afterCancelCapacity,
      thirteenth,
      "human",
    );
    expect(offered.waitlistStatus).toBe("offered_place");

    const confirmed = evaluateManualWaitlistConfirm(
      afterCancelCapacity,
      { ...thirteenth, ...offered },
      "human",
    );
    expect(confirmed.waitlistStatus).toBe("confirmed_replacement");
  });

  it("auto-carries forward only interested_next_time contacts across selected cities, never plain declined or suppressed, and strips event notes", () => {
    const candidates = selectAutomaticCarryForwardCandidates({
      sourceEventId: "evt_bristol_1",
      sourceLocale: "Bristol",
      existingTargetPersonIdsByLocale: {
        bristol: ["per_already_on_bristol"],
      },
      sourceInvitations: [
        {
          folkPersonLinkId: "per_interested_multi",
          responseStatus: "interested_next_time",
          attendanceOutcome: "pending",
          contactSuppressed: false,
          carryForwardReason: "no travel budget",
          carryForwardLocales: ["Bristol", "London"],
          dietaryNotes: "Vegan",
          specialRequests: "Corner seat",
          earlyDepartureNote: "Must leave at 9:15am",
        },
        {
          folkPersonLinkId: "per_interested_default_city",
          responseStatus: "interested_next_time",
          attendanceOutcome: "pending",
          contactSuppressed: false,
          carryForwardReason: "away on holiday",
          carryForwardLocales: null,
        },
        {
          folkPersonLinkId: "per_already_on_bristol",
          responseStatus: "interested_next_time",
          attendanceOutcome: "pending",
          contactSuppressed: false,
          carryForwardLocales: ["Bristol", "London"],
        },
        {
          folkPersonLinkId: "per_plain_declined",
          responseStatus: "declined",
          attendanceOutcome: "pending",
          contactSuppressed: false,
        },
        {
          folkPersonLinkId: "per_non_responder",
          responseStatus: "no_response",
          attendanceOutcome: "pending",
          contactSuppressed: false,
        },
        {
          folkPersonLinkId: "per_suppressed_interested",
          responseStatus: "interested_next_time",
          attendanceOutcome: "pending",
          contactSuppressed: true,
          carryForwardLocales: ["Bristol", "London"],
        },
        {
          folkPersonLinkId: "per_no_show",
          responseStatus: "accepted",
          attendanceOutcome: "no_show",
          contactSuppressed: false,
        },
        {
          folkPersonLinkId: "per_attended",
          responseStatus: "accepted",
          attendanceOutcome: "attended",
          contactSuppressed: false,
        },
      ],
    });

    // per_interested_multi -> Bristol + London (2)
    // per_interested_default_city -> Bristol (1)
    // per_already_on_bristol -> skipped on Bristol, carried to London (1)
    // per_plain_declined -> 0
    expect(candidates).toHaveLength(4);
    expect(candidates[0]).toEqual({
      folkPersonLinkId: "per_interested_multi",
      targetLocale: "Bristol",
      carryForwardReason: "no travel budget",
      responseStatus: "provisional",
      attendanceOutcome: "pending",
      waitlistStatus: "none",
      chaseStatus: "none",
      carriedForwardFromEventId: "evt_bristol_1",
      dietaryNotes: null,
      specialRequests: null,
      earlyDepartureNote: null,
    });
    expect(candidates[1]?.targetLocale).toBe("London");
    expect(candidates[1]?.carryForwardReason).toBe("no travel budget");
    expect(candidates[2]).toMatchObject({
      folkPersonLinkId: "per_interested_default_city",
      targetLocale: "Bristol",
      carryForwardReason: "away on holiday",
    });
    expect(candidates[3]).toMatchObject({
      folkPersonLinkId: "per_already_on_bristol",
      targetLocale: "London",
    });
  });

  it("derives integer chase counts from chaseStatus strings", () => {
    expect(deriveChaseCount("none")).toBe(0);
    expect(deriveChaseCount("invited")).toBe(0);
    expect(deriveChaseCount("chased_1")).toBe(1);
    expect(deriveChaseCount("chased_2")).toBe(2);
    expect(deriveChaseCount("final_chase")).toBe(3);
  });

  it("plans carry-forward diff when undoing interested_next_time or removing a city", () => {
    const undoPlan = planCarryForwardDiff({
      wasInterested: true,
      isNowInterested: false,
      previousLocales: ["Bristol", "London"],
      nextLocales: ["Bristol", "London"],
      sourceLocale: "Bristol",
    });
    expect(undoPlan.activeTargetLocales).toEqual([]);
    expect(undoPlan.removedNormalizedLocales).toEqual(["bristol", "london"]);

    const narrowedPlan = planCarryForwardDiff({
      wasInterested: true,
      isNowInterested: true,
      previousLocales: ["Bristol", "London"],
      nextLocales: ["Bristol"],
      sourceLocale: "Bristol",
    });
    expect(narrowedPlan.activeTargetLocales).toEqual(["Bristol"]);
    expect(narrowedPlan.removedNormalizedLocales).toEqual(["london"]);
  });

  it("excludes Do Not Contact people from consumable carry-forward queue rows", () => {
    const queue = [
      { id: "q1", folkPersonLinkId: "per_ok" },
      { id: "q2", folkPersonLinkId: "per_dnc" },
    ];
    const partitioned = partitionConsumableQueueRows(queue, new Set(["per_dnc"]));
    expect(partitioned.consumableRows).toEqual([{ id: "q1", folkPersonLinkId: "per_ok" }]);
    expect(partitioned.skippedSuppressedRows).toEqual([{ id: "q2", folkPersonLinkId: "per_dnc" }]);
  });

  it("separates pre-event invites from post-event follow-up messages and activities", () => {
    const eventDate = "2026-06-10T08:30:00.000Z";

    expect(
      isPostEventMessage(
        {
          subject: "Invitation: London CMO Breakfast",
          createdAt: "2026-06-11T09:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(false);
    expect(
      isPostEventMessage(
        {
          subject: "Seat opened: London CMO Breakfast",
          createdAt: "2026-06-11T09:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(false);
    expect(
      isPostEventMessage(
        {
          subject: "Great to see you at our London CMO Breakfast",
          createdAt: "2026-06-09T09:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(true);
    expect(
      isPostEventMessage(
        {
          subject: "Post-event note",
          createdAt: "2026-06-09T09:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(true);
    expect(
      isPostEventMessage(
        {
          subject: "Checking in ahead of breakfast",
          createdAt: "2026-06-05T09:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(false);
    expect(
      isPostEventMessage(
        {
          subject: "Following up after Tuesday",
          createdAt: "2026-06-10T11:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(true);

    expect(
      isPostEventActivity(
        {
          subject: "Invitation: London CMO Breakfast",
          occurredAt: "2026-06-11T09:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(false);
    expect(
      isPostEventActivity(
        {
          subject: "Post-event thank-you & referral email sent",
          occurredAt: "2026-06-09T09:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(true);
    expect(
      isPostEventActivity(
        {
          subject: "Follow-up email",
          occurredAt: "2026-06-05T09:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(false);
    expect(
      isPostEventActivity(
        {
          subject: "Follow-up email",
          occurredAt: "2026-06-10T12:00:00.000Z",
        },
        eventDate,
      ),
    ).toBe(true);
  });

  it("partitions upcoming breakfast events ascending and past events descending", () => {
    const now = new Date("2026-06-15T12:00:00.000Z");
    const { upcoming, past } = partitionBreakfastEvents(
      [
        { id: "far_future", eventDate: "2026-09-10T08:30:00.000Z", status: "planning" },
        { id: "completed_future", eventDate: "2026-07-10T08:30:00.000Z", status: "completed" },
        { id: "cancelled_future", eventDate: "2026-08-10T08:30:00.000Z", status: "cancelled" },
        { id: "soonest", eventDate: "2026-06-20T08:30:00.000Z", status: "inviting" },
        { id: "recent_past", eventDate: "2026-06-10T08:30:00.000Z", status: "inviting" },
        { id: "older_past", eventDate: "2026-05-01T08:30:00.000Z", status: "completed" },
      ],
      now,
    );

    expect(upcoming.map((e) => e.id)).toEqual(["soonest", "far_future"]);
    expect(past.map((e) => e.id)).toEqual([
      "cancelled_future",
      "completed_future",
      "recent_past",
      "older_past",
    ]);
  });

  it("builds invite drafts with date/time and venue when present and omits Best sign-off", () => {
    const withVenue = buildInviteDraftMessage({
      firstName: "Sarah",
      locale: "London",
      eventTitle: "London CMO Breakfast — June",
      eventDate: "2026-06-18T07:30:00.000Z",
      venueName: "The Ned",
      isWaitlistOffer: false,
    });
    expect(withVenue.subject).toBe("Invitation: London CMO Breakfast — June");
    expect(withVenue.body).toContain("Hi Sarah,");
    expect(withVenue.body).toContain("18 June");
    expect(withVenue.body).toContain("at The Ned");
    expect(withVenue.body).not.toContain("Best,");

    const waitlistWithoutVenue = buildInviteDraftMessage({
      firstName: "Alex",
      locale: "Bristol",
      eventTitle: "Bristol CMO Breakfast",
      eventDate: "2026-07-02T07:30:00.000Z",
      venueName: null,
      isWaitlistOffer: true,
    });
    expect(waitlistWithoutVenue.subject).toBe("Seat opened: Bristol CMO Breakfast");
    expect(waitlistWithoutVenue.body).toContain("2 July");
    expect(waitlistWithoutVenue.body).toContain("08:30.");
    expect(waitlistWithoutVenue.body).not.toContain("Best,");
  });

  it("derives invitee status and chase updates only for pre-event invites", () => {
    const eventDate = "2026-06-18T07:30:00.000Z";

    expect(
      deriveInvitationPatchForSentMessage({
        messageSubject: "Invitation: London CMO Breakfast — June",
        messageCreatedAt: "2026-06-01T09:00:00.000Z",
        eventDate,
        currentResponseStatus: "provisional",
        currentChaseStatus: "none",
      }),
    ).toEqual({
      responseStatus: "no_response",
      chaseStatus: "invited",
    });

    expect(
      deriveInvitationPatchForSentMessage({
        messageSubject: "Seat opened: London CMO Breakfast — June",
        messageCreatedAt: "2026-06-01T09:00:00.000Z",
        eventDate,
        currentResponseStatus: "provisional",
        currentChaseStatus: "chased_1",
      }),
    ).toEqual({
      responseStatus: "no_response",
      chaseStatus: "chased_1",
    });

    expect(
      deriveInvitationPatchForSentMessage({
        messageSubject: "Invitation: London CMO Breakfast — June",
        messageCreatedAt: "2026-06-01T09:00:00.000Z",
        eventDate,
        currentResponseStatus: "accepted",
        currentChaseStatus: "invited",
      }),
    ).toBeNull();

    expect(
      deriveInvitationPatchForSentMessage({
        messageSubject: "Great to see you at our London CMO Breakfast",
        messageCreatedAt: "2026-06-19T09:00:00.000Z",
        eventDate,
        currentResponseStatus: "provisional",
        currentChaseStatus: "none",
      }),
    ).toBeNull();
  });

  it("flags overbooked acceptances so the second concurrent acceptance demotes to waitlist", () => {
    const capAfterFirst = calculateBreakfastCapacity({
      totalCapacity: 4,
      attendingHostCount: 2,
      invitations: [
        { responseStatus: "accepted", attendanceOutcome: "pending", waitlistStatus: "none" },
        { responseStatus: "accepted", attendanceOutcome: "pending", waitlistStatus: "none" },
      ],
    });
    expect(shouldDemoteForOverbooking(capAfterFirst, true)).toBe(false);

    const capAfterRace = calculateBreakfastCapacity({
      totalCapacity: 4,
      attendingHostCount: 2,
      invitations: [
        { responseStatus: "accepted", attendanceOutcome: "pending", waitlistStatus: "none" },
        { responseStatus: "accepted", attendanceOutcome: "pending", waitlistStatus: "none" },
        { responseStatus: "accepted", attendanceOutcome: "pending", waitlistStatus: "none" },
      ],
    });
    expect(capAfterRace.confirmedGuestCount).toBe(3);
    expect(capAfterRace.guestCapacity).toBe(2);
    expect(shouldDemoteForOverbooking(capAfterRace, true)).toBe(true);
    expect(shouldDemoteForOverbooking(capAfterRace, false)).toBe(false);
  });

  it("runs carry-forward sync only when status, cities, reason, or suppression changed and computes added cities", () => {
    expect(
      shouldRunCarryForwardSync({
        previousResponseStatus: "interested_next_time",
        nextResponseStatus: "interested_next_time",
        previousLocales: ["Bristol"],
        nextLocales: ["Bristol"],
        previousReason: "Away",
        nextReason: "Away",
        previousSuppressed: false,
        nextSuppressed: false,
      }),
    ).toBe(false);

    expect(
      shouldRunCarryForwardSync({
        previousResponseStatus: "interested_next_time",
        nextResponseStatus: "interested_next_time",
        previousLocales: ["Bristol"],
        nextLocales: ["Bristol", "London"],
        previousReason: "Away",
        nextReason: "Away",
        previousSuppressed: false,
        nextSuppressed: false,
      }),
    ).toBe(true);

    expect(
      shouldRunCarryForwardSync({
        previousResponseStatus: "no_response",
        nextResponseStatus: "declined",
        previousLocales: null,
        nextLocales: null,
        previousReason: null,
        nextReason: null,
        previousSuppressed: false,
        nextSuppressed: false,
      }),
    ).toBe(false);

    const addedOnly = planCarryForwardDiff({
      wasInterested: true,
      isNowInterested: true,
      previousLocales: ["Bristol"],
      nextLocales: ["Bristol", "London"],
      sourceLocale: "Bristol",
    });
    expect(addedOnly.addedTargetLocales).toEqual(["London"]);
    expect(addedOnly.removedNormalizedLocales).toEqual([]);
  });

  it("removes a city from carryForwardLocales cleanly when deleting a queue row", () => {
    const partial = removeLocaleFromCarryForward(["Bristol", "London"], "London");
    expect(partial).toEqual({ nextLocales: ["Bristol"], isEmpty: false });

    const last = removeLocaleFromCarryForward(["Bristol"], "bristol");
    expect(last).toEqual({ nextLocales: [], isEmpty: true });
  });

  it("computes invitee lastActivityAt consistently and filters bulk drafts & overdue payments", () => {
    expect(
      computeInviteeLastActivityAt({
        outreachOccurredAt: ["2026-05-01T10:00:00.000Z", null],
        historyCreatedAt: [new Date("2026-05-12T08:00:00.000Z")],
      }),
    ).toBe("2026-05-12T08:00:00.000Z");

    const candidates = selectBulkInviteDraftCandidates([
      {
        id: "ok",
        responseStatus: "provisional",
        person: { email: "ok@acme.com", contactSuppressed: false },
        inviteDraft: null,
      },
      {
        id: "dnc",
        responseStatus: "provisional",
        person: { email: "dnc@acme.com", contactSuppressed: true },
        inviteDraft: null,
      },
      {
        id: "no_email",
        responseStatus: "provisional",
        person: { email: null, contactSuppressed: false },
        inviteDraft: null,
      },
      {
        id: "already_drafted",
        responseStatus: "provisional",
        person: { email: "drafted@acme.com", contactSuppressed: false },
        inviteDraft: { status: "awaiting_approval" },
      },
      {
        id: "accepted",
        responseStatus: "accepted",
        person: { email: "acc@acme.com", contactSuppressed: false },
        inviteDraft: null,
      },
    ]);
    expect(candidates.map((c) => c.id)).toEqual(["ok"]);

    const now = new Date("2026-12-10T10:00:00.000Z");
    expect(isPaymentOverdue("2026-12-09T00:00:00.000Z", false, now)).toBe(true);
    expect(isPaymentOverdue("2026-12-09T00:00:00.000Z", true, now)).toBe(false);
    expect(isPaymentOverdue("2026-12-10T00:00:00.000Z", false, now)).toBe(false);
    expect(isPaymentOverdue("2026-12-15T00:00:00.000Z", false, now)).toBe(false);
    expect(isPaymentOverdue(null, false, now)).toBe(false);

    expect(
      shouldRunPostSaveCapacityCheck({
        wasConfirmedSeat: true,
        isNowConfirmedSeat: true,
      }),
    ).toBe(false);
    expect(
      shouldRunPostSaveCapacityCheck({
        wasConfirmedSeat: false,
        isNowConfirmedSeat: true,
      }),
    ).toBe(true);
    expect(
      selectDeterministicSeatWinnerId([{ id: "inv-b" }, { id: "inv-a" }]),
    ).toBe("inv-a");
    expect(
      isActiveOrSentPreEventInviteDraft(
        {
          status: "sent",
          subject: "Invitation: Bristol Breakfast",
          createdAt: "2026-12-20T09:00:00.000Z",
        },
        "2026-12-15T08:30:00.000Z",
      ),
    ).toBe(true);
    expect(
      isActiveOrSentPreEventInviteDraft(
        {
          status: "failed",
          subject: "Invitation: Bristol Breakfast",
          createdAt: "2026-12-01T09:00:00.000Z",
        },
        "2026-12-15T08:30:00.000Z",
      ),
    ).toBe(false);
  });

  it("schedules 3 weekly non-reply chases (1st, 2nd, final) 7 days apart and stops after final_chase", () => {
    const now = new Date("2026-12-16T10:00:00.000Z"); // Wednesday
    const eventDate = "2027-02-25T08:30:00.000Z";

    // Sent 7 days ago -> 1st chase due today (due_this_week)
    const firstDue = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "invited",
        invitedAt: "2026-12-09T10:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      now,
    );
    expect(firstDue.eligible).toBe(true);
    expect(firstDue.nextChaseStatus).toBe("chased_1");
    expect(firstDue.nextChaseLabel).toBe("1st chase");
    expect(firstDue.chaseNumber).toBe(1);
    expect(firstDue.dueBucket).toBe("due_this_week");
    expect(firstDue.isDueThisWeek).toBe(true);

    // Sent 2 days ago -> 1st chase upcoming (+7d = Dec 23)
    const tooEarly = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "invited",
        invitedAt: "2026-12-14T10:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      now,
    );
    expect(tooEarly.dueBucket).toBe("upcoming");
    expect(tooEarly.isDueThisWeek).toBe(false);

    // 1st chase sent 8 days ago -> 2nd chase overdue
    const secondOverdue = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "chased_1",
        invitedAt: "2026-12-01T10:00:00.000Z",
        lastChasedAt: "2026-12-08T10:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      now,
    );
    expect(secondOverdue.nextChaseStatus).toBe("chased_2");
    expect(secondOverdue.nextChaseLabel).toBe("2nd chase");
    expect(secondOverdue.chaseNumber).toBe(2);
    expect(secondOverdue.dueBucket).toBe("overdue");

    // 2nd chase sent 7 days ago -> Final chase due this week
    const finalDue = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "chased_2",
        invitedAt: "2026-12-02T10:00:00.000Z",
        lastChasedAt: "2026-12-09T10:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      now,
    );
    expect(finalDue.nextChaseStatus).toBe("final_chase");
    expect(finalDue.nextChaseLabel).toBe("Final chase");
    expect(finalDue.chaseNumber).toBe(3);
    expect(finalDue.dueBucket).toBe("due_this_week");

    // Final chase already sent -> sequence complete
    const complete = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "final_chase",
        invitedAt: "2026-11-20T10:00:00.000Z",
        lastChasedAt: "2026-12-15T10:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      now,
    );
    expect(complete.eligible).toBe(false);
    expect(complete.chaseComplete).toBe(true);
    expect(complete.nextChaseStatus).toBeNull();
    expect(complete.dueBucket).toBe("complete");

    // Accepted / provisional / DNC are not eligible for chasing
    expect(
      evaluateBreakfastChaseSchedule(
        {
          responseStatus: "accepted",
          chaseStatus: "invited",
          invitedAt: "2026-12-01T10:00:00.000Z",
          eventDate,
        },
        now,
      ).eligible,
    ).toBe(false);

    expect(
      evaluateBreakfastChaseSchedule(
        {
          responseStatus: "no_response",
          chaseStatus: "invited",
          invitedAt: "2026-12-01T10:00:00.000Z",
          eventDate,
          contactSuppressed: true,
        },
        now,
      ).eligible,
    ).toBe(false);
  });

  it("blocks chases after an email bounce and recalculates from LinkedIn invite date once resent (Mark Singleton scenario)", () => {
    const eventDate = "2027-02-27T08:30:00.000Z";
    const now = new Date("2026-12-18T10:00:00.000Z");

    // Email attempt on 11 Dec bounced -> must NOT generate a chase on 18 Dec; recommends LinkedIn
    const bouncedOnly = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "invited",
        inviteChannel: "email",
        emailBounced: true,
        invitedAt: "2026-12-11T09:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      now,
    );
    expect(bouncedOnly.eligible).toBe(false);
    expect(bouncedOnly.blockedReason).toBe("email_bounced");
    expect(bouncedOnly.recommendedChannel).toBe("linkedin");
    expect(bouncedOnly.isDueThisWeek).toBe(false);

    // Resent via LinkedIn on 16 Dec -> 1st chase recalculates to 23 Dec (upcoming) via LinkedIn
    const resentLinkedIn = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "invited",
        inviteChannel: "linkedin",
        emailBounced: true,
        invitedAt: "2026-12-16T09:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      now,
    );
    expect(resentLinkedIn.eligible).toBe(true);
    expect(resentLinkedIn.blockedReason).toBeNull();
    expect(resentLinkedIn.nextChaseStatus).toBe("chased_1");
    expect(resentLinkedIn.nextChaseDueAt).toBe("2026-12-23T09:00:00.000Z");
    expect(resentLinkedIn.recommendedChannel).toBe("linkedin");
    expect(resentLinkedIn.dueBucket).toBe("upcoming");
  });

  it("rolls weekend, Christmas shutdown, and bank holiday chases to the next UK working day", () => {
    const eventDate = "2027-02-03T08:30:00.000Z";
    const dec22 = new Date("2026-12-22T10:00:00.000Z");

    // 7 days after Sat 12 Dec 2026 = Sat 19 Dec -> Mon 21 Dec 2026
    const weekendChase = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "invited",
        inviteChannel: "email",
        invitedAt: "2026-12-12T09:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      dec22,
    );
    expect(weekendChase.nextChaseDueAt).toBe("2026-12-21T09:00:00.000Z");

    // 7 days after Thu 17 Dec 2026 = Thu 24 Dec (Christmas shutdown) -> Mon 4 Jan 2027
    const dec24Chase = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "invited",
        inviteChannel: "email",
        invitedAt: "2026-12-17T09:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      dec22,
    );
    expect(dec24Chase.nextChaseDueAt).toBe("2027-01-04T09:00:00.000Z");
    expect(dec24Chase.isDueThisWeek).toBe(false);
    expect(dec24Chase.dueBucket).toBe("upcoming");

    // 7 days after Fri 18 Dec 2026 = Fri 25 Dec (Christmas Day) -> Mon 4 Jan 2027
    const dec25Chase = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "invited",
        inviteChannel: "email",
        invitedAt: "2026-12-18T09:00:00.000Z",
        eventDate,
        eventStatus: "inviting",
      },
      dec22,
    );
    expect(dec25Chase.nextChaseDueAt).toBe("2027-01-04T09:00:00.000Z");
    expect(dec25Chase.isDueThisWeek).toBe(false);
    expect(dec25Chase.dueBucket).toBe("upcoming");

    // 7 days after Fri 19 Mar 2027 = Fri 26 Mar (Good Friday) -> skips weekend + Easter Monday -> Tue 30 Mar 2027
    const easterChase = evaluateBreakfastChaseSchedule(
      {
        responseStatus: "no_response",
        chaseStatus: "invited",
        inviteChannel: "email",
        invitedAt: "2027-03-19T09:00:00.000Z",
        eventDate: "2027-05-01T08:30:00.000Z",
        eventStatus: "inviting",
      },
      new Date("2027-03-22T10:00:00.000Z"),
    );
    expect(easterChase.nextChaseDueAt).toBe("2027-03-30T09:00:00.000Z");
  });
});
