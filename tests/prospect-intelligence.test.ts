import { decideOpportunity, opportunityInbox } from "@/lib/opportunity-inbox";
import { runWeeklyTool, weeklyTools } from "@/lib/mcp/weekly-tools";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { beforeAll, afterAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
import { runProspectTool, canonicalSource } from "@/lib/prospects/intelligence";
import { handleMcpJsonRpc } from "@/lib/mcp/server";
import {
  founderPosts,
  sharedThemes,
  researchHistory,
  decidePost,
} from "@/lib/prospects/research";
import { saveCommitment, planWeeks, readPlan } from "@/lib/weekly-plan";
import { prospectTools } from "@/lib/mcp/prospect-tools";
const now = new Date("2026-12-18T03:00Z");
const time = (hours: number) => new Date(+now - hours * 3600000).toISOString();
const pg = new PGlite();
const db = drizzle(pg) as unknown as AppDatabase;
let owner: string,
  agent: string,
  second: string,
  person: string,
  key: string,
  unlinked: string;
beforeAll(async () => {
  for (const migration of readMigrationFiles({ migrationsFolder: "drizzle" }))
    for (const sql of migration.sql) await pg.exec(sql);
  owner = (
    await db.insert(s.users).values({ email: "test@example.org" }).returning()
  )[0].id;
  const ids = await db
    .insert(s.agentIdentities)
    .values(
      ["Claude", "Grok"].map((name) => ({
        name,
        tokenPrefix: name,
        tokenHash: name,
        scopes: ["write:intelligence"],
      })),
    )
    .returning();
  agent = ids[0].id;
  second = ids[1].id;
}, 30000);
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await pg.exec(
    "TRUNCATE weekly_commitments,folk_companies_link,folk_people_link,breakfast_events,prospect_findings,prospect_checks CASCADE",
  );
  const company = (
    await db
      .insert(s.folkCompaniesLink)
      .values({ name: "Example", folkCompanyId: "com_1" })
      .returning()
  )[0].id;
  const account = (
    await db
      .insert(s.goldAccounts)
      .values({ ownerUserId: owner, folkCompanyLinkId: company })
      .returning()
  )[0].id;
  person = (
    await db
      .insert(s.folkPeopleLink)
      .values({
        fullName: "Sample Person",
        folkPersonId: "per_1",
        linkedinUrl: "in/sample",
        folkCompanyLinkId: company,
      })
      .returning()
  )[0].id;
  key = "person:" + person;
  await db.insert(s.goldAccountContacts).values({
    folkPersonLinkId: person,
    goldAccountId: account,
    roleCategory: "cmo",
    coverageStatus: "mapped",
  });
  const [ev] = await db
    .insert(s.breakfastEvents)
    .values({ title: "Test", locale: "London", eventDate: new Date(time(-24)) })
    .returning();
  await db
    .insert(s.breakfastInvitations)
    .values({ eventId: ev.id, folkPersonLinkId: person });
  const rows = await db
    .insert(s.warmListItems)
    .values([
      {
        fullName: "Sample Person",
        ownerUserId: owner,
        folkPersonLinkId: person,
      },
      { fullName: "Sample Person", ownerUserId: owner },
    ])
    .returning();
  unlinked = "warm:" + rows[1].id;
});

