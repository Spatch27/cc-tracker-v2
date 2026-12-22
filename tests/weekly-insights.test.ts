import {
  decideOpportunity,
  opportunityInbox,
  StaleOpportunity,
} from "@/lib/opportunity-inbox";
import { runWeeklyTool } from "@/lib/mcp/weekly-tools";
import { vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { beforeAll, afterAll, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
import { loadWeeklyInsights } from "@/lib/weekly-insights";
import {
  acknowledgeWarning,
  unacknowledgeWarning,
} from "@/lib/relationships/warnings";
const now = new Date("2026-12-17T12:00Z");
const ago = (days: number) => new Date(+now - days * 86400000);
const pg = new PGlite();
const db = drizzle(pg) as unknown as AppDatabase;
let owner: string,
  other: string,
  person: string,
  company: string,
  account: string;
beforeAll(async () => {
  for (const migration of readMigrationFiles({ migrationsFolder: "drizzle" }))
    for (const sql of migration.sql) await pg.exec(sql);
  const [a, b] = await db
    .insert(s.users)
    .values([{ email: "first@test.example" }, { email: "second@test.example" }])
    .returning();
  owner = a.id;
  other = b.id;
}, 30000);
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await db.update(s.users).set({ isActive: true });
  await pg.exec(
    "TRUNCATE opportunity_decisions,weekly_commitments,folk_companies_link,folk_people_link,breakfast_events,warning_acknowledgements CASCADE",
  );
  company = (
    await db
      .insert(s.folkCompaniesLink)
      .values({ name: "Example", folkCompanyId: "com_1" })
      .returning()
  )[0].id;
  account = (
    await db
      .insert(s.goldAccounts)
      .values({
        ownerUserId: owner,
        folkCompanyLinkId: company,
        lastInteractionsSyncAt: now,
        createdAt: ago(2),
      })
      .returning()
  )[0].id;
  person = (
    await db
      .insert(s.folkPeopleLink)
      .values({
        fullName: "Sample Person",
        folkPersonId: "per_1",
        folkCompanyLinkId: company,
        lastInteractionsSyncAt: now,
      })
      .returning()
  )[0].id;
  await db.insert(s.goldAccountContacts).values({
    folkPersonLinkId: person,
    goldAccountId: account,
    roleCategory: "cmo",
    coverageStatus: "mapped",
  });
});
const read = () => loadWeeklyInsights(db, owner, now);
const codes = async () => (await read()).items.map((x) => x.code);
async function warm(extra: Partial<typeof s.warmListItems.$inferInsert> = {}) {
  await db.insert(s.warmListItems).values({
    folkPersonLinkId: person,
    ownerUserId: other,
    fullName: "Sample Person",
    ...extra,
  });
}
async function touch(
  days: number,
  extra: Partial<typeof s.outreachActivities.$inferInsert> = {},
) {
  return (
    await db
      .insert(s.outreachActivities)
      .values({
        channel: "email",
        direction: "inbound",
        sourceSystem: "folk_gmail",
        folkPersonLinkId: person,
        companyLinkIdAtTime: company,
        occurredAt: ago(days),
        ...extra,
      })
      .returning()
  )[0];
}
it("uses conversation evidence, recognises replies from either founder and never returns private bodies", async () => {
  await touch(5, { bodyPreview: "Private text", conversationKey: "one" });
  await touch(4, {
    direction: "outbound",
    conversationKey: "two",
    ownerUserId: other,
  });
  expect(await codes()).toContain("REPLY");
  expect(JSON.stringify(await read())).not.toContain("Private text");
  await touch(3, {
    direction: "outbound",
    conversationKey: "one",
    ownerUserId: other,
  });
  expect(await codes()).not.toContain("REPLY");
});
it("excludes bounces, automatic replies, uncertain direction, restricted and future messages", async () => {
  await touch(3, { activitySubtype: "auto_reply" });
  await touch(4, { activitySubtype: "bounce" });
  await touch(5, { visibilityRestricted: true });
  await touch(6, { activitySubtype: "uncertain" });
  await touch(-1);
  await touch(1);
  expect(await codes()).toEqual([]);
});
it("does not assign unverified history to the current employer or infer a gap under partial sync", async () => {
  await touch(4, { companyLinkIdAtTime: null });
  expect(await codes()).toEqual([]);
  await touch(3);
  expect(await codes()).toContain("REPLY");
  await db
    .update(s.folkPeopleLink)
    .set({ lastInteractionsSyncNote: "Partial sync" });
  expect((await read()).incomplete).toBe(1);
  expect(await codes()).toEqual([]);
});
it("counts separate successful touches only once per activity and stops at a held meeting", async () => {
  for (const day of [14, 11, 8]) {
    const row = await touch(day, { direction: "outbound" });
    await db
      .insert(s.outreachActivityParticipants)
      .values({ activityId: row.id, folkPersonLinkId: person });
  }
  await touch(7, { direction: "outbound", executionStatus: "failed" });
  const report = await read();
  expect(report.items[0].evidence).toContain("3 consecutive");
  await touch(3, { channel: "meeting", activitySubtype: "meeting_held" });
  expect(await codes()).not.toContain("REPEATED");
});
it("shows warm introductions only for active current colleagues and respects suppression and holds", async () => {
  await warm();
  expect(await codes()).toContain("INTRO");
  await db.update(s.goldAccountContacts).set({ coverageStatus: "former" });
  expect(await codes()).toEqual([]);
  await db.update(s.goldAccountContacts).set({ coverageStatus: "mapped" });
  await db.update(s.goldAccounts).set({ holdUntil: ago(-5) });
  expect(await codes()).toEqual([]);
  await db.update(s.goldAccounts).set({ holdUntil: null });
  await db.update(s.folkPeopleLink).set({ contactSuppressed: true });
  expect(await codes()).toEqual([]);
});
it("distinguishes risk from opportunity, deduplicates signals and restores new evidence per founder", async () => {
  await warm({ temperature: "cold", nextFollowUpDate: ago(2) });
  const signal = {
    goldAccountId: account,
    signalType: "other" as const,
    title: "Review the brief",
    signalDate: ago(7),
  };
  await db
    .insert(s.buyingSignals)
    .values([
      signal,
      { ...signal, signalDate: ago(1), factType: "interpretation" },
      { ...signal, signalDate: ago(2), supersededAt: now },
    ]);
  const result = await read();
  expect(result.items.map((x) => x.code)).toEqual(["SIGNAL", "WARM_DUE"]);
  const item = result.items[0];
  expect(item.at).toBe(ago(7).toISOString());
  const args = {
    userId: owner,
    scopeKey: result.scopeKey,
    warningCode: item.code,
    fingerprint: item.fingerprint,
  };
  await acknowledgeWarning(db, args);
  expect((await read()).items[0].dismissed).toBe(true);
  expect((await loadWeeklyInsights(db, other, now)).items[0].dismissed).toBe(
    false,
  );
  await db.insert(s.buyingSignals).values({ ...signal, signalDate: ago(3) });
  expect((await read()).items[0].dismissed).toBe(false);
  await unacknowledgeWarning(db, args);
});
it("separates attendance from invitations and suppresses guest follow-up after actual contact", async () => {
  const [ev] = await db
    .insert(s.breakfastEvents)
    .values({
      title: "Sample event",
      eventDate: ago(7),
      locale: "London",
      status: "completed",
    })
    .returning();
  await db.insert(s.breakfastInvitations).values({
    eventId: ev.id,
    folkPersonLinkId: person,
    responseStatus: "accepted",
  });
  expect(await codes()).toEqual([]);
  await db
    .update(s.breakfastInvitations)
    .set({ attendanceOutcome: "attended" });
  expect(await codes()).toContain("GUEST");
  await touch(2, { direction: "outbound" });
  expect(await codes()).toEqual([]);
});
it("flags stale breakfast chases without waiting 48 hours and handles a bounced invitation", async () => {
  const [ev] = await db
    .insert(s.breakfastEvents)
    .values({ title: "Sample", eventDate: ago(-7), locale: "London" })
    .returning();
  await db.insert(s.breakfastInvitations).values({
    eventId: ev.id,
    folkPersonLinkId: person,
    responseStatus: "no_response",
    invitedAt: ago(6),
    inviteChannel: "email",
  });
  await touch(1);
  expect((await read()).items[0].source).toBe("invitation");
  await db.update(s.breakfastInvitations).set({ emailBounced: true });
  expect(await codes()).toEqual([]);
});
it("surfaces overdue and conflicting owners without treating completed tasks as open", async () => {
  const task = {
    ownerUserId: owner,
    title: "Review",
    folkPersonLinkId: person,
    goldAccountId: account,
    dueDate: ago(3),
  };
  await db
    .insert(s.followUpActions)
    .values([
      task,
      { ...task, ownerUserId: other, status: "needs_review" },
      { ...task, status: "completed" },
    ]);
  expect((await codes()).sort()).toEqual(["OVERDUE", "OVERLAP", "REVIEW"]);
});
it("respects upcoming meetings, quiet periods and newer company evidence", async () => {
  await db
    .update(s.goldAccounts)
    .set({ createdAt: ago(62) })
    .where(eq(s.goldAccounts.id, account));
  expect(await codes()).toContain("GOLD_QUIET");
  await warm({ lastContactedAt: ago(60) });
  expect(await codes()).toContain("QUIET");
  await touch(-4, { channel: "meeting", activitySubtype: "meeting_accepted" });
  expect(await codes()).not.toContain("QUIET");
});

