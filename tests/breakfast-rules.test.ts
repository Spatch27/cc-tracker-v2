import { describe, expect, it } from "vitest";
import {
  BreakfastRuleError,
  calculateBreakfastCapacity,
  deriveChaseCount,
  evaluateCancellation,
  evaluateInvitationAcceptance,
  evaluateManualWaitlistConfirm,
  evaluateManualWaitlistOffer,
  partitionConsumableQueueRows,
  planCarryForwardDiff,
  selectAutomaticCarryForwardCandidates,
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
});
