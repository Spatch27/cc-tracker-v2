import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "@/db";
import * as schemaModule from "@/db/schema";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  events: [] as Row[],
  hosts: [] as Row[],
  invitations: [] as Row[],
  history: [] as Row[],
  people: [] as Row[],
  companies: [] as Row[],
  queue: [] as Row[],
  proposals: [] as Row[],
}));

function snakeToCamel(s: string): string {
  return s.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function buildPredicates(whereExpr: unknown): Array<(row: Row) => boolean> {
  const preds: Array<(row: Row) => boolean> = [];

  function walk(node: unknown) {
    if (!node || typeof node !== "object") return;
    const rec = node as { queryChunks?: unknown[] };
    if (!Array.isArray(rec.queryChunks)) return;

    const chunks = rec.queryChunks;
    const opStr = chunks
      .filter(
        (c): c is { value: string[] } =>
          Boolean(
            c &&
              typeof c === "object" &&
              "value" in (c as Row) &&
              Array.isArray((c as { value: unknown }).value),
          ),
      )
      .map((c) => c.value.join(""))
      .join(" ");

    if (opStr.includes(" = ")) {
      const paramChunk = chunks.find(
        (c) => c && typeof c === "object" && "encoder" in (c as Row),
      ) as { value: unknown; encoder: { name: string } } | undefined;
      if (paramChunk) {
        const prop = snakeToCamel(paramChunk.encoder.name);
        preds.push((row) => row[prop] === paramChunk.value);
        return;
      }
    }

    if (opStr.includes(" in ")) {
      const arrChunk = chunks.find(
        (c) =>
          Array.isArray(c) &&
          c.length > 0 &&
          typeof c[0] === "object" &&
          "encoder" in c[0],
      ) as Array<{ value: unknown; encoder: { name: string } }> | undefined;
      if (arrChunk && arrChunk.length > 0) {
        const prop = snakeToCamel(arrChunk[0].encoder.name);
        const allowed = new Set(arrChunk.map((p) => p.value));
        preds.push((row) => allowed.has(row[prop]));
        return;
      }
    }

    if (opStr.includes("is null")) {
      const colChunk = chunks.find(
        (c) => c && typeof c === "object" && "name" in (c as Row),
      ) as { name: string } | undefined;
      if (colChunk) {
        const prop = snakeToCamel(colChunk.name);
        preds.push((row) => row[prop] === null || row[prop] === undefined);
        return;
      }
    }

    for (const ch of chunks) walk(ch);
  }

  walk(whereExpr);
  return preds;
}

function getTableRows(table: unknown): Row[] {
  if (table === schemaModule.breakfastEvents) return state.events;
  if (table === schemaModule.breakfastHosts) return state.hosts;
  if (table === schemaModule.breakfastInvitations) return state.invitations;
  if (table === schemaModule.breakfastInvitationHistory) return state.history;
  if (table === schemaModule.folkPeopleLink) return state.people;
  if (table === schemaModule.folkCompaniesLink) return state.companies;
  if (table === schemaModule.localeCarryForwardQueue) return state.queue;
  return [];
}

function filterRows(table: unknown, whereExpr: unknown): Row[] {
  const rows = getTableRows(table);
  if (!whereExpr) return [...rows];
  const preds = buildPredicates(whereExpr);
  return rows.filter((row) => preds.every((fn) => fn(row)));
}

function createFakeDb(): AppDatabase {
  const fake = {
    select: () => ({
      from: (table: unknown) => {
        const wrap = (rows: Row[]) => ({
          orderBy: () => wrap(rows),
          limit: async (n: number) => rows.slice(0, n).map((r) => ({ ...r })),
          then: (resolve: (v: Row[]) => unknown) =>
            resolve(rows.map((r) => ({ ...r }))),
        });
        return {
          where: (expr: unknown) => wrap(filterRows(table, expr)),
          orderBy: () => wrap(getTableRows(table)),
          then: (resolve: (v: Row[]) => unknown) =>
            resolve(getTableRows(table).map((r) => ({ ...r }))),
        };
      },
    }),
    insert: (table: unknown) => ({
      values: (vals: Row | Row[]) => {
        const items = Array.isArray(vals) ? vals : [vals];
        const target = getTableRows(table);
        const makeRow = (item: Row): Row => ({
          id: randomUUID(),
          contactSuppressed: false,
          suppressionReason: null,
          specialRequests: null,
          dietaryNotes: null,
          earlyDepartureNote: null,
          carryForwardReason: null,
          carryForwardLocales: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...item,
        });

        return {
          onConflictDoUpdate: (cfg: { set?: Row }) => ({
            returning: async () => {
              const out: Row[] = [];
              for (const item of items) {
                const matchKey =
                  table === schemaModule.folkPeopleLink
                    ? "folkPersonId"
                    : "folkCompanyId";
                const existing = target.find(
                  (r) => r[matchKey] === item[matchKey],
                );
                if (existing) {
                  Object.assign(existing, cfg.set ?? {});
                  out.push({ ...existing });
                } else {
                  const row = makeRow(item);
                  target.push(row);
                  out.push({ ...row });
                }
              }
              return out;
            },
          }),
          onConflictDoNothing: () => ({
            returning: async () => {
              const out: Row[] = [];
              for (const item of items) {
                const row = makeRow(item);
                target.push(row);
                out.push({ ...row });
              }
              return out;
            },
          }),
          returning: async () => {
            const out = items.map((item) => {
              const row = makeRow(item);
              target.push(row);
              return { ...row };
            });
            return out;
          },
          then: (resolve: (v: Row[]) => unknown) => {
            const out = items.map((item) => {
              const row = makeRow(item);
              target.push(row);
              return { ...row };
            });
            return resolve(out);
          },
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Row) => ({
        where: (expr: unknown) => {
          const matched = filterRows(table, expr);
          for (const row of matched) Object.assign(row, patch);
          const copy = matched.map((r) => ({ ...r }));
          return {
            returning: async () => copy,
            then: (resolve: (v: Row[]) => unknown) => resolve(copy),
          };
        },
      }),
    }),
    delete: (table: unknown) => ({
      where: async (expr: unknown) => {
        const target = getTableRows(table);
        const matched = new Set(filterRows(table, expr));
        for (let i = target.length - 1; i >= 0; i -= 1) {
          if (matched.has(target[i])) target.splice(i, 1);
        }
        return Array.from(matched);
      },
    }),
  };
  return fake as unknown as AppDatabase;
}

const FOUNDER_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

vi.mock("@/lib/auth", () => ({
  requireFounderSession: vi.fn(async () => ({
    userId: FOUNDER_ID,
    clerkUserId: "clerk_1",
    email: "tim@committedcitizens.co.uk",
    name: "Tim",
    role: "admin",
  })),
}));

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/governance/proposals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/governance/proposals")>();
  return {
    ...actual,
    createDrizzleProposalStore: () => ({
      async create(input: Record<string, unknown>) {
        const rec = {
          ...input,
          id: randomUUID(),
          reviewedByUserId: null,
          reviewedAt: null,
          reviewNote: null,
          appliedAt: null,
          applyError: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        state.proposals.push(rec);
        return rec;
      },
      async getById(id: string) {
        return state.proposals.find((p) => p.id === id) ?? null;
      },
      async findByIdempotencyKey(key: string) {
        return state.proposals.find((p) => p.idempotencyKey === key) ?? null;
      },
      async update(id: string, patch: Record<string, unknown>) {
        const idx = state.proposals.findIndex((p) => p.id === id);
        state.proposals[idx] = { ...state.proposals[idx], ...patch };
        return state.proposals[idx];
      },
    }),
  };
});

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  return {
    ...actual,
    isDatabaseConfigured: () => true,
    getDb: () => createFakeDb(),
  };
});

