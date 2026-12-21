import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { type AppDatabase, schema as s } from "@/db";
import {
  ProposalGovernanceService,
  createDrizzleProposalStore,
} from "@/lib/governance/proposals";
import {
  diffPersonLinkVsFolk,
  diffCompanyLinkVsFolk,
} from "@/lib/folk/reconcile";
import {
  folkPersonSchema,
  folkCompanySchema,
  type FolkClientInterface,
} from "@/lib/folk/types";
import { sharedThemes } from "@/lib/prospects/research";
import {
  pendingReplies,
  pendingMessage,
  dismissedAction,
} from "@/lib/breakfasts/replies";
import { syncAllActiveGoldAccountInteractions } from "@/lib/gold-lists/sync-interactions";
import { syncTrackerContactsInteractions } from "@/lib/relationships/sync-person-interactions";

// Use only in an empty disposable test database. No external Folk calls.
export async function exerciseReliability(
  db: AppDatabase,
  gold = 74,
  warm = 79,
) {
  if (process.env.DATABASE_URL)
    throw Error("Disable the global audit connection in this fixture");
  const [owner, other] = await db
    .insert(s.users)
    .values([{ email: "test@example.org" }, { email: "other@example.org" }])
    .returning();
  const many = (n: number) => Array.from({ length: n }, (_, i) => i);
  const companies = await db
    .insert(s.folkCompaniesLink)
    .values(
      many(gold).map((i) => ({ name: "Test " + i, folkCompanyId: "com_" + i })),
    )
    .returning();
  const accounts = await db
    .insert(s.goldAccounts)
    .values(
      companies.map((c) => ({
        ownerUserId: owner.id,
        folkCompanyLinkId: c.id,
      })),
    )
    .returning();
  const people = await db
    .insert(s.folkPeopleLink)
    .values(
      many(gold + warm).map((i) => ({
        fullName: "Guest " + i,
        folkPersonId: "per_" + i,
        jobTitle: "Old",
        folkCompanyLinkId: companies[i]?.id,
      })),
    )
    .returning();
  await db
    .insert(s.goldAccountContacts)
    .values(
      accounts.map((a, i) => ({
        goldAccountId: a.id,
        folkPersonLinkId: people[i].id,
        coverageStatus: "mapped" as const,
        roleCategory: "cmo" as const,
      })),
    );
  await db
    .insert(s.warmListItems)
    .values(
      people
        .slice(gold)
        .map((p) => ({
          ownerUserId: owner.id,
          folkPersonLinkId: p.id,
          fullName: p.fullName,
        })),
    );
  const p = people[0],
    c = companies[0];
  let person = folkPersonSchema.parse({
    id: p.folkPersonId,
    jobTitle: "Old",
    fullName: p.fullName,
  });
  let company = folkCompanySchema.parse({ id: c.folkCompanyId, name: c.name });
  const reads = new Set<string>();
  let writes = 0;
  const folkClient = {
    getPerson: async () => person,
    updatePerson: async () => {
      writes++;
      person = { ...person, jobTitle: "New" };
      return person;
    },
    getCompany: async () => company,
    updateCompany: async () => {
      company = { ...company, name: "Updated" };
      return company;
    },
    listUsers: async () => ({ items: [] }),
    listInteractions: async ({
      entityId,
      timeframe,
    }: {
      entityId: string;
      timeframe: string;
    }) => {
      if (timeframe === "past") {
        assert(!reads.has(entityId), "repeated completed contact");
        reads.add(entityId);
      }
      return { items: [], pagination: {} };
    },
  } as unknown as FolkClientInterface;
  const store = createDrizzleProposalStore(db);
  const service = new ProposalGovernanceService(store);
  const human = { actorType: "human" as const, approverUserId: owner.id };
  const prop = await service.createProposal({
    targetSystem: "folk",
    entityType: "person",
    entityId: p.id,
    folkRecordId: person.id,
    summary: "Title",
    proposedChangesJson: { jobTitle: "New" },
    baseSnapshotJson: { jobTitle: "Old" },
  });
  await service.approveProposal({ ...human, proposalId: prop.id });
  const apply = () =>
    service.applyApprovedProposal({ proposalId: prop.id, folkClient });
  assert.equal((await apply()).outcome, "applied");
  assert.equal((await apply()).outcome, "already_applied");
  assert.equal(writes, 1);
  const [link] = await db
    .select()
    .from(s.folkPeopleLink)
    .where(eq(s.folkPeopleLink.id, p.id));
  assert.equal(link.jobTitle, "New");
  assert.equal(link.folkCompanyLinkId, c.id);
  assert(link.lastSyncedAt);
  assert.equal(diffPersonLinkVsFolk(link, person).changedFields.length, 0);
  const org = await service.createProposal({
    targetSystem: "folk",
    entityType: "company",
    entityId: c.id,
    folkRecordId: company.id,
    summary: "Company",
    proposedChangesJson: { name: "Updated" },
    baseSnapshotJson: { name: "Prior" },
  });
  await service.approveProposal({ ...human, proposalId: org.id });
  assert.equal(
    (await service.applyApprovedProposal({ proposalId: org.id, folkClient }))
      .outcome,
    "conflict",
  );
  await service.resolveConflictAndApply({
    ...human,
    proposalId: org.id,
    folkClient,
    resolvedChangesJson: { name: "Updated" },
    refreshedBaseSnapshotJson: { name: c.name },
  });
  const [orgLink] = await db
    .select()
    .from(s.folkCompaniesLink)
    .where(eq(s.folkCompaniesLink.id, c.id));
  assert(orgLink.lastSyncedAt);
  assert.equal(orgLink.name, "Updated");
  assert.equal(diffCompanyLinkVsFolk(orgLink, company).changedFields.length, 0);
  const now = new Date();
  const [event] = await db
    .insert(s.breakfastEvents)
    .values({
      title: "QA Breakfast",
      locale: "London",
      eventDate: new Date(+now + 86400000),
      status: "inviting",
    })
    .returning();
  for (const [i, channel] of (["email", "linkedin"] as const).entries()) {
    const folkPersonLinkId = people[gold + i].id;
    const [inv] = await db
      .insert(s.breakfastInvitations)
      .values({
        eventId: event.id,
        folkPersonLinkId,
        responseStatus: "no_response",
        inviteChannel: channel,
        invitedAt: new Date(+now - 60000),
      })
      .returning();
    const [msg] = await db
      .insert(s.outreachActivities)
      .values({
        folkPersonLinkId,
        channel,
        sourceSystem: "tracker_manual",
        direction: "inbound",
        activitySubtype: "genuine",
        executionStatus: "logged",
        subject: channel === "email" ? "London CMO Breakfast" : null,
        bodyPreview: "Count me in",
        occurredAt: now,
      })
      .returning();
    const reply = (await pendingReplies(db, [inv], [event], now)).get(inv.id);
    assert(reply && reply.basis.includes("Unmatched"));
    assert.equal(reply.suggestion, null);
    const blocked = () =>
      pendingMessage(db, { breakfastEventId: event.id, folkPersonLinkId }, now);
    assert(await blocked());
    await db
      .insert(s.auditEvents)
      .values({
        actorType: "human",
        action: dismissedAction,
        entityType: "breakfast_reply",
        entityId: inv.id + ":" + msg.id,
        outcome: "succeeded",
      });
    assert.equal(await blocked(), false);
  }
  const params = {
    actorType: "system" as const,
    staleAfterMinutes: 120,
    excludeGoldActiveContacts: true,
  };
  const stopped = await syncAllActiveGoldAccountInteractions(db, folkClient, {
    ...params,
    timeBudgetMs: 0,
  });
  assert.equal(stopped.status, "incomplete");
  assert.equal(stopped.remainingCount, gold);
  for (const step of [0, 1, 2]) {
    const g = await syncAllActiveGoldAccountInteractions(db, folkClient, {
      ...params,
      batchSize: Math.ceil(gold / 3),
    });
    const w = await syncTrackerContactsInteractions(db, folkClient, {
      ...params,
      batchSize: Math.ceil(warm / 3),
    });
    assert.equal(
      g.remainingCount,
      Math.max(0, gold - (step + 1) * Math.ceil(gold / 3)),
    );
    assert.equal(
      w.remainingCount,
      Math.max(0, warm - (step + 1) * Math.ceil(warm / 3)),
    );
  }
  assert.equal(reads.size, gold + warm);
  const [agent] = await db
    .insert(s.agentIdentities)
    .values({
      name: "QA",
      tokenPrefix: "tmp",
      tokenHash: "tmp",
      scopes: ["read:context"],
    })
    .returning();
  for (const [i, key] of [
    "company:" + c.id,
    "person:" + people[gold].id,
  ].entries()) {
    const [finding] = await db
      .insert(s.prospectFindings)
      .values({
        prospectId: key,
        sourceKey: "qa" + i,
        sourceUrl: "https://example.org/" + i,
        author: "Test",
        kind: "article",
        assessments: {},
        firstAgentId: agent.id,
        publishedAt: new Date(+now - 10000),
        relevantUntil: new Date(+now - 1000),
      })
      .returning();
    await db
      .insert(s.weeklyCommitments)
      .values({
        week: "2026-12-21",
        ownerId: other.id,
        updatedBy: owner.id,
        subject: "Test",
        action: "Check",
        outcome: "Meet",
        source: "research",
        sourceId: finding.id,
        status: "moved",
        researchOutcome: "meeting",
        evidence: "Met",
      });
  }
  await db.update(s.warmListItems).set({ status: "converted" });
  for (const patch of [
    { holdUntil: new Date(+now + 86400000) },
    { status: "archived" as const, holdUntil: null },
  ]) {
    await db
      .update(s.goldAccounts)
      .set(patch)
      .where(eq(s.goldAccounts.id, accounts[0].id));
    const report = await sharedThemes(db, other.id, now, other.id);
    assert.equal(report.impact.meetings, 2);
    assert.equal(report.impact.planned, 2);
    assert.equal(report.impact.findings, 2);
    assert.equal(report.companyReviews.length + report.reviews.length, 0);
    assert.equal(
      (await sharedThemes(db, owner.id, now, owner.id)).impact.meetings,
      0,
    );
    assert.equal((await sharedThemes(db, "all", now)).impact.meetings, 2);
  }
  return {
    mirrors: 2,
    heldAndDismissed: 2,
    remaining: 0,
    contactsReadOnce: reads.size,
    retainedMeetings: 2,
  };
}
