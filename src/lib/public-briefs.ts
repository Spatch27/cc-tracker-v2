import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type AppDatabase } from "@/db";
import type { PublicBriefSnapshot } from "@/db/schema";
import { buildAuditEvent } from "@/lib/governance/audit";
import { getWarmBriefBySlug, type WarmBriefData } from "@/lib/preview/warm-briefs";

const OPAQUE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const OPAQUE_SLUG_LENGTH = 14;
const OPAQUE_SLUG_RE = /^[a-z0-9]{10,32}$/;
const STALE_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 30;

const respondRateBuckets = new Map<string, number[]>();

export const NO_STORE_PRIVATE_HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
} as const;

export type PublicBriefPublishStatus = "draft" | "published" | "paused";

export interface BriefPublishState {
  id: string;
  opaqueSlug: string;
  previewSlug: string | null;
  status: PublicBriefPublishStatus;
  publishedRevision: number;
  publishedAt: string | null;
  staleAfterAt: string | null;
  pausedReason: string | null;
  responseCount: number;
}

export interface SerializedBriefResponse {
  id: string;
  briefId: string;
  companyName: string;
  recipientName: string;
  opaqueSlug: string;
  previewSlug: string | null;
  publishedRevision: number;
  kind: "card_reaction" | "open_answer" | "message" | "breakfast_interest";
  cardId: string | null;
  cardTitle: string | null;
  reaction: "spot_on" | "not_quite" | "different_priority" | null;
  comment: string | null;
  responderName: string | null;
  responderEmail: string | null;
  payloadJson: Record<string, unknown> | null;
  reviewStatus: "new" | "reviewed" | "dismissed";
  reviewedAt: string | null;
  createdAt: string;
}

export interface UpcomingBreakfastOption {
  locale: string;
  monthLabel: string;
}

export const publicBriefRespondSchema = z
  .object({
    kind: z.enum([
      "card_reaction",
      "open_answer",
      "message",
      "breakfast_interest",
    ]),
    cardId: z.string().trim().min(1).max(120).optional(),
    cardTitle: z.string().trim().min(1).max(200).optional(),
    reaction: z
      .enum(["spot_on", "not_quite", "different_priority"])
      .optional(),
    comment: z.string().trim().max(2000).optional(),
    responderName: z.string().trim().min(1).max(160).optional(),
    responderEmail: z.string().trim().email().max(254).optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
    idempotencyKey: z.string().trim().min(8).max(128),
    website: z.string().max(500).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.kind === "card_reaction") {
      if (!val.cardId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["cardId"],
          message: "cardId is required for card_reaction",
        });
      }
      if (!val.reaction) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["reaction"],
          message: "reaction is required for card_reaction",
        });
      }
    }
    if (val.kind === "open_answer") {
      if (!val.cardId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["cardId"],
          message: "cardId is required for open_answer",
        });
      }
      if (!val.comment || val.comment.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["comment"],
          message: "comment is required for open_answer",
        });
      }
    }
    if (val.kind === "message" && (!val.comment || val.comment.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["comment"],
        message: "comment is required for message",
      });
    }
  });

export type PublicBriefRespondInput = z.infer<typeof publicBriefRespondSchema>;

/**
 * Explicit allowlist mapper from a founder warm-brief definition to the
 * strictly public snapshot stored in `public_briefs.published_snapshot_json`.
 * Drops founderNotes, redactions, reminders, cadenceSummary, allowWaypointMention,
 * and simulated preview replies.
 */
export function buildPublicSnapshotFromWarmBrief(
  brief: WarmBriefData,
): PublicBriefSnapshot {
  const snapshot: PublicBriefSnapshot = {
    company: brief.company,
    shortCompany: brief.shortCompany,
    recipientName: brief.recipientName,
    role: brief.role,
    senderName: brief.senderName,
    senderEmail: brief.senderEmail,
    headline: brief.headline,
    openingPrimary: brief.openingPrimary,
    openingSecondary: brief.openingSecondary,
    cards: brief.cards.map((card) => ({
      id: card.id,
      tag: card.tag,
      title: card.title,
      responseMode: card.responseMode,
      leadText: card.leadText,
      ...(card.hunchText ? { hunchText: card.hunchText } : {}),
    })),
    sources: brief.sources.map((source) => ({
      marker: source.marker,
      label: source.label,
      url: source.url,
    })),
    chatOpeningMessage: brief.chatOpeningMessage,
    starterChips: brief.starterChips.map((chip) => ({
      intent: chip.intent,
      prompt: chip.prompt,
    })),
    proofHeading: brief.proofHeading,
    proofBody: brief.proofBody,
    sixWeekSteps: brief.sixWeekSteps.map((step) => ({
      label: step.label,
      title: step.title,
      detail: step.detail,
    })),
    showBreakfastCta: false,
  };

  if (brief.closeNote) {
    snapshot.closeNote = brief.closeNote;
  }

  return snapshot;
}

