import { getDb, isDatabaseConfigured } from "@/db";
import { authenticateFounderOrAgent, errorResponse } from "@/lib/api-auth";
import { loadContactFullHistory } from "@/lib/contacts/queries";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    await authenticateFounderOrAgent(request, "read:context");
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id } = await context.params;
    const db = getDb();
    const contact = await loadContactFullHistory(db, id);
    if (!contact) {
      return Response.json({ error: "Contact not found" }, { status: 404 });
    }

    return Response.json({ contact });
  } catch (err) {
    return errorResponse(err);
  }
}
