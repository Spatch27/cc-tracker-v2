import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { schema as s, type AppDatabase } from "@/db";
import { POST as contacts } from "@/app/api/contacts/sync-folk/route";
import { POST as gold } from "@/app/api/gold-lists/sync-folk/route";
import { POST as review } from "@/app/api/breakfasts/[id]/invitees/[invitationId]/reply/route";
import { syncGoldAccountInteractions } from "@/lib/gold-lists/sync-interactions";
import * as contactSync from "@/lib/relationships/sync-person-interactions";
import { acquireSyncLock } from "@/lib/folk/sync-status";
import { getWeeklyBriefingData } from "@/lib/weekly-briefing";
import { handleMcpJsonRpc } from "@/lib/mcp/server";
import { pendingReplies } from "@/lib/breakfasts/replies";
import type { FolkClientInterface } from "@/lib/folk/types";

let db: AppDatabase;
const userId = crypto.randomUUID();
const empty = { items: [], pagination: {} };
const folk = {
  listUsers: async () => empty,
  listInteractions: async () => empty,
} as unknown as FolkClientInterface;
vi.mock("@/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db")>()),
  getDb: () => db,
  isDatabaseConfigured: () => true,
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireFounderSession: async () => ({ userId }),
}));
vi.mock("@/lib/folk/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/folk/client")>()),
  createFolkClientFromEnv: () => folk,
}));

