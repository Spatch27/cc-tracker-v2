import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it, vi, beforeAll, afterAll } from "vitest";
import { schema as s, type AppDatabase } from "@/db";
import { readPlan, saveCommitment } from "@/lib/weekly-plan";
import {
  resolveInTransaction,
  withTasks,
  TaskConflict,
  type TaskState,
} from "@/lib/weekly-tasks";
const pg = new PGlite(),
  driver = drizzle(pg),
  db = driver as unknown as AppDatabase;
const now = new Date("2026-12-21T10:00Z"),
  week = "2026-12-21";
let actor: string, other: string;
beforeAll(async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "a@example.org,b@example.org");
  for (const m of readMigrationFiles({ migrationsFolder: "drizzle" }))
    for (const stmt of m.sql) await pg.exec(stmt);
  const users = await db
    .insert(s.users)
    .values([{ email: "a@example.org" }, { email: "b@example.org" }])
    .returning();
  actor = users[0].id;
  other = users[1].id;
}, 30000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});
const resolve = (body: unknown, who = actor) =>
  driver.transaction((tx) =>
    resolveInTransaction(tx as unknown as AppDatabase, who, body, now),
  );
async function setup(source: "warm" | "followup") {
  const [task] =
    source === "warm"
      ? await db
          .insert(s.warmListItems)
          .values({
            fullName: "Sample",
            ownerUserId: actor,
            nextFollowUpDate: now,
            nextAction: "Review",
          })
          .returning()
      : await db
          .insert(s.followUpActions)
          .values({ ownerUserId: actor, title: "Call", dueDate: now })
          .returning();
  const fields = {
    week,
    subject: "Test",
    ownerId: actor,
    action: "Call",
    outcome: "Meeting",
    status: "open",
    evidence: "",
  };
  const row = await saveCommitment(
    db,
    actor,
    { ...fields, mode: "create", source, sourceId: task.id },
    now,
  );
  const get = async () =>
    (await withTasks(db, await readPlan(db, now), actor, now)).rows.find(
      (r) => r.id === row!.id,
    )! as Omit<NonNullable<typeof row>, "opportunityFingerprint"> & {
      task: TaskState;
    };
  const edit = {
    ...fields,
    mode: "edit",
    id: row!.id,
    revision: 1,
    status: "completed",
    evidence: "Done",
  };
  const version = (await get()).task.version;
  return { get, edit, task, body: { ...edit, resolveTask: version } };
}
it("leaves a reminder alone until separately confirmed and never fabricates contact", async () => {
  const { edit, get, body, task } = await setup("warm");
  await saveCommitment(db, actor, edit, now);
  expect((await get()).task.version).toBeTruthy();
  await resolve({ ...body, mode: "resolve", revision: 2 });
  expect((await get()).task.version).toBeUndefined();
  expect(
    (await db.select().from(s.warmListItems)).find((r) => r.id === task.id),
  ).toMatchObject({
    lastContactedAt: null,
    nextFollowUpDate: null,
    nextAction: "Review",
  });
});
it("completes the Gold action once and audits it", async () => {
  const { body, get, task } = await setup("followup");
  await resolve(body);
  expect((await get()).task.label).toContain("completed");
  await expect(resolve(body)).rejects.toThrow(TaskConflict);
  expect(
    (await db.select().from(s.auditEvents)).filter(
      (x) => x.entityId === task.id,
    ),
  ).toHaveLength(1);
});
it("rejects another founder, rolls back an invalid transfer and refuses stale reminders", async () => {
  const { body, get } = await setup("warm");
  await expect(resolve(body, other)).rejects.toThrow(TaskConflict);
  await expect(resolve({ ...body, ownerId: other })).rejects.toThrow(
    TaskConflict,
  );
  await db
    .update(s.warmListItems)
    .set({ nextFollowUpDate: new Date("2027-01-05") });
  await expect(resolve(body)).rejects.toThrow(TaskConflict);
  expect(await get()).toMatchObject({
    revision: 1,
    status: "open",
    ownerId: actor,
  });
});
it("does not resolve flagged follow-ups", async () => {
  const { body, get } = await setup("followup");
  await db.update(s.followUpActions).set({ status: "needs_review" });
  await expect(resolve(body)).rejects.toThrow(TaskConflict);
  expect((await get()).task.version).toBeUndefined();
});
