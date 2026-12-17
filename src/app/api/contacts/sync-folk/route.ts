import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import { acquireSyncLock, markSyncRunFailed } from "@/lib/folk/sync-status";
import { syncTrackerContactsInteractions } from "@/lib/relationships/sync-person-interactions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bulkContactSyncSchema = z
  .object({
    excludeGoldActiveContacts: z.boolean().optional(),
    batchSize: z.number().int().min(1).max(300).optional(),
    maxPagesPerContact: z.number().int().min(1).max(5).optional(),
    staleAfterMinutes: z.number().int().min(0).max(1440).optional(),
  })
  .optional();

export async function POST(request: Request) {
  let lockRunId: string | null = null;
  const db = isDatabaseConfigured() ? getDb() : null;

  try {
    const founder = await requireFounderSession();
    if (!db) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const folkClient = createFolkClientFromEnv();
    if (!folkClient) {
      return Response.json(
        { error: "FOLK_API_KEY is not configured" },
        { status: 503 },
      );
    }

    let body: z.infer<typeof bulkContactSyncSchema> = undefined;
    try {
      const raw = await request.text();
      if (raw.trim()) {
        body = bulkContactSyncSchema.parse(JSON.parse(raw));
      }
    } catch {
      return Response.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const lock = await acquireSyncLock(db, {
      source: "folk_rest",
      scope: "tracker_contacts_bulk",
      triggerMode: "manual",
    });
    if (!lock.acquired) {
      return Response.json(
        {
          error:
            "A contact Folk interaction sync is already running. Please wait for it to finish.",
        },
        { status: 409 },
      );
    }
    lockRunId = lock.runId;

    const result = await syncTrackerContactsInteractions(db, folkClient, {
      actorType: "human",
      actorUserId: founder.userId,
      triggerMode: "manual",
      existingRunId: lock.runId,
      excludeGoldActiveContacts: body?.excludeGoldActiveContacts ?? false,
      batchSize: body?.batchSize,
      maxPagesPerContact: body?.maxPagesPerContact,
      staleAfterMinutes: body?.staleAfterMinutes ?? 0,
    });

    return Response.json(result);
  } catch (err) {
    if (db && lockRunId) {
      try {
        await markSyncRunFailed(db, lockRunId, err);
      } catch {
        // Ignore secondary failure while releasing lock row.
      }
    }
    return errorResponse(err);
  }
}
