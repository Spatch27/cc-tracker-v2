import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import { isAuthorizedCronRequest } from "@/lib/folk/reconcile";
import { acquireSyncLock, markSyncRunFailed } from "@/lib/folk/sync-status";
import { syncAllActiveGoldAccountInteractions } from "@/lib/gold-lists/sync-interactions";
import { syncTrackerContactsInteractions } from "@/lib/relationships/sync-person-interactions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bulkSyncSchema = z
  .object({
    batchSize: z.number().int().min(1).max(200).optional(),
    maxPagesPerContact: z.number().int().min(1).max(5).optional(),
    staleAfterMinutes: z.number().int().min(0).max(1440).optional(),
  })
  .optional();

export async function POST(request: Request) {
  const handlerStartMs = Date.now();
  let lockRunId: string | null = null;
  const db = isDatabaseConfigured() ? getDb() : null;

  try {
    let actorType: "human" | "system" = "system";
    let actorUserId: string | null = null;
    const isCron = isAuthorizedCronRequest(request);
    if (!isCron) {
      const founder = await requireFounderSession();
      actorType = "human";
      actorUserId = founder.userId;
    }

    if (!db) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const folkClient = createFolkClientFromEnv(handlerStartMs + 45_000);
    if (!folkClient) {
      return Response.json(
        { error: "FOLK_API_KEY is not configured" },
        { status: 503 },
      );
    }

    let parsedBody: z.infer<typeof bulkSyncSchema> = undefined;
    try {
      const rawText = await request.text();
      if (rawText.trim()) {
        parsedBody = bulkSyncSchema.parse(JSON.parse(rawText));
      }
    } catch {
      return Response.json(
        { error: "Invalid request payload" },
        { status: 400 },
      );
    }

    const triggerMode = isCron ? "automatic" : "manual";
    const lock = await acquireSyncLock(db, {
      source: "folk_rest",
      scope: "gold_accounts_bulk",
      triggerMode,
    });

    if (!lock.acquired) {
      if (isCron) {
        return Response.json({
          ok: true,
          skipped: true,
          reason: "already_running",
          activeRunId: lock.activeRun.id,
        });
      }
      return Response.json(
        {
          error:
            "A Folk activity sync is already running. Please wait for it to finish.",
        },
        { status: 409 },
      );
    }
    lockRunId = lock.runId;

    // Automatic runs skip accounts already succeeded within 2 hours so each further sweep
    // resumes only incomplete or failed accounts without duplicating completed work.
    const defaultStaleAfterMinutes = isCron ? 120 : 0;

    const result = await syncAllActiveGoldAccountInteractions(db, folkClient, {
      actorType,
      actorUserId,
      triggerMode,
      existingRunId: lock.runId,
      timeBudgetMs: Math.max(0, handlerStartMs + 36_000 - Date.now()),
      batchSize: parsedBody?.batchSize,
      maxPagesPerContact: parsedBody?.maxPagesPerContact,
      staleAfterMinutes:
        parsedBody?.staleAfterMinutes ?? defaultStaleAfterMinutes,
    });

    // Automatic contact sweeps have their own budget and lock.
    let trackerContactsSync: Awaited<
      ReturnType<typeof syncTrackerContactsInteractions>
    > | null = null;
    const remainingBudgetMs = 45_000 - (Date.now() - handlerStartMs);
    if (!isCron && result.remainingCount === 0 && remainingBudgetMs >= 6_000) {
      let contactRunId: string | undefined;
      try {
        const contactLock = await acquireSyncLock(db, {
          source: "folk_rest",
          scope: "tracker_contacts_bulk",
          triggerMode,
        });
        if (!contactLock.acquired) return Response.json(result);
        contactRunId = contactLock.runId;
        trackerContactsSync = await syncTrackerContactsInteractions(
          db,
          folkClient,
          {
            actorType,
            actorUserId,
            triggerMode,
            existingRunId: contactRunId,
            excludeGoldActiveContacts: true,
            maxPagesPerContact: parsedBody?.maxPagesPerContact ?? 2,
            staleAfterMinutes:
              parsedBody?.staleAfterMinutes ?? (isCron ? 120 : 60),
            timeBudgetMs: Math.min(20_000, remainingBudgetMs - 1_500),
          },
        );
      } catch (error) {
        // Preserve the completed Gold run even if the optional pass fails.
        if (contactRunId) {
          await markSyncRunFailed(db, contactRunId, error).catch(() => undefined);
        }
      }
    }

    return Response.json({
      ...result,
      ...(trackerContactsSync ? { trackerContactsSync } : {}),
    });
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
