import { describe, expect, it } from "vitest";
import {
  deriveImportedInviteStatus,
  matchBreakfastRowToFolk,
  parseBreakfast2Grid,
} from "@/lib/breakfasts/import-parser";
import type { FolkPerson } from "@/lib/folk/types";

function makeFolkPerson(
  overrides: Partial<FolkPerson> & { id: string; fullName: string },
): FolkPerson {
  return {
    firstName: null,
    lastName: null,
    emails: [],
    phones: [],
    jobTitle: null,
    urls: [],
    companies: [],
    groups: [],
    ...overrides,
  };
}

describe("Breakfast2 spreadsheet parser (synthetic fixtures)", () => {
  it("parses side-by-side Bristol/London/Exeter main lists and excludes HOLD, LEAVE, ATTENDED IN NOV", () => {
    const grid: unknown[][] = [
      [
        "Bristol 14 max",
        "Wednesday 3rd Feb",
        "",
        "",
        "",
        "",
        "",
        "London - 14 MAX",
        "Thursday 4th Feb",
        "",
        "",
        "",
        "",
        "Exeter 10 MAX",
        "Friday 5th Feb",
        "",
        "",
        "",
      ],
      [
        "Name",
        "Role",
        "Role",
        "Invited?",
        "Accepted?",
        "Notes",
        "",
        "Name",
        "Role",
        "Invited?",
        "Accepted?",
        "Notes",
        "",
        "Name",
        "Role",
        "Invited?",
        "Accepted?",
        "Notes",
      ],
      [
        "Alice Mercer",
        "Acme Foods",
        "CMO",
        "YES",
        "",
        "postcard sent",
        "",
        "Bob Turner",
        "Northwind",
        "YES",
        "YES",
        "warm intro",
        "",
        "clara west",
        "HarbourTech CMO",
        "YES",
        "NO",
        "",
      ],
      ["", "", "", "", "", "", "", "HOLD", "", "", "", "", "", "HOLD", "", "", "", ""],
      [
        "Ben",
        "CC",
        "",
        "",
        "",
        "",
        "",
        "Ignored Hold Person",
        "HoldCo",
        "",
        "",
        "",
        "",
        "Ignored Exeter Hold",
        "ExHoldCo",
        "",
        "",
        "",
      ],
      [
        "Tim Burley",
        "",
        "",
        "YES",
        "YES",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ],
      [
        "HOLD",
        "",
        "",
        "",
        "",
        "",
        "",
        "ATTENDED IN NOV",
        "",
        "",
        "",
        "",
        "",
        "ATTENDED IN NOV",
        "",
        "",
        "",
        "",
      ],
      [
        "Ignored Bristol Hold",
        "OldCo",
        "CMO",
        "",
        "",
        "",
        "",
        "Ignored London Attended",
        "OldLon",
        "",
        "",
        "",
        "",
        "Ignored Exeter Attended",
        "OldEx",
        "",
        "",
        "",
      ],
      [
        "LEAVE",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ],
      [
        "Ignored Leave Contact",
        "LeaveCo",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ],
    ];

    const parsed = parseBreakfast2Grid(grid);
    expect(parsed.blocks).toHaveLength(3);

    const [bristol, london, exeter] = parsed.blocks;
    expect(bristol.locale).toBe("Bristol");
    expect(bristol.rows).toEqual([
      {
        rowNumber: 3,
        rawName: "Alice Mercer",
        companyHint: "Acme Foods",
        roleHint: "CMO",
        invitedRaw: "YES",
        acceptedRaw: null,
        suggestedResponseStatus: "no_response",
        suggestedChaseStatus: "invited",
        notes: "postcard sent",
      },
    ]);
    expect(bristol.stoppedAtMarker).toBe("HOLD");

    expect(london.locale).toBe("London");
    expect(london.rows).toEqual([
      {
        rowNumber: 3,
        rawName: "Bob Turner",
        companyHint: "Northwind",
        roleHint: null,
        invitedRaw: "YES",
        acceptedRaw: "YES",
        suggestedResponseStatus: "accepted",
        suggestedChaseStatus: "invited",
        notes: "warm intro",
      },
    ]);

    expect(exeter.locale).toBe("Exeter");
    expect(exeter.rows).toEqual([
      {
        rowNumber: 3,
        rawName: "clara west",
        companyHint: "HarbourTech CMO",
        roleHint: null,
        invitedRaw: "YES",
        acceptedRaw: "NO",
        suggestedResponseStatus: "declined",
        suggestedChaseStatus: "invited",
        notes: null,
      },
    ]);
  });

  it("maps Invited? / Accepted? combinations accurately via deriveImportedInviteStatus", () => {
    expect(deriveImportedInviteStatus({ invitedRaw: "", acceptedRaw: "" })).toEqual({
      responseStatus: "provisional",
      chaseStatus: "none",
    });
    expect(deriveImportedInviteStatus({ invitedRaw: "YES", acceptedRaw: "" })).toEqual({
      responseStatus: "no_response",
      chaseStatus: "invited",
    });
    expect(deriveImportedInviteStatus({ invitedRaw: "YES", acceptedRaw: "YES" })).toEqual({
      responseStatus: "accepted",
      chaseStatus: "invited",
    });
    expect(deriveImportedInviteStatus({ invitedRaw: "YES", acceptedRaw: "NO" })).toEqual({
      responseStatus: "declined",
      chaseStatus: "invited",
    });
    expect(deriveImportedInviteStatus({ invitedRaw: "YES", acceptedRaw: "Maybe" })).toEqual({
      responseStatus: "maybe",
      chaseStatus: "invited",
    });
    expect(deriveImportedInviteStatus({ invitedRaw: "YES", acceptedRaw: "Next time" })).toEqual({
      responseStatus: "interested_next_time",
      chaseStatus: "invited",
    });
  });

  it("auto-detects flat CSV exports (with suggested_list, name, folk_person_id, tier, based, photo_note) and groups by city", () => {
    const grid: unknown[][] = [
      [
        "suggested_list",
        "tier",
        "name",
        "company",
        "title",
        "based",
        "folk_person_id",
        "folk_owner",
        "photo_file",
        "photo_note",
      ],
      [
        "London",
        "Good",
        "Adam Park",
        "Aldermore Bank",
        "Group Chief Marketing Officer",
        "Reading (company)",
        "per_3b596230-323b-4a73-89a8-25a96f508f98",
        "Tim Burley",
        "IMG_6926.jpeg",
        "",
      ],
      [
        "London",
        "Tim: invite to London",
        "Alex Robertson",
        "McArthurGlen",
        "CMO",
        "London office",
        "",
        "",
        "IMG_6920.jpeg",
        "envelope: Wigmore Street W1U 1QS",
      ],
      [
        "Bristol",
        "Stretch",
        "Janine Stones",
        "Paragon Banking Group",
        "Marketing Director",
        "Solihull (company)",
        "per_cb2beed5-c9c1-4ba6-82fc-f4dc0bd85c05",
        "Tim Burley",
        "IMG_6929.jpeg",
        "",
      ],
    ];

    const parsed = parseBreakfast2Grid(grid);
    expect(parsed.blocks).toHaveLength(2);
    expect(parsed.blocks[0].locale).toBe("London");
    expect(parsed.blocks[0].rows).toEqual([
      {
        rowNumber: 2,
        rawName: "Adam Park",
        companyHint: "Aldermore Bank",
        roleHint: "Group Chief Marketing Officer",
        folkPersonIdHint: "per_3b596230-323b-4a73-89a8-25a96f508f98",
        invitedRaw: null,
        acceptedRaw: null,
        suggestedResponseStatus: "provisional",
        suggestedChaseStatus: "none",
        notes: "Good · Reading (company)",
      },
      {
        rowNumber: 3,
        rawName: "Alex Robertson",
        companyHint: "McArthurGlen",
        roleHint: "CMO",
        invitedRaw: null,
        acceptedRaw: null,
        suggestedResponseStatus: "provisional",
        suggestedChaseStatus: "none",
        notes:
          "Tim: invite to London · London office · envelope: Wigmore Street W1U 1QS",
      },
    ]);
    expect(parsed.blocks[1].locale).toBe("Bristol");
    expect(parsed.blocks[1].rows[0]).toMatchObject({
      rowNumber: 4,
      rawName: "Janine Stones",
      folkPersonIdHint: "per_cb2beed5-c9c1-4ba6-82fc-f4dc0bd85c05",
      notes: "Stretch · Solihull (company)",
    });
  });
});

