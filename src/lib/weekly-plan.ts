import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type AppDatabase } from "@/db";
import { requireAvailablePost } from "@/lib/prospects/research";
import { parseAllowedEmails } from "@/lib/auth";
import { getEndOfCurrentWeekUtc } from "@/lib/warm-list/rules";

const table = schema.weeklyCommitments;
const sources = {
  gold: schema.goldAccounts,
  followup: schema.followUpActions,
  warm: schema.warmListItems,
  invitation: schema.breakfastInvitations,
  breakfast: schema.breakfastEvents,
};
export function planWeeks(now = new Date()) {
  const monday = getEndOfCurrentWeekUtc(now);
  monday.setUTCDate(monday.getUTCDate() - 6);
  const current = monday.toISOString().slice(0, 10);
  monday.setUTCDate(monday.getUTCDate() - 7);
  return { current, previous: monday.toISOString().slice(0, 10) };
}

export async function readPlan(db: AppDatabase, now = new Date()) {
  const weeks = planWeeks(now);
  const rows = await db
    .select()
    .from(table)
    .where(inArray(table.week, [weeks.current, weeks.previous]))
    .orderBy(asc(table.createdAt));
  return { ...weeks, rows };
}

export type Plan = Awaited<ReturnType<typeof readPlan>>;
const required = z.string().trim().min(1).max(500);
const change = z.object({
  week: z.string(),
  ownerId: z.string().uuid(),
  subject: required,
  action: required,
  outcome: required,
  status: z.enum(["open", "waiting", "moved", "parked"]),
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
) {
  const v = input.parse(body);
  if (v.week !== planWeeks(now).current)
    throw new Error("This week has changed. Refresh the plan.");
  if (v.status !== "open" && !v.evidence)
    throw new Error("Add an update before changing status.");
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
    throw new Error("Select an active founder.");
  const fields = {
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
      if (!v.sourceId) throw new Error("Missing post.");
      await requireAvailablePost(db, v.sourceId, now);
    } else if (v.source === "manual") {
      if (v.sourceId !== null) {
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
        if (!past || past.status === "moved")
          throw new Error("Invalid carry-over.");
      }
    } else {
      if (!v.sourceId) throw new Error("Missing source.");
      const source = sources[v.source];
      const [row] = await db
        .select({ id: source.id })
        .from(source)
        .where(eq(source.id, v.sourceId));
      if (!row) throw new Error("Source no longer exists.");
    }
    const [created] = await db
      .insert(table)
      .values({
        ...fields,
        week: v.week,
        source: v.source,
        sourceId: v.sourceId,
      })
      .onConflictDoNothing()
      .returning();
    return created ?? null;
  }
  if (v.status === "moved") {
    const [prior] = await db.select().from(table).where(eq(table.id, v.id));
    if (prior && prior.status !== "moved" && prior.evidence === v.evidence)
      throw new Error("Describe the new outcome.");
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
