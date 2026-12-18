import { and, eq, inArray, desc, lte, gt, or, isNotNull } from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
import { directory, type Prospect } from "./watchlist";
import { canonicalSource } from "./intelligence";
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
  userId: string,
  now = new Date(),
) {
  const [{ targets }, names, rows] = await Promise.all([
    directory(db, now),
    agentNames(db),
    db
      .select({ row: f, decision: p.decision })
      .from(f)
      .leftJoin(p, and(eq(p.findingId, f.id), eq(p.userId, userId)))
      .where(
        and(
          eq(f.kind, "linkedin_post"),
          lte(f.publishedAt, now),
          or(gt(f.relevantUntil, now), isNotNull(p.decision)),
        ),
      )
      .orderBy(f.relevantUntil, f.id),
  ]);
  return rows.flatMap(({ row, decision }) => {
    const prospect = targets.get(row.prospectId);
    if (!prospect || prospect.identity !== "linked") return [];
    const live = eligible(row, prospect, now);
    if (!live && decision !== "saved") return [];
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
      .selectDistinctOn([t.channel], {
        channel: t.channel,
        status: t.status,
        at: t.checkedAt,
        count: t.findingCount,
      })
      .from(t)
      .where(eq(t.prospectId, prospectId))
      .orderBy(t.channel, desc(t.checkedAt), desc(t.recordedAt)),
  ]);
  return {
    items: rows.map((x) => evidence(x, names)),
    themes: recurringThemes(rows, now),
    checks: checks.map((c) => ({ ...c, at: c.at.toISOString() })),
  };
}
export type ResearchHistory = NonNullable<
  Awaited<ReturnType<typeof researchHistory>>
>;
