import { describe, expect, it } from "vitest";
import { parseWarmListCsv } from "@/lib/warm-list/import-parser";
import {
  classifyWarmFollowUp,
  computePushDate,
  matchesWarmOwner,
} from "@/lib/warm-list/rules";

const FOUNDERS = [
  { id: "user_tim", name: "Tim", email: "tim@committedcitizens.co.uk" },
  { id: "user_ben", name: "Ben", email: "ben@committedcitizens.co.uk" },
];

describe("Warm List rules & CSV parser", () => {
  const fixedNow = new Date("2026-12-15T12:00:00.000Z"); // Tuesday

  it("parses Tim and Ben's OUTREACH LISTS - Warm List.csv rows cleanly", () => {
    const sampleCsv = [
      "Name,Company / role,Owner,Lead / Partner,Temperature,,,",
      "Pete Markey ,Nottingham Uni,Ben / Tim,Lead,Warm,emailed sept,,call fri 8th jan",
      'Adrienne Sharkey-Perves,"GM, Arlo Europe",Tim,Lead,Cold,Keep intouch,Follow-up in DEC,',
      "James Herring,Famous Campaigns,Tim,Partner,Warm,Keep intouch,Follow-up in NOV - newsletter,",
      "Carleen Hughes,Foods Connected,Tim,Lead,Cold ,PARK,,",
      "Chris Doe,Pilgrims,Tim,Lead,Hot,Keep intouch,meeting 24th Nov,invite to breakfast",
    ].join("\n");

    const parsed = parseWarmListCsv(sampleCsv, FOUNDERS, fixedNow);
    expect(parsed.summary.total).toBe(5);
    expect(parsed.summary.active).toBe(4);
    expect(parsed.summary.parked).toBe(1);
    expect(parsed.summary.sharedOwner).toBe(1);

    const [pete, adrienne, james, carleen, chris] = parsed.rows;

    // Shared owner & explicit Jan date rolled to Jan 2027
    expect(pete.fullName).toBe("Pete Markey");
    expect(pete.sharedWithBothFounders).toBe(true);
    expect(pete.ownerUserId).toBeNull();
    expect(pete.nextFollowUpDate).toBe("2027-01-08T09:00:00.000Z");
    expect(pete.nextAction).toBe("call fri 8th jan");
    expect(pete.lastTouchpointSummary).toBe("emailed sept");

    // Quoted comma preserved, Keep intouch not duplicated as touchpoint, Dec 2026 date
    expect(adrienne.companyOrRole).toBe("GM, Arlo Europe");
    expect(adrienne.ownerUserId).toBe("user_tim");
    expect(adrienne.temperature).toBe("cold");
    expect(adrienne.lastTouchpointSummary).toBeNull();
    expect(adrienne.nextFollowUpDate?.startsWith("2026-12-")).toBe(true);

    // Nov 2026 overdue + newsletter suffix extracted as nextAction
    expect(james.relationshipType).toBe("partner");
    expect(james.nextFollowUpDate).toBe("2026-11-02T09:00:00.000Z");
    expect(james.nextAction).toBe("newsletter");

    // Trailing space on "Cold " + PARK status
    expect(carleen.temperature).toBe("cold");
    expect(carleen.status).toBe("parked");

    // Hot lead + explicit Nov 24th date + breakfast nextAction
    expect(chris.temperature).toBe("hot");
    expect(chris.nextFollowUpDate).toBe("2026-11-24T09:00:00.000Z");
    expect(chris.nextAction).toContain("meeting 24th Nov");
    expect(chris.nextAction).toContain("invite to breakfast");
  });

  it("classifies overdue, due_this_week, upcoming, no_date, and inactive items accurately", () => {
    expect(
      classifyWarmFollowUp(
        { status: "active", nextFollowUpDate: "2026-12-14T09:00:00.000Z" },
        fixedNow,
      ),
    ).toBe("overdue");

    expect(
      classifyWarmFollowUp(
        { status: "waiting", nextFollowUpDate: "2026-12-18T09:00:00.000Z" }, // Friday of same week
        fixedNow,
      ),
    ).toBe("due_this_week");

    expect(
      classifyWarmFollowUp(
        { status: "active", nextFollowUpDate: "2026-12-21T09:00:00.000Z" }, // Next Monday
        fixedNow,
      ),
    ).toBe("upcoming");

    expect(
      classifyWarmFollowUp(
        { status: "active", nextFollowUpDate: null },
        fixedNow,
      ),
    ).toBe("no_date");

    expect(
      classifyWarmFollowUp(
        { status: "parked", nextFollowUpDate: "2026-11-01T09:00:00.000Z" },
        fixedNow,
      ),
    ).toBe("inactive");
  });

  it("computes next_week, two_weeks, and next_month push dates deterministically", () => {
    expect(computePushDate("next_week", fixedNow).toISOString()).toBe(
      "2026-12-21T09:00:00.000Z",
    );
    expect(computePushDate("two_weeks", fixedNow).toISOString()).toBe(
      "2026-12-28T09:00:00.000Z",
    );
    // Jan 1 2027 is Friday -> stays Jan 1
    expect(computePushDate("next_month", fixedNow).toISOString()).toBe(
      "2027-01-01T09:00:00.000Z",
    );
  });

  it("includes sharedWithBothFounders items under either founder filter", () => {
    const shared = { ownerUserId: null, sharedWithBothFounders: true };
    const timOnly = { ownerUserId: "user_tim", sharedWithBothFounders: false };

    expect(matchesWarmOwner(shared, "user_tim")).toBe(true);
    expect(matchesWarmOwner(shared, "user_ben")).toBe(true);
    expect(matchesWarmOwner(timOnly, "user_tim")).toBe(true);
    expect(matchesWarmOwner(timOnly, "user_ben")).toBe(false);
    expect(matchesWarmOwner(timOnly, "all")).toBe(true);
  });
});
