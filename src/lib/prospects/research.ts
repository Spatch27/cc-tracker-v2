import {
  and,
  eq,
  inArray,
  desc,
  lte,
  gt,
  or,
  isNotNull,
  isNull,
} from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
import { directory, type Prospect } from "./watchlist";
import { canonicalSource } from "./intelligence";
import { planWeeks } from "../plan-weeks";
import { z } from "zod";

const f = s.prospectFindings,
  p = s.prospectFindingPreferences;
type Finding = typeof f.$inferSelect;
const day = 86400000;
export const decisionInput = z
  .object({
    findingId: z.string().uuid(),
    decision: z.enum(["saved", "dismissed", "open"]),
  })
  .strict();
export const prospectKey = z.string().regex(/^(person|warm):[0-9a-f-]{36}$/);
export class UnavailablePost extends Error {
  constructor() {
    super(
      "This post is no longer available for planning. Refresh the weekly plan.",
    );
  }
}

function eligible(row: Finding, target: Prospect | undefined, now: Date) {
  if (
    !target ||
    target.identity !== "linked" ||
    row.kind !== "linkedin_post" ||
    Object.values(row.assessments).some((a) => a.signal === "job_move") ||
    row.relevantUntil <= now ||
    row.publishedAt > now
  )
    return false;
  if (!Object.values(row.assessments).some((a) => a.commentAngle?.trim()))
    return false;
  try {
    return canonicalSource(row.sourceUrl, true).sourceKey === row.sourceKey;
  } catch {
    return false;
  }
}
export async function requireAvailablePost(
  db: AppDatabase,
  id: string,
  now: Date,
) {
  const [row] = await db.select().from(f).where(eq(f.id, id));
  if (
    !row ||
    !eligible(row, (await directory(db, now)).targets.get(row.prospectId), now)
  )
    throw new UnavailablePost();
}

async function agentNames(db: AppDatabase) {
  const names = await db
    .select({ id: s.agentIdentities.id, name: s.agentIdentities.name })
    .from(s.agentIdentities);
  return new Map(names.map((a) => [a.id, a.name]));
}
function evidence(row: Finding, names: Map<string, string>) {
  let url: string | null = null;
  try {
    url = canonicalSource(
      row.sourceUrl,
      row.kind === "linkedin_post",
    ).sourceUrl;
  } catch {
    /* Do not link malformed historical URLs. */
  }
  return {
    id: row.id,
    url,
    kind: row.kind,
    author: row.author,
    published: row.publishedAt.toISOString(),
    until: row.relevantUntil.toISOString(),
    provisional: row.prospectId.startsWith("warm:"),
    reports: Object.entries(row.assessments)
      .map(([id, a]) => ({ ...a, agent: names.get(id) ?? "Research agent" }))
      .sort((a, b) => a.observedAt.localeCompare(b.observedAt)),
  };
}

export async function founderPosts(
  db: AppDatabase,
  userId: string | null,
  now = new Date(),
  boundOwner?: string,
) {
  const weeks = planWeeks(now);
  const table = s.weeklyCommitments;
  const planned = db
    .selectDistinct({ id: table.sourceId })
    .from(table)
    .where(
      and(
        eq(table.source, "linkedin"),
        inArray(table.week, [weeks.current, weeks.previous]),
      ),
    )
    .as("planned_posts");
  const [{ targets }, names, rows] = await Promise.all([
    directory(db, now, boundOwner),
    agentNames(db),
    db
      .select({ row: f, decision: p.decision, plannedId: planned.id })
      .from(f)
      .leftJoin(
        p,
        and(
          eq(p.findingId, f.id),
          userId ? eq(p.userId, userId) : isNull(p.userId),
        ),
      )
      .leftJoin(planned, eq(planned.id, f.id))
      .where(
        and(
          eq(f.kind, "linkedin_post"),
          lte(f.publishedAt, now),
          or(
            gt(f.relevantUntil, now),
            eq(p.decision, "saved"),
            isNotNull(planned.id),
          ),
        ),
      )
      .orderBy(f.relevantUntil, f.id),
  ]);
  return rows.flatMap(({ row, decision, plannedId }) => {
    const prospect = targets.get(row.prospectId);
    if (!prospect || prospect.identity !== "linked") return [];
    const live = eligible(row, prospect, now);
    if (!live && !plannedId && decision !== "saved") return [];
    return [
      {
        ...evidence(row, names),
        prospect,
        decision: decision ?? ("open" as const),
        live,
      },
    ];
  });
}
export type Post = Awaited<ReturnType<typeof founderPosts>>[number];

