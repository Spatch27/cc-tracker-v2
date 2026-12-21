import { createHash } from "node:crypto";
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema as s, type AppDatabase } from "@/db";
import { planWeeks, saveCommitment, type Plan } from "./weekly-plan";

export type TaskState = {
  state: string;
  answered?: boolean;
  closed?: boolean;
  label: string;
  version?: string;
  action?: string;
};
type Row = Plan["rows"][number];
const follow = s.followUpActions,
  warm = s.warmListItems,
  weekly = s.weeklyCommitments;
type Gold = typeof follow.$inferSelect;
type Warm = typeof warm.$inferSelect;
function describe(
  row: Row,
  task: Gold | Warm | undefined,
  actor: string,
  now: Date,
): TaskState {
  if (!task) return { state: "unavailable", label: "Linked task unavailable" };
  const gold = "dueDate" in task;
  const name = gold ? "Gold follow-up" : "Warm reminder";
  if (gold && task.status !== "open")
    return {
      state: task.status,
      closed: task.status === "completed" || task.status === "cancelled",
      label: name + " · " + task.status.replaceAll("_", " "),
    };
  if (!gold && !["active", "waiting"].includes(task.status))
    return { state: task.status, label: name + " · " + task.status };
  const due = gold ? task.dueDate : task.nextFollowUpDate;
  if (!due)
    return { state: "no_reminder", label: name + " · No reminder scheduled" };
  const when = due.toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const label =
    name + " · " + (gold ? task.title : task.fullName) + " · " + when;
  const state = gold ? "open" : "scheduled";
  const eligible =
    task.ownerUserId === actor || (!gold && task.sharedWithBothFounders);
  if (!eligible || row.ownerId !== actor)
    return { state, label: label + " · Review with owner" };
  if (
    row.suppressed ||
    row.week !== planWeeks(now).current ||
    planWeeks(due).current > row.week
  )
    return { state, label };
  return {
    state,
    label,
    action: gold ? "Complete Gold follow-up" : "Clear Warm reminder",
    version: createHash("sha256")
      .update(
        JSON.stringify([
          row.id,
          task.id,
          task.status,
          task.updatedAt,
          due,
          task.ownerUserId,
          task.folkPersonLinkId,
          gold ? task.title : task.nextAction,
        ]),
      )
      .digest("hex"),
  };
}
export async function withTasks(
  db: AppDatabase,
  plan: Plan,
  actor: string,
  now = new Date(),
) {
  const ids = (source: string) =>
    plan.rows.flatMap((r) =>
      r.source === source && r.sourceId ? [r.sourceId] : [],
    );
  const [gold, reminders, invites] = await Promise.all([
    db
      .select()
      .from(follow)
      .where(inArray(follow.id, ids("followup"))),
    db
      .select()
      .from(warm)
      .where(inArray(warm.id, ids("warm"))),
    db
      .select()
      .from(s.breakfastInvitations)
      .where(inArray(s.breakfastInvitations.id, ids("invitation"))),
  ]);
  return {
    ...plan,
    rows: plan.rows.map((r) => {
      if (r.source === "invitation") {
        const i = invites.find((i) => i.id === r.sourceId);
        return {
          ...r,
          task: {
            state: !i
              ? "unavailable"
              : i.waitlistStatus === "waitlisted"
                ? "waitlisted"
                : i.attendanceOutcome !== "pending"
                  ? i.attendanceOutcome
                  : i.responseStatus,
            answered:
              !!i &&
              (i.waitlistStatus !== "none" ||
                !["no_response", "provisional"].includes(i.responseStatus) ||
                i.attendanceOutcome !== "pending"),
            label:
              "Breakfast invitation · " +
              (i
                ? i.waitlistStatus === "waitlisted"
                  ? "waitlisted"
                  : i.responseStatus.replaceAll("_", " ")
                : "unavailable"),
          },
        };
      }
      if (!["warm", "followup"].includes(r.source)) return r;
      return {
        ...r,
        task: describe(
          r,
          (r.source === "warm" ? reminders : gold).find(
            (t) => t.id === r.sourceId,
          ),
          actor,
          now,
        ),
      };
    }),
  };
}
export class TaskConflict extends Error {}
const request = z
  .object({
    id: z.string().uuid(),
    revision: z.number().int().positive(),
    week: z.string(),
    mode: z.enum(["edit", "resolve"]),
    resolveTask: z.string().length(64),
  })
  .passthrough();
// The caller must wrap the plan, source and audit mutations in one transaction.
export async function resolveInTransaction(
  db: AppDatabase,
  actor: string,
  body: unknown,
  now = new Date(),
) {
  const v = request.parse(body);
  const [row] = await db
    .select()
    .from(weekly)
    .where(eq(weekly.id, v.id))
    .for("update");
  if (
    !row ||
    row.week !== planWeeks(now).current ||
    v.week !== row.week ||
    row.revision !== v.revision ||
    !row.sourceId ||
    !["followup", "warm"].includes(row.source)
  )
    throw new TaskConflict();
  const gold = row.source === "followup";
  const table = gold ? follow : warm;
  const [task] = await db
    .select()
    .from(table)
    .where(eq(table.id, row.sourceId))
    .for("update");
  if (
    !task ||
    describe(
      { ...row, suppressed: false, research: undefined },
      task,
      actor,
      now,
    ).version !== v.resolveTask
  )
    throw new TaskConflict();
  if (task.folkPersonLinkId) {
    const [person] = await db
      .select()
      .from(s.folkPeopleLink)
      .where(eq(s.folkPeopleLink.id, task.folkPersonLinkId))
      .for("share");
    if (!person || person.contactSuppressed) throw new TaskConflict();
  }
  let saved;
  if (v.mode === "resolve") {
    if (!["moved", "completed"].includes(row.status)) throw new TaskConflict();
    [saved] = await db
      .update(weekly)
      .set({ revision: sql`${weekly.revision}+1` })
      .where(and(eq(weekly.id, row.id), eq(weekly.revision, v.revision)))
      .returning();
  } else {
    const { resolveTask: _version, ...edit } = v;
    void _version;
    saved = await saveCommitment(db, actor, edit, now);
  }
  if (
    !saved ||
    saved.ownerId !== actor ||
    !["waiting", "moved", "completed"].includes(saved.status)
  )
    throw new TaskConflict();
  if (gold)
    await db
      .update(follow)
      .set({ status: "completed", completedAt: now, updatedAt: now })
      .where(eq(follow.id, task.id));
  else
    await db
      .update(warm)
      .set({ nextFollowUpDate: null, updatedAt: now })
      .where(eq(warm.id, task.id));
  await db.insert(s.auditEvents).values({
    actorType: "human",
    actorUserId: actor,
    action: gold ? "weekly_followup_completed" : "weekly_reminder_cleared",
    entityType: gold ? "follow_up_action" : "warm_list_item",
    entityId: task.id,
    source: "weekly_plan",
    metadataJson: { commitmentId: row.id, revision: saved.revision },
    previousValueJson:
      "dueDate" in task
        ? { status: task.status }
        : { nextFollowUpDate: task.nextFollowUpDate },
    newValueJson: gold ? { status: "completed" } : { nextFollowUpDate: null },
    outcome: "succeeded",
  });
  return saved;
}
export async function resolveLinkedTask(actor: string, body: unknown) {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    return await drizzle(pool, { schema: s }).transaction((tx) =>
      resolveInTransaction(tx as unknown as AppDatabase, actor, body),
    );
  } finally {
    await pool.end();
  }
}
