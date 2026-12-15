import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import { syncGoldAccountInteractions } from "@/lib/gold-lists/sync-interactions";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const founder = await requireFounderSession();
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
        { status: 400 },
      );
    }

    const { id: goldAccountId } = await context.params;
    const result = await syncGoldAccountInteractions(getDb(), folkClient, {
      goldAccountId,
      actorType: "human",
      actorUserId: founder.userId,
      refreshRecords: true,
    });

    return Response.json(result);
  } catch (err) {
    if (err instanceof Error && err.message === "Gold account not found") {
      return Response.json({ error: err.message }, { status: 404 });
    }
    return errorResponse(err);
  }
}
