import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { ensureAllowlistedFounders } from "@/lib/founders";
import { runWarmListImport } from "@/lib/warm-list/import-service";

export const dynamic = "force-dynamic";

const importWarmSchema = z.object({
  csvText: z.string().min(1).max(2_000_000),
  mode: z.enum(["preview", "apply"]).default("preview"),
  overwriteExisting: z.boolean().default(false),
  selectedLinks: z.record(z.string().uuid().nullable()).optional(),
  selectedResolutions: z.record(z.string().min(1).max(120)).optional(),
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

    const body = importWarmSchema.parse(await request.json());
    const db = getDb();
    const founders = await ensureAllowlistedFounders(db);

    const result = await runWarmListImport(db, {
      csvText: body.csvText,
      mode: body.mode,
      overwriteExisting: body.overwriteExisting,
      founders,
      founderUserId: founder.userId,
      selectedLinks: body.selectedLinks,
      selectedResolutions: body.selectedResolutions,
    });

    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