it("uses older verified company and participant history without turning auto replies into touches", async () => {
  const old = await touch(142, { folkPersonLinkId: null });
  await db
    .insert(s.outreachActivityParticipants)
    .values({ activityId: old.id, folkPersonLinkId: person });
  await touch(111, { activitySubtype: "auto_reply" });
  expect((await read()).items.find((x) => x.code === "GOLD_QUIET")?.at).toBe(
    ago(142).toISOString(),
  );
  await warm();
  expect((await read()).items.find((x) => x.code === "QUIET")?.at).toBe(
    ago(142).toISOString(),
  );
  await touch(120, { visibilityRestricted: true });
  expect(await codes()).not.toContain("QUIET");
});
it("shows a verified signal alongside an intro and despite an open task, excluding DNC follow-ups", async () => {
  await warm();
  await db.insert(s.buyingSignals).values({
    goldAccountId: account,
    signalType: "other",
    title: "New CMO",
    signalDate: ago(1),
  });
  expect(await codes()).toEqual(expect.arrayContaining(["INTRO", "SIGNAL"]));
  await db.insert(s.followUpActions).values({
    ownerUserId: owner,
    title: "Review",
    folkPersonLinkId: person,
    goldAccountId: account,
    dueDate: ago(2),
  });
  expect(await codes()).toContain("SIGNAL");
  await db.update(s.folkPeopleLink).set({ contactSuppressed: true });
  expect(await codes()).toEqual([]);
  await db.update(s.followUpActions).set({ status: "needs_review" });
  expect(await codes()).toEqual([]);
});

