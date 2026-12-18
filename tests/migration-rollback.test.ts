import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it } from "vitest";

// Exercise the PostgreSQL dialect used by the Neon Pool migrator, with real
// transactional DDL and no connection to any external database.
it("rolls back a failed weekly upgrade and can retry without replaying completed work", async () => {
  const pg = new PGlite();
  try {
    const db = drizzle(pg);
    const dialect = new PgDialect();
    const files = readMigrationFiles({ migrationsFolder: "drizzle" }).slice(
      0,
      14,
    );
    const run = (batch: typeof files) =>
      dialect.migrate(batch, Reflect.get(db, "session"), {
        migrationsFolder: "drizzle",
      });
    const state = async () =>
      (
        await pg.query(
          "select count(*)::int as entries, to_regclass('weekly_commitments')::text as weekly, to_regclass('prospect_finding_preferences')::text as prefs from drizzle.__drizzle_migrations",
        )
      ).rows[0];
    await run(files.slice(0, 11));
    const broken = files.map((m, i) =>
      i === 13 ? { ...m, sql: [...m.sql, "select 1/0"] } : m,
    );
    await expect(run(broken)).rejects.toThrow();
    expect(await state()).toEqual({ entries: 11, weekly: null, prefs: null });
    await run(files);
    await run(files);
    expect(await state()).toEqual({
      entries: 14,
      weekly: "weekly_commitments",
      prefs: "prospect_finding_preferences",
    });
  } finally {
    await pg.close();
  }
}, 30000);
