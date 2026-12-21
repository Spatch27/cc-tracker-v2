import {
  decisionFor,
  resolvedEvidence,
  preferences,
  findingKey,
  alreadyPlanned,
} from "../opportunity-preferences";
import { londonDay, planWeeks } from "../plan-weeks";
import { createHash } from "node:crypto";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema as s, type AppDatabase } from "@/db";
import { directory, linkedinHost, watchlist } from "./watchlist";

const day = 86400000;
const text = (max: number) => z.string().trim().min(1).max(max);
const key = z.string().regex(/^(person|warm|company):[0-9a-f-]{36}$/);
const channel = z.enum(["linkedin", "web"]);
const date = z.string().datetime({ offset: true });
const page = { limit: z.number().int().min(1).max(100).default(25) };
const watch = z
  .object({
    ...page,
    after: key.optional(),
    channel: channel.optional(),
    ownerId: z.string().uuid().optional(),
    list: z.enum(["warm", "gold", "breakfast", "company"]).optional(),
    withProfile: z.boolean().optional(),
  })
  .strict();
const check = z
  .object({
    prospectId: key,
    channel,
    checkedAt: date,
    status: z.enum(["complete", "partial", "failed"]),
    findingCount: z.number().int().min(0).max(10000),
    runId: text(120),
    note: text(500).optional(),
  })
  .strict();
const finding = z
  .object({
    prospectId: key,
    kind: z.enum(["linkedin_post", "article", "announcement", "other"]),
    sourceUrl: text(2048).url(),
    author: text(180),
    publishedAt: date,
    observedAt: date,
    relevantUntil: date.optional(),
    signal: z.enum(["job_move", "reconnection", "commercial"]).optional(),
    company: z
      .object({
        division: text(160),
        decisionMakerId: z.string().uuid().optional(),
        remit: z.enum(["confirmed", "unverified", "different_division"]),
        remitEvidence: text(500),
      })
      .strict()
      .optional(),
    summary: text(1500),
    interpretation: text(1000).optional(),
    themes: z.array(text(70)).max(10).default([]),
    commentAngle: text(700).optional(),
  })
  .strict();
const history = z
  .object({
    prospectId: key,
    ...page,
    offset: z.number().int().nonnegative().default(0),
  })
  .strict();
const opportunities = z
  .object({
    ...page,
    offset: z.number().int().nonnegative().default(0),
    ownerId: z.string().uuid().optional(),
  })
  .strict();
const f = s.prospectFindings,
  t = s.prospectChecks;
