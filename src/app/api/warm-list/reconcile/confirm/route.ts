import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import { confirmWarmFolkMatches } from "@/lib/warm-list/reconcile-folk";

export const dynamic = "force-dynamic";

const confirmSchema = z.object({
  matches: z
    .array(
      z.object({
        warmItemId: z.string().uuid(),
        folkPersonId: z.string().min(1).max(200),
        allowRelink: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(100),
  isBatch: z.boolean().optional(),
  searchComplete: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const body = confirmSchema.parse(await request.json());
    if ((body.isBatch || body.matches.length > 1) && body.searchComplete !== true) {
      return Response.json(
        {
          error:
            "Batch confirmation requires a complete Folk directory scan. Refresh the scan or confirm contacts individually.",
        },
        { status: 409 },
      );
    }

    const db = getDb();
    const folkClient = createFolkClientFromEnv();
    const result = await confirmWarmFolkMatches(db, folkClient, {
      matches: body.matches,
      actorUserId: founder.userId,
      isBatch: body.isBatch,
      searchComplete: body.searchComplete,
    });

    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
