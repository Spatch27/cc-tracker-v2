import { describe, expect, it, vi } from "vitest";
import { schema, type AppDatabase } from "@/db";

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));
import { parseWarmListCsv } from "@/lib/warm-list/import-parser";
import { runWarmListImport } from "@/lib/warm-list/import-service";
import {
  auditWarmListLinks,
  matchWarmContactToFolk,
  type WarmMatchCandidate,
} from "@/lib/warm-list/matching";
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

  it("enforces hierarchical Folk matching, never auto-links by name alone, and audits suspicious links read-only", () => {
    const folkPeople: WarmMatchCandidate[] = [
      {
        folkPersonLinkId: "link_laura_mg",
        folkPersonId: "per_laura_1",
        fullName: "Laura Brown",
        email: "laura.brown@mandg.com",
        linkedinUrl: "https://www.linkedin.com/in/laura-brown-mg",
        companyName: "M&G plc",
        jobTitle: "Marketing Director",
      },
      {
        folkPersonLinkId: "link_laura_acme",
        folkPersonId: "per_laura_2",
        fullName: "Laura Brown",
        email: "laura@acme.co.uk",
        linkedinUrl: "https://www.linkedin.com/in/laura-brown-acme",
        companyName: "Acme Retail",
        jobTitle: "CMO",
      },
      {
        folkPersonLinkId: "link_pete",
        folkPersonId: "per_pete",
        fullName: "Pete Markey",
        email: "pete@boots.example",
        linkedinUrl: "www.linkedin.com/in/pete-markey",
        companyName: "Boots UK",
        jobTitle: "CMO",
      },
    ];

    // 1. Confirmed Folk person ID auto-links
    expect(
      matchWarmContactToFolk(
        { fullName: "Laura Brown", folkPersonId: "per_laura_2" },
        folkPeople,
      ),
    ).toMatchObject({
      status: "confirmed",
      autoLinkPersonId: "link_laura_acme",
    });

    // 2. Unique verified email auto-links
    expect(
      matchWarmContactToFolk(
        { fullName: "Laura Brown", email: "LAURA.BROWN@mandg.com" },
        folkPeople,
      ),
    ).toMatchObject({
      status: "confirmed",
      autoLinkPersonId: "link_laura_mg",
    });

    // 3. Unique normalized LinkedIn URL auto-links
    expect(
      matchWarmContactToFolk(
        {
          fullName: "Pete Markey",
          linkedinUrl: "https://www.linkedin.com/in/pete-markey/",
        },
        folkPeople,
      ),
    ).toMatchObject({
      status: "confirmed",
      autoLinkPersonId: "link_pete",
    });

    // 4. Full name + company -> suggested (requires human confirmation, never auto-linked)
    const suggested = matchWarmContactToFolk(
      { fullName: "Pete Markey", companyOrRole: "CMO, Boots UK" },
      folkPeople,
    );
    expect(suggested.status).toBe("suggested");
    expect(suggested.autoLinkPersonId).toBeNull();
    expect(suggested.candidates).toHaveLength(1);

    // 5. Duplicate name without company -> ambiguous, never auto-linked
    const ambiguous = matchWarmContactToFolk(
      { fullName: "Laura Brown" },
      folkPeople,
    );
    expect(ambiguous.status).toBe("ambiguous");
    expect(ambiguous.autoLinkPersonId).toBeNull();
    expect(ambiguous.candidates).toHaveLength(2);

    // 6. Read-only audit detects company mismatches & duplicate-name links without mutating data
    const audit = auditWarmListLinks(
      [
        {
          id: "warm_wrong_company",
          fullName: "Laura Brown",
          companyOrRole: "VP at Acme Retail",
          folkPersonLinkId: "link_laura_mg", // wrong company (M&G plc vs Acme Retail)
        },
        {
          id: "warm_duplicate_name_same_co",
          fullName: "Laura Brown",
          companyOrRole: "Marketing Director",
          folkPersonLinkId: "link_laura_mg",
        },
        {
          id: "warm_unlinked_pete",
          fullName: "Pete Markey",
          companyOrRole: "Boots",
          folkPersonLinkId: null,
        },
      ],
      folkPeople,
    );

    expect(audit.linkedCount).toBe(2);
    expect(audit.unlinkedCount).toBe(1);
    expect(audit.suspiciousLinks).toHaveLength(2);
    expect(audit.suspiciousLinks[0]?.reason).toBe("company_mismatch");
    expect(audit.suspiciousLinks[1]?.reason).toBe("duplicate_name_in_folk");
    expect(audit.duplicateGroups.length).toBeGreaterThanOrEqual(1);
    expect(audit.unlinkedWithCandidates).toHaveLength(1);
  });

  it("preserves confirmed Folk links during CSV overwrite and allows distinct people with identical names", async () => {
    const existingWarmRows = [
      {
        id: "warm_mg",
        fullName: "Laura Brown",
        companyOrRole: "M&G plc",
        folkPersonLinkId: "11111111-1111-4111-8111-111111111111",
      },
    ];
    const folkPeople = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        folkPersonId: "per_laura_mg",
        fullName: "Laura Brown",
        email: "laura.brown@mandg.com",
        linkedinUrl: null,
        jobTitle: "Marketing Director",
        folkCompanyLinkId: "cmp_1",
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        folkPersonId: "per_laura_acme",
        fullName: "Laura Brown",
        email: "laura@acme.co.uk",
        linkedinUrl: null,
        jobTitle: "CMO",
        folkCompanyLinkId: "cmp_2",
      },
    ];
    const folkCompanies = [
      { id: "cmp_1", name: "M&G plc" },
      { id: "cmp_2", name: "Acme Retail" },
    ];

    const updates: Array<Record<string, unknown>> = [];
    const inserts: Array<Record<string, unknown>> = [];

    const db = {
      select: () => ({
        from: (table: unknown) => {
          if (table === schema.folkPeopleLink) return Promise.resolve(folkPeople);
          if (table === schema.folkCompaniesLink) return Promise.resolve(folkCompanies);
          if (table === schema.warmListItems) return Promise.resolve(existingWarmRows);
          return Promise.resolve([]);
        },
      }),
      update: () => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            updates.push(patch);
            return [];
          },
        }),
      }),
      insert: () => ({
        values: async (val: Record<string, unknown>) => {
          inserts.push(val);
          return [];
        },
      }),
    } as unknown as AppDatabase;

    const csv = [
      "Name,Company / role,Owner,Lead / Partner,Temperature,Status,Follow-up,Notes",
      "Laura Brown,M&G plc,Tim,Lead,Hot,Keep intouch,Follow-up in JAN,Confirmed row",
      "Laura Brown,Acme Retail,Ben,Lead,Warm,Keep intouch,Follow-up in FEB,Same name diff company",
    ].join("\n");

    const applyRes = await runWarmListImport(db, {
      csvText: csv,
      mode: "apply",
      overwriteExisting: true,
      founders: FOUNDERS,
      founderUserId: "user_tim",
      now: fixedNow,
    });

    expect(applyRes.updated).toBe(1);
    expect(applyRes.created).toBe(1);
    // Existing confirmed Folk link on M&G row was preserved (not cleared even though CSV had no email)
    expect(updates[0]?.folkPersonLinkId).toBe("11111111-1111-4111-8111-111111111111");
    // Second person with identical name at Acme Retail was allowed and left unlinked until confirmed
    expect(inserts[0]?.companyOrRole).toBe("Acme Retail");
    expect(inserts[0]?.folkPersonLinkId).toBeNull();
  });

  it("blocks conflicting confirmed Folk IDs and missing-company name matches from overwriting existing metadata", async () => {
    const existingFollowUp = new Date("2027-01-12T09:00:00.000Z");
    const existingWarmRows = [
      {
        id: "warm_mg",
        fullName: "Laura Brown",
        companyOrRole: "M&G plc",
        folkPersonLinkId: "11111111-1111-4111-8111-111111111111",
        ownerUserId: "user_tim",
        sharedWithBothFounders: false,
        nextFollowUpDate: existingFollowUp,
        nextAction: "Send dinner invite",
        lastTouchpointSummary: "Coffee in Nov",
        notes: "Existing founder note",
      },
      {
        id: "warm_partner",
        fullName: "Alex Taylor",
        companyOrRole: "River Media",
        folkPersonLinkId: null,
        ownerUserId: "user_ben",
        sharedWithBothFounders: false,
        nextFollowUpDate: existingFollowUp,
        nextAction: "Check Q1 budget",
        lastTouchpointSummary: "Call 3 Dec",
        notes: "Preserved secret context",
      },
    ];
    const folkPeople = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        folkPersonId: "per_laura_mg",
        fullName: "Laura Brown",
        email: "laura.brown@mandg.com",
        linkedinUrl: null,
        jobTitle: "Marketing Director",
        folkCompanyLinkId: "cmp_1",
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        folkPersonId: "per_laura_other",
        fullName: "Laura Brown",
        email: "laura@otherbrand.co.uk",
        linkedinUrl: null,
        jobTitle: "VP Marketing",
        folkCompanyLinkId: "cmp_2",
      },
    ];
    const folkCompanies = [
      { id: "cmp_1", name: "M&G plc" },
      { id: "cmp_2", name: "Other Brand" },
    ];

    const updates: Array<Record<string, unknown>> = [];
    const inserts: Array<Record<string, unknown>> = [];
    const db = {
      select: () => ({
        from: (table: unknown) => {
          if (table === schema.folkPeopleLink) return Promise.resolve(folkPeople);
          if (table === schema.folkCompaniesLink) return Promise.resolve(folkCompanies);
          if (table === schema.warmListItems) return Promise.resolve(existingWarmRows);
          return Promise.resolve([]);
        },
      }),
      update: () => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            updates.push(patch);
            return [];
          },
        }),
      }),
      insert: () => ({
        values: async (val: Record<string, unknown>) => {
          inserts.push(val);
          return [];
        },
      }),
    } as unknown as AppDatabase;

    const csv = [
      "Name,Company / role,Owner,Lead / Partner,Temperature,Status,Follow-up,Notes,Email",
      // Conflict 1: same name & company, but Email confirms DIFFERENT Folk person (per_laura_other)
      "Laura Brown,M&G plc,Ben,Lead,Warm,Keep intouch,,Should not overwrite,laura@otherbrand.co.uk",
      // Conflict 2: missing company, same name as Alex Taylor at River Media
      "Alex Taylor,,Tim,Lead,Cold,Keep intouch,,Missing company row,",
      // Conflict 3: identical name to Alex Taylor with matching company, blank owner/follow-up/notes
      "Alex Taylor,River Media,,Lead,Hot,Keep intouch,,,",
    ].join("\n");

    const preview = await runWarmListImport(db, {
      csvText: csv,
      mode: "preview",
      overwriteExisting: true,
      founders: FOUNDERS,
      founderUserId: "user_tim",
      now: fixedNow,
    });

    expect(preview.mode).toBe("preview");
    if (preview.mode !== "preview") throw new Error("Expected preview result");

    expect(preview.rows[0]?.requiresResolution).toBe(true);
    expect(preview.rows[0]?.existingWarmId).toBeNull();
    expect(preview.rows[0]?.resolutionReason).toContain("conflicts");

    expect(preview.rows[1]?.requiresResolution).toBe(true);
    expect(preview.rows[1]?.existingWarmId).toBeNull();
    expect(preview.rows[1]?.resolutionReason).toContain("Company missing");

    expect(preview.rows[2]?.requiresResolution).toBe(false);
    expect(preview.rows[2]?.existingWarmId).toBe("warm_partner");

    const applyUnresolved = await runWarmListImport(db, {
      csvText: csv,
      mode: "apply",
      overwriteExisting: true,
      founders: FOUNDERS,
      founderUserId: "user_tim",
      now: fixedNow,
    });

    expect(applyUnresolved.skipped).toBe(2);
    expect(applyUnresolved.unresolvedSkipped).toBe(2);
    expect(applyUnresolved.updated).toBe(1);
    expect(inserts).toHaveLength(0);
    // Row 0 conflicting Folk ID never touched warm_mg; only warm_partner updated while preserving fields
    expect(updates).toHaveLength(1);
    expect(updates[0]?.ownerUserId).toBe("user_ben");
    expect(updates[0]?.nextFollowUpDate).toEqual(existingFollowUp);
    expect(updates[0]?.notes).toBe("Preserved secret context");

    // Explicit resolution allows creating conflicting identity as a separate Warm List contact
    const applyResolved = await runWarmListImport(db, {
      csvText: csv,
      mode: "apply",
      overwriteExisting: true,
      founders: FOUNDERS,
      founderUserId: "user_tim",
      selectedResolutions: {
        "0": "create_new",
      },
      now: fixedNow,
    });
    expect(applyResolved.created).toBe(1);
    expect(inserts[0]?.folkPersonLinkId).toBe("22222222-2222-4222-8222-222222222222");
  });

  it("preserves relationshipType, temperature, and status when CSV cells are blank, while applying explicit updates and new-row defaults", async () => {
    const existingFollowUp = new Date("2027-01-12T09:00:00.000Z");
    const existingWarmRows = [
      {
        id: "warm_alex",
        fullName: "Alex Taylor",
        companyOrRole: "River Media",
        folkPersonLinkId: null,
        ownerUserId: "user_ben",
        sharedWithBothFounders: false,
        relationshipType: "partner" as const,
        temperature: "hot" as const,
        status: "parked" as const,
        nextFollowUpDate: existingFollowUp,
        nextAction: "Check Q1 budget",
        lastTouchpointSummary: "Call 3 Dec",
        notes: "Preserved partner note",
      },
    ];

    const updates: Array<Record<string, unknown>> = [];
    const inserts: Array<Record<string, unknown>> = [];
    const db = {
      select: () => ({
        from: (table: unknown) => {
          if (table === schema.warmListItems) return Promise.resolve(existingWarmRows);
          return Promise.resolve([]);
        },
      }),
      update: () => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            updates.push(patch);
            return [];
          },
        }),
      }),
      insert: () => ({
        values: async (val: Record<string, unknown>) => {
          inserts.push(val);
          return [];
        },
      }),
    } as unknown as AppDatabase;

    const blankOverwriteCsv = [
      "Name,Company / role,Owner,Lead / Partner,Temperature,Status,Follow-up,Notes",
      "Alex Taylor,River Media,,,,,,,",
      "Jordan New,Fresh Co,,,,,,,",
    ].join("\n");

    const preview = await runWarmListImport(db, {
      csvText: blankOverwriteCsv,
      mode: "preview",
      overwriteExisting: true,
      founders: FOUNDERS,
      founderUserId: "user_tim",
      now: fixedNow,
    });
    expect(preview.mode).toBe("preview");
    if (preview.mode !== "preview") throw new Error("Expected preview");
    expect(preview.rows[0]?.relationshipType).toBe("partner");
    expect(preview.rows[0]?.temperature).toBe("hot");
    expect(preview.rows[0]?.status).toBe("parked");

    const blankApply = await runWarmListImport(db, {
      csvText: blankOverwriteCsv,
      mode: "apply",
      overwriteExisting: true,
      founders: FOUNDERS,
      founderUserId: "user_tim",
      now: fixedNow,
    });
    expect(blankApply.updated).toBe(1);
    expect(blankApply.created).toBe(1);

    // Existing row preserved Partner / Hot / Parked + metadata
    expect(updates[0]?.relationshipType).toBe("partner");
    expect(updates[0]?.temperature).toBe("hot");
    expect(updates[0]?.status).toBe("parked");
    expect(updates[0]?.ownerUserId).toBe("user_ben");
    expect(updates[0]?.nextFollowUpDate).toEqual(existingFollowUp);
    expect(updates[0]?.notes).toBe("Preserved partner note");

    // Brand new contact receives defaults when omitted
    expect(inserts[0]?.fullName).toBe("Jordan New");
    expect(inserts[0]?.relationshipType).toBe("lead");
    expect(inserts[0]?.temperature).toBe("warm");
    expect(inserts[0]?.status).toBe("active");

    // Explicitly supplied changes still overwrite properly
    const explicitCsv = [
      "Name,Company / role,Owner,Lead / Partner,Temperature,Status,Follow-up,Notes",
      "Alex Taylor,River Media,,Lead,Cold,Active,,Updated status explicitly",
    ].join("\n");

    const explicitApply = await runWarmListImport(db, {
      csvText: explicitCsv,
      mode: "apply",
      overwriteExisting: true,
      founders: FOUNDERS,
      founderUserId: "user_tim",
      now: fixedNow,
    });
    expect(explicitApply.updated).toBe(1);
    expect(updates[1]?.relationshipType).toBe("lead");
    expect(updates[1]?.temperature).toBe("cold");
    expect(updates[1]?.status).toBe("active");
    expect(updates[1]?.notes).toBe("Updated status explicitly");
  });
});
