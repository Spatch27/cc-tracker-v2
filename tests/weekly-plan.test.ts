import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it, vi } from "vitest";
import { schema, type AppDatabase } from "@/db";
import { readPlan, saveCommitment, planWeeks } from "@/lib/weekly-plan";

it("rolls over at UK midnight during BST", () => {
  expect(planWeeks(new Date("2027-07-04T22:59:59Z")).current).toBe(
    "2027-06-28",
  );
  expect(planWeeks(new Date("2027-07-04T23:00:00Z")).current).toBe(
    "2027-07-05",
  );
});
it("keeps Sunday and Monday in separate plans across the year boundary", () => {
  expect(planWeeks(new Date("2027-01-03T23:59:59Z")).current).toBe(
    "2026-12-28",
  );
  expect(planWeeks(new Date("2027-01-04T00:00:00Z"))).toEqual({
    current: "2027-01-04",
    previous: "2026-12-28",
  });
});

it("persists founder decisions, checks evidence, protects concurrent edits and keeps prior weeks intact", async () => {
  const pg = new PGlite();
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "a@example.org,b@example.org");
  try {
    for (const migration of readMigrationFiles({
      migrationsFolder: "drizzle",
    })) {
      for (const stmt of migration.sql) await pg.exec(stmt);
    }
    const db = drizzle(pg) as unknown as AppDatabase;
    const [a, b, c] = await db
      .insert(schema.users)
      .values(["a", "b", "c"].map((n) => ({ email: n + "@example.org" })))
      .returning();
    const now = new Date("2026-12-17T13:00Z");
    const create = {
      week: "2026-12-14",
      mode: "create",
      source: "manual",
      sourceId: null,
      subject: "Sample",
      action: "Ask for dates",
      outcome: "Date agreed",
      ownerId: a.id,
      status: "open",
      evidence: "",
    };
    const save = (v: unknown) => saveCommitment(db, a.id, v, now);
    await expect(save({ ...create, ownerId: c.id })).rejects.toThrow(
      "active founder",
    );
    await expect(
      save({ ...create, source: "warm", sourceId: a.id }),
    ).rejects.toThrow("Source");
    await expect(save({ ...create, week: "2026-12-07" })).rejects.toThrow(
      "week",
    );
    const [blocked] = await db
      .insert(schema.folkPeopleLink)
      .values({
        folkPersonId: "blocked",
        fullName: "Suppressed",
        contactSuppressed: true,
      })
      .returning();
    const [warm] = await db
      .insert(schema.warmListItems)
      .values({ fullName: "Suppressed", folkPersonLinkId: blocked.id })
      .returning();
    const [task] = await db
      .insert(schema.followUpActions)
      .values({
        ownerUserId: a.id,
        folkPersonLinkId: blocked.id,
        dueDate: now,
        title: "Review",
      })
      .returning();
    await expect(
      save({ ...create, source: "warm", sourceId: warm.id }),
    ).rejects.toThrow("Do not contact");
    await expect(
      save({ ...create, source: "followup", sourceId: task.id }),
    ).rejects.toThrow("Do not contact");
    const waiting = {
      ...create,
      status: "waiting",
      evidence: "Asked for dates",
      reviewOn: "2026-12-21",
    };
    await expect(
      save({ ...waiting, reviewOn: "2026-02-30" }),
    ).rejects.toThrow();
    await expect(save({ ...waiting, status: "open" })).rejects.toThrow(
      "review date",
    );
    await expect(save({ ...waiting, reviewOn: "2026-12-16" })).rejects.toThrow(
      "today",
    );
    await expect(
      save({ ...waiting, reviewOn: undefined }),
    ).rejects.toThrow("review date");
    const pending = await save(waiting);
    expect(pending?.reviewOn).toBe(waiting.reviewOn);
    const finish = {
      mode: "edit",
      id: pending!.id,
      revision: pending!.revision,
      ownerId: a.id,
      week: create.week,
      subject: create.subject,
      action: create.action,
      outcome: create.outcome,
      status: "completed",
    };
    await expect(save({ ...finish, evidence: "" })).rejects.toThrow("update");
    await expect(
      save({ ...finish, evidence: "No further action required" }),
    ).resolves.toMatchObject({ status: "completed", reviewOn: null });
    const row = await save(create);
    const edit = {
      week: create.week,
      mode: "edit",
      id: row!.id,
      revision: 1,
      subject: "Sample",
      action: create.action,
      outcome: create.outcome,
      ownerId: b.id,
      status: "waiting",
      reviewOn: "2026-12-21",
      evidence: "Sent",
    };
    expect((await save(edit))?.status).toBe("waiting");
    expect(await save(edit)).toBeNull();
    await expect(
      save({
        ...edit,
        reviewOn: undefined,
        revision: 2,
        status: "moved",
        evidence: " ",
      }),
    ).rejects.toThrow("update");
    await expect(
      save({ ...edit, reviewOn: undefined, revision: 2, status: "moved" }),
    ).rejects.toThrow("outcome");
    const moved = await save({
      ...edit,
      reviewOn: undefined,
      revision: 2,
      status: "moved",
      evidence: "Client agreed Friday",
    });
    expect(moved).toMatchObject({
      ownerId: b.id,
      status: "moved",
      reviewOn: null,
      revision: 3,
    });
    const late = await save(create);
    const next = new Date("2026-12-21T13:00Z");
    const carry = { ...create, week: "2026-12-21", sourceId: late!.id };
    await expect(
      saveCommitment(db, b.id, { ...carry, sourceId: pending!.id }, next),
    ).rejects.toThrow();
    await saveCommitment(db, b.id, carry, next);
    expect(await saveCommitment(db, a.id, carry, next)).toBeNull();
    expect((await readPlan(db, next)).rows).toHaveLength(4);
    expect(
      (await readPlan(db, new Date("2026-12-28T13:00Z"))).rows,
    ).toHaveLength(1);
  } finally {
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 30000);