const companySample = async () => {
  const [c] = await db.select().from(s.folkCompaniesLink);
  return {
    prospectId: "company:" + c.id,
    kind: "announcement",
    author: "Example",
    publishedAt: time(24),
    observedAt: time(1),
    summary: "A division appointed an agency",
    interpretation: "Explore brand coordination",
    sourceUrl: "https://example.org/news",
    company: {
      division: "Home",
      decisionMakerId: person,
      remit: "different_division",
      remitEvidence: "Contact heads Commercial",
    },
  };
};
it("separates web-only company research from personal evidence and restricts ownership", async () => {
  const item = await companySample();
  const other = second;
  const personal = (name: string, args: unknown) =>
    runProspectTool(db, agent, name, args, now, owner);
  expect(await personal(list, { list: "company" })).toMatchObject({
    channel: "web",
    items: [{ prospectId: item.prospectId, contacts: [{ id: person }] }],
  });
  await expect(
    runProspectTool(db, agent, submit, item, now, other),
  ).rejects.toThrow(/inactive/);
  await expect(
    personal(submit, { ...item, kind: "linkedin_post" }),
  ).rejects.toThrow(/web/);
  await expect(
    personal(submit, { ...item, interpretation: undefined }),
  ).rejects.toThrow(/interpretation/);
  expect(
    await personal("batch_submit_prospect_findings", {
      items: [
        { ...item, company: { ...item.company, decisionMakerId: other } },
        item,
        item,
      ],
    }),
  ).toMatchObject({
    results: [
      { status: "error" },
      { status: "created" },
      { status: "duplicate" },
    ],
  });
  const data = {
    prospectId: item.prospectId,
    channel: "web",
    runId: "test",
    status: "complete",
    findingCount: 1,
    checkedAt: time(1),
  };
  await expect(
    personal(check, { ...data, channel: "linkedin" }),
  ).rejects.toThrow(/web/);
  await personal(check, data);
  expect(await personal(read, { prospectId: key })).toMatchObject({
    items: [],
    checks: [],
  });
  expect(await sharedThemes(db, owner, now, owner)).toMatchObject({
    covered: 0,
    coverage: { checked: 0 },
    companyCoverage: { checked: 1 },
    companyReviews: [
      {
        warmRoutes: [],
        reports: [{ company: { remit: "different_division" } }],
      },
    ],
  });
  await db.update(s.folkPeopleLink).set({ contactSuppressed: true });
  expect(await sharedThemes(db, owner, now, owner)).toMatchObject({
    companyReviews: [
      { warmRoutes: [], reports: [{ company: { remit: "unverified" } }] },
    ],
  });
  await db.update(s.goldAccounts).set({ holdUntil: new Date(time(-24)) });
  expect(await personal(list, { list: "company" })).toMatchObject({ total: 0 });
  await expect(personal(read, { prospectId: item.prospectId })).rejects.toThrow(
    /inactive/,
  );
});
it("supports company-only evidence and counts only explicit founder outcomes after planning", async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "test@example.org");
  try {
    const item = await companySample();
    await db.delete(s.goldAccountContacts);
    const { id } = (await call(submit, {
      ...item,
      company: {
        division: "Home",
        remit: "unverified",
        remitEvidence: "No named owner",
      },
    })) as { id: string };
    const result = await runWeeklyTool(
      db,
      "get_weekly_opportunities",
      { kind: "research" },
      now,
      owner,
    );
    expect(result).toMatchObject({
      items: [{ scope: "company", warmRoutes: [{ id: person }] }],
      researchImpact: { planned: 0 },
    });
    const fields = {
      week: planWeeks(now).current,
      ownerId: owner,
      action: "Check",
      subject: "Home",
      outcome: "Meeting",
      status: "waiting",
      evidence: "Asked",
    };
    const create = {
      ...fields,
      reviewOn: "2026-12-21",
      mode: "create",
      source: "research",
      sourceId: id,
    };
    await expect(
      saveCommitment(db, owner, { ...create, researchOutcome: "meeting" }, now),
    ).rejects.toThrow(/moved/);
    const row = await saveCommitment(db, owner, create, now);
    expect(await saveCommitment(db, owner, create, now)).toBeNull();
    expect((await sharedThemes(db, owner, now)).impact).toMatchObject({
      planned: 1,
      meetings: 0,
    });
    await saveCommitment(
      db,
      owner,
      {
        ...fields,
        mode: "edit",
        id: row!.id,
        revision: 1,
        status: "moved",
        evidence: "Met director",
        researchOutcome: "meeting",
      },
      now,
    );
    const later = new Date(+now + 32 * 86400000);
    expect(await sharedThemes(db, owner, later)).toMatchObject({
      companyReviews: [],
      impact: { planned: 1, meetings: 1, conversations: 0, opportunities: 0 },
    });
    await expect(
      saveCommitment(
        db,
        owner,
        { ...create, week: planWeeks(later).current },
        later,
      ),
    ).rejects.toThrow(/current research/);
  } finally {
    vi.unstubAllEnvs();
  }
});

const call = (name: string, args: unknown = {}, id = agent) =>
  runProspectTool(db, id, name, args, now);
const finding = () => ({
  prospectId: key,
  kind: "linkedin_post",
  sourceUrl:
    "https://www.linkedin.com/posts/sample_activity-1234567890123456789-abc?utm_source=test",
  summary: "Mentions AI adoption",
  author: "Sample Person",
  publishedAt: time(24),
  observedAt: time(2),
  interpretation: "Could be exploring training",
  themes: ["AI"],
  commentAngle: "Ask about team adoption",
});
const submit = "submit_prospect_finding",
  read = "get_prospect_intelligence",
  list = "get_prospect_watchlist",
  check = "record_prospect_check",
  opps = "get_engagement_opportunities";
