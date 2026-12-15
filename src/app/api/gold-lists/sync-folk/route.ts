import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import { isAuthorizedCronRequest } from "@/lib/folk/reconcile";
import { syncAllActiveGoldAccountInteractions } from "@/lib/gold-lists/sync-interactions";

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
  try {
    let actorType: "human" | "system" = "system";
    let actorUserId: string | null = null;
    if (!isAuthorizedCronRequest(request)) {
      const founder = await requireFounderSession();
      actorType = "human";
      actorUserId = founder.userId;
    }

    if (!isDatabaseConfigured()) {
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

    let parsedBody: z.infer<typeof bulkSyncSchema> = undefined;
    try {
      const rawText = await request.text();
      if (rawText.trim()) {
        parsedBody = bulkSyncSchema.parse(JSON.parse(rawText));
      }
    } catch {
      return Response.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const result = await syncAllActiveGoldAccountInteractions(
      getDb(),
      folkClient,
      {
        actorType,
        actorUserId,
        batchSize: parsedBody?.batchSize,
        maxPagesPerContact: parsedBody?.maxPagesPerContact,
        staleAfterMinutes: parsedBody?.staleAfterMinutes,
      },
    );

    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