export function generateOpaqueSlug(): string {
  const bytes = randomBytes(OPAQUE_SLUG_LENGTH);
  let slug = "";
  for (let i = 0; i < OPAQUE_SLUG_LENGTH; i += 1) {
    slug += OPAQUE_ALPHABET[bytes[i] % OPAQUE_ALPHABET.length];
  }
  return slug;
}

export function isValidOpaqueSlug(slug: string): boolean {
  return OPAQUE_SLUG_RE.test(slug);
}

/**
 * Fail-closed constant-time verification for server-to-server calls from
 * committedcitizens.co.uk using `Authorization: Bearer <BRIEF_API_SECRET>`.
 */
export function verifyBriefApiSecret(request: Request): boolean {
  const configured = process.env.BRIEF_API_SECRET?.trim();
  if (!configured) return false;

  const header = request.headers.get("authorization");
  if (!header) return false;

  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  const provided = match[1].trim();
  if (!provided) return false;

  const expectedDigest = createHash("sha256").update(configured).digest();
  const providedDigest = createHash("sha256").update(provided).digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || "unknown";
}

export function checkRespondRateLimit(ip: string, nowMs = Date.now()): boolean {
  const cutoff = nowMs - RATE_LIMIT_WINDOW_MS;
  const existing = (respondRateBuckets.get(ip) ?? []).filter(
    (ts) => ts > cutoff,
  );

  if (existing.length >= RATE_LIMIT_MAX_REQUESTS) {
    respondRateBuckets.set(ip, existing);
    return false;
  }

  existing.push(nowMs);
  respondRateBuckets.set(ip, existing);
  return true;
}

export function resetRespondRateLimitForTests(): void {
  respondRateBuckets.clear();
}

export function getPublicSiteUrl(): string {
  const raw =
    process.env.PUBLIC_SITE_URL?.trim() || "https://committedcitizens.co.uk";
  return raw.replace(/\/+$/, "");
}

function formatBreakfastMonth(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "Europe/London",
  }).format(date);
}

export async function getPublishedBriefByOpaqueSlug(
  db: AppDatabase,
  opaqueSlug: string,
): Promise<{
  brief: PublicBriefSnapshot;
  revision: number;
  upcomingBreakfasts: UpcomingBreakfastOption[];
} | null> {
  if (!isValidOpaqueSlug(opaqueSlug)) return null;

  const [row] = await db
    .select({
      status: schema.publicBriefs.status,
      publishedRevision: schema.publicBriefs.publishedRevision,
      publishedSnapshotJson: schema.publicBriefs.publishedSnapshotJson,
    })
    .from(schema.publicBriefs)
    .where(
      and(
        eq(schema.publicBriefs.opaqueSlug, opaqueSlug),
        eq(schema.publicBriefs.status, "published"),
      ),
    )
    .limit(1);

  if (!row || !row.publishedSnapshotJson) return null;

  let upcomingBreakfasts: UpcomingBreakfastOption[] = [];
  if (row.publishedSnapshotJson.showBreakfastCta) {
    const events = await db
      .select({
        locale: schema.breakfastEvents.locale,
        eventDate: schema.breakfastEvents.eventDate,
      })
      .from(schema.breakfastEvents)
      .where(
        and(
          inArray(schema.breakfastEvents.status, [
            "planning",
            "inviting",
            "confirmed",
          ]),
          gte(schema.breakfastEvents.eventDate, new Date()),
        ),
      )
      .orderBy(schema.breakfastEvents.eventDate)
      .limit(10);

    upcomingBreakfasts = events.map((event) => ({
      locale: event.locale,
      monthLabel: formatBreakfastMonth(event.eventDate),
    }));
  }

  return {
    brief: row.publishedSnapshotJson,
    revision: row.publishedRevision,
    upcomingBreakfasts,
  };
}

