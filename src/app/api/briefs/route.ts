import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { AuthError, requireFounderSession } from "@/lib/auth";
import { getWarmBriefBySlug } from "@/lib/preview/warm-briefs";
import {
  getPublicSiteUrl,
  listWarmBriefPublishStates,
  pauseBriefByPreviewSlug,
  publishWarmBriefByPreviewSlug,
} from "@/lib/public-briefs";

export const dynamic = "force-dynamic";

const briefActionSchema = z.object({
  action: z.enum(["publish", "pause"]),
  previewSlug: z.string().trim().min(1).max(64),
});

export async function GET() {
  try {
    await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "DATABASE_URL is not configured." },
        { status: 503 },
      );
    }

    const briefs = await listWarmBriefPublishStates(getDb());
    return Response.json({
      briefs,
      publicSiteUrl: getPublicSiteUrl(),
      briefApiSecretConfigured: Boolean(process.env.BRIEF_API_SECRET?.trim()),
    });
  } catch (err) {
    if (err instanceof AuthError) return errorResponse(err);
    console.error(
      "GET /api/briefs failed:",
      err instanceof Error ? err.message : "Unknown error",
    );
    return Response.json(
      { error: "Could not load brief publish states. Run migrations in Admin first." },
      { status: 503 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const founder = await requireFounderSession();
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

    const parsed = briefActionSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: "Invalid brief action payload." },
        { status: 400 },
      );
    }

    const { action, previewSlug } = parsed.data;
    if (!getWarmBriefBySlug(previewSlug)) {
      return Response.json(
        { error: "Unknown brief preview slug." },
        { status: 404 },
      );
    }

    const db = getDb();
    const publicSiteUrl = getPublicSiteUrl();

    if (action === "publish") {
      const state = await publishWarmBriefByPreviewSlug(
        db,
        previewSlug,
        founder.userId,
      );
      return Response.json({
        ok: true,
        state,
        liveUrl: `${publicSiteUrl}/for/${state.opaqueSlug}`,
      });
    }

    const state = await pauseBriefByPreviewSlug(
      db,
      previewSlug,
      founder.userId,
      "manual_pause",
    );
    if (!state) {
      return Response.json(
        { error: "This brief has not been published yet." },
        { status: 404 },
      );
    }

    return Response.json({
      ok: true,
      state,
      liveUrl: null,
    });
  } catch (err) {
    if (err instanceof AuthError) return errorResponse(err);
    console.error(
      "POST /api/briefs failed:",
      err instanceof Error ? err.message : "Unknown error",
    );
    return Response.json(
      { error: "Could not update brief status. Run migrations in Admin first." },
      { status: 503 },
    );
  }
}
