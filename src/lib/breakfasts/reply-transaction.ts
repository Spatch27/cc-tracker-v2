import { Pool } from "@neondatabase/serverless";
import { NeonHttpDatabase } from "drizzle-orm/neon-http";
import { drizzle } from "drizzle-orm/neon-serverless";
import { eq } from "drizzle-orm";
import { schema, type AppDatabase } from "@/db";

// Serialize seat allocation for the event. Keep the review, invitation,
// history and audit together even if the last insert fails.
export async function withReplyTransaction<T>(
  db: AppDatabase,
  eventId: string,
  run: (tx: AppDatabase) => Promise<T>,
) {
  const pool =
    db instanceof NeonHttpDatabase
      ? new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
      : null;
  try {
    const client = pool ? drizzle(pool, { schema }) : db;
    return await client.transaction(async (tx) => {
      const locked = tx as unknown as AppDatabase;
      await locked
        .select({ id: schema.breakfastEvents.id })
        .from(schema.breakfastEvents)
        .where(eq(schema.breakfastEvents.id, eventId))
        .for("update");
      return run(locked);
    });
  } finally {
    if (pool) await pool.end();
  }
}