describe("Breakfast2 Folk matcher (synthetic fixtures)", () => {
  const people: FolkPerson[] = [
    makeFolkPerson({
      id: "per_1",
      fullName: "Catherine Summers",
      emails: ["cat@valley.test"],
      companies: [{ id: "cmp_1", name: "Valley Dairy" }],
    }),
    makeFolkPerson({
      id: "per_2",
      fullName: "Hannah Winters",
      emails: ["han@appliance.test"],
      companies: [{ id: "cmp_2", name: "Appliance Labs" }],
    }),
    makeFolkPerson({
      id: "per_3",
      fullName: "Fred Barker",
      emails: ["fred@maritime.test"],
      companies: [{ id: "cmp_3", name: "Maritime Registry" }],
    }),
    makeFolkPerson({
      id: "per_4",
      fullName: "Arthur Barnill",
      emails: ["arthur@widget.test"],
      companies: [{ id: "cmp_4", name: "Widget Co" }],
    }),
    makeFolkPerson({
      id: "per_5",
      fullName: "Jordan Lee",
      emails: ["jordan@alpha.test"],
      companies: [{ id: "cmp_5", name: "Alpha Retail" }],
    }),
    makeFolkPerson({
      id: "per_6",
      fullName: "Jordan Lee",
      emails: ["jordan@beta.test"],
      companies: [{ id: "cmp_6", name: "Beta Media" }],
    }),
  ];

  it("matches exact and parenthetical nickname formats", () => {
    const res1 = matchBreakfastRowToFolk(
      {
        rowNumber: 1,
        rawName: "Catherine (Cat) Summers",
        companyHint: "Valley Dairy",
        roleHint: null,
        notes: null,
      },
      people,
    );
    expect(res1.status).toBe("matched");
    expect(res1.bestMatch?.folkPersonId).toBe("per_1");

    const res2 = matchBreakfastRowToFolk(
      {
        rowNumber: 2,
        rawName: "Hannah Winters (Han)",
        companyHint: null,
        roleHint: null,
        notes: null,
      },
      people,
    );
    expect(res2.status).toBe("matched");
    expect(res2.bestMatch?.folkPersonId).toBe("per_2");

    const res3 = matchBreakfastRowToFolk(
      {
        rowNumber: 3,
        rawName: "Frederick (Fred) Barker",
        companyHint: null,
        roleHint: null,
        notes: null,
      },
      people,
    );
    expect(res3.status).toBe("matched");
    expect(res3.bestMatch?.folkPersonId).toBe("per_3");
  });

  it("flags minor spelling quirks as fuzzy for founder review", () => {
    const res = matchBreakfastRowToFolk(
      {
        rowNumber: 4,
        rawName: "Arthur Barnhill",
        companyHint: "Widget Co",
        roleHint: null,
        notes: null,
      },
      people,
    );
    expect(res.status).toBe("fuzzy");
    expect(res.bestMatch?.folkPersonId).toBe("per_4");
  });

  it("disambiguates duplicate names by company hint or returns ambiguous", () => {
    const resolved = matchBreakfastRowToFolk(
      {
        rowNumber: 5,
        rawName: "Jordan Lee",
        companyHint: "Beta Media",
        roleHint: null,
        notes: null,
      },
      people,
    );
    expect(resolved.status).toBe("matched");
    expect(resolved.bestMatch?.folkPersonId).toBe("per_6");

    const unresolved = matchBreakfastRowToFolk(
      {
        rowNumber: 6,
        rawName: "Jordan Lee",
        companyHint: "Unrelated Corp",
        roleHint: null,
        notes: null,
      },
      people,
    );
    expect(unresolved.status).toBe("ambiguous");
    expect(unresolved.candidates).toHaveLength(2);
  });

  it("returns unmatched when contact is not in Folk CRM", () => {
    const res = matchBreakfastRowToFolk(
      {
        rowNumber: 7,
        rawName: "Totally Missing Person",
        companyHint: "Mystery Ltd",
        roleHint: "CMO",
        notes: null,
      },
      people,
    );
    expect(res.status).toBe("unmatched");
    expect(res.bestMatch).toBeNull();
  });

  it("matches Tier 0a exact folkPersonIdHint and Tier 0b exact emailHint before name matching", () => {
    const byId = matchBreakfastRowToFolk(
      {
        rowNumber: 1,
        rawName: "Different Spelling",
        companyHint: null,
        roleHint: null,
        folkPersonIdHint: "per_1",
        notes: null,
      },
      people,
    );
    expect(byId.status).toBe("matched");
    expect(byId.bestMatch?.folkPersonId).toBe("per_1");
    expect(byId.matchReason).toBe("Exact Folk ID match");

    const byEmail = matchBreakfastRowToFolk(
      {
        rowNumber: 2,
        rawName: "Different Spelling",
        companyHint: null,
        roleHint: null,
        emailHint: "HAN@APPLIANCE.TEST",
        notes: null,
      },
      people,
    );
    expect(byEmail.status).toBe("matched");
    expect(byEmail.bestMatch?.folkPersonId).toBe("per_2");
    expect(byEmail.matchReason).toBe("Exact email match");
  });
});
