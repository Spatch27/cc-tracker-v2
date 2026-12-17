import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import { runFullWarmFolkReconciliation } from "@/lib/warm-list/reconcile-folk";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const scanSchema = z
  .object({
    forceRefresh: z.boolean().optional(),
    maxPages: z.number().int().min(1).max(200).optional(),
  })
  .optional();

export async function POST(request: Request) {
  try {
    await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    let body: z.infer<typeof scanSchema>;
    try {
      const text = await request.text();
      body = text ? scanSchema.parse(JSON.parse(text)) : undefined;
    } catch {
      return Response.json(
        { error: "Invalid scan options payload" },
        { status: 400 },
      );
    }

    const db = getDb();
    const folkClient = createFolkClientFromEnv();
    const report = await runFullWarmFolkReconciliation(db, folkClient, {
      forceRefresh: body?.forceRefresh ?? false,
      maxPages: body?.maxPages,
    });

    return Response.json({
      folkConfigured: Boolean(folkClient),
      report,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
