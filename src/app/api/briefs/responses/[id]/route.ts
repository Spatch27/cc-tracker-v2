import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { AuthError, requireFounderSession } from "@/lib/auth";
import { updateBriefResponseReviewStatus } from "@/lib/public-briefs";

export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();
const patchSchema = z.object({
  reviewStatus: z.enum(["reviewed", "dismissed"]),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const founder = await requireFounderSession();
    const { id } = await context.params;
    if (!uuidSchema.safeParse(id).success) {
      return Response.json({ error: "Invalid response id." }, { status: 400 });
    }

    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "DATABASE_URL is not configured." },
        { status: 503 },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: "Invalid reviewStatus." },
        { status: 400 },
      );
    }

    const updated = await updateBriefResponseReviewStatus(
      getDb(),
      id,
      parsed.data.reviewStatus,
      founder.userId,
    );
    if (!updated) {
      return Response.json({ error: "Response not found." }, { status: 404 });
    }

    return Response.json({ ok: true, response: updated });
  } catch (err) {
    if (err instanceof AuthError) return errorResponse(err);
    console.error(
      "PATCH /api/briefs/responses/[id] failed:",
      err instanceof Error ? err.message : "Unknown error",
    );
    return Response.json(
      { error: "Could not update response status." },
      { status: 503 },
    );
  }
}
