import { describe, expect, it } from "vitest";
import {
  formatCoverageStatusLabel,
  formatInvitationHistoryLine,
  formatRoleCategoryLabel,
  matchesContactSearch,
} from "@/lib/contacts/format";

describe("Contacts search & history formatting", () => {
  const sampleContact = {
    fullName: "Gabby Tomlinson",
    email: "gtomlinson@tortilla.co.uk",
    jobTitle: "Marketing Director",
    companyName: "Tortilla",
    breakfastTitles: ["London CMO Breakfast Dec 2026"],
    breakfastLocales: ["London", "Bristol"],
    notesSnippets: ["Strong · London TB postcard", "Vegetarian"],
  };

  it("matches empty query and multi-token cross-field queries", () => {
    expect(matchesContactSearch(sampleContact, "")).toBe(true);
    expect(matchesContactSearch(sampleContact, "   ")).toBe(true);
    expect(matchesContactSearch(sampleContact, "gabby")).toBe(true);
    expect(matchesContactSearch(sampleContact, "gabby tortilla")).toBe(true);
    expect(matchesContactSearch(sampleContact, "director bristol")).toBe(true);
    expect(matchesContactSearch(sampleContact, "postcard")).toBe(true);
    expect(matchesContactSearch(sampleContact, "vegetarian")).toBe(true);
    expect(matchesContactSearch(sampleContact, "gtomlinson@tortilla.co.uk")).toBe(
      true,
    );
    expect(matchesContactSearch(sampleContact, "gabby manchester")).toBe(false);
  });

  it("formats status, attendance, waitlist transitions and notes into plain English", () => {
    expect(
      formatInvitationHistoryLine({
        previousResponseStatus: "provisional",
        newResponseStatus: "no_response",
        previousAttendanceOutcome: null,
        newAttendanceOutcome: "pending",
        previousWaitlistStatus: null,
        newWaitlistStatus: "none",
        note: null,
      }),
    ).toBe("Invite: Not invited yet → Invited (no reply)");

    expect(
      formatInvitationHistoryLine({
        previousResponseStatus: "no_response",
        newResponseStatus: "interested_next_time",
        previousAttendanceOutcome: "pending",
        newAttendanceOutcome: "pending",
        previousWaitlistStatus: "none",
        newWaitlistStatus: "none",
        note: "Out of budget until Q1",
      }),
    ).toBe(
      "Invite: Invited (no reply) → Interested – next time · Out of budget until Q1",
    );

    expect(
      formatInvitationHistoryLine({
        previousResponseStatus: "accepted",
        newResponseStatus: "accepted",
        previousAttendanceOutcome: "pending",
        newAttendanceOutcome: "attended",
        previousWaitlistStatus: "waitlisted",
        newWaitlistStatus: "confirmed_replacement",
        note: null,
      }),
    ).toBe(
      "Attendance: Upcoming → Attended · Waitlist: Waitlisted → Confirmed replacement",
    );

    expect(
      formatInvitationHistoryLine({
        previousResponseStatus: null,
        newResponseStatus: null,
        previousAttendanceOutcome: null,
        newAttendanceOutcome: null,
        previousWaitlistStatus: null,
        newWaitlistStatus: null,
        note: null,
      }),
    ).toBe("Updated invitation");
  });

  it("formats Gold List role categories/coverage labels and matches Gold List tags & notes", () => {
    expect(formatRoleCategoryLabel("cmo")).toBe("CMO");
    expect(formatRoleCategoryLabel("vp_marketing")).toBe("VP Marketing");
    expect(formatCoverageStatusLabel("mapped")).toBe("Mapped");
    expect(formatCoverageStatusLabel("gap")).toBe("Gap");

    expect(
      matchesContactSearch(
        {
          fullName: "Sarah Patel",
          email: "sarah@retailco.uk",
          jobTitle: "Chief Marketing Officer",
          companyName: "RetailCo",
          notesSnippets: ["Met at agency roundtable; prefers Q2 outreach"],
          tags: ["gold list", "CMO", "Mapped"],
        },
        "gold list cmo q2",
      ),
    ).toBe(true);
  });
});
