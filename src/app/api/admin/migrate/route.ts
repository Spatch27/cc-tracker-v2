import { migrateDatabase } from "@/db/migrate";
import { AuthError } from "@/lib/auth";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { recordAuditEvent } from "@/lib/governance/audit";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const founder = await requireFounderSession();
    const url = process.env.DATABASE_URL?.trim();
    if (!url) {
      return Response.json(
        { error: "DATABASE_URL is not configured in environment variables." },
        { status: 503 },
      );
    }

    await migrateDatabase(url);

    try {
      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "database_migrations_applied",
        entityType: "database",
        outcome: "succeeded",
      });
    } catch {
      // Non-fatal if founder row was not yet created prior to migration.
    }

    return Response.json({
      ok: true,
      message: "Postgres schema is up to date.",
    });
  } catch (err) {
    if (err instanceof AuthError) return errorResponse(err);
    return Response.json(
      {
        error:
          "Migration unavailable. Check the migration journal before retrying.",
      },
      { status: 503 },
    );
  }
}
