import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { getWeeklyBriefingData } from "@/lib/weekly-briefing";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json({ databaseConfigured: false }, { status: 503 });
    }

    const url = new URL(request.url);
    const ownerUserId = url.searchParams.get("owner") ?? "all";
    const data = await getWeeklyBriefingData(getDb(), {
      ownerUserId,
      includePlanOptions: true,
    });
    return Response.json(data);
  } catch (err) {
    return errorResponse(err);
  }
}
