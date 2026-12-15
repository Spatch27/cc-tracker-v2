import { getDb, isDatabaseConfigured } from "@/db";
import { authenticateFounderOrAgent, errorResponse } from "@/lib/api-auth";
import { listContactsDirectory } from "@/lib/contacts/queries";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await authenticateFounderOrAgent(request, "read:context");
    if (!isDatabaseConfigured()) {
      return Response.json({ contacts: [], databaseConfigured: false });
    }

    const url = new URL(request.url);
    const q = url.searchParams.get("q") ?? undefined;
    const onlyInviteesParam = url.searchParams.get("onlyInvitees");
    const onlyBreakfastInvitees = onlyInviteesParam === "true";
    const onlyGoldList = url.searchParams.get("onlyGoldList") === "true";
    const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(500, rawLimit))
      : 100;

    const db = getDb();
    const contacts = await listContactsDirectory(db, {
      q,
      onlyBreakfastInvitees,
      onlyGoldList,
      limit,
    });

    return Response.json({ contacts });
  } catch (err) {
    return errorResponse(err);
  }
}