const pg = new PGlite();
async function setupDb() {
  for (const migration of readMigrationFiles({ migrationsFolder: "drizzle" }))
    for (const sql of migration.sql) await pg.exec(sql);
  db = drizzle(pg) as unknown as AppDatabase;
}
beforeAll(async () => {
  vi.stubEnv("ALLOWED_FOUNDER_EMAILS", "qa@example.org");
  vi.stubEnv("CRON_SECRET", "qa-only");
  await setupDb();
  await db.insert(s.users).values({ id: userId, email: "qa@example.org" });
}, 30000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

it.each(["account", "person"])(
  "retries a %s when calendar lookup exceeds its deadline",
  async (kind) => {
    const [company] = await db
      .insert(s.folkCompaniesLink)
      .values({ name: kind, folkCompanyId: "com_" + kind })
      .returning();
    const [account] = await db
      .insert(s.goldAccounts)
      .values({ ownerUserId: userId, folkCompanyLinkId: company.id })
      .returning();
    const [p] = await db
      .insert(s.folkPeopleLink)
      .values({
        fullName: kind,
        folkPersonId: "per_" + kind,
        folkCompanyLinkId: company.id,
      })
      .returning();
    await db
      .insert(s.goldAccountContacts)
      .values({
        goldAccountId: account.id,
        folkPersonLinkId: p.id,
        roleCategory: "cmo",
        coverageStatus: "mapped",
      });
    const deadlineMs = Date.now() + 60000;
    const preloaded = {
      founderByEmail: new Map(),
      founderEmails: [],
      folkUserIdToFounderId: new Map(),
    };
    const params = {
      actorType: "system" as const,
      deadlineMs,
      preloaded,
      recordPerAccountAudit: false,
      recordPerAccountSyncRun: false,
    };
    const call = (client: FolkClientInterface) =>
      kind === "account"
        ? syncGoldAccountInteractions(db, client, {
            ...params,
            goldAccountId: account.id,
          })
        : contactSync.syncSinglePersonInteractions(db, client, {
            ...params,
            folkPersonLinkId: p.id,
          });
    for (const scenario of ["before", "empty", "abort", "explicit"]) {
      const requests: string[] = [];
      const mock = {
        ...folk,
        listInteractions: async ({ timeframe }: { timeframe: string }) => {
          requests.push(timeframe);
          if (scenario === "before" || timeframe === "upcoming") {
            if (scenario === "explicit")
              throw new Error("Folk sync deadline reached");
            vi.spyOn(Date, "now").mockReturnValue(deadlineMs);
            if (scenario === "abort")
              throw new DOMException("aborted", "AbortError");
          }
          return empty;
        },
      } as unknown as FolkClientInterface;
      try {
        const result = await call(mock);
        expect(result.ok).toBe(false);
        expect(result.errors.join(" ")).toMatch(/deadline/i);
        expect(requests).toEqual(
          scenario === "before" ? ["past"] : ["past", "upcoming"],
        );
      } finally {
        vi.restoreAllMocks();
      }
      expect(
        (
          await db
            .select()
            .from(s.folkPeopleLink)
            .where(eq(s.folkPeopleLink.id, p.id))
        )[0].lastInteractionsSyncAt,
      ).toBeNull();
      expect(
        (
          await db
            .select()
            .from(s.goldAccounts)
            .where(eq(s.goldAccounts.id, account.id))
        )[0].lastInteractionsSyncAt,
      ).toBeNull();
    }
    expect((await call(folk)).ok).toBe(true);
  },
  30000,
);

const request = (cron = false) =>
  new Request("https://example.org", {
    method: "POST",
    headers: cron ? { Authorization: "Bearer qa-only" } : {},
  });
it("skips cron contention, rejects manual contention and keeps the Gold fallback out of a locked sweep", async () => {
  const lock = await acquireSyncLock(db, {
    source: "folk_rest",
    scope: "tracker_contacts_bulk",
    triggerMode: "automatic",
  });
  if (!lock.acquired) throw Error("Expected a fresh lock");
  const spy = vi.spyOn(contactSync, "syncTrackerContactsInteractions");
  try {
    const res = await contacts(request(true));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      skipped: true,
      reason: "already_running",
      activeRunId: lock.runId,
    });
    expect((await contacts(request())).status).toBe(409);
    const g = await gold(request());
    expect(await g.json()).toMatchObject({ remainingCount: 0 });
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
    await db
      .update(s.syncRuns)
      .set({ status: "succeeded" })
      .where(eq(s.syncRuns.id, lock.runId));
  }
}, 30000);
it("marks only the fallback lock failed and allows a later successful retry", async () => {
  const spy = vi
    .spyOn(contactSync, "syncTrackerContactsInteractions")
    .mockRejectedValueOnce(Error("simulated failure"));
  try {
    expect((await gold(request())).status).toBe(200);
    const runId = spy.mock.calls[0][2].existingRunId!;
    expect(runId).toBeTruthy();
    expect(
      (await db.select().from(s.syncRuns).where(eq(s.syncRuns.id, runId)))[0],
    ).toMatchObject({ scope: "tracker_contacts_bulk", status: "failed" });
    expect(await (await gold(request())).json()).toMatchObject({
      trackerContactsSync: { ok: true },
    });
  } finally {
    spy.mockRestore();
  }
}, 30000);
it("excludes other ordinal dates and reports LinkedIn review reasons through the briefing, MCP and confirmation history", async () => {
  const [event] = await db
    .insert(s.breakfastEvents)
    .values({
      title: "QA",
      locale: "London",
      eventDate: new Date("2099-02-04T09:00Z"),
      status: "inviting",
    })
    .returning();
  const [person] = await db
    .insert(s.folkPeopleLink)
    .values({ fullName: "Guest", folkPersonId: "per_guest" })
    .returning();
  const [inv] = await db
    .insert(s.breakfastInvitations)
    .values({
      eventId: event.id,
      folkPersonLinkId: person.id,
      responseStatus: "no_response",
      inviteChannel: "linkedin",
      invitedAt: new Date(Date.now() - 60000),
    })
    .returning();
  const msg = {
    folkPersonLinkId: person.id,
    sourceSystem: "tracker_manual" as const,
    direction: "inbound" as const,
    activitySubtype: "genuine" as const,
    executionStatus: "logged" as const,
    occurredAt: new Date(Date.now() - 1000),
  };
  await db
    .insert(s.outreachActivities)
    .values({
      ...msg,
      channel: "email",
      subject: "Breakfast on February 14th",
    });
  expect((await pendingReplies(db, [inv], [event])).size).toBe(0);
  await db
    .insert(s.outreachActivities)
    .values({ ...msg, channel: "linkedin", bodyPreview: "Count me in" });
  const reply = (await pendingReplies(db, [inv], [event])).get(inv.id)!;
  expect(reply.basis).toContain("Unmatched LinkedIn");
  expect((await getWeeklyBriefingData(db)).breakfastReplies?.[0]?.basis).toBe(
    reply.basis,
  );
  const m = await handleMcpJsonRpc(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "list_breakfast_invitees",
        arguments: { eventId: event.id },
      },
    },
    {
      agent: {
        id: crypto.randomUUID(),
        name: "QA",
        scopes: ["read:context"],
        revokedAt: null,
      },
      recordAudit: async () => {},
    },
  );
  const payload = JSON.parse(
    (m.body?.result as { content: { text: string }[] }).content[0].text,
  );
  expect(payload.invitees[0].replyReview).toMatchObject({
    basis: reply.basis,
    suggestion: null,
    chasesPaused: true,
  });
  const result = await review(
    new Request("https://example.org", {
      method: "POST",
      body: JSON.stringify({ version: reply.version, decision: "maybe" }),
    }),
    { params: Promise.resolve({ id: event.id, invitationId: inv.id }) },
  );
  expect(result.status).toBe(200);
  expect(
    (await db.select().from(s.breakfastInvitationHistory))[0].note,
  ).toMatch(/Founder reviewed reply received/);
}, 30000);
