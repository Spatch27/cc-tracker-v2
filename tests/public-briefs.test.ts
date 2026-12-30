import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { getWarmBriefBySlug } from "@/lib/preview/warm-briefs";
import {
  buildPublicSnapshotFromWarmBrief,
  checkRespondRateLimit,
  generateOpaqueSlug,
  getPublishedBriefByOpaqueSlug,
  isValidOpaqueSlug,
  listBriefResponseQueue,
  listWarmBriefPublishStates,
  pauseBriefByPreviewSlug,
  publicBriefRespondSchema,
  publishWarmBriefByPreviewSlug,
  recordPublicBriefResponse,
  resetRespondRateLimitForTests,
  updateBriefResponseReviewStatus,
  verifyBriefApiSecret,
} from "@/lib/public-briefs";

afterEach(() => {
  vi.unstubAllEnvs();
  resetRespondRateLimitForTests();
});

describe("public brief security & allowlist helpers", () => {
  it("strips private founder notes and internal fields from published snapshots", () => {
    const affinia = getWarmBriefBySlug("affinia");
    expect(affinia).toBeDefined();
    const snapshot = buildPublicSnapshotFromWarmBrief(affinia!);
    const raw = JSON.stringify(snapshot);

    expect(snapshot.showBreakfastCta).toBe(false);
    expect(snapshot.cards).toHaveLength(3);
    expect(snapshot.starterChips).toHaveLength(3);
    expect(raw).not.toContain("founderNotes");
    expect(raw).not.toContain("redactions");
    expect(raw).not.toContain("Omnicom");
    expect(raw).not.toContain("Stuck Operator");
    expect(raw).not.toContain("allowWaypointMention");
    expect(raw).not.toContain("Waypoint session");
    for (const chip of snapshot.starterChips) {
      expect(Object.keys(chip).sort()).toEqual(["intent", "prompt"]);
    }
  });

  it("generates unambiguous opaque slugs without company names", () => {
    const slug = generateOpaqueSlug();
    expect(isValidOpaqueSlug(slug)).toBe(true);
    expect(slug).toHaveLength(14);
    expect(isValidOpaqueSlug("short")).toBe(false);
    expect(isValidOpaqueSlug("bad/slug")).toBe(false);
  });

  it("verifies BRIEF_API_SECRET fail-closed with constant-time bearer auth", () => {
    const req = (auth?: string) =>
      new Request("https://tracker.example/api/public-briefs/abcdefghjkm234", {
        headers: auth ? { Authorization: auth } : {},
      });

    vi.stubEnv("BRIEF_API_SECRET", "");
    expect(verifyBriefApiSecret(req("Bearer anything"))).toBe(false);

    vi.stubEnv("BRIEF_API_SECRET", "super-secret-value-123");
    expect(verifyBriefApiSecret(req())).toBe(false);
    expect(verifyBriefApiSecret(req("Basic super-secret-value-123"))).toBe(false);
    expect(verifyBriefApiSecret(req("Bearer wrong-value"))).toBe(false);
    expect(verifyBriefApiSecret(req("Bearer super-secret-value-123"))).toBe(true);
  });

  it("validates respond payloads and enforces per-IP rate limiting", () => {
    expect(
      publicBriefRespondSchema.safeParse({
        kind: "card_reaction",
        idempotencyKey: "key-12345678",
      }).success,
    ).toBe(false);

    expect(
      publicBriefRespondSchema.safeParse({
        kind: "open_answer",
        cardId: "q3",
        comment: "  ",
        idempotencyKey: "key-12345678",
      }).success,
    ).toBe(false);

    expect(
      publicBriefRespondSchema.safeParse({
        kind: "card_reaction",
        cardId: "c1",
        reaction: "spot_on",
        idempotencyKey: "key-12345678",
      }).success,
    ).toBe(true);

    for (let i = 0; i < 30; i += 1) {
      expect(checkRespondRateLimit("203.0.113.1", 1_000_000)).toBe(true);
    }
    expect(checkRespondRateLimit("203.0.113.1", 1_000_000)).toBe(false);
    expect(checkRespondRateLimit("203.0.113.2", 1_000_000)).toBe(true);
  });
});

