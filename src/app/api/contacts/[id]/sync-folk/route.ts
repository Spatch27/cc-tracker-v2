import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import { syncSinglePersonInteractions } from "@/lib/relationships/sync-person-interactions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const syncContactSchema = z
  .object({
    refreshPersonRecord: z.boolean().optional(),
    maxPages: z.number().int().min(1).max(10).optional(),
  })
  .optional();

export async function POST(
  request: Request,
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
        { status: 503 },
      );
    }

    const { id } = await context.params;
    let body: z.infer<typeof syncContactSchema> = undefined;
    try {
      const raw = await request.text();
      if (raw.trim()) {
        body = syncContactSchema.parse(JSON.parse(raw));
      }
    } catch {
      return Response.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const db = getDb();
    const result = await syncSinglePersonInteractions(db, folkClient, {
      folkPersonLinkId: id,
      actorType: "human",
      actorUserId: founder.userId,
      refreshPersonRecord: body?.refreshPersonRecord ?? true,
      maxPages: body?.maxPages ?? 3,
      recordAudit: true,
    });

    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
