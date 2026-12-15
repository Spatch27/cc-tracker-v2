import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { schema, type AppDatabase } from "@/db";
import {
  GoldListMutationError,
  mutateGoldAccountContact,
  recordGoldAccountIntel,
  recordGoldAccountSignal,
} from "@/lib/gold-lists/mutations";

vi.mock("@/lib/governance/audit", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

interface FakeContactRow {
  id: string;
  goldAccountId: string;
  folkPersonLinkId: string | null;
  roleCategory: "cmo" | "vp_marketing" | "marketing_director" | "marketing_ops" | "other";
  isPrimaryDecisionMaker: boolean;
  coverageStatus: "mapped" | "gap" | "former";
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeSignalRow {
  id: string;
  goldAccountId: string;
  signalType: "leadership_change" | "funding" | "consolidation" | "integration" | "acquisition" | "other";
  title: string;
  details: string | null;
  factType: "verified" | "interpretation" | "unknown";
  signalDate: Date | null;
  observedAt: Date;
  sourceUrl: string | null;
  sourceNote: string | null;
  recordedByUserId: string | null;
  createdAt: Date;
}

interface FakeIntelRow {
  id: string;
  goldAccountId: string;
  dimension: "team" | "process" | "data" | "tech";
  summary: string;
  factType: "verified" | "interpretation" | "unknown";
  evidenceDate: Date | null;
  observedAt: Date;
  sourceUrl: string | null;
  sourceNote: string | null;
  recordedByUserId: string | null;
  recordedByAgentId: string | null;
  createdAt: Date;
}

function createFakeGoldDb(initial?: {
  accounts?: Array<{ id: string }>;
  contacts?: FakeContactRow[];
  signals?: FakeSignalRow[];
  intelligence?: FakeIntelRow[];
}) {
  const accounts = initial?.accounts ?? [];
  const contacts: FakeContactRow[] = [...(initial?.contacts ?? [])];
  const signals: FakeSignalRow[] = [...(initial?.signals ?? [])];
  const intelligence: FakeIntelRow[] = [...(initial?.intelligence ?? [])];

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const getRows = () => {
            if (table === schema.goldAccounts) return accounts;
            if (table === schema.goldAccountContacts) return contacts;
            if (table === schema.buyingSignals) return signals;
            if (table === schema.accountIntelligence) return intelligence;
            return [];
          };
          const rows = getRows();
          return Object.assign(Promise.resolve(rows), {
            limit: async (n: number) => rows.slice(0, n),
          });
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (val: Record<string, unknown>) => ({
        returning: async () => {
          const now = new Date();
          if (table === schema.goldAccountContacts) {
            const row: FakeContactRow = {
              id: randomUUID(),
              goldAccountId: val.goldAccountId as string,
              folkPersonLinkId: (val.folkPersonLinkId as string | null) ?? null,
              roleCategory: val.roleCategory as FakeContactRow["roleCategory"],
              isPrimaryDecisionMaker: Boolean(val.isPrimaryDecisionMaker),
              coverageStatus: (val.coverageStatus as FakeContactRow["coverageStatus"]) ?? "mapped",
              notes: (val.notes as string | null) ?? null,
              createdAt: now,
              updatedAt: now,
            };
            contacts.push(row);
            return [row];
          }
          if (table === schema.buyingSignals) {
            const row: FakeSignalRow = {
              id: randomUUID(),
              goldAccountId: val.goldAccountId as string,
              signalType: val.signalType as FakeSignalRow["signalType"],
              title: val.title as string,
              details: (val.details as string | null) ?? null,
              factType: (val.factType as FakeSignalRow["factType"]) ?? "verified",
              signalDate: (val.signalDate as Date | null) ?? null,
              observedAt: (val.observedAt as Date) ?? now,
              sourceUrl: (val.sourceUrl as string | null) ?? null,
              sourceNote: (val.sourceNote as string | null) ?? null,
              recordedByUserId: (val.recordedByUserId as string | null) ?? null,
              createdAt: now,
            };
            signals.push(row);
            return [row];
          }
          if (table === schema.accountIntelligence) {
            const row: FakeIntelRow = {
              id: randomUUID(),
              goldAccountId: val.goldAccountId as string,
              dimension: val.dimension as FakeIntelRow["dimension"],
              summary: val.summary as string,
              factType: (val.factType as FakeIntelRow["factType"]) ?? "verified",
              evidenceDate: (val.evidenceDate as Date | null) ?? null,
              observedAt: (val.observedAt as Date) ?? now,
              sourceUrl: (val.sourceUrl as string | null) ?? null,
              sourceNote: (val.sourceNote as string | null) ?? null,
              recordedByUserId: (val.recordedByUserId as string | null) ?? null,
              recordedByAgentId: (val.recordedByAgentId as string | null) ?? null,
              createdAt: now,
            };
            intelligence.push(row);
            return [row];
          }
          return [];
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            if (table === schema.goldAccountContacts && contacts[0]) {
              contacts[0] = {
                ...contacts[0],
                ...(patch as Partial<FakeContactRow>),
              };
              return [contacts[0]];
            }
            return [];
          },
        }),
      }),
    }),
  } as unknown as AppDatabase;

  return { db, contacts, signals, intelligence };
}