it("combines confirmed cross-list memberships and pages same-name unlinked identities separately", async () => {
  const first = await call(list, { limit: 1 });
  expect(first).toMatchObject({
    total: 2,
    nextCursor: key,
    items: [
      {
        prospectId: key,
        linkedinUrl: "https://www.linkedin.com/in/sample",
        memberships: [
          { list: "gold" },
          { list: "warm" },
          { list: "breakfast" },
        ],
      },
    ],
  });
  expect(await call(list, { after: key })).toMatchObject({
    items: [{ prospectId: unlinked, identity: "unlinked", linkedinUrl: null }],
    nextCursor: null,
  });
  expect(await call(list, { withProfile: true })).toMatchObject({ total: 1 });
});
it("respects holds, job moves, suppression and archived memberships at write and read time", async () => {
  await db.update(s.goldAccounts).set({ holdUntil: new Date(time(-48)) });
  expect(await call(list, { list: "gold" })).toMatchObject({ total: 0 });
  await db.update(s.goldAccounts).set({ holdUntil: null });
  await db.update(s.goldAccountContacts).set({ coverageStatus: "former" });
  expect(await call(list, { list: "gold" })).toMatchObject({ total: 0 });
  await call(submit, finding());
  await db.update(s.folkPeopleLink).set({ contactSuppressed: true });
  expect(await call(opps)).toMatchObject({ items: [] });
  await expect(call(submit, finding())).rejects.toThrow("inactive");
  await db.update(s.warmListItems).set({ status: "parked" });
  expect(await call(list)).toMatchObject({ total: 0 });
});
it("keeps a single canonical source across two agents and does not overwrite original evidence", async () => {
  const first = await call(submit, finding());
  expect(first).toMatchObject({ status: "created" });
  expect(
    await call(submit, { ...finding(), summary: "changed" }),
  ).toMatchObject({ status: "duplicate" });
  const secondReport = {
    ...finding(),
    summary: "Another view",
    sourceUrl:
      "https://linkedin.com/feed/update/urn:li:activity:1234567890123456789/?trk=share",
  };
  expect(await call(submit, secondReport, second)).toMatchObject({
    status: "corroborated",
  });
  const rows = await db.select().from(s.prospectFindings);
  expect(rows).toHaveLength(1);
  expect(rows[0].assessments[agent].summary).toBe(finding().summary);
  expect(rows[0].assessments[second].summary).toBe("Another view");
  expect(await call(opps)).toMatchObject({ items: [{ id: rows[0].id }] });
  expect(await db.select().from(s.outreachActivities)).toHaveLength(0);
  expect(await db.select().from(s.weeklyCommitments)).toHaveLength(0);
});
it("retains expired research and keeps provisional evidence separate after linking", async () => {
  await call(check, {
    prospectId: unlinked,
    channel: "linkedin",
    status: "complete",
    runId: "before-link",
    findingCount: 1,
    checkedAt: time(2),
  });
  await call(submit, { ...finding(), prospectId: unlinked });
  await call(submit, { ...finding(), publishedAt: time(200) });
  expect(await call(opps)).toMatchObject({ items: [] });
  await db
    .update(s.warmListItems)
    .set({ folkPersonLinkId: person })
    .where(eq(s.warmListItems.id, unlinked.slice(5)));
  expect((await researchHistory(db, key, now))?.checks).toMatchObject([
    { provisional: true },
  ]);
  await expect(
    call(submit, { ...finding(), prospectId: unlinked }),
  ).rejects.toThrow("inactive");
  expect(await call(read, { prospectId: key })).toMatchObject({
    checks: [{ provisional: true }],
    items: [{ provisional: true }, { provisional: false }],
  });
  expect(await call(opps)).toMatchObject({ items: [] });
});
it("keeps successful zero-result checks separate from failed or partial checks across channels", async () => {
  const v = {
    prospectId: key,
    channel: "linkedin",
    status: "complete",
    runId: "run1",
    findingCount: 0,
    checkedAt: time(12),
  };
  expect(
    await call(check, { items: [v, { ...v, status: "failed", runId: "bad" }] }),
  ).toMatchObject({ results: [{ status: "recorded" }, { status: "error" }] });
  expect(await call(check, v)).toMatchObject({ status: "duplicate" });
  await expect(call(check, { ...v, findingCount: 1 })).rejects.toThrow(
    "Run ID",
  );
  await call(check, {
    ...v,
    status: "partial",
    runId: "run2",
    note: "incomplete",
    checkedAt: time(6),
  });
  await call(check, {
    ...v,
    status: "failed",
    runId: "run3",
    note: "no access",
    checkedAt: time(2),
  });
  expect(await call(list, { withProfile: true })).toMatchObject({
    items: [
      { lastCheck: { status: "failed" }, lastSuccessfulCheckAt: time(12) },
    ],
  });
  expect(await call(list, { channel: "web", withProfile: true })).toMatchObject(
    { items: [{ lastCheck: null, lastSuccessfulCheckAt: null }] },
  );
});
it("validates sources and dates and gives independent batch results", async () => {
  expect(() =>
    canonicalSource("https://linkedin.com.invalid/posts/x", true),
  ).toThrow();
  expect(() =>
    canonicalSource("https://user:pass@example.com/a", false),
  ).toThrow();
  expect(
    await call("batch_submit_prospect_findings", {
      items: [
        finding(),
        { ...finding(), publishedAt: time(-2) },
        { ...finding(), sourceUrl: "javascript:alert(1)" },
        finding(),
      ],
    }),
  ).toMatchObject({
    results: [
      { status: "created" },
      { status: "error" },
      { status: "error" },
      { status: "duplicate" },
    ],
  });
  await expect(
    call(check, {
      prospectId: key,
      channel: "web",
      status: "failed",
      findingCount: 0,
      checkedAt: time(1),
      runId: "t",
    }),
  ).rejects.toThrow("note");
});
it("exposes only authorised tools and denies writes to existing research agents", async () => {
  const ctx = {
    agent: {
      id: agent,
      name: "Test",
      scopes: ["read:context", "propose:research"],
      revokedAt: null,
    },
    recordAudit: vi.fn(),
  };
  const result = await handleMcpJsonRpc(
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
    ctx,
  );
  const names = (
    result.body?.result as { tools: { name: string }[] }
  ).tools.map((t) => t.name);
  for (const t of prospectTools)
    expect(names.includes(t.name)).toBe(t.requiredScope === "read:context");
  const denied = await handleMcpJsonRpc(
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: submit, arguments: finding() },
    },
    ctx,
  );
  expect(denied.body?.error).toMatchObject({ code: -32003 });
  expect(ctx.recordAudit).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: "denied" }),
  );
});