export async function recordPublicBriefResponse(
  db: AppDatabase,
  opaqueSlug: string,
  input: PublicBriefRespondInput,
): Promise<{ ok: true; id: string; deduplicated: boolean } | null> {
  if (!isValidOpaqueSlug(opaqueSlug)) return null;

  const [brief] = await db
    .select({
      id: schema.publicBriefs.id,
      status: schema.publicBriefs.status,
      publishedRevision: schema.publicBriefs.publishedRevision,
    })
    .from(schema.publicBriefs)
    .where(
      and(
        eq(schema.publicBriefs.opaqueSlug, opaqueSlug),
        eq(schema.publicBriefs.status, "published"),
      ),
    )
    .limit(1);

  if (!brief) return null;

  const [inserted] = await db
    .insert(schema.publicBriefResponses)
    .values({
      briefId: brief.id,
      publishedRevision: brief.publishedRevision,
      kind: input.kind,
      cardId: input.cardId ?? null,
      cardTitle: input.cardTitle ?? null,
      reaction: input.reaction ?? null,
      comment: input.comment ?? null,
      responderName: input.responderName ?? null,
      responderEmail: input.responderEmail ?? null,
      payloadJson: input.payload ?? null,
      idempotencyKey: input.idempotencyKey,
      reviewStatus: "new",
    })
    .onConflictDoNothing({
      target: schema.publicBriefResponses.idempotencyKey,
    })
    .returning({ id: schema.publicBriefResponses.id });

  if (inserted) {
    return { ok: true, id: inserted.id, deduplicated: false };
  }

  const [existing] = await db
    .select({ id: schema.publicBriefResponses.id })
    .from(schema.publicBriefResponses)
    .where(eq(schema.publicBriefResponses.idempotencyKey, input.idempotencyKey))
    .limit(1);

  return {
    ok: true,
    id: existing?.id ?? "",
    deduplicated: true,
  };
}

export async function listWarmBriefPublishStates(
  db: AppDatabase,
): Promise<Record<string, BriefPublishState>> {
  const rows = await db
    .select({
      id: schema.publicBriefs.id,
      opaqueSlug: schema.publicBriefs.opaqueSlug,
      previewSlug: schema.publicBriefs.previewSlug,
      status: schema.publicBriefs.status,
      publishedRevision: schema.publicBriefs.publishedRevision,
      publishedAt: schema.publicBriefs.publishedAt,
      staleAfterAt: schema.publicBriefs.staleAfterAt,
      pausedReason: schema.publicBriefs.pausedReason,
      responseCount: sql<number>`(select count(*)::int from public_brief_responses r where r.brief_id = ${schema.publicBriefs.id})`,
    })
    .from(schema.publicBriefs);

  const map: Record<string, BriefPublishState> = {};
  for (const row of rows) {
    if (!row.previewSlug) continue;
    map[row.previewSlug] = {
      id: row.id,
      opaqueSlug: row.opaqueSlug,
      previewSlug: row.previewSlug,
      status: row.status,
      publishedRevision: row.publishedRevision,
      publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
      staleAfterAt: row.staleAfterAt ? row.staleAfterAt.toISOString() : null,
      pausedReason: row.pausedReason,
      responseCount: Number(row.responseCount ?? 0),
    };
  }
  return map;
}