it("routes a risk to the new owner, respects personal dismissals and hides a resolved risk", async () => {
  vi.stubEnv(
    "ALLOWED_FOUNDER_EMAILS",
    "first@test.example,second@test.example",
  );
  try {
    await warm({ nextFollowUpDate: ago(3) });
    const [w] = await db.select().from(s.warmListItems);
    const [r] = await db
      .insert(s.weeklyCommitments)
      .values({
        ownerId: owner,
        updatedBy: other,
        week: "2026-12-14",
        source: "warm",
        sourceId: w.id,
        subject: "Example",
        action: "Ask",
        outcome: "Introduction",
        status: "waiting",
        evidence: "Asked",
      })
      .returning();
    const risks = (ownerUserId?: string) =>
      runWeeklyTool(db, "get_weekly_risks", { ownerUserId }, now);
    expect(await risks(other)).toMatchObject({ total: 0 });
    expect(await risks(owner)).toMatchObject({
      items: [
        {
          code: "WARM_DUE",
          commitmentId: r.id,
          commitmentStatus: "waiting",
          ownerId: owner,
        },
      ],
    });
    const report = await read();
    const item = report.items.find((x) => x.code === "WARM_DUE")!;
    await acknowledgeWarning(db, {
      userId: owner,
      scopeKey: report.scopeKey,
      warningCode: item.code,
      fingerprint: item.fingerprint,
    });
    expect(await risks(owner)).toMatchObject({ total: 0 });
    expect(await risks()).toMatchObject({ total: 1 });
    await db
      .update(s.weeklyCommitments)
      .set({ status: "moved" })
      .where(eq(s.weeklyCommitments.id, r.id));
    expect(await risks()).toMatchObject({ total: 0 });
  } finally {
    vi.unstubAllEnvs();
  }
});
it("keeps the weekly plan read-only, resolves explicit identities and rejects ambiguous selectors", async () => {
  vi.stubEnv(
    "ALLOWED_FOUNDER_EMAILS",
    "first@test.example,second@test.example",
  );
  try {
    await warm();
    const [w] = await db.select().from(s.warmListItems);
    const base = {
      ownerId: owner,
      updatedBy: owner,
      week: "2026-12-14",
      subject: "Client",
      action: "Ask",
      outcome: "Introduction",
    };
    const [r] = await db
      .insert(s.weeklyCommitments)
      .values([
        {
          ...base,
          source: "warm",
          sourceId: w.id,
          status: "waiting",
          createdAt: ago(1),
          evidence: "Sent",
        },
        { ...base, source: "manual", ownerId: other },
        {
          ...base,
          source: "manual",
          week: "2026-12-07",
          status: "parked",
          evidence: "Later",
        },
      ])
      .returning();
    const plan = (args: unknown) =>
      runWeeklyTool(db, "get_weekly_plan", args, now);
    expect(
      await plan({ ownerEmail: "FIRST@test.example", status: "waiting" }),
    ).toMatchObject({
      total: 1,
      items: [
        {
          id: r.id,
          prospectId: "person:" + person,
          statusLabel: "Action taken",
          evidence: "Sent",
        },
      ],
    });
    expect(await plan({ limit: 1 })).toMatchObject({ total: 2, nextOffset: 1 });
    expect(await plan({ offset: 1 })).toMatchObject({
      nextOffset: null,
      items: [{ prospectId: null }],
    });
    expect(await plan({ week: "previous" })).toMatchObject({
      total: 1,
      items: [{ status: "parked" }],
    });
    for (const args of [
      { ownerUserId: owner, ownerEmail: "first@test.example" },
      { ownerEmail: "unknown@example.org" },
      { week: "tomorrow" },
      { mode: "edit" },
      { limit: 100 },
    ])
      await expect(plan(args)).rejects.toThrow();
    await db.update(s.folkPeopleLink).set({ contactSuppressed: true });
    expect(await plan({ ownerUserId: owner })).toMatchObject({
      items: [{ suppressed: true, prospectId: null }],
    });
    expect(
      (
        await db
          .select()
          .from(s.weeklyCommitments)
          .where(eq(s.weeklyCommitments.id, r.id))
      )[0],
    ).toEqual(r);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("binds the founder across all weekly reads and leaves unassigned work out", async () => {
  vi.stubEnv(
    "ALLOWED_FOUNDER_EMAILS",
    "first@test.example,second@test.example",
  );
  try {
    await warm({ nextFollowUpDate: ago(2), sharedWithBothFounders: true });
    const [w] = await db.select().from(s.warmListItems);
    const tool = (
      name: Parameters<typeof runWeeklyTool>[1],
      args: unknown = {},
      id = owner,
    ) => runWeeklyTool(db, name, args, now, id);
    for (const n of [
      "get_weekly_plan",
      "get_weekly_risks",
      "get_weekly_opportunities",
    ] as const) {
      await expect(
        tool(n, { ownerEmail: "second@test.example" }),
      ).rejects.toThrow("restricted");
      await expect(tool(n, { ownerUserId: other })).rejects.toThrow(
        "restricted",
      );
      expect(await tool(n)).toMatchObject({ ownerUserId: owner });
    }
    expect(await tool("get_weekly_risks")).toMatchObject({ total: 0 });
    await db.insert(s.weeklyCommitments).values({
      week: "2026-12-14",
      ownerId: other,
      updatedBy: owner,
      source: "warm",
      sourceId: w.id,
      subject: "Check",
      action: "Review",
      outcome: "Contact",
    });
    expect(await tool("get_weekly_plan")).toMatchObject({ total: 0 });
    expect(await tool("get_weekly_plan", {}, other)).toMatchObject({
      total: 1,
    });
    expect(await tool("get_weekly_risks", {}, other)).toMatchObject({
      total: 1,
    });
    expect(await tool("get_weekly_risks")).toMatchObject({ total: 0 });
    await db
      .update(s.users)
      .set({ isActive: false })
      .where(eq(s.users.id, owner));
    await expect(tool("get_weekly_plan")).rejects.toThrow("restricted");
  } finally {
    vi.unstubAllEnvs();
  }
});
it("shares an unassigned unanswered reply without sharing private Warm work or assigning it", async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "first@test.example,second@test.example");
  try {
    await warm({ sharedWithBothFounders: true, nextFollowUpDate: ago(1) });
    const [w] = await db.select().from(s.warmListItems);
    await touch(4, { bodyPreview: "Private conversation body" });
    for (const founderId of [owner, other]) {
      const risks = await runWeeklyTool(db, "get_weekly_risks", {}, now, founderId);
      expect(risks.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "REPLY", sourceId: w.id, ownerId: null }),
      ]));
      expect(JSON.stringify(risks)).not.toContain("Private conversation body");
      expect(await runWeeklyTool(db, "get_weekly_plan", {}, now, founderId)).toMatchObject({ total: 0 });
    }
    await db.update(s.warmListItems).set({ sharedWithBothFounders: false });
    const first = await runWeeklyTool(db, "get_weekly_risks", {}, now, owner);
    expect(first.items).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: w.id }),
    ]));
    await touch(2, { direction: "outbound" });
    const second = await runWeeklyTool(db, "get_weekly_risks", {}, now, other);
    expect(second.items).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "REPLY", sourceId: w.id }),
    ]));
  } finally {
    vi.unstubAllEnvs();
  }
});