describe("Gold-list tracker mutations", () => {
  const goldAccountId = "11111111-1111-4111-8111-111111111111";
  const folkPersonLinkId = "22222222-2222-4222-8222-222222222222";
  const contactId = "33333333-3333-4333-8333-333333333333";

  it("marks a primary contact former, clears primary flag, and supports folkPersonLinkId lookup + add_gap", async () => {
    const { db, contacts } = createFakeGoldDb({
      accounts: [{ id: goldAccountId }],
      contacts: [
        {
          id: contactId,
          goldAccountId,
          folkPersonLinkId,
          roleCategory: "cmo",
          isPrimaryDecisionMaker: true,
          coverageStatus: "mapped",
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });

    const res = await mutateGoldAccountContact(db, {
      goldAccountId,
      folkPersonLinkId,
      coverageStatus: "former",
      notes: "Left N Brown Group in Dec 2026",
      actorType: "agent",
      actorAgentId: "agent_grok",
    });

    expect(res.contact.coverageStatus).toBe("former");
    expect(res.contact.isPrimaryDecisionMaker).toBe(false);
    expect(res.contact.notes).toBe("Left N Brown Group in Dec 2026");

    const gapRes = await mutateGoldAccountContact(db, {
      goldAccountId,
      operation: "add_gap",
      roleCategory: "cmo",
      notes: "Need replacement CMO after Arfan Sabir departure",
      actorType: "agent",
      actorAgentId: "agent_grok",
    });

    expect(gapRes.contact.coverageStatus).toBe("gap");
    expect(gapRes.contact.folkPersonLinkId).toBeNull();
    expect(contacts).toHaveLength(2);
  });

  it("throws GoldListMutationError on missing account, missing contact, or empty update", async () => {
    const { db } = createFakeGoldDb({ accounts: [{ id: goldAccountId }], contacts: [] });

    await expect(
      mutateGoldAccountContact(db, {
        goldAccountId: "99999999-9999-4999-8999-999999999999",
        contactId,
        coverageStatus: "former",
        actorType: "agent",
        actorAgentId: "agent_grok",
      }),
    ).rejects.toBeInstanceOf(GoldListMutationError);

    await expect(
      mutateGoldAccountContact(db, {
        goldAccountId,
        contactId,
        coverageStatus: "former",
        actorType: "agent",
        actorAgentId: "agent_grok",
      }),
    ).rejects.toBeInstanceOf(GoldListMutationError);

    await expect(
      mutateGoldAccountContact(db, {
        goldAccountId,
        contactId,
        actorType: "agent",
        actorAgentId: "agent_grok",
      }),
    ).rejects.toBeInstanceOf(GoldListMutationError);
  });

  it("records buying signals and deduplicates identical titles case-insensitively", async () => {
    const { db, signals } = createFakeGoldDb({ accounts: [{ id: goldAccountId }] });

    const first = await recordGoldAccountSignal(db, {
      goldAccountId,
      signalType: "leadership_change",
      title: "Arfan Sabir left N Brown Group",
      signalDate: "2026-12-15",
      actorType: "agent",
      actorAgentId: "agent_grok",
      actorLabel: "Grok Bot",
    });
    expect(first.deduplicated).toBe(false);
    expect(first.signal.sourceNote).toBe("Recorded by Grok Bot");

    const retry = await recordGoldAccountSignal(db, {
      goldAccountId,
      signalType: "leadership_change",
      title: "  arfan sabir left n brown group ",
      actorType: "agent",
      actorAgentId: "agent_grok",
      actorLabel: "Grok Bot",
    });
    expect(retry.deduplicated).toBe(true);
    expect(signals).toHaveLength(1);
  });

  it("records TPDT intelligence with recordedByAgentId and deduplicates identical summaries", async () => {
    const { db, intelligence } = createFakeGoldDb({ accounts: [{ id: goldAccountId }] });

    const first = await recordGoldAccountIntel(db, {
      goldAccountId,
      dimension: "tech",
      summary: "Runs Salesforce Marketing Cloud alongside custom ecom",
      actorType: "agent",
      actorAgentId: "agent_grok",
      actorLabel: "Grok Bot",
    });
    expect(first.deduplicated).toBe(false);
    expect(first.intelligence.recordedByAgentId).toBe("agent_grok");

    const retry = await recordGoldAccountIntel(db, {
      goldAccountId,
      dimension: "tech",
      summary: "runs salesforce marketing cloud alongside custom ecom",
      actorType: "agent",
      actorAgentId: "agent_grok",
      actorLabel: "Grok Bot",
    });
    expect(retry.deduplicated).toBe(true);
    expect(intelligence).toHaveLength(1);
  });
});