export async function publishWarmBriefByPreviewSlug(
  db: AppDatabase,
  previewSlug: string,
  founderUserId: string | null,
): Promise<BriefPublishState> {
  const warmBrief = getWarmBriefBySlug(previewSlug);
  if (!warmBrief) {
    throw new Error(`Unknown warm brief preview slug: ${previewSlug}`);
  }

  const snapshot = buildPublicSnapshotFromWarmBrief(warmBrief);
  const now = new Date();
  const staleAfter = new Date(now.getTime() + STALE_WINDOW_MS);

  const [existing] = await db
    .select()
    .from(schema.publicBriefs)
    .where(eq(schema.publicBriefs.previewSlug, previewSlug))
    .limit(1);

  if (existing) {
    const nextRevision = existing.publishedRevision + 1;
    const [updated] = await db
      .update(schema.publicBriefs)
      .set({
        companyName: warmBrief.company,
        recipientName: warmBrief.recipientName,
        status: "published",
        publishedRevision: nextRevision,
        publishedSnapshotJson: snapshot,
        publishedAt: now,
        publishedByUserId: founderUserId,
        pausedReason: null,
        staleAfterAt: staleAfter,
        updatedAt: now,
      })
      .where(eq(schema.publicBriefs.id, existing.id))
      .returning();

    await db.insert(schema.auditEvents).values(
      buildAuditEvent({
        actorType: "human",
        actorUserId: founderUserId,
        action: "public_brief_published",
        entityType: "public_brief",
        entityId: updated.id,
        previousValue: {
          status: existing.status,
          publishedRevision: existing.publishedRevision,
        },
        newValue: {
          status: updated.status,
          publishedRevision: updated.publishedRevision,
          opaqueSlug: updated.opaqueSlug,
          previewSlug: updated.previewSlug,
        },
        outcome: "succeeded",
      }),
    );

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.publicBriefResponses)
      .where(eq(schema.publicBriefResponses.briefId, updated.id));

    return {
      id: updated.id,
      opaqueSlug: updated.opaqueSlug,
      previewSlug: updated.previewSlug,
      status: updated.status,
      publishedRevision: updated.publishedRevision,
      publishedAt: updated.publishedAt ? updated.publishedAt.toISOString() : null,
      staleAfterAt: updated.staleAfterAt
        ? updated.staleAfterAt.toISOString()
        : null,
      pausedReason: updated.pausedReason,
      responseCount: Number(countRow?.count ?? 0),
    };
  }

  const opaqueSlug = generateOpaqueSlug();
  const [created] = await db
    .insert(schema.publicBriefs)
    .values({
      opaqueSlug,
      previewSlug,
      ownerUserId: founderUserId,
      companyName: warmBrief.company,
      recipientName: warmBrief.recipientName,
      status: "published",
      publishedRevision: 1,
      publishedSnapshotJson: snapshot,
      publishedAt: now,
      publishedByUserId: founderUserId,
      pausedReason: null,
      staleAfterAt: staleAfter,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await db.insert(schema.auditEvents).values(
    buildAuditEvent({
      actorType: "human",
      actorUserId: founderUserId,
      action: "public_brief_published",
      entityType: "public_brief",
      entityId: created.id,
      newValue: {
        status: created.status,
        publishedRevision: created.publishedRevision,
        opaqueSlug: created.opaqueSlug,
        previewSlug: created.previewSlug,
      },
      outcome: "succeeded",
    }),
  );

  return {
    id: created.id,
    opaqueSlug: created.opaqueSlug,
    previewSlug: created.previewSlug,
    status: created.status,
    publishedRevision: created.publishedRevision,
    publishedAt: created.publishedAt ? created.publishedAt.toISOString() : null,
    staleAfterAt: created.staleAfterAt
      ? created.staleAfterAt.toISOString()
      : null,
    pausedReason: created.pausedReason,
    responseCount: 0,
  };
}

export async function pauseBriefByPreviewSlug(
  db: AppDatabase,
  previewSlug: string,
  founderUserId: string | null,
  reason = "manual_pause",
): Promise<BriefPublishState | null> {
  const [existing] = await db
    .select()
    .from(schema.publicBriefs)
    .where(eq(schema.publicBriefs.previewSlug, previewSlug))
    .limit(1);

  if (!existing) return null;

  const now = new Date();
  const [updated] = await db
    .update(schema.publicBriefs)
    .set({
      status: "paused",
      pausedReason: reason,
      updatedAt: now,
    })
    .where(eq(schema.publicBriefs.id, existing.id))
    .returning();

  await db.insert(schema.auditEvents).values(
    buildAuditEvent({
      actorType: "human",
      actorUserId: founderUserId,
      action: "public_brief_paused",
      entityType: "public_brief",
      entityId: updated.id,
      previousValue: { status: existing.status },
      newValue: { status: updated.status, pausedReason: reason },
      outcome: "succeeded",
    }),
  );

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.publicBriefResponses)
    .where(eq(schema.publicBriefResponses.briefId, updated.id));

  return {
    id: updated.id,
    opaqueSlug: updated.opaqueSlug,
    previewSlug: updated.previewSlug,
    status: updated.status,
    publishedRevision: updated.publishedRevision,
    publishedAt: updated.publishedAt ? updated.publishedAt.toISOString() : null,
    staleAfterAt: updated.staleAfterAt
      ? updated.staleAfterAt.toISOString()
      : null,
    pausedReason: updated.pausedReason,
    responseCount: Number(countRow?.count ?? 0),
  };
}

