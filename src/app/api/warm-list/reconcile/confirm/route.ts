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
    const db = getDb();
    const folkClient = createFolkClientFromEnv();
    const result = await confirmWarmFolkMatches(db, folkClient, {
      matches: body.matches,
      actorUserId: founder.userId,
    });

    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