it("counts distinct confirmed sources per theme over 90 days and preserves every assessment", async () => {
  const post = (id: number, hours: number) => ({
    ...finding(),
    sourceUrl: finding().sourceUrl.replace(
      "1234567890123456789",
      "123456789012345678" + id,
    ),
    themes: ["   AI ", "ai", "Team   capacity"],
    publishedAt: time(hours),
  });
  await call(submit, post(1, 24));
  await call(submit, post(1, 24), second);
  expect((await researchHistory(db, key, now))?.themes).toHaveLength(0);
  await call(submit, post(2, 45 * 24));
  await call(submit, post(3, 91 * 24));
  await call(submit, { ...post(4, 48), prospectId: unlinked });
  const profile = await researchHistory(db, key, now);
  expect(profile?.themes).toHaveLength(2);
  expect(profile?.themes[0]).toMatchObject({ recent: 1, previous: 1 });
  expect(profile?.themes[0].ids).toHaveLength(2);
  expect(profile?.items).toHaveLength(3);
  expect(profile?.items[0].reports).toHaveLength(2);
  expect(await founderPosts(db, owner, now)).toHaveLength(1);
  expect((await researchHistory(db, unlinked, now))?.items[0].provisional).toBe(
    true,
  );
});

it("keeps bookmarks and dismissals personal and supports undo", async () => {
  const [other] = await db
    .insert(s.users)
    .values({ email: "reviewer@example.org" })
    .returning();
  await call(submit, finding());
  const [item] = await founderPosts(db, owner, now);
  const decision = (v: string) =>
    decidePost(db, owner, { decision: v, findingId: item.id }, now);
  await decision("dismissed");
  expect((await founderPosts(db, owner, now))[0].decision).toBe("dismissed");
  expect((await founderPosts(db, other.id, now))[0].decision).toBe("open");
  await decision("open");
  expect((await founderPosts(db, owner, now))[0].decision).toBe("open");
  await decision("saved");
  const later = new Date(time(-192));
  expect(await founderPosts(db, owner, later)).toMatchObject([
    { decision: "saved", live: false },
  ]);
  expect(await founderPosts(db, other.id, later)).toHaveLength(0);
  await expect(
    decidePost(
      db,
      owner,
      { decision: "saved", findingId: item.id, userId: other.id },
      now,
    ),
  ).rejects.toThrow();
});