export async function listBriefResponseQueue(
  db: AppDatabase,
): Promise<SerializedBriefResponse[]> {
  const rows = await db
    .select({
      id: schema.publicBriefResponses.id,
      briefId: schema.publicBriefResponses.briefId,
      companyName: schema.publicBriefs.companyName,
      recipientName: schema.publicBriefs.recipientName,
      opaqueSlug: schema.publicBriefs.opaqueSlug,
      previewSlug: schema.publicBriefs.previewSlug,
      publishedRevision: schema.publicBriefResponses.publishedRevision,
      kind: schema.publicBriefResponses.kind,
      cardId: schema.publicBriefResponses.cardId,
      cardTitle: schema.publicBriefResponses.cardTitle,
      reaction: schema.publicBriefResponses.reaction,
      comment: schema.publicBriefResponses.comment,
      responderName: schema.publicBriefResponses.responderName,
      responderEmail: schema.publicBriefResponses.responderEmail,
      payloadJson: schema.publicBriefResponses.payloadJson,
      reviewStatus: schema.publicBriefResponses.reviewStatus,
      reviewedAt: schema.publicBriefResponses.reviewedAt,
      createdAt: schema.publicBriefResponses.createdAt,
    })
    .from(schema.publicBriefResponses)
    .innerJoin(
      schema.publicBriefs,
      eq(schema.publicBriefResponses.briefId, schema.publicBriefs.id),
    )
    .where(
      or(
        eq(schema.publicBriefResponses.reviewStatus, "new"),
        inArray(schema.publicBriefResponses.reviewStatus, [
          "reviewed",
          "dismissed",
        ]),
      ),
    )
    .orderBy(desc(schema.publicBriefResponses.createdAt))
    .limit(100);

  const newItems = rows.filter((r) => r.reviewStatus === "new");
  const recentHistory = rows
    .filter((r) => r.reviewStatus !== "new")
    .slice(0, 30);

  return [...newItems, ...recentHistory].map((row) => ({
    ...row,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function updateBriefResponseReviewStatus(
  db: AppDatabase,
  responseId: string,
  status: "reviewed" | "dismissed",
  founderUserId: string | null,
): Promise<SerializedBriefResponse | null> {
  const [existing] = await db
    .select()
    .from(schema.publicBriefResponses)
    .where(eq(schema.publicBriefResponses.id, responseId))
    .limit(1);

  if (!existing) return null;

  const now = new Date();
  const [updated] = await db
    .update(schema.publicBriefResponses)
    .set({
      reviewStatus: status,
      reviewedByUserId: founderUserId,
      reviewedAt: now,
    })
    .where(eq(schema.publicBriefResponses.id, responseId))
    .returning();

  const [brief] = await db
    .select({
      companyName: schema.publicBriefs.companyName,
      recipientName: schema.publicBriefs.recipientName,
      opaqueSlug: schema.publicBriefs.opaqueSlug,
      previewSlug: schema.publicBriefs.previewSlug,
    })
    .from(schema.publicBriefs)
    .where(eq(schema.publicBriefs.id, updated.briefId))
    .limit(1);

  await db.insert(schema.auditEvents).values(
    buildAuditEvent({
      actorType: "human",
      actorUserId: founderUserId,
      action: "public_brief_response_reviewed",
      entityType: "public_brief_response",
      entityId: updated.id,
      previousValue: { reviewStatus: existing.reviewStatus },
      newValue: { reviewStatus: updated.reviewStatus },
      outcome: "succeeded",
    }),
  );

  return {
    id: updated.id,
    briefId: updated.briefId,
    companyName: brief?.companyName ?? "",
    recipientName: brief?.recipientName ?? "",
    opaqueSlug: brief?.opaqueSlug ?? "",
    previewSlug: brief?.previewSlug ?? null,
    publishedRevision: updated.publishedRevision,
    kind: updated.kind,
    cardId: updated.cardId,
    cardTitle: updated.cardTitle,
    reaction: updated.reaction,
    comment: updated.comment,
    responderName: updated.responderName,
    responderEmail: updated.responderEmail,
    payloadJson: updated.payloadJson,
    reviewStatus: updated.reviewStatus,
    reviewedAt: updated.reviewedAt ? updated.reviewedAt.toISOString() : null,
    createdAt: updated.createdAt.toISOString(),
  };
}
