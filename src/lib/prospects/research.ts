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
  const [{ targets }, rows, names] = await Promise.all([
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
  ]);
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
  const covered = new Set<string>();
  for (const row of rows) {
    const target = targets.get(row.prospectId);
    if (
      target?.identity !== "linked" ||
      (!boundOwner &&
        owner !== "all" &&
        !target.memberships.some((m) => m.shared || m.ownerId === owner))
    )
      continue;
    const item = evidence(row, names);
    if (
      !item.url ||
      canonicalSource(row.sourceUrl, row.kind === "linkedin_post").sourceKey !==
        row.sourceKey
    )
      continue;
    covered.add(row.prospectId);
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
  return { covered: covered.size, themes };
}
export type SharedThemes = Awaited<ReturnType<typeof sharedThemes>>;
