import { getDb, isDatabaseConfigured } from "@/db";
import {
  NO_STORE_PRIVATE_HEADERS,
  checkRespondRateLimit,
  getClientIp,
  isValidOpaqueSlug,
  publicBriefRespondSchema,
  recordPublicBriefResponse,
  verifyBriefApiSecret,
} from "@/lib/public-briefs";

export const dynamic = "force-dynamic";

export async function POST(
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

  const ip = getClientIp(request);
  if (!checkRespondRateLimit(ip)) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Invalid JSON body" },
      { status: 400, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }

  const parsed = publicBriefRespondSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error: "Invalid response payload",
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }

  // Silently ignore bot submissions filling the hidden honeypot field.
  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return Response.json(
      { ok: true, ignored: true },
      { status: 200, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }

  if (!isDatabaseConfigured()) {
    return Response.json(
      { error: "Database not configured" },
      { status: 503, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }

  try {
    const result = await recordPublicBriefResponse(
      getDb(),
      opaqueSlug,
      parsed.data,
    );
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
      "POST /api/public-briefs/[opaqueSlug]/respond failed:",
      err instanceof Error ? err.message : "Unknown error",
    );
    return Response.json(
      { error: "Service unavailable" },
      { status: 503, headers: NO_STORE_PRIVATE_HEADERS },
    );
  }
}