describe("public brief full lifecycle (PGlite)", () => {
  it(
    "migrates cleanly, publishes, records idempotent responses, reviews, and pauses to 404",
    async () => {
      const pg = new PGlite();
      try {
        const db = drizzle(pg, { schema });
        const dialect = new PgDialect();
        const files = readMigrationFiles({ migrationsFolder: "drizzle" });
        await dialect.migrate(files, Reflect.get(db, "session"), {
          migrationsFolder: "drizzle",
        });

        const appDb = db as unknown as AppDatabase;

        const [founder] = await db
          .insert(schema.users)
          .values({
            email: "tim@committedcitizens.co.uk",
            name: "Tim Burley",
            role: "admin",
            isActive: true,
          })
          .returning();

        // Publish NESI rev 1
        const pub1 = await publishWarmBriefByPreviewSlug(
          appDb,
          "nesi",
          founder.id,
        );
        expect(pub1.status).toBe("published");
        expect(pub1.publishedRevision).toBe(1);
        expect(pub1.opaqueSlug).not.toContain("nesi");
        expect(pub1.staleAfterAt).toBeTruthy();

        const loaded = await getPublishedBriefByOpaqueSlug(
          appDb,
          pub1.opaqueSlug,
        );
        expect(loaded).not.toBeNull();
        expect(loaded!.revision).toBe(1);
        expect(loaded!.brief.company).toBe("New England Seafood International");
        expect(loaded!.upcomingBreakfasts).toEqual([]);

        // Record all 4 response kinds + duplicate idempotency check
        const r1 = await recordPublicBriefResponse(appDb, pub1.opaqueSlug, {
          kind: "card_reaction",
          cardId: "sojitz-ownership",
          cardTitle: "New owners, bigger European ambition",
          reaction: "not_quite",
          comment: "UK retail is still our main focus.",
          idempotencyKey: "resp-key-0001",
        });
        expect(r1).toMatchObject({ ok: true, deduplicated: false });

        const r1Dup = await recordPublicBriefResponse(appDb, pub1.opaqueSlug, {
          kind: "card_reaction",
          cardId: "sojitz-ownership",
          reaction: "not_quite",
          idempotencyKey: "resp-key-0001",
        });
        expect(r1Dup).toMatchObject({ ok: true, id: r1!.id, deduplicated: true });

        await recordPublicBriefResponse(appDb, pub1.opaqueSlug, {
          kind: "open_answer",
          cardId: "ai-earns-keep",
          cardTitle: "Where AI actually earns its keep",
          comment: "Routine packaging adaptations first.",
          idempotencyKey: "resp-key-0002",
        });

        await recordPublicBriefResponse(appDb, pub1.opaqueSlug, {
          kind: "message",
          comment: "Happy to grab 20 mins in late Jan.",
          idempotencyKey: "resp-key-0003",
        });

        await recordPublicBriefResponse(appDb, pub1.opaqueSlug, {
          kind: "breakfast_interest",
          responderName: "Rich Lawrence",
          responderEmail: "rich@example.com",
          payload: { locale: "London" },
          idempotencyKey: "resp-key-0004",
        });

        const queue = await listBriefResponseQueue(appDb);
        expect(queue).toHaveLength(4);
        expect(queue.every((item) => item.reviewStatus === "new")).toBe(true);

        const reviewed = await updateBriefResponseReviewStatus(
          appDb,
          r1!.id,
          "reviewed",
          founder.id,
        );
        expect(reviewed?.reviewStatus).toBe("reviewed");

        // Republish preserves opaqueSlug and increments revision
        const pub2 = await publishWarmBriefByPreviewSlug(
          appDb,
          "nesi",
          founder.id,
        );
        expect(pub2.opaqueSlug).toBe(pub1.opaqueSlug);
        expect(pub2.publishedRevision).toBe(2);
        expect(pub2.responseCount).toBe(4);

        const states = await listWarmBriefPublishStates(appDb);
        expect(states.nesi?.publishedRevision).toBe(2);

        // Pause immediately returns null (404) on both GET and POST
        const paused = await pauseBriefByPreviewSlug(
          appDb,
          "nesi",
          founder.id,
          "manual_pause",
        );
        expect(paused?.status).toBe("paused");

        expect(
          await getPublishedBriefByOpaqueSlug(appDb, pub1.opaqueSlug),
        ).toBeNull();
        expect(
          await recordPublicBriefResponse(appDb, pub1.opaqueSlug, {
            kind: "message",
            comment: "Should be blocked",
            idempotencyKey: "resp-key-0005",
          }),
        ).toBeNull();
      } finally {
        await pg.close();
      }
    },
    30000,
  );
});