it("allows one shared weekly commitment per live post and never logs outreach", async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "test@example.org");
  try {
    await call(submit, finding());
    const [post] = await founderPosts(db, owner, now);
    const create = {
      mode: "create",
      week: planWeeks(now).current,
      ownerId: owner,
      source: "linkedin",
      sourceId: post.id,
      subject: "Example",
      action: "Consider a comment",
      outcome: "A response",
      evidence: "",
      status: "open",
    };
    expect(await saveCommitment(db, owner, create, now)).toMatchObject({
      source: "linkedin",
      sourceId: post.id,
      status: "open",
    });
    expect(await saveCommitment(db, owner, create, now)).toBeNull();
    const later = new Date(time(-192));
    expect(await founderPosts(db, owner, later)).toMatchObject([
      { id: post.id, live: false, url: post.url, reports: post.reports },
    ]);
    expect(await founderPosts(db, owner, new Date(time(-24 * 18)))).toEqual([]);
    await expect(
      saveCommitment(
        db,
        owner,
        { ...create, week: planWeeks(later).current },
        later,
      ),
    ).rejects.toThrow("no longer available");
    await db.update(s.folkPeopleLink).set({ contactSuppressed: true });
    expect(await founderPosts(db, owner, now)).toHaveLength(0);
    const row = (await readPlan(db, now)).rows.find(
      (r) => r.sourceId === post.id,
    )!;
    expect(row.suppressed).toBe(true);
    const edit = {
      mode: "edit",
      id: row.id,
      revision: row.revision,
      week: create.week,
      ownerId: owner,
      subject: create.subject,
      action: create.action,
      outcome: create.outcome,
      status: "open",
      evidence: "",
    };
    await expect(saveCommitment(db, owner, edit, now)).rejects.toThrow(
      "Do not contact",
    );
    expect(
      await saveCommitment(
        db,
        owner,
        { ...edit, status: "parked", evidence: "Suppressed" },
        now,
      ),
    ).toMatchObject({ status: "parked" });
    await expect(saveCommitment(db, owner, create, now)).rejects.toThrow(
      "no longer available",
    );
    expect(await db.select().from(s.outreachActivities)).toHaveLength(0);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("keeps articles, provisional findings and posts without an angle out of the weekly feed", async () => {
  await call(submit, {
    ...finding(),
    kind: "article",
    sourceUrl: "https://example.org/news",
  });
  await call(submit, { ...finding(), prospectId: unlinked });
  await call(submit, { ...finding(), commentAngle: undefined });
  expect(await founderPosts(db, owner, now)).toHaveLength(0);
  for (const row of await db.select().from(s.prospectFindings)) {
    await expect(
      decidePost(db, owner, { findingId: row.id, decision: "saved" }, now),
    ).rejects.toThrow("no longer available");
  }
});

async function addProspectForTheme() {
  const [other] = await db
    .insert(s.folkPeopleLink)
    .values({ fullName: "Other", folkPersonId: "per_other" })
    .returning();
  await db.insert(s.warmListItems).values({
    fullName: "Other",
    folkPersonLinkId: other.id,
    ownerUserId: owner,
  });
  return "person:" + other.id;
}
const articleFor = (prospectId: string, days = 40) => ({
  ...finding(),
  prospectId,
  kind: "article",
  sourceUrl: "https://example.org/research",
  publishedAt: time(days * 24),
  themes: [" ai "],
  commentAngle: undefined,
});
it("separates the observation error from publication and expiry boundaries in batches", async () => {
  const web = articleFor(key, 28);
  const result = await call("batch_submit_prospect_findings", {
    items: [
      { ...web, observedAt: new Date(+now + 33000).toISOString() },
      {
        ...web,
        observedAt: new Date(+now + 24000).toISOString(),
        relevantUntil: time(-48),
      },
      { ...web, observedAt: time(29 * 24) },
      { ...web, relevantUntil: web.publishedAt },
      {
        ...web,
        relevantUntil: new Date(+now + 48 * 3600000 + 1).toISOString(),
      },
      { ...web, relevantUntil: time(-48), observedAt: now.toISOString() },
    ],
  });
  expect(result).toMatchObject({
    results: [
      ...[
        "observedAt",
        "observedAt",
        "publishedAt",
        "after publishedAt",
        "30 days",
      ].map((x) => ({ status: "error", error: expect.stringContaining(x) })),
      { status: "created" },
    ],
  });
});
it("keeps web evidence for 30 days, posts for seven and expired evidence in history", async () => {
  await call(submit, articleFor(key, 28));
  await call(submit, finding());
  const data = await sharedThemes(db, owner, now);
  expect(data.reviews).toMatchObject([{ signal: "context", until: time(-48) }]);
  expect((await founderPosts(db, owner, now))[0].until).toBe(time(-144));
  expect((await sharedThemes(db, owner, new Date(time(-48)))).reviews).toEqual(
    [],
  );
  expect((await sharedThemes(db, owner, new Date(time(-48)))).covered).toBe(1);
});
it("keeps sourced job moves out of comment prompts and separates review from themes", async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "test@example.org");
  try {
    await call(submit, {
      ...finding(),
      signal: "job_move",
      publishedAt: time(24 * 21),
      relevantUntil: time(-24),
    });
    expect(await founderPosts(db, owner, now)).toEqual([]);
    expect(await call(opps)).toMatchObject({ items: [] });
    expect(
      await runWeeklyTool(
        db,
        "get_weekly_opportunities",
        { kind: "research" },
        now,
        owner,
      ),
    ).toMatchObject({
      total: 1,
      items: [{ kind: "research", signal: "job_move", prospectId: key }],
      researchCoverageDetails: { checked: 0, withFindings: 1 },
    });
    expect(
      await runWeeklyTool(
        db,
        "get_weekly_opportunities",
        { kind: "theme" },
        now,
        owner,
      ),
    ).toMatchObject({ total: 0 });
    await db
      .update(s.folkPeopleLink)
      .set({ contactSuppressed: true })
      .where(eq(s.folkPeopleLink.id, person));
    expect((await sharedThemes(db, owner, now)).reviews).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
  }
});
it("counts people separately from latest channel outcomes, excluding provisional and stale checks", async () => {
  const other = await addProspectForTheme();
  const base = {
    prospectId: key,
    channel: "web",
    status: "complete",
    findingCount: 0,
    checkedAt: time(12),
    runId: "first",
  };
  for (const v of [
    base,
    { ...base, channel: "linkedin" },
    { ...base, prospectId: other },
    {
      ...base,
      prospectId: other,
      runId: "retry",
      checkedAt: time(1),
      status: "failed",
      note: "blocked",
    },
    {
      ...base,
      prospectId: other,
      channel: "linkedin",
      status: "partial",
      note: "partial",
    },
    { ...base, prospectId: unlinked },
    { ...base, channel: "linkedin", runId: "old", checkedAt: time(91 * 24) },
  ])
    await call(check, v);
  expect((await sharedThemes(db, owner, now)).coverage).toMatchObject({
    attempted: 2,
    checked: 1,
    withFindings: 0,
    failedChannels: 1,
    partialChannels: 1,
  });
  expect(
    (await sharedThemes(db, "all", now, crypto.randomUUID())).coverage.checked,
  ).toBe(0);
});
it("requires distinct people and distinct canonical sources even across agents and memberships", async () => {
  const other = await addProspectForTheme();
  await call(submit, finding());
  await call(submit, { ...finding(), themes: ["ai", "AI"] }, second);
  await call(submit, { ...finding(), prospectId: other });
  expect((await sharedThemes(db, "all", now)).themes).toEqual([]);
  await call(submit, articleFor(other));
  const result = await sharedThemes(db, owner, now);
  expect(result.covered).toBe(2);
  expect(result.themes).toHaveLength(1);
  expect(result.themes[0]).toMatchObject({
    people: 2,
    sources: 2,
    recent: 2,
    previous: 1,
  });
  expect((await sharedThemes(db, crypto.randomUUID(), now)).themes).toEqual([]);
});
it("excludes provisional identities and the 90-day boundary from shared topics", async () => {
  await call(submit, finding());
  await call(submit, articleFor(key));
  await call(submit, articleFor(unlinked));
  await call(submit, articleFor(await addProspectForTheme(), 90));
  expect(await sharedThemes(db, "all", now)).toMatchObject({
    covered: 1,
    themes: [],
  });
});
it("compares distinct prospects by publication date and shows only reports supporting the theme", async () => {
  await call(submit, finding());
  await call(submit, { ...finding(), themes: ["Other topic"] }, second);
  await call(submit, articleFor(await addProspectForTheme(), 30));
  const [theme] = (await sharedThemes(db, "all", now)).themes;
  expect(theme).toMatchObject({
    recent: 1,
    previous: 1,
    sources: 2,
    people: 2,
  });
  expect(theme.items[0].reports).toHaveLength(1);
});