class Invalid extends Error {}
function parse<T extends z.ZodTypeAny>(schema: T, args: unknown): z.output<T> {
  const v = schema.safeParse(args);
  if (!v.success)
    throw new Invalid(
      "Invalid input. Check " +
        v.error.issues.map((x) => x.path.join(".") || "fields").join(", "),
    );
  return v.data;
}
export function canonicalSource(raw: string, post: boolean) {
  const u = new URL(raw);
  if (
    !["http:", "https:"].includes(u.protocol) ||
    !u.hostname.includes(".") ||
    u.username ||
    u.password ||
    u.port
  )
    throw new Invalid("Use a public web URL without credentials.");
  u.hash = "";
  for (const k of [...u.searchParams.keys()])
    if (
      /^(utm_.*|trk|trackingId|fbclid|gclid|lipi|originalSubdomain)$/i.test(k)
    )
      u.searchParams.delete(k);
  u.searchParams.sort();
  const linkedin = linkedinHost(u.hostname);
  const activity = linkedin
    ? decodeURIComponent(u.pathname).match(
        /(?:activity[-:]|ugcPost:|share:)(\d{10,24})(?!\d)/i,
      )?.[1]
    : null;
  if (
    post &&
    (!linkedin ||
      !activity ||
      !/^\/(posts\/[^/]+|feed\/update\/urn(?::|%3A)li(?::|%3A).+)/i.test(
        u.pathname,
      ))
  )
    throw new Invalid("Supply a direct LinkedIn post URL.");
  if (linkedin) {
    u.hostname = "www.linkedin.com";
    u.protocol = "https:";
    if (activity) u.search = "";
  }
  const sourceKey = createHash("sha256")
    .update(activity ? "linkedin:" + activity : u.href)
    .digest("hex");
  return { sourceKey, sourceUrl: u.href };
}
type Directory = Awaited<ReturnType<typeof directory>>;
function validTarget(d: Directory, id: string) {
  if (!d.targets.has(id) && !d.companies.has(id))
    throw new Invalid("Unknown or inactive prospect. Refresh the watchlist.");
}
async function storeFinding(
  db: AppDatabase,
  d: Directory,
  agentId: string,
  args: unknown,
  now: Date,
) {
  const v = parse(finding, args);
  validTarget(d, v.prospectId);
  const company = d.companies.get(v.prospectId);
  if (company) {
    const a = v.company;
    if (
      !a ||
      !v.interpretation ||
      v.kind === "linkedin_post" ||
      v.commentAngle ||
      (v.signal && v.signal !== "commercial")
    )
      throw new Invalid(
        "Company findings require web evidence, division, remit and commercial interpretation.",
      );
    if (
      (a.decisionMakerId || a.remit !== "unverified") &&
      !company.contacts.some((p) => p.id === a.decisionMakerId)
    )
      throw new Invalid(
        "Select a current mapped contact or leave the remit unverified.",
      );
  } else if (v.company)
    throw new Invalid("Use a company watchlist ID for company research.");
  const publishedAt = new Date(v.publishedAt),
    observed = new Date(v.observedAt);
  const relevantUntil = v.relevantUntil
    ? new Date(v.relevantUntil)
    : new Date(+publishedAt + (v.kind === "linkedin_post" ? 7 : 30) * day);
  if (observed > now)
    throw new Invalid(
      "observedAt is in the future. Use the actual observation time without rounding up.",
    );
  if (publishedAt > observed)
    throw new Invalid("publishedAt must be on or before observedAt.");
  if (relevantUntil <= publishedAt)
    throw new Invalid("relevantUntil must be after publishedAt.");
  if (+relevantUntil > +publishedAt + 30 * day)
    throw new Invalid("relevantUntil cannot exceed 30 days from publishedAt.");
  const { sourceKey, sourceUrl } = canonicalSource(
    v.sourceUrl,
    v.kind === "linkedin_post",
  );
  const assessments = {
    [agentId]: {
      observedAt: observed.toISOString(),
      signal: v.signal,
      company: v.company,
      summary: v.summary,
      interpretation: v.interpretation,
      themes: [...new Set(v.themes)],
      commentAngle: v.commentAngle,
    },
  };
  const where = and(eq(f.prospectId, v.prospectId), eq(f.sourceKey, sourceKey));
  const [created] = await db
    .insert(f)
    .values({
      prospectId: v.prospectId,
      sourceKey,
      sourceUrl,
      author: v.author,
      kind: v.kind,
      publishedAt,
      relevantUntil,
      firstAgentId: agentId,
      assessments,
    })
    .onConflictDoNothing()
    .returning({ id: f.id });
  if (created) return { id: created.id, status: "created" };
  // Keep the first evidence and expiry. Merge a second agent's assessment atomically.
  const [merged] = await db
    .update(f)
    .set({
      assessments: sql`${f.assessments} || ${JSON.stringify(assessments)}::jsonb`,
    })
    .where(and(where, sql`not jsonb_exists(${f.assessments}, ${agentId})`))
    .returning({ id: f.id });
  if (merged) return { id: merged.id, status: "corroborated" };
  const [prior] = await db.select({ id: f.id }).from(f).where(where);
  return { id: prior.id, status: "duplicate" };
}
async function recordCheck(
  db: AppDatabase,
  d: Directory,
  agentId: string,
  args: unknown,
  now: Date,
) {
  const v = parse(check, args);
  if (v.prospectId.startsWith("company:") && v.channel !== "web")
    throw new Invalid("Company checks are web only.");
  const checkedAt = new Date(v.checkedAt);
  if (
    checkedAt > now ||
    (v.status === "failed" && v.findingCount !== 0) ||
    (v.status !== "complete" && !v.note)
  )
    throw new Invalid(
      "Incomplete checks need a note. Failed checks must have zero findings. Check the timestamp.",
    );
  validTarget(d, v.prospectId);
  const [row] = await db
    .insert(t)
    .values({ ...v, agentId, checkedAt })
    .onConflictDoNothing()
    .returning({ id: t.id });
  if (row) return { id: row.id, status: "recorded" };
  const [prior] = await db
    .select()
    .from(t)
    .where(
      and(
        eq(t.agentId, agentId),
        eq(t.prospectId, v.prospectId),
        eq(t.channel, v.channel),
        eq(t.runId, v.runId),
      ),
    );
  if (
    prior.status !== v.status ||
    prior.findingCount !== v.findingCount ||
    +prior.checkedAt !== +checkedAt ||
    prior.note !== (v.note ?? null)
  )
    throw new Invalid("Run ID already used for different check data.");
  return { id: prior.id, status: "duplicate" };
}

