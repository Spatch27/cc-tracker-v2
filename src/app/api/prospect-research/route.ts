import { getDb } from "@/db";
import { AuthError, requireFounderSession } from "@/lib/auth";
import { errorResponse } from "@/lib/api-auth";
import {
  decidePost,
  founderPosts,
  sharedThemes,
  prospectKey,
  researchHistory,
  UnavailablePost,
} from "@/lib/prospects/research";
import { z, ZodError } from "zod";

export const dynamic = "force-dynamic";
function failure(error: unknown) {
  if (error instanceof AuthError) return errorResponse(error);
  if (error instanceof UnavailablePost)
    return Response.json({ error: error.message }, { status: 409 });
  if (error instanceof ZodError || error instanceof SyntaxError)
    return Response.json(
      { error: "Invalid research request." },
      { status: 400 },
    );
  return Response.json(
    { error: "Prospect research unavailable." },
    { status: 503 },
  );
}
async function founder() {
  const actor = await requireFounderSession();
  if (!actor.userId) throw new AuthError("Founder unavailable.", 403);
  return actor.userId;
}
export async function GET(request: Request) {
  try {
    const id = await founder(),
      params = new URL(request.url).searchParams,
      key = params.get("prospectId");
    if (params.get("view") === "themes") {
      const owner = z
        .union([z.literal("all"), z.string().uuid()])
        .parse(params.get("owner") ?? id);
      return Response.json(await sharedThemes(getDb(), owner), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    return Response.json(
      key === null
        ? await founderPosts(getDb(), id)
        : await researchHistory(getDb(), prospectKey.parse(key)),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: Request) {
  try {
    const id = await founder();
    return Response.json(await decidePost(getDb(), id, await request.json()));
  } catch (error) {
    return failure(error);
  }
}