it("only offers live unplanned posts, separates personal decisions and supplies theme evidence", async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "test@example.org");
  try {
    await call(submit, finding());
    await call(submit, articleFor(await addProspectForTheme()));
    const opportunities = (args: unknown) =>
      runWeeklyTool(db, "get_weekly_opportunities", args, now);
    const [post] = await founderPosts(db, owner, now);
    expect(await opportunities({ kind: "theme" })).toMatchObject({
      total: 1,
      items: [{ people: 2, sources: 2, evidence: expect.any(Array) }],
    });
    expect(
      await opportunities({ kind: "linkedin", ownerUserId: owner }),
    ).toMatchObject({ total: 1 });
    await decidePost(
      db,
      owner,
      { findingId: post.id, decision: "dismissed" },
      now,
    );
    expect(
      await opportunities({ kind: "linkedin", ownerUserId: owner }),
    ).toMatchObject({ total: 0 });
    expect(await opportunities({ kind: "linkedin" })).toMatchObject({
      total: 1,
    });
    await db.insert(s.weeklyCommitments).values({
      week: planWeeks(now).current,
      source: "linkedin",
      sourceId: post.id,
      ownerId: owner,
      updatedBy: owner,
      subject: "Test",
      action: "Review",
      outcome: "Reply",
    });
    expect(await opportunities({ kind: "linkedin" })).toMatchObject({
      total: 0,
    });
  } finally {
    vi.unstubAllEnvs();
  }
});
it("requires read:context for discovery and invocation of all three weekly tools", async () => {
  for (const scopes of [["read:context"], ["write:intelligence"]]) {
    const ctx = {
      agent: { id: agent, name: "Test", scopes, revokedAt: null },
      recordAudit: vi.fn(),
    };
    const list = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      ctx,
    );
    const names = (
      list.body?.result as { tools: { name: string }[] }
    ).tools.map((t) => t.name);
    for (const { name } of weeklyTools) {
      expect(names.includes(name)).toBe(scopes.includes("read:context"));
      if (!scopes.includes("read:context")) {
        const res = await handleMcpJsonRpc(
          {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name, arguments: {} },
          },
          ctx,
        );
        expect(res.body?.error).toMatchObject({ code: -32003 });
      }
    }
  }
});