export async function decidePost(
  db: AppDatabase,
  userId: string,
  body: unknown,
  now = new Date(),
) {
  const { findingId, decision } = decisionInput.parse(body);
  if (decision === "open") {
    await db
      .delete(p)
      .where(and(eq(p.userId, userId), eq(p.findingId, findingId)));
  } else {
    await requireAvailablePost(db, findingId, now);
    await db
      .insert(p)
      .values({ userId, findingId, decision, updatedAt: now })
      .onConflictDoUpdate({
        target: [p.userId, p.findingId],
        set: { decision, updatedAt: now },
      });
  }
  return { decision };
}

// Count a source once, even when agents use different casing or submit the same theme.
export function recurringThemes(rows: Finding[], now: Date) {
  const themes = new Map<
    string,
    { label: string; ids: Set<string>; recent: number; previous: number }
  >();
  for (const row of rows) {
    const age = +now - +row.publishedAt;
    if (age < 0 || age >= 90 * day || !row.prospectId.startsWith("person:"))
      continue;
    for (const report of Object.values(row.assessments))
      for (const raw of report.themes) {
        const label = raw.trim().replace(/\s+/g, " "),
          key = label.toLowerCase();
        if (!key) continue;
        const t = themes.get(key) ?? {
          label,
          ids: new Set<string>(),
          recent: 0,
          previous: 0,
        };
        if (t.ids.has(row.id)) continue;
        t.ids.add(row.id);
        if (age < 30 * day) t.recent++;
        else if (age < 60 * day) t.previous++;
        themes.set(key, t);
      }
  }
  return [...themes.values()]
    .filter((t) => t.ids.size >= 2)
    .map((t) => ({ ...t, ids: [...t.ids] }))
    .sort(
      (a, b) =>
        b.recent - a.recent ||
        b.ids.length - a.ids.length ||
        a.label.localeCompare(b.label),
    );
}

export async function researchHistory(
  db: AppDatabase,
  prospectId: string,
  now = new Date(),
) {
  const { targets, aliases } = await directory(db, now);
  if (!targets.has(prospectId)) return null;
  const ids = [
    prospectId,
    ...[...aliases].filter(([, id]) => id === prospectId).map(([key]) => key),
  ];
  const t = s.prospectChecks;
  const [rows, names, checks] = await Promise.all([
    db
      .select()
      .from(f)
      .where(and(inArray(f.prospectId, ids), lte(f.publishedAt, now)))
      .orderBy(desc(f.publishedAt), f.id),
    agentNames(db),
    db
      .selectDistinctOn([t.channel, t.prospectId], {
        source: t.prospectId,
        channel: t.channel,
        status: t.status,
        at: t.checkedAt,
        count: t.findingCount,
      })
      .from(t)
      .where(inArray(t.prospectId, ids))
      .orderBy(t.channel, t.prospectId, desc(t.checkedAt), desc(t.recordedAt)),
  ]);
  return {
    items: rows.map((x) => evidence(x, names)),
    themes: recurringThemes(rows, now),
    checks: checks.map((c) => ({
      ...c,
      provisional: c.source.startsWith("warm:"),
      at: c.at.toISOString(),
    })),
  };
}
export type ResearchHistory = NonNullable<
  Awaited<ReturnType<typeof researchHistory>>
>;

