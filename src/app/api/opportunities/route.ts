import { z, ZodError } from "zod";
import { getDb } from "@/db";
import { AuthError, requireFounderSession } from "@/lib/auth";
import { errorResponse } from "@/lib/api-auth";
import { PlanInputError } from "@/lib/weekly-plan";
import { UnavailablePost } from "@/lib/prospects/research";
import {
  decideOpportunity,
  opportunityInbox,
  StaleOpportunity,
} from "@/lib/opportunity-inbox";
export const dynamic = "force-dynamic";
async function handle(request: Request, write: boolean) {
  try {
    const { userId } = await requireFounderSession();
    if (!userId) throw new AuthError("Founder unavailable.", 403);
    const result = write
      ? await decideOpportunity(getDb(), userId, await request.json())
      : await opportunityInbox(
          getDb(),
          userId,
          z
            .union([z.literal("all"), z.string().uuid()])
            .parse(new URL(request.url).searchParams.get("owner") ?? userId),
        );
    return Response.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    if (err instanceof AuthError) return errorResponse(err);
    if (err instanceof StaleOpportunity)
      return Response.json(
        {
          error:
            "This opportunity changed or was already planned. Refresh before continuing.",
        },
        { status: 409 },
      );
    if (err instanceof PlanInputError || err instanceof UnavailablePost)
      return Response.json({ error: err.message }, { status: 400 });
    if (err instanceof ZodError || err instanceof SyntaxError)
      return Response.json(
        { error: "Check the action, progress and review date." },
        { status: 400 },
      );
    return Response.json(
      { error: "Opportunities unavailable. Refresh before trying again." },
      { status: 503 },
    );
  }
}
export function GET(r: Request) {
  return handle(r, false);
}
export function POST(r: Request) {
  return handle(r, true);
}