it("limits personal research to owned or explicitly planned people and rechecks after handover", async () => {
  const [b] = await db
    .insert(s.users)
    .values({ email: "other@example.org" })
    .returning();
  const personal = (name: string, args: unknown = {}, founder = b.id) =>
    runProspectTool(db, agent, name, args, now, founder);
  await db.update(s.warmListItems).set({ sharedWithBothFounders: true });
  expect(await personal(list)).toMatchObject({ total: 0 });
  expect(await personal(list, {}, owner)).toMatchObject({ total: 2 });
  await expect(personal(list, { ownerId: owner })).rejects.toThrow(
    "restricted",
  );
  await expect(personal(opps, { ownerId: owner })).rejects.toThrow(
    "restricted",
  );
  await expect(personal(read, { prospectId: key })).rejects.toThrow("inactive");
  await expect(personal(submit, finding())).rejects.toThrow("inactive");
  const [inv] = await db.select().from(s.breakfastInvitations);
  await db.insert(s.weeklyCommitments).values({
    week: planWeeks(now).current,
    ownerId: b.id,
    updatedBy: b.id,
    source: "invitation",
    sourceId: inv.id,
    subject: "Review",
    action: "Ask",
    outcome: "Reply",
  });
  expect(await personal(list)).toMatchObject({
    total: 1,
    items: [{ prospectId: key, researchBasis: "weekly_commitment" }],
  });
  expect(
    await personal("batch_submit_prospect_findings", {
      items: [finding(), { ...finding(), prospectId: unlinked }],
    }),
  ).toMatchObject({ results: [{ status: "created" }, { status: "error" }] });
  const record = {
    prospectId: unlinked,
    channel: "linkedin",
    status: "complete",
    checkedAt: time(1),
    runId: "personal",
    findingCount: 0,
  };
  await expect(personal(check, record)).rejects.toThrow("inactive");
  expect(
    await personal(check, { items: [{ ...record, prospectId: key }, record] }),
  ).toMatchObject({ results: [{ status: "recorded" }, { status: "error" }] });
  expect(await personal(opps)).toMatchObject({ items: [{ prospectId: key }] });
  await db.update(s.weeklyCommitments).set({ status: "parked" });
  expect(await personal(list)).toMatchObject({ total: 0 });
  await db.update(s.weeklyCommitments).set({ status: "open", ownerId: owner });
  expect(await personal(opps)).toMatchObject({ items: [] });
  await expect(personal(submit, finding())).rejects.toThrow("inactive");
  expect(await db.select().from(s.prospectFindings)).toHaveLength(1);
  expect(await db.select().from(s.prospectChecks)).toHaveLength(1);
});
it("requires a personal credential for research writes while allowing operational scopes on personal credentials", async () => {
  for (const [founderUserId, scopes] of [
    [null, ["read:context", "write:intelligence"]],
    [owner, ["read:context"]],
    [
      owner,
      [
        "read:context",
        "write:intelligence",
        "propose:research",
        "draft:message",
        "log:activity",
        "manage:actions",
      ],
    ],
  ] as const) {
    const ctx = {
      agent: {
        id: agent,
        name: "Connection",
        scopes: [...scopes],
        founderUserId,
        revokedAt: null,
      },
      recordAudit: vi.fn(),
    };
    const rpc = (method: string, params = {}) =>
      handleMcpJsonRpc({ jsonrpc: "2.0", id: 1, method, params }, ctx);
    const tools = (
      (await rpc("tools/list")).body?.result as { tools: { name: string }[] }
    ).tools.map((t) => t.name);
    const hasScope = (scope: string) =>
      (scopes as readonly string[]).includes(scope);
    expect(tools.includes(submit)).toBe(
      !!founderUserId && hasScope("write:intelligence"),
    );
    expect(tools).toContain("get_weekly_briefing");
    expect(tools.includes("manage_follow_up_action")).toBe(
      hasScope("manage:actions"),
    );
    expect(tools).toContain("get_contact_warnings");
    expect(tools).toContain("get_agent_access");
    if (!tools.includes(submit))
      expect(
        (await rpc("tools/call", { name: submit, arguments: finding() })).body
          ?.error,
      ).toMatchObject({ code: -32003 });
    if (!tools.includes("manage_follow_up_action"))
      expect(
        (
          await rpc("tools/call", {
            name: "manage_follow_up_action",
            arguments: {},
          })
        ).body?.error,
      ).toMatchObject({ code: -32003 });
  }
});
it("merges dual LinkedIn signals and plans shared themes once with their evidence intact", async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "test@example.org");
  try {
    await call(submit, { ...finding(), signal: "commercial" });
    await call(submit, articleFor(await addProspectForTheme()));
    const inbox = await opportunityInbox(db, owner, "all", now);
    const post = inbox.items.find((x) => x.post)!;
    expect(
      inbox.items.filter((x) => x.sourceId === post.sourceId),
    ).toHaveLength(1);
    const theme = inbox.items.find((x) => x.theme)!;
    const request = {
      week: inbox.week,
      owner: "all",
      ownerId: owner,
      revision: 0,
      decision: "plan",
      action: "Review",
      outcome: "Discuss",
    };
    await decideOpportunity(db, owner, { ...request, key: theme.key }, now);
    await decideOpportunity(db, owner, { ...request, key: post.key }, now);
    expect(await call(opps)).toMatchObject({ items: [] });
    await db.update(s.weeklyCommitments).set({ status: "completed" });
    const nextWeek = new Date(time(-80));
    expect(
      (await opportunityInbox(db, owner, "all", nextWeek)).items.some(
        (x) => x.theme || x.sourceId === post.sourceId,
      ),
    ).toBe(false);
    for (const kind of ["theme", "linkedin", "research"])
      expect(
        await runWeeklyTool(db, "get_weekly_opportunities", { kind }, nextWeek),
      ).toMatchObject({ total: 0 });
    const remaining = await opportunityInbox(db, owner, "all", now);
    expect(
      remaining.items.some((x) => x.sourceId === post.sourceId || x.theme),
    ).toBe(false);
    expect(
      await runWeeklyTool(
        db,
        "get_weekly_opportunities",
        { kind: "theme" },
        now,
      ),
    ).toMatchObject({ total: 0 });
    expect(
      await runWeeklyTool(
        db,
        "get_weekly_opportunities",
        { kind: "linkedin" },
        now,
      ),
    ).toMatchObject({ total: 0 });
  } finally {
    vi.unstubAllEnvs();
  }
});

