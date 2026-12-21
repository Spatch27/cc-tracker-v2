import { withTasks, resolveLinkedTask, TaskConflict } from "@/lib/weekly-tasks";
import { getDb } from "@/db";
import { AuthError, requireFounderSession } from "@/lib/auth";
import { errorResponse } from "@/lib/api-auth";
import { UnavailablePost } from "@/lib/prospects/research";
import { PlanInputError, readPlan, saveCommitment } from "@/lib/weekly-plan";
import { ZodError } from "zod";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireFounderSession();
    if (!actor.userId)
      return Response.json({ error: "Founder unavailable." }, { status: 403 });
    return Response.json(
      await withTasks(getDb(), await readPlan(getDb()), actor.userId),
    );
  } catch (err) {
    if (err instanceof AuthError) return errorResponse(err);
    return Response.json(
      { error: "Weekly data unavailable." },
      { status: 503 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireFounderSession();
    if (!actor.userId)
      return Response.json({ error: "Founder unavailable." }, { status: 403 });
    const body = await request.json();
    const saved =
      body &&
      typeof body === "object" &&
      ("resolveTask" in body || body.mode === "resolve")
        ? await resolveLinkedTask(actor.userId, body)
        : await saveCommitment(getDb(), actor.userId, body);
    if (!saved)
      return Response.json(
        {
          error:
            "This item has changed or is already planned. Refresh before trying again.",
        },
        { status: 409 },
      );
    return Response.json(saved);
  } catch (err) {
    if (err instanceof TaskConflict)
      return Response.json(
        { error: "Refresh and review the linked task." },
        { status: 409 },
      );
    if (err instanceof PlanInputError || err instanceof UnavailablePost)
      return Response.json({ error: err.message }, { status: 400 });
    if (err instanceof ZodError || err instanceof SyntaxError)
      return Response.json(
        { error: "Check all plan fields." },
        { status: 400 },
      );
    if (err instanceof AuthError) return errorResponse(err);
    return Response.json(
      { error: "Weekly data unavailable." },
      { status: 503 },
    );
  }
}