import { POST as applyImportPost } from "@/app/api/breakfasts/import/apply/route";

describe("POST /api/breakfasts/import/apply status & note backfill", () => {
  beforeEach(() => {
    // 3 room capacity - 2 hosts = 1 guest seat available
    state.events = [
      {
        id: EVENT_ID,
        locale: "Bristol",
        title: "Bristol CMO Breakfast",
        eventDate: new Date("2027-02-03T08:30:00.000Z"),
        totalCapacity: 3,
        status: "inviting",
      },
    ];
    state.hosts = [
      { id: "h1", eventId: EVENT_ID, userId: FOUNDER_ID, attending: true },
      { id: "h2", eventId: EVENT_ID, userId: "h2-user", attending: true },
    ];
    state.invitations = [];
    state.history = [];
    state.people = [];
    state.companies = [];
    state.queue = [];
    state.proposals = [];
  });

  it("imports statuses with capacity protection and backfills existing provisional invitees without overwriting existing replies or notes", async () => {
    const existingProvisionalPersonId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const existingAcceptedPersonId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

    state.people = [
      {
        id: existingProvisionalPersonId,
        folkPersonId: "per_prov",
        fullName: "Existing Provisional",
        email: "prov@acme.com",
        contactSuppressed: false,
      },
      {
        id: existingAcceptedPersonId,
        folkPersonId: "per_acc",
        fullName: "Existing Accepted",
        email: "acc@acme.com",
        contactSuppressed: false,
      },
    ];

    // Existing Accepted fills the 1 available guest seat; Existing Provisional has blank note
    state.invitations = [
      {
        id: "inv-acc",
        eventId: EVENT_ID,
        folkPersonLinkId: existingAcceptedPersonId,
        responseStatus: "accepted",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "invited",
        specialRequests: "Founder live note",
      },
      {
        id: "inv-prov",
        eventId: EVENT_ID,
        folkPersonLinkId: existingProvisionalPersonId,
        responseStatus: "provisional",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "none",
        specialRequests: null,
      },
    ];

    const res = await applyImportPost(
      new Request("http://localhost/api/breakfasts/import/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          updateExistingProvisional: true,
          imports: [
            {
              targetEventId: EVENT_ID,
              items: [
                // 1. Existing Accepted: MUST NOT be overwritten (even note or status)
                {
                  folkPersonId: "per_acc",
                  fullName: "Existing Accepted",
                  sheetNotes: "Old sheet note",
                  responseStatus: "declined",
                  chaseStatus: "invited",
                },
                // 2. Existing Provisional: SHOULD backfill status -> no_response, chase -> invited, and blank note
                {
                  folkPersonId: "per_prov",
                  fullName: "Existing Provisional",
                  sheetNotes: "Ben ABM - postcard",
                  responseStatus: "no_response",
                  chaseStatus: "invited",
                },
                // 3. New Accepted when full: SHOULD insert accepted + waitlisted + note
                {
                  folkPersonId: "per_new_waitlist",
                  fullName: "New Waitlisted Guest",
                  email: "new@acme.com",
                  sheetNotes: "Katie note",
                  responseStatus: "accepted",
                  chaseStatus: "invited",
                },
              ],
            },
          ],
          flagUnmatched: [
            {
              targetEventId: EVENT_ID,
              locale: "Bristol",
              rawName: "Unmatched Invited CMO",
              companyHint: "Acme Corp",
              roleHint: "CMO",
              sheetNotes: "Invited in CSV",
              responseStatus: "no_response",
              chaseStatus: "invited",
            },
          ],
        }),
      }),
    );

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.importedCount).toBe(1);
    expect(body.updatedExistingCount).toBe(1);
    expect(body.skippedAlreadyOnEvent).toBe(1);
    expect(body.queuedForReviewCount).toBe(1);

    const invAcc = state.invitations.find((i) => i.id === "inv-acc");
    expect(invAcc?.responseStatus).toBe("accepted");
    expect(invAcc?.specialRequests).toBe("Founder live note");

    const invProv = state.invitations.find((i) => i.id === "inv-prov");
    expect(invProv?.responseStatus).toBe("no_response");
    expect(invProv?.chaseStatus).toBe("invited");
    expect(invProv?.specialRequests).toBe("Ben ABM - postcard");

    const invNew = state.invitations.find((i) => i.id !== "inv-acc" && i.id !== "inv-prov");
    expect(invNew?.responseStatus).toBe("accepted");
    expect(invNew?.waitlistStatus).toBe("waitlisted");
    expect(invNew?.specialRequests).toBe("Katie note");

    expect(state.proposals).toHaveLength(1);
    const queuedProposalChanges = state.proposals[0]
      .proposedChangesJson as Record<string, unknown>;
    expect(queuedProposalChanges._initialResponseStatus).toBe("no_response");
    expect(queuedProposalChanges._initialChaseStatus).toBe("invited");
    expect(queuedProposalChanges._initialNotes).toBe("Invited in CSV");
  });
});
