import { getDb, isDatabaseConfigured } from "@/db";
import {
  NO_STORE_PRIVATE_HEADERS,
  getPublishedBriefByOpaqueSlug,
  isValidOpaqueSlug,
  verifyBriefApiSecret,
} from "@/lib/public-briefs";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ opaqueSlug: string }> },
) {
  if (!verifyBriefApiSecret(request)) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }

  const { opaqueSlug } = await context.params;
  if (!isValidOpaqueSlug(opaqueSlug)) {
    return Response.json(
      { error: "Not found" },
      { status: 404, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }

  if (!isDatabaseConfigured()) {
    return Response.json(
      { error: "Database not configured" },
      { status: 503, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }

  try {
    const result = await getPublishedBriefByOpaqueSlug(getDb(), opaqueSlug);
    if (!result) {
      return Response.json(
        { error: "Not found" },
        { status: 404, headers: NO_STORE_PRIVATE_HEADERS },
      );
    }

    return Response.json(result, {
      status: 200,
      headers: NO_STORE_PRIVATE_HEADERS,
    });
  } catch (err) {
    console.error(
      "GET /api/public-briefs/[opaqueSlug] failed:",
      err instanceof Error ? err.message : "Unknown error",
    );
    return Response.json(
      { error: "Service unavailable" },
      { status: 503, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }
}