it("keeps confirmed edits per reviewer, respects other founders and plans the source only once", async () => {
  vi.stubEnv(
    "ALLOWED_FOUNDER_EMAILS",
    "first@test.example,second@test.example",
  );
  try {
    await warm({ ownerUserId: owner, lastContactedAt: ago(60) });
    const initial = await opportunityInbox(db, owner, owner, now);
    const item = initial.items.find((i) => i.source === "warm")!;
    expect(item.decision).toBe("review");
    const base = { week: initial.week, owner, key: item.key, revision: 0 };
    const draft = {
      ...base,
      decision: "confirmed",
      ownerId: owner,
      action: "Ask Sam for a referral",
      outcome: "A direct introduction",
    };
    await decideOpportunity(db, owner, draft, now);
    expect(
      (await opportunityInbox(db, owner, owner, now)).items.find(
        (x) => x.source === "warm",
      )!,
    ).toMatchObject({
      decision: "confirmed",
      revision: 1,
      action: draft.action,
    });
    expect(
      (await opportunityInbox(db, other, "all", now)).items.find(
        (x) => x.source === "warm",
      )!.decision,
    ).toBe("review");
    expect(await db.select().from(s.weeklyCommitments)).toHaveLength(0);
    expect(
      (
        await runWeeklyTool(
          db,
          "get_weekly_opportunities",
          { ownerUserId: owner },
          now,
        )
      ).items,
    ).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ source: "warm" })]),
    );
    await expect(decideOpportunity(db, owner, draft, now)).rejects.toThrow(
      StaleOpportunity,
    );
    const plan = { ...draft, decision: "plan", revision: 1, ownerId: other };
    await decideOpportunity(db, owner, plan, now);
    expect(
      (await opportunityInbox(db, owner, "all", now)).items.some(
        (x) => x.source === "warm",
      ),
    ).toBe(false);
    await expect(decideOpportunity(db, owner, plan, now)).rejects.toThrow(
      StaleOpportunity,
    );
    expect(await db.select().from(s.weeklyCommitments)).toMatchObject([
      { action: draft.action, ownerId: other, sourceId: item.sourceId },
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
});
it("defers to a UK calendar day and restores only current evidence", async () => {
  await db.insert(s.buyingSignals).values({
    goldAccountId: account,
    signalType: "other",
    title: "Pilot",
    signalDate: ago(3),
  });
  const initial = await opportunityInbox(db, owner, owner, now);
  const base = {
    week: initial.week,
    owner,
    key: initial.items[0].key,
    revision: 0,
  };
  await expect(
    decideOpportunity(
      db,
      owner,
      { ...base, decision: "later", reviewOn: initial.day },
      now,
    ),
  ).rejects.toThrow();
  await decideOpportunity(
    db,
    owner,
    { ...base, decision: "later", reviewOn: "2026-12-18" },
    now,
  );
  expect(
    (await opportunityInbox(db, owner, owner, now)).items[0].decision,
  ).toBe("later");
  expect(
    (await opportunityInbox(db, owner, owner, ago(-1))).items[0].decision,
  ).toBe("review");
  for (const [i, d] of [
    "review",
    "dismissed",
    "review",
    "addressed",
  ].entries()) {
    await decideOpportunity(
      db,
      owner,
      { ...base, decision: d, revision: i + 1 },
      now,
    );
    expect(
      (await opportunityInbox(db, owner, owner, now)).items[0].decision,
    ).toBe(d);
  }
  await db.insert(s.buyingSignals).values({
    goldAccountId: account,
    signalType: "other",
    title: "Material change",
    signalDate: ago(1),
  });
  expect(
    (await opportunityInbox(db, owner, owner, now)).items[0].decision,
  ).toBe("review");
  await expect(
    decideOpportunity(
      db,
      owner,
      { ...base, decision: "review", revision: 5 },
      now,
    ),
  ).rejects.toThrow(StaleOpportunity);
});
it("rejects a suppressed contact, stale week or client supplied record", async () => {
  await warm({ ownerUserId: owner, lastContactedAt: ago(50) });
  const initial = await opportunityInbox(db, owner, owner, now);
  const base = {
    week: initial.week,
    owner,
    key: initial.items.find((x) => x.source === "warm")!.key,
    revision: 0,
    decision: "dismissed",
  };
  await expect(
    decideOpportunity(db, owner, { ...base, week: "2000-01-01" }, now),
  ).rejects.toThrow(StaleOpportunity);
  await expect(
    decideOpportunity(db, owner, { ...base, sourceId: person }, now),
  ).rejects.toThrow();
  await db.update(s.folkPeopleLink).set({ contactSuppressed: true });
  await expect(decideOpportunity(db, owner, base, now)).rejects.toThrow(
    StaleOpportunity,
  );
});

