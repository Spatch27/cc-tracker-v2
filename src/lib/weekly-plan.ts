import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type AppDatabase } from "@/db";
import { directory } from "./prospects/watchlist";
import { requireAvailablePost } from "@/lib/prospects/research";
import { parseAllowedEmails } from "@/lib/auth";
import { londonDay, planWeeks } from "./plan-weeks";
export { planWeeks };
export class PlanInputError extends Error {}

const table = schema.weeklyCommitments;
const sources = {
  gold: schema.goldAccounts,
  followup: schema.followUpActions,
  warm: schema.warmListItems,
  invitation: schema.breakfastInvitations,
  breakfast: schema.breakfastEvents,
};
async function suppressedSources(db: AppDatabase) {
  const person = schema.folkPeopleLink;
  const blocked = new Set<string>();
  await Promise.all(
    (["warm", "followup", "invitation"] as const).map(async (kind) => {
      const source = sources[kind];
      const rows = await db
        .select({ id: source.id })
        .from(source)
        .innerJoin(person, eq(person.id, source.folkPersonLinkId))
        .where(eq(person.contactSuppressed, true));
      for (const row of rows) blocked.add(kind + ":" + row.id);
    }),
  );
  // LinkedIn commitments reference a finding, which stores a namespaced person ID.
  const finding = schema.prospectFindings;
  const posts = await db
    .selectDistinct({ id: finding.id })
    .from(table)
    .innerJoin(finding, eq(table.sourceId, finding.id))
    .innerJoin(
      person,
      eq(finding.prospectId, sql`'person:' || ${person.id}::text`),
    )
    .where(
      and(
        inArray(table.source, ["linkedin", "research"]),
        eq(person.contactSuppressed, true),
      ),
    );
  for (const post of posts) {
    blocked.add("linkedin:" + post.id);
    blocked.add("research:" + post.id);
  }
  return blocked;
}

export async function readPlan(db: AppDatabase, now = new Date()) {
  const weeks = planWeeks(now);
  const rows = await db
    .select()
    .from(table)
    .where(inArray(table.week, [weeks.current, weeks.previous]))
    .orderBy(asc(table.createdAt));
  const blocked = await suppressedSources(db);
  const ids = rows.flatMap((r) =>
    r.source === "research" && r.sourceId ? [r.sourceId] : [],
  );
  const f = schema.prospectFindings;
  const findings = ids.length
    ? await db
        .select({
          id: f.id,
          url: f.sourceUrl,
          until: f.relevantUntil,
          author: f.author,
        })
        .from(f)
        .where(inArray(f.id, ids))
    : [];

  return {
    ...weeks,
    rows: rows.map(({ opportunityFingerprint: _internal, ...row }) => {
      void _internal;
      return {
        ...row,
        research:
          row.source === "research"
            ? findings.find((f) => f.id === row.sourceId)
            : undefined,
        suppressed: blocked.has(row.source + ":" + row.sourceId),
      };
    }),
  };
}