it("defaults to an eligible research owner in Both and checks confirmation before planning", async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "test@example.org,other6@example.org");
  try {
    const [actor] = await db
      .insert(s.users)
      .values({ email: "other6@example.org" })
      .returning();
    await db.delete(s.breakfastInvitations);
    await call(submit, articleFor(key, 2));
    const inbox = await opportunityInbox(db, actor.id, "all", now);
    const review = inbox.items.find((r) => r.review)!;
    expect(review).toMatchObject({ ownerId: owner, eligibleOwnerIds: [owner] });
    const request = {
      week: inbox.week,
      owner: "all",
      key: review.key,
      revision: 0,
      decision: "confirmed",
      ownerId: actor.id,
      action: "Review",
      outcome: "Meeting",
    };
    await expect(decideOpportunity(db, actor.id, request, now)).rejects.toThrow(
      "founder",
    );
    await decideOpportunity(db, actor.id, { ...request, ownerId: owner }, now);
    await decideOpportunity(
      db,
      actor.id,
      { ...request, ownerId: owner, decision: "plan", revision: 1 },
      now,
    );
    expect(await db.select().from(s.weeklyCommitments)).toMatchObject([
      { ownerId: owner, opportunityFingerprint: review.key },
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
});
it.each(["moved", "completed"])(
  "keeps %s evidence out of later weeks until evidence changes",
  async (status) => {
    vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "test@example.org");
    try {
      await call(submit, articleFor(key, 1));
      const inbox = await opportunityInbox(db, owner, "all", now);
      const item = inbox.items.find((r) => r.review)!;
      const request = {
        week: inbox.week,
        owner: "all",
        key: item.key,
        ownerId: owner,
        action: "Review",
        outcome: "Discuss",
      };
      await decideOpportunity(
        db,
        owner,
        { ...request, decision: "confirmed", revision: 0 },
        now,
      );
      await decideOpportunity(
        db,
        owner,
        { ...request, decision: "plan", revision: 1 },
        now,
      );
      await db.update(s.weeklyCommitments).set({ status });
      const later = new Date(time(-24 * 15));
      const ui = async () =>
        (await opportunityInbox(db, owner, "all", later)).items.filter(
          (r) => r.review,
        );
      const mcp = (decision = "review") =>
        runWeeklyTool(
          db,
          "get_weekly_opportunities",
          { kind: "research", decision },
          later,
          owner,
        );
      expect(await ui()).toHaveLength(0);
      expect(await mcp("confirmed")).toMatchObject({ total: 0 });
      expect(await mcp()).toMatchObject({ total: 0 });
      await call(submit, {
        ...articleFor(key, 1),
        summary: "Repeated submission from the same agent",
      });
      expect(await ui()).toHaveLength(0);
      await call(
        submit,
        { ...articleFor(key, 1), summary: "A new commercial development" },
        second,
      );
      expect(await ui()).toHaveLength(1);
      expect(await mcp()).toMatchObject({ total: 1 });
    } finally {
      vi.unstubAllEnvs();
    }
  },
);
