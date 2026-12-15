import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { schema, type AppDatabase } from "@/db";
import {
  GoldListMutationError,
  mapContactToGoldAccount,
  mutateGoldAccountContact,
  recordGoldAccountIntel,
  recordGoldAccountSignal,
  setGoldAccountHold,
  supersedeGoldAccountSignal,
} from "@/lib/gold-lists/mutations";
import type { FolkClientInterface } from "@/lib/folk/types";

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
  lastVerifiedAt?: Date | null;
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
  supersededAt: Date | null;
  supersededReason: string | null;
  supersededBySignalId: string | null;
  createdAt: Date;
}

interface FakeAccountRow {
  id: string;
  folkCompanyLinkId?: string;
  holdUntil?: Date | null;
  holdReason?: string | null;
  lastVerifiedAt?: Date | null;
}

interface FakePersonLinkRow {
  id: string;
  folkPersonId: string;
  folkCompanyLinkId: string | null;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  linkedinUrl: string | null;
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
  accounts?: FakeAccountRow[];
  people?: FakePersonLinkRow[];
  contacts?: FakeContactRow[];
  signals?: FakeSignalRow[];
  intelligence?: FakeIntelRow[];
}) {
  const accounts: FakeAccountRow[] = (initial?.accounts ?? []).map((a) => ({
    folkCompanyLinkId: "cmp_link_1",
    holdUntil: null,
    holdReason: null,
    ...a,
  }));
  const people: FakePersonLinkRow[] = [...(initial?.people ?? [])];
  const contacts: FakeContactRow[] = [...(initial?.contacts ?? [])];
  const signals: FakeSignalRow[] = [...(initial?.signals ?? [])];
  const intelligence: FakeIntelRow[] = [...(initial?.intelligence ?? [])];

  const nextContactIndex = 0;
  let nextSignalIndex = 0;

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const getRows = () => {
            if (table === schema.goldAccounts) return accounts;
            if (table === schema.folkPeopleLink) return people;
            if (table === schema.goldAccountContacts) {
              // Filter by matching contact if present for map lookup after former
              return contacts;
            }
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
      values: (val: Record<string, unknown>) => {
        const execInsert = async () => {
          const now = new Date();
          if (table === schema.folkPeopleLink) {
            const row: FakePersonLinkRow = {
              id: randomUUID(),
              folkPersonId: val.folkPersonId as string,
              folkCompanyLinkId: (val.folkCompanyLinkId as string | null) ?? null,
              fullName: val.fullName as string,
              email: (val.email as string | null) ?? null,
              jobTitle: (val.jobTitle as string | null) ?? null,
              linkedinUrl: (val.linkedinUrl as string | null) ?? null,
            };
            people.push(row);
            return [row];
          }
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
              supersededAt: null,
              supersededReason: null,
              supersededBySignalId: null,
              createdAt: now,
            };
            signals.push(row);
            nextSignalIndex = signals.length - 1;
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
        };

        return {
          returning: execInsert,
          onConflictDoUpdate: () => ({
            returning: execInsert,
          }),
        };
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          const applyUpdate = () => {
            if (table === schema.goldAccountContacts && contacts[nextContactIndex]) {
              contacts[nextContactIndex] = {
                ...contacts[nextContactIndex],
                ...(patch as Partial<FakeContactRow>),
              };
              return [contacts[nextContactIndex]];
            }
            if (table === schema.buyingSignals && signals[0]) {
              signals[0] = {
                ...signals[0],
                ...(patch as Partial<FakeSignalRow>),
              };
              return [signals[0]];
            }
            if (table === schema.goldAccounts && accounts[0]) {
              accounts[0] = {
                ...accounts[0],
                ...(patch as Partial<FakeAccountRow>),
              };
              return [accounts[0]];
            }
            void nextSignalIndex;
            return [];
          };
          const updated = applyUpdate();
          return Object.assign(Promise.resolve(updated), {
            returning: async () => updated,
          });
        },
      }),
    }),
  } as unknown as AppDatabase;

  return { db, accounts, people, contacts, signals, intelligence };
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

    expect(res.contact?.coverageStatus).toBe("former");
    expect(res.contact?.isPrimaryDecisionMaker).toBe(false);
    expect(res.contact?.notes).toBe("Left N Brown Group in Dec 2026");

    const gapRes = await mutateGoldAccountContact(db, {
      goldAccountId,
      operation: "add_gap",
      roleCategory: "cmo",
      notes: "Need replacement CMO after Arfan Sabir departure",
      actorType: "agent",
      actorAgentId: "agent_grok",
    });

    expect(gapRes.contact?.coverageStatus).toBe("gap");
    expect(gapRes.contact?.folkPersonLinkId).toBeNull();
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

  it("maps an existing Folk person onto a Gold account, supports idempotency, reactivates former, and fetches read-only from Folk", async () => {
    // Case A: local link already exists -> maps cleanly and second call returns alreadyMapped
    const localDb = createFakeGoldDb({
      accounts: [{ id: goldAccountId }],
      people: [
        {
          id: folkPersonLinkId,
          folkPersonId: "per_aparna",
          folkCompanyLinkId: "cmp_link_1",
          fullName: "Aparna Sarin",
          email: "aparna@hiscox.com",
          jobTitle: "CMO",
          linkedinUrl: null,
        },
      ],
    });

    const mapped = await mapContactToGoldAccount(localDb.db, {
      goldAccountId,
      folkPersonLinkId,
      roleCategory: "cmo",
      isPrimaryDecisionMaker: true,
      actorType: "agent",
      actorAgentId: "agent_grok",
    });
    expect(mapped.alreadyMapped).toBe(false);
    expect(mapped.contact.coverageStatus).toBe("mapped");
    expect(mapped.contact.isPrimaryDecisionMaker).toBe(true);

    const dup = await mapContactToGoldAccount(localDb.db, {
      goldAccountId,
      folkPersonLinkId,
      roleCategory: "cmo",
      actorType: "agent",
      actorAgentId: "agent_grok",
    });
    expect(dup.alreadyMapped).toBe(true);

    // Case B: reactivating a 'former' contact back to 'mapped'
    const formerDb = createFakeGoldDb({
      accounts: [{ id: goldAccountId }],
      people: [
        {
          id: folkPersonLinkId,
          folkPersonId: "per_former",
          folkCompanyLinkId: "cmp_link_1",
          fullName: "Returning Leader",
          email: "lead@example.com",
          jobTitle: "CMO",
          linkedinUrl: null,
        },
      ],
      contacts: [
        {
          id: contactId,
          goldAccountId,
          folkPersonLinkId,
          roleCategory: "other",
          isPrimaryDecisionMaker: false,
          coverageStatus: "former",
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });
    const reactivated = await mapContactToGoldAccount(formerDb.db, {
      goldAccountId,
      folkPersonLinkId,
      roleCategory: "cmo",
      isPrimaryDecisionMaker: true,
      actorType: "agent",
      actorAgentId: "agent_grok",
    });
    expect(reactivated.alreadyMapped).toBe(false);
    expect(reactivated.contact.coverageStatus).toBe("mapped");
    expect(reactivated.contact.roleCategory).toBe("cmo");

    // Case C: fetch read-only from Folk by folkPersonId when not yet linked locally
    const remoteDb = createFakeGoldDb({
      accounts: [{ id: goldAccountId }],
      people: [],
    });
    const fakeFolk = {
      getPerson: vi.fn(async () => ({
        id: "per_live_1",
        fullName: "Alex Robertson",
        emails: ["alex@mcarthurglen.com"],
        jobTitle: "Chief Marketing Officer",
        urls: ["https://www.linkedin.com/in/alexrobertson"],
        companies: [],
        groups: [],
      })),
    } as unknown as FolkClientInterface;

    const fromFolk = await mapContactToGoldAccount(remoteDb.db, {
      goldAccountId,
      folkPersonId: "per_live_1",
      roleCategory: "cmo",
      isPrimaryDecisionMaker: true,
      folkClient: fakeFolk,
      actorType: "agent",
      actorAgentId: "agent_grok",
    });
    expect(fakeFolk.getPerson).toHaveBeenCalledWith("per_live_1");
    expect(fromFolk.person.fullName).toBe("Alex Robertson");
    expect(remoteDb.people).toHaveLength(1);
    expect(remoteDb.contacts).toHaveLength(1);
  });

  it("supersedes wrong buying signals with optional replacement and lets a corrected signal be added afterwards", async () => {
    const oldSignalId = "55555555-5555-4555-8555-555555555555";
    const { db, signals } = createFakeGoldDb({
      accounts: [{ id: goldAccountId }],
      signals: [
        {
          id: oldSignalId,
          goldAccountId,
          signalType: "leadership_change",
          title: "Jo Monro appointed new Marketing Director",
          details: null,
          factType: "verified",
          signalDate: null,
          observedAt: new Date(),
          sourceUrl: null,
          sourceNote: null,
          recordedByUserId: null,
          supersededAt: null,
          supersededReason: null,
          supersededBySignalId: null,
          createdAt: new Date(),
        },
      ],
    });

    const superseded = await supersedeGoldAccountSignal(db, {
      goldAccountId,
      signalId: oldSignalId,
      reason: "Jo Monro has been in role since Feb 2024; Christina Rees is consumer lead",
      replacementSignal: {
        signalType: "leadership_change",
        title: "Christina Rees joined as Head of Marketing (consumer side)",
        signalDate: "2026-11-01",
      },
      actorType: "agent",
      actorAgentId: "agent_grok",
      actorLabel: "Grok Bot",
    });

    expect(superseded.alreadySuperseded).toBe(false);
    expect(superseded.signal.supersededAt).not.toBeNull();
    expect(superseded.signal.supersededReason).toContain("Feb 2024");
    expect(superseded.replacementSignal?.title).toContain("Christina Rees");
    expect(superseded.signal.supersededBySignalId).toBe(
      superseded.replacementSignal?.id,
    );
    expect(signals).toHaveLength(2);

    // Repeating supersede on the same signal returns alreadySuperseded
    const retry = await supersedeGoldAccountSignal(db, {
      goldAccountId,
      signalId: oldSignalId,
      reason: "duplicate retry",
      actorType: "agent",
      actorAgentId: "agent_grok",
    });
    expect(retry.alreadySuperseded).toBe(true);

    // Re-adding a signal with the same title as the superseded one is allowed
    const reAdded = await recordGoldAccountSignal(db, {
      goldAccountId,
      signalType: "leadership_change",
      title: "Jo Monro appointed new Marketing Director",
      actorType: "agent",
      actorAgentId: "agent_grok",
    });
    expect(reAdded.deduplicated).toBe(false);
  });

  it("sets and clears holdUntil and holdReason on a Gold account", async () => {
    const { db } = createFakeGoldDb({ accounts: [{ id: goldAccountId }] });

    const setRes = await setGoldAccountHold(db, {
      goldAccountId,
      holdUntil: "2027-01-31",
      holdReason: "Quilter requested pause until late January",
      actorType: "agent",
      actorAgentId: "agent_grok",
    });
    expect(setRes.account.holdUntil?.toISOString().slice(0, 10)).toBe(
      "2027-01-31",
    );
    expect(setRes.account.holdReason).toBe(
      "Quilter requested pause until late January",
    );

    const clearRes = await setGoldAccountHold(db, {
      goldAccountId,
      holdUntil: null,
      actorType: "human",
      actorUserId: "user_tim",
    });
    expect(clearRes.account.holdUntil).toBeNull();
    expect(clearRes.account.holdReason).toBeNull();
  });

  it("stamps lastVerifiedAt on both Gold account and contact when operation is 'verify'", async () => {
    const { db, accounts, contacts } = createFakeGoldDb({
      accounts: [{ id: goldAccountId, lastVerifiedAt: null }],
      contacts: [
        {
          id: contactId,
          goldAccountId,
          folkPersonLinkId,
          roleCategory: "cmo",
          isPrimaryDecisionMaker: true,
          coverageStatus: "mapped",
          notes: null,
          lastVerifiedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });

    const verified = await mutateGoldAccountContact(db, {
      goldAccountId,
      operation: "verify",
      contactId,
      sourceNote: "Verified CMO still in role on LinkedIn",
      actorType: "agent",
      actorAgentId: "agent_grok",
    });

    expect(verified).toMatchObject({
      goldAccountId,
    });
    expect(accounts[0]?.lastVerifiedAt).toBeInstanceOf(Date);
    expect(contacts[0]?.lastVerifiedAt).toBeInstanceOf(Date);
  });
});