function present(row: typeof f.$inferSelect) {
  return {
    id: row.id,
    prospectId: row.prospectId,
    sourceUrl: row.sourceUrl,
    author: row.author,
    kind: row.kind,
    publishedAt: row.publishedAt,
    relevantUntil: row.relevantUntil,
    assessments: Object.entries(row.assessments).map(([agentId, a]) => ({
      agentId,
      ...a,
    })),
  };
}
async function intelligence(
  db: AppDatabase,
  args: unknown,
  now: Date,
  boundOwner?: string,
) {
  const v = parse(history, args),
    d = await directory(db, now, boundOwner);
  validTarget(d, v.prospectId);
  // Keep provisional evidence labelled separately after a confirmed Warm link.
  const ids = [
    v.prospectId,
    ...[...d.aliases]
      .filter(([, target]) => target === v.prospectId)
      .map(([alias]) => alias),
  ];
  const rows = await db
    .select()
    .from(f)
    .where(inArray(f.prospectId, ids))
    .orderBy(desc(f.publishedAt), f.id)
    .limit(v.limit + 1)
    .offset(v.offset);
  const checks = await db
    .select()
    .from(t)
    .where(inArray(t.prospectId, ids))
    .orderBy(desc(t.checkedAt), t.id)
    .limit(10);
  return {
    prospect: d.targets.get(v.prospectId) ?? d.companies.get(v.prospectId),
    checks: checks.map((c) => ({
      ...c,
      provisional: c.prospectId.startsWith("warm:"),
    })),
    items: rows.slice(0, v.limit).map((row) => ({
      ...present(row),
      provisional: row.prospectId.startsWith("warm:"),
    })),
    nextOffset: rows.length > v.limit ? v.offset + v.limit : null,
  };
}
async function engagement(
  db: AppDatabase,
  args: unknown,
  now: Date,
  boundOwner?: string,
) {
  const v = parse(opportunities, args),
    d = await directory(db, now, boundOwner);
  const ids = [...d.targets.values()]
    .filter(
      (x) =>
        x.identity === "linked" &&
        (boundOwner ||
          !v.ownerId ||
          x.memberships.some((m) => m.ownerId === v.ownerId || m.shared)),
    )
    .map((x) => x.prospectId);
  const candidates = ids.length
    ? await db
        .select()
        .from(f)
        .where(
          and(
            inArray(f.prospectId, ids),
            eq(f.kind, "linkedin_post"),
            gt(f.relevantUntil, now),
            sql`not jsonb_path_exists(${f.assessments}, '$.* ? (@.signal == "job_move")')`,
            sql`jsonb_path_exists(${f.assessments}, '$.*.commentAngle')`,
          ),
        )
        .orderBy(f.relevantUntil, f.id)
    : [];
  const userId = boundOwner ?? v.ownerId ?? null;
  const w = s.weeklyCommitments;
  const p = s.prospectFindingPreferences;
  const [current, choices, legacy, resolved] = await Promise.all([
    db
      .select({ source: w.source, sourceId: w.sourceId })
      .from(w)
      .where(eq(w.week, planWeeks(now).current)),
    preferences(db, userId),
    userId
      ? db.select({ id: p.findingId }).from(p).where(eq(p.userId, userId))
      : [],
    resolvedEvidence(db, planWeeks(now).current),
  ]);
  const day = londonDay(now).toISOString().slice(0, 10);
  const rows = candidates
    .filter(
      (row) =>
        row.publishedAt <= now &&
        !resolved(
          findingKey({ id: row.id, reports: Object.values(row.assessments) }),
          { id: row.id, reports: Object.values(row.assessments) },
        ) &&
        !alreadyPlanned(current, { source: "linkedin", sourceId: row.id }) &&
        decisionFor(
          choices.get(
            findingKey({ id: row.id, reports: Object.values(row.assessments) }),
          ),
          day,
          legacy.some((x) => x.id === row.id) ? "dismissed" : "review",
        ) === "review",
    )
    .slice(v.offset, v.offset + v.limit + 1);
  return {
    items: rows.slice(0, v.limit).map((row) => ({
      ...present(row),
      prospect: d.targets.get(row.prospectId),
    })),
    nextOffset: rows.length > v.limit ? v.offset + v.limit : null,
  };
}
export async function runProspectTool(
  db: AppDatabase,
  agentId: string,
  name: string,
  args: unknown,
  now = new Date(),
  boundOwner?: string,
) {
  try {
    if (
      boundOwner &&
      args &&
      typeof args === "object" &&
      "ownerId" in args &&
      args.ownerId !== boundOwner
    )
      throw new Invalid("This connection is restricted to its founder.");
    switch (name) {
      case "get_prospect_watchlist": {
        const options = parse(watch, args);
        const company = options.list === "company";
        if (company && (options.channel === "linkedin" || options.withProfile))
          throw new Invalid("Company checks are web only.");
        return await watchlist(
          db,
          now,
          {
            ...options,
            channel: options.channel ?? (company ? "web" : "linkedin"),
          },
          boundOwner,
        );
      }
      case "submit_prospect_finding":
        return await storeFinding(
          db,
          await directory(db, now, boundOwner),
          agentId,
          args,
          now,
        );
      case "record_prospect_check":
      case "batch_submit_prospect_findings": {
        const checks = name === "record_prospect_check";
        if (checks && !(args && typeof args === "object" && "items" in args))
          return await recordCheck(
            db,
            await directory(db, now, boundOwner),
            agentId,
            args,
            now,
          );
        const { items } = parse(
          z.object({ items: z.array(z.unknown()).min(1).max(50) }).strict(),
          args,
        );
        const d = await directory(db, now, boundOwner),
          results = [];
        for (const [index, item] of items.entries()) {
          try {
            const write = checks ? recordCheck : storeFinding;
            results.push({
              index,
              ...(await write(db, d, agentId, item, now)),
            });
          } catch (error) {
            results.push({
              index,
              status: "error",
              error:
                error instanceof Invalid
                  ? error.message
                  : "Could not store this item.",
            });
          }
        }
        return { results };
      }

      case "get_prospect_intelligence":
        return await intelligence(db, args, now, boundOwner);
      case "get_engagement_opportunities":
        return await engagement(db, args, now, boundOwner);
      default:
        throw new Invalid("Unknown prospect tool.");
    }
  } catch (error) {
    if (error instanceof Invalid) throw error;
    throw new Error(
      "Prospect intelligence unavailable. Check the input and retry.",
    );
  }
}