it("exposes only the founder's shortlisted or deferred opportunities with the edited next step", async () => {
  vi.stubEnv(
    "ALLOWED_FOUNDER_EMAILS",
    "first@test.example,second@test.example",
  );
  try {
    await warm({ ownerUserId: owner, lastContactedAt: ago(60) });
    const initial = await opportunityInbox(db, owner, owner, now);
    const item = initial.items.find((x) => x.source === "warm")!;
    const base = { week: initial.week, owner, key: item.key, revision: 0 };
    const list = (decision: string, id = owner) =>
      runWeeklyTool(db, "get_weekly_opportunities", { decision }, now, id);
    await decideOpportunity(
      db,
      owner,
      {
        ...base,
        decision: "confirmed",
        ownerId: owner,
        action: "Ask for dates",
        outcome: "A date",
      },
      now,
    );
    expect(await list("confirmed")).toMatchObject({
      total: 1,
      items: [
        {
          inboxDecision: "confirmed",
          proposedAction: "Ask for dates",
          proposedOutcome: "A date",
        },
      ],
    });
    expect(await list("confirmed", other)).toMatchObject({ total: 0 });
    await expect(
      runWeeklyTool(
        db,
        "get_weekly_opportunities",
        { decision: "confirmed" },
        now,
      ),
    ).rejects.toThrow("founder");
    await decideOpportunity(
      db,
      owner,
      { ...base, revision: 1, decision: "later", reviewOn: "2026-12-18" },
      now,
    );
    expect(await list("later")).toMatchObject({
      total: 1,
      items: [{ reviewOn: "2026-12-18" }],
    });
    expect(await list("confirmed")).toMatchObject({ total: 0 });
  } finally {
    vi.unstubAllEnvs();
  }
});
it("shows a private-safe breakfast hold once and respects founder assignment", async () => {
  vi.stubEnv(
    "ALLOWED_FOUNDER_EMAILS",
    "first@test.example,second@test.example",
  );
  try {
    const [event] = await db
      .insert(s.breakfastEvents)
      .values({
        title: "Sample",
        locale: "London",
        eventDate: ago(-12),
        status: "inviting",
      })
      .returning();
    const [inv] = await db
      .insert(s.breakfastInvitations)
      .values({
        eventId: event.id,
        folkPersonLinkId: person,
        responseStatus: "no_response",
        invitedAt: ago(6),
      })
      .returning();
    await touch(1, {
      breakfastEventId: event.id,
      executionStatus: "logged",
      activitySubtype: "genuine",
      bodyPreview: "Count me in. Private sample.",
    });
    // The second founder has no owned membership or assigned work for this guest.
    for (const founderId of [owner, other]) {
      const shared = await runWeeklyTool(db, "get_weekly_risks", {}, now, founderId);
      expect(shared).toMatchObject({ breakfastReplyCount: 1 });
      expect(shared.items.filter((x) => "sourceId" in x && x.sourceId === inv.id))
        .toMatchObject([{ code: "BREAKFAST_REPLY", ownerId: null, chasesPaused: true }]);
      expect(JSON.stringify(shared)).not.toContain("Private sample");
    }
    await db
      .insert(s.weeklyCommitments)
      .values({
        week: "2026-12-14",
        ownerId: owner,
        updatedBy: owner,
        source: "invitation",
        sourceId: inv.id,
        subject: "Sample",
        action: "Review",
        outcome: "Acceptance",
      });
    const risks = await runWeeklyTool(db, "get_weekly_risks", {}, now, owner);
    expect(risks).toMatchObject({ breakfastReplyCount: 1 });
    expect(
      risks.items.filter((x) => "sourceId" in x && x.sourceId === inv.id),
    ).toMatchObject([{ code: "BREAKFAST_REPLY", chasesPaused: true }]);
    expect(JSON.stringify(risks)).not.toContain("Private sample");
    expect(
      await runWeeklyTool(db, "get_weekly_risks", {}, now, other),
    ).toMatchObject({ breakfastReplyCount: 0 });
    const plan = () => runWeeklyTool(db, "get_weekly_plan", {}, now, owner);
    expect(await plan()).toMatchObject({
      items: [
        {
          displayStatus: "To do",
          agentGuidance: "review_breakfast_reply",
          chasesPaused: true,
        },
      ],
    });
    await db.update(s.breakfastInvitations).set({ responseStatus: "accepted" });
    expect(await plan()).toMatchObject({
      items: [
        {
          linkedTask: { status: "accepted" },
          agentGuidance: "review_source",
          chasesPaused: false,
        },
      ],
    });
  } finally {
    vi.unstubAllEnvs();
  }
});
it("separates a due review from progress and hides task mutation data", async () => {
  vi.stubEnv(
    "ALLOWED_FOUNDER_EMAILS",
    "first@test.example,second@test.example",
  );
  try {
    const [f] = await db
      .insert(s.followUpActions)
      .values({ ownerUserId: owner, title: "Task", dueDate: now })
      .returning();
    const base = {
      week: "2026-12-14",
      ownerId: owner,
      updatedBy: owner,
      subject: "Sample",
      action: "Review",
      outcome: "Agreement",
    };
    await db.insert(s.weeklyCommitments).values([
      {
        ...base,
        source: "followup",
        sourceId: f.id,
        status: "waiting",
        reviewOn: "2026-12-17",
      },
      { ...base, source: "manual", status: "completed" },
      { ...base, source: "manual", ownerId: other, status: "moved" },
    ]);
    const plan = await runWeeklyTool(
      db,
      "get_weekly_plan",
      { status: "waiting" },
      now,
      owner,
    );
    expect(plan).toMatchObject({
      total: 1,
      counts: { waiting: 1, completed: 1, moved: 0 },
      items: [
        {
          displayStatus: "Waiting",
          agentGuidance: "review_waiting",
          reviewTiming: "today",
          linkedTask: { status: "open" },
        },
      ],
    });
    expect(JSON.stringify(plan)).not.toContain('"version"');
  } finally {
    vi.unstubAllEnvs();
  }
});
