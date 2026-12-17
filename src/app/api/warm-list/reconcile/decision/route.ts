import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { updateWarmReconciliationDecision } from "@/lib/warm-list/reconcile-folk";

export const dynamic = "force-dynamic";

const decisionSchema = z.object({
  warmItemId: z.string().uuid(),
  action: z.enum([
    "dismiss_candidate",
    "restore_dismissed",
    "keep_unlinked",
    "clear_keep_unlinked",
  ]),
  folkPersonId: z.string().min(1).max(200).optional(),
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

    const body = decisionSchema.parse(await request.json());
    const db = getDb();
    const result = await updateWarmReconciliationDecision(db, {
      warmItemId: body.warmItemId,
      action: body.action,
      folkPersonId: body.folkPersonId,
      actorUserId: founder.userId,
    });

    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
