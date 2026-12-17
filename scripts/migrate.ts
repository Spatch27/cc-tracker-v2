import path from "node:path";
import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { migrate } from "drizzle-orm/neon-http/migrator";

async function main() {
  if (!process.env.DATABASE_URL) {
    config({ path: ".env.local" });
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("DATABASE_URL is not set. Aborting migration.");
    process.exit(1);
  }

  const sql = neon(databaseUrl);
  const db = drizzle(sql);
  const migrationsFolder = path.join(process.cwd(), "drizzle");

  await migrate(db, { migrationsFolder });
  console.log("Drizzle migrations applied cleanly and journal updated.");
}

main().catch((err) => {
  const message =
    err instanceof Error ? err.message : "Failed to apply Drizzle migrations";
  console.error(`Migration failed: ${message}`);
  process.exit(1);
});
