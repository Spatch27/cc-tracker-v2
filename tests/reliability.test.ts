import { it, expect, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { AppDatabase } from "@/db";
import { FolkRestClient } from "@/lib/folk/client";
import { exerciseReliability } from "./fixtures/reliability";
it("mirrors Folk without drift, pauses uncertain replies, resumes 74+79 and retains scoped outcomes", async () => {
  const pg = new PGlite();
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "test@example.org,other@example.org");
  try {
    for (const migration of readMigrationFiles({ migrationsFolder: "drizzle" }))
      for (const sql of migration.sql) await pg.exec(sql);
    expect(
      (await exerciseReliability(drizzle(pg) as unknown as AppDatabase))
        .contactsReadOnce,
    ).toBe(153);
  } finally {
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 45000);
it("aborts an in-flight request at the bulk deadline", async () => {
  const client = new FolkRestClient({
    apiKey: "fake",
    deadlineMs: Date.now() + 100,
    fetchFn: async (_, options) =>
      new Promise<Response>((_, reject) => {
        options?.signal?.addEventListener(
          "abort",
          () => reject(Error("deadline")),
          { once: true },
        );
      }),
  });
  await expect(client.listUsers({ limit: 1 })).rejects.toThrow(/deadline/);
}, 2000);
it("refuses retry delays longer than the remaining sync budget", async () => {
  const fetchFn = vi.fn(
    async () =>
      new Response(null, { status: 429, headers: { "retry-after": "3600" } }),
  );
  const client = new FolkRestClient({
    apiKey: "fake",
    deadlineMs: Date.now() + 45000,
    fetchFn,
  });
  await expect(client.listUsers({ limit: 1 })).rejects.toThrow(/429/);
  expect(fetchFn).toHaveBeenCalledTimes(1);
});