export type Plan = Awaited<ReturnType<typeof readPlan>>;
const required = z.string().trim().min(1).max(500);
const change = z.object({
  week: z.string(),
  ownerId: z.string().uuid(),
  subject: required,
  action: required,
  outcome: required,
  status: z.enum(["open", "waiting", "moved", "completed", "parked"]),
  researchOutcome: z
    .enum(["", "conversation", "meeting", "opportunity"])
    .optional(),
  reviewOn: z.string().date().optional(),
  evidence: z.string().trim().max(1000),
});
const input = z.discriminatedUnion("mode", [
  change
    .extend({
      mode: z.literal("create"),
      source: z.enum([
        "gold",
        "followup",
        "warm",
        "invitation",
        "breakfast",
        "manual",
        "linkedin",
        "research",
      ]),
      sourceId: z.string().uuid().nullable(),
    })
    .strict(),
  change
    .extend({
      mode: z.literal("edit"),
      id: z.string().uuid(),
      revision: z.number().int().positive(),
    })
    .strict(),
]);
export async function saveCommitment(
  db: AppDatabase,
  actor: string,
  body: unknown,
  now = new Date(),
  verifiedThemeId?: string,
  opportunityFingerprint?: string,
) {
  const v = input.parse(body);
  if (v.week !== planWeeks(now).current)
    throw new PlanInputError("This week has changed. Refresh the plan.");
  if (v.status !== "open" && !v.evidence)
    throw new PlanInputError("Add an update before changing status.");
  const [owner] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, v.ownerId));
  if (
    !owner?.isActive ||
    !parseAllowedEmails(process.env.ALLOWED_FOUNDER_EMAILS).includes(
      owner.email.toLowerCase(),
    )
  )
    throw new PlanInputError("Select an active founder.");
  const prior =
    v.mode === "edit"
      ? (await db.select().from(table).where(eq(table.id, v.id)))[0]
      : undefined;
  const source = v.mode === "edit" ? prior : v;
  if (
    v.researchOutcome &&
    (v.status !== "moved" ||
      !["research", "linkedin"].includes(source?.source ?? ""))
  )
    throw new PlanInputError(
      "Record a research outcome only for a moved research commitment.",
    );
  if (
    source?.source === "research" &&
    (v.mode === "create" || prior?.ownerId !== v.ownerId)
  ) {
    const f = schema.prospectFindings;
    if (!source.sourceId) throw new PlanInputError("Select a finding.");
    const [row] = await db.select().from(f).where(eq(f.id, source.sourceId));
    const d = await directory(db, now);
    const p = d.targets.get(row?.prospectId);
    if (
      !row ||
      row.relevantUntil <= now ||
      row.publishedAt > now ||
      !(
        d.companies.get(row.prospectId)?.ownerId === v.ownerId ||
        (p?.identity === "linked" &&
          p.memberships.some((m) => m.ownerId === v.ownerId || m.shared))
      )
    )
      throw new PlanInputError(
        "Select current research available to this founder.",
      );
  }
  if (v.reviewOn && v.status !== "waiting")
    throw new PlanInputError("Only waiting commitments have a review date.");
  if (
    v.reviewOn &&
    v.reviewOn < londonDay(now).toISOString().slice(0, 10) &&
    v.reviewOn !== prior?.reviewOn
  )
    throw new PlanInputError("Choose today or a later review date.");
  const nextReviewOn =
    v.status === "waiting" ? (v.reviewOn ?? prior?.reviewOn ?? null) : null;
  if (v.status === "waiting" && !nextReviewOn)
    throw new PlanInputError("Choose a review date for waiting commitments.");
  const fields = {
    reviewOn: nextReviewOn,
    researchOutcome: v.researchOutcome || null,
    ownerId: v.ownerId,
    subject: v.subject,
    action: v.action,
    outcome: v.outcome,
    status: v.status,
    evidence: v.evidence,
    updatedBy: actor,
    updatedAt: now,
  };
  if (v.mode === "create") {
    if (v.source === "linkedin") {
      if (!v.sourceId) throw new PlanInputError("Missing post.");
      await requireAvailablePost(db, v.sourceId, now);
    } else if (v.source === "manual") {
      if (v.sourceId !== null && v.sourceId !== verifiedThemeId) {
        const [past] = await db
          .select()
          .from(table)
          .where(
            and(
              eq(table.week, planWeeks(now).previous),
              eq(table.source, "manual"),
              eq(table.id, v.sourceId),
            ),
          );
        if (!past || ["moved", "completed"].includes(past.status))
          throw new PlanInputError("Invalid carry-over.");
      }
    } else if (v.source !== "research") {
      if (!v.sourceId) throw new PlanInputError("Missing source.");
      const source = sources[v.source];
      const [row] = await db
        .select({ id: source.id })
        .from(source)
        .where(eq(source.id, v.sourceId));
      if (!row) throw new PlanInputError("Source no longer exists.");
    }
    if (
      ["warm", "followup", "invitation"].includes(v.source) &&
      (await suppressedSources(db)).has(v.source + ":" + v.sourceId)
    )
      throw new PlanInputError(
        "Do not contact. This source cannot be planned.",
      );
    const [created] = await db
      .insert(table)
      .values({
        ...fields,
        opportunityFingerprint,
        week: v.week,
        source: v.source,
        sourceId: v.sourceId,
      })
      .onConflictDoNothing()
      .returning();
    return created ?? null;
  }

  if (
    prior &&
    v.status !== "parked" &&
    (await suppressedSources(db)).has(prior.source + ":" + prior.sourceId)
  )
    throw new PlanInputError("Do not contact. Park this commitment.");
  if (v.status === "moved") {
    if (prior && prior.status !== "moved" && prior.evidence === v.evidence)
      throw new PlanInputError("Describe the new outcome.");
  }
  const [edited] = await db
    .update(table)
    .set({ ...fields, revision: sql`${table.revision} + 1` })
    .where(
      and(
        eq(table.week, v.week),
        eq(table.id, v.id),
        eq(table.revision, v.revision),
      ),
    )
    .returning();
  return edited ?? null;
}