function themeKey(label: string) {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

export async function sharedThemes(
  db: AppDatabase,
  owner: string,
  now = new Date(),
  boundOwner?: string,
) {
  const start = new Date(+now - 90 * day);
  const c = s.prospectChecks;
  const [{ targets, companies, founders }, rows, names, checks] = await Promise.all([
    directory(db, now, boundOwner),
    db
      .select()
      .from(f)
      .where(
        and(
          gt(f.publishedAt, new Date(+now - 90 * day)),
          lte(f.publishedAt, now),
        ),
      )
      .orderBy(desc(f.publishedAt), f.id),
    agentNames(db),
    db
      .selectDistinctOn([c.prospectId, c.channel], {
        prospectId: c.prospectId,
        status: c.status,
      })
      .from(c)
      .where(and(gt(c.checkedAt, start), lte(c.checkedAt, now)))
      .orderBy(
        c.prospectId,
        c.channel,
        desc(c.checkedAt),
        desc(c.recordedAt),
        c.id,
      ),
  ]);
  const visible = (target?: Prospect): target is Prospect =>
    target?.identity === "linked" &&
    (!!boundOwner ||
      owner === "all" ||
      target.memberships.some((m) => m.shared || m.ownerId === owner));
  const companyOwner = boundOwner ?? (owner === "all" ? undefined : owner);
  const allowedCompany = (id: string) => {
    const c = companies.get(id);
    return c && (!companyOwner || companyOwner === c.ownerId) ? c : undefined;
  };
  const companyChecks = checks.filter((c) => allowedCompany(c.prospectId));
  const companyRows = rows.filter((r) => allowedCompany(r.prospectId));
  const companyReviews = companyRows.flatMap((row) => {
    const company = allowedCompany(row.prospectId)!;
    const item = evidence(row, names);
    if (!item.url || row.relevantUntil <= now) return [];
    const reports = item.reports.map((r) => {
      const assessment = r.company!;
      const contact = company.contacts.find(
        (c) => c.id === assessment.decisionMakerId,
      );
      return {
        ...r,
        company: {
          ...assessment,
          decisionMakerId: contact?.id,
          contact: contact?.name,
          remit: contact ? assessment.remit : ("unverified" as const),
        },
      };
    });
    return [
      {
        ...item,
        url: item.url,
        reports,
        prospectId: row.prospectId,
        companyId: company.companyId,
        accountId: company.accountId,
        ownerId: company.ownerId,
        name: company.name,
        warmRoutes: company.warmRoutes.filter(
          (c) => !reports.some((r) => r.company.decisionMakerId === c.id),
        ),
      },
    ];
  });
  const attempted = new Set<string>(),
    completed = new Set<string>();
  let partial = 0,
    failed = 0;
  for (const check of checks) {
    if (!visible(targets.get(check.prospectId))) continue;
    attempted.add(check.prospectId);
    if (check.status === "complete") completed.add(check.prospectId);
    else if (check.status === "partial") partial++;
    else failed++;
  }
  type Entry = {
    person: string;
    name: string;
    company: string | null;
    published: string;
    url: string;
    author: string;
    reports: { agent: string; summary: string }[];
  };
  const groups = new Map<
    string,
    {
      label: string;
      people: Set<string>;
      sources: Set<string>;
      recent: Set<string>;
      previous: Set<string>;
      items: Entry[];
    }
  >();
  const reviews: (Entry & {
    id: string;
    prospectId: string;
    until: string;
    signal: "job_move" | "reconnection" | "commercial" | "context";
    eligibleOwnerIds: string[];
    sourceKind: string;
    interpretation?: string;
  })[] = [];
  const covered = new Set<string>();
  for (const row of rows) {
    const target = targets.get(row.prospectId);
    if (!visible(target)) continue;
    const item = evidence(row, names);
    if (
      !item.url ||
      canonicalSource(row.sourceUrl, row.kind === "linkedin_post").sourceKey !==
        row.sourceKey
    )
      continue;
    covered.add(row.prospectId);
    const report =
      item.reports.find((r) => r.signal === "job_move") ??
      item.reports.find((r) => r.signal) ??
      item.reports[0];
    if (
      report &&
      row.relevantUntil > now &&
      (row.kind !== "linkedin_post" || report.signal)
    ) {
      reviews.push({
        id: row.id,
        prospectId: row.prospectId,
        person: row.prospectId.slice(7),
        name: target.name,
        company: target.company,
        published: item.published,
        until: item.until,
        url: item.url,
        author: item.author,
        eligibleOwnerIds: founders
          .filter((f) => target.memberships.some((m) => m.shared || m.ownerId === f.id))
          .map((f) => f.id),
        sourceKind: row.kind,
        reports: item.reports,
        interpretation: report.interpretation,
        signal: report.signal ?? "context",
      });
    }
    const labels = new Map<string, string>();
    for (const report of item.reports)
      for (const label of report.themes) {
        const k = themeKey(label);
        if (k && !labels.has(k))
          labels.set(k, label.trim().replace(/\s+/g, " "));
      }
    for (const [k, label] of labels) {
      let group = groups.get(k);
      if (!group) {
        group = {
          label,
          people: new Set(),
          sources: new Set(),
          recent: new Set(),
          previous: new Set(),
          items: [],
        };
        groups.set(k, group);
      }
      group.people.add(row.prospectId);
      group.sources.add(row.sourceKey);
      const age = +now - +row.publishedAt;
      if (age < 30 * day) group.recent.add(row.prospectId);
      else if (age < 60 * day) group.previous.add(row.prospectId);
      group.items.push({
        person: row.prospectId.slice(7),
        name: target.name,
        company: target.company,
        published: item.published,
        url: item.url,
        author: item.author,
        reports: item.reports
          .filter((r) => r.themes.some((t) => themeKey(t) === k))
          .map(({ agent, summary }) => ({ agent, summary })),
      });
    }
  }
  const themes = [...groups.values()]
    .filter((g) => g.people.size >= 2 && g.sources.size >= 2)
    .map((g) => ({
      label: g.label,
      people: g.people.size,
      sources: g.sources.size,
      recent: g.recent.size,
      previous: g.previous.size,
      items: g.items,
    }))
    .sort(
      (a, b) =>
        b.recent - a.recent ||
        b.people - a.people ||
        b.sources - a.sources ||
        a.label.localeCompare(b.label),
    );
  const eligible = rows
    .filter(
      (r) => visible(targets.get(r.prospectId)) || allowedCompany(r.prospectId),
    )
    .map((r) => r.id);
  const w = s.weeklyCommitments;
  // A founder's own commitments remain part of their history after a target
  // leaves the directory. Expose aggregate counts only, never inactive evidence.
  const cohort = rows.map(r=>r.id);
  const plans = cohort.length
    ? await db
        .select({
          id: w.sourceId,
          outcome: w.researchOutcome,
          status: w.status,
        })
        .from(w)
        .where(
          and(
            inArray(w.source, ["research", "linkedin"]),
            inArray(w.sourceId, cohort),
            companyOwner ? eq(w.ownerId, companyOwner) : undefined,
          ),
        )
    : [];
  const count = (outcome?: string) =>
    new Set(
      plans
        .filter(
          (p) => !outcome || (p.status === "moved" && p.outcome === outcome),
        )
        .map((p) => p.id),
    ).size;
  return {
    impact: {
      days: 90,
      findings: new Set([...eligible,...plans.map(p=>p.id)]).size,
      planned: count(),
      conversations: count("conversation"),
      meetings: count("meeting"),
      opportunities: count("opportunity"),
    },
    companyCoverage: {
      days: 90,
      attempted: companyChecks.length,
      checked: companyChecks.filter((c) => c.status === "complete").length,
      withFindings: new Set(companyRows.map((r) => r.prospectId)).size,
    },
    companyReviews,
    covered: covered.size,
    themes,
    reviews,
    coverage: {
      days: 90,
      attempted: attempted.size,
      checked: completed.size,
      withFindings: covered.size,
      partialChannels: partial,
      failedChannels: failed,
    },
  };
}
export type SharedThemes = Awaited<ReturnType<typeof sharedThemes>>;
