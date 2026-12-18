import { migrateDatabase } from "../src/db/migrate";
import { config } from "dotenv";

async function main() {
  if (!process.env.DATABASE_URL) {
    config({ path: ".env.local" });
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("DATABASE_URL is not set. Aborting migration.");
    process.exit(1);
  }

  await migrateDatabase(databaseUrl);
  console.log("Drizzle migrations applied cleanly and journal updated.");
}

main().catch((err) => {
  const message =
    err instanceof Error ? err.message : "Failed to apply Drizzle migrations";
  console.error(`Migration failed: ${message}`);
  process.exit(1);
});
