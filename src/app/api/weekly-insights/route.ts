import { getDb } from "@/db";
import { requireFounderSession } from "@/lib/auth";
import { errorResponse } from "@/lib/api-auth";
import { loadWeeklyInsights } from "@/lib/weekly-insights";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const actor = await requireFounderSession();
    if (!actor.userId)
      return Response.json({ error: "Founder unavailable." }, { status: 403 });
    return Response.json(await loadWeeklyInsights(getDb(), actor.userId), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
