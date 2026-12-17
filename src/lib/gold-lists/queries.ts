import { asc, desc, eq, inArray, or } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { ensureAllowlistedFounders } from "@/lib/founders";
import {
  computeAccountMomentumCue,
  computeSignalStrengthScore,
  deduplicateTimelineActivities,
  evaluateAccountFit,
  isAccountOnHold,
  isActivityReliablyAttributedToCompany,
  isRealOutreachActivity,
  selectLatestBuyingSignal,
  type GoldDimension,
} from "./rules";

export async function getActiveGoldCountsByOwner(
  db: AppDatabase,
): Promise<Record<string, number>> {
  const activeAccounts = await db
    .select({ ownerUserId: schema.goldAccounts.ownerUserId })
    .from(schema.goldAccounts)
    .where(eq(schema.goldAccounts.status, "active"));

  const counts: Record<string, number> = {};
  for (const row of activeAccounts) {
    counts[row.ownerUserId] = (counts[row.ownerUserId] ?? 0) + 1;
  }
  return counts;
}

export async function listGoldAccountsSummary(db: AppDatabase) {
  const founders = await ensureAllowlistedFounders(db);
  const [
    accounts,
    companies,
    contacts,
    signals,
    actions,
    activities,
    intelligenceRows,
    peopleRows,
    upcomingEvents,
  ] = await Promise.all([
    db
      .select()
      .from(schema.goldAccounts)
      .orderBy(desc(schema.goldAccounts.updatedAt)),
    db.select().from(schema.folkCompaniesLink),
    db.select().from(schema.goldAccountContacts),
    db
      .select()
      .from(schema.buyingSignals)
      .orderBy(desc(schema.buyingSignals.signalDate)),
    db.select().from(schema.followUpActions),
    db
      .select()
      .from(schema.outreachActivities)
      .orderBy(desc(schema.outreachActivities.occurredAt)),
    db
      .select({
        goldAccountId: schema.accountIntelligence.goldAccountId,
        dimension: schema.accountIntelligence.dimension,
      })
      .from(schema.accountIntelligence),
    db
      .select({
        id: schema.folkPeopleLink.id,
        fullName: schema.folkPeopleLink.fullName,
        folkCompanyLinkId: schema.folkPeopleLink.folkCompanyLinkId,
        email: schema.folkPeopleLink.email,
        contactSuppressed: schema.folkPeopleLink.contactSuppressed,
      })
      .from(schema.folkPeopleLink),
    db
      .select({ id: schema.breakfastEvents.id })
      .from(schema.breakfastEvents)
      .where(
        inArray(schema.breakfastEvents.status, [
          "planning",
          "inviting",
          "confirmed",
        ]),
      ),
  ]);

  const upcomingEventIds = upcomingEvents.map((e) => e.id);
  const upcomingInvites =
    upcomingEventIds.length > 0
      ? await db
          .select({
            folkPersonLinkId: schema.breakfastInvitations.folkPersonLinkId,
            responseStatus: schema.breakfastInvitations.responseStatus,
          })
          .from(schema.breakfastInvitations)
          .where(inArray(schema.breakfastInvitations.eventId, upcomingEventIds))
      : [];

  const founderMap = new Map(founders.map((f) => [f.id, f]));
  const companyMap = new Map(companies.map((c) => [c.id, c]));
  const personMap = new Map(peopleRows.map((p) => [p.id, p]));

  const ownerCounts: Record<string, number> = {};
  for (const f of founders) ownerCounts[f.id] = 0;

  const contactsByAcc = new Map<
    string,
    {
      mapped: number;
      gaps: number;
      former: number;
      mappedRows: Array<(typeof contacts)[number]>;
    }
  >();
  for (const c of contacts) {
    const entry = contactsByAcc.get(c.goldAccountId) ?? {
      mapped: 0,
      gaps: 0,
      former: 0,
      mappedRows: [],
    };
    if (c.coverageStatus === "gap") entry.gaps += 1;
    else if (c.coverageStatus === "former") entry.former += 1;
    else if (c.coverageStatus === "mapped") {
      entry.mapped += 1;
      entry.mappedRows.push(c);
    }
    contactsByAcc.set(c.goldAccountId, entry);
  }

  const upcomingInvitesByPerson = new Map<string, string[]>();
  for (const inv of upcomingInvites) {
    const arr = upcomingInvitesByPerson.get(inv.folkPersonLinkId) ?? [];
    arr.push(inv.responseStatus);
    upcomingInvitesByPerson.set(inv.folkPersonLinkId, arr);
  }

  const dimensionsByAcc = new Map<string, Set<GoldDimension>>();
  for (const row of intelligenceRows) {
    const set = dimensionsByAcc.get(row.goldAccountId) ?? new Set<GoldDimension>();
    set.add(row.dimension);
    dimensionsByAcc.set(row.goldAccountId, set);
  }

  const signalsByAcc = new Map<
    string,
    Array<typeof schema.buyingSignals.$inferSelect>
  >();
  for (const s of signals) {
    const arr = signalsByAcc.get(s.goldAccountId) ?? [];
    arr.push(s);
    signalsByAcc.set(s.goldAccountId, arr);
  }
  const latestSignalByAcc = new Map<
    string,
    typeof schema.buyingSignals.$inferSelect
  >();
  for (const [accId, accSignals] of signalsByAcc.entries()) {
    const picked = selectLatestBuyingSignal(accSignals);
    if (picked) {
      latestSignalByAcc.set(accId, picked);
    }
  }

  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);

  const openActionsByAcc = new Map<string, number>();
  const needsReviewByAcc = new Map<string, number>();
  const overdueByAcc = new Map<string, number>();
  for (const a of actions) {
    if (!a.goldAccountId) continue;
    if (a.status === "open" || a.status === "needs_review") {
      openActionsByAcc.set(
        a.goldAccountId,
        (openActionsByAcc.get(a.goldAccountId) ?? 0) + 1,
      );
      if (a.status === "needs_review") {
        needsReviewByAcc.set(
          a.goldAccountId,
          (needsReviewByAcc.get(a.goldAccountId) ?? 0) + 1,
        );
      }
      if (a.dueDate < startOfToday) {
        overdueByAcc.set(
          a.goldAccountId,
          (overdueByAcc.get(a.goldAccountId) ?? 0) + 1,
        );
      }
    }
  }

  const accountCompanyIdMap = new Map(
    accounts.map((a) => [a.id, a.folkCompanyLinkId]),
  );
  const accountIdsByCompanyId = new Map<string, string[]>();
  for (const a of accounts) {
    const arr = accountIdsByCompanyId.get(a.folkCompanyLinkId) ?? [];
    arr.push(a.id);
    accountIdsByCompanyId.set(a.folkCompanyLinkId, arr);
  }

  // Contact context only. Never feed this into company recency, scoring or warnings.
  const mappedAccounts = new Map<string, Set<string>>();
  for (const contact of contacts) {
    const id = contact.folkPersonLinkId;
    if (!id || contact.coverageStatus !== "mapped") continue;
    const company = personMap.get(id)?.folkCompanyLinkId;
    if (company && company !== accountCompanyIdMap.get(contact.goldAccountId)) continue;
    const ids = mappedAccounts.get(id) ?? new Set<string>();
    ids.add(contact.goldAccountId);
    mappedAccounts.set(id, ids);
  }
  const contactActivity = new Map<string, {
    personId: string;
    fullName: string;
    occurredAt: Date;
  }>();
  const now = new Date();
  const lastActivityByAcc = new Map<string, Date>();
  for (const act of activities) {
    if (!isRealOutreachActivity(act)) continue;
    if (
      !act.companyLinkIdAtTime &&
      (act.sourceSystem === "folk_gmail" || act.sourceSystem === "folk_logged")
    ) {
      const person = act.folkPersonLinkId && personMap.get(act.folkPersonLinkId);
      if (
        !person || act.visibilityRestricted || act.occurredAt > now ||
        (act.executionStatus && !["logged", "sent"].includes(act.executionStatus)) ||
        (act.channel === "meeting" && act.activitySubtype !== "meeting_held")
      ) continue;
      // Activities arrive newest first. A verified link to another employer
      // never qualifies, even when this person is also mapped here.
      for (const accountId of mappedAccounts.get(person.id) ?? []) {
        if (act.goldAccountId && act.goldAccountId !== accountId) continue;
        if (!contactActivity.has(accountId)) {
          contactActivity.set(accountId, {
            personId: person.id,
            fullName: person.fullName,
            occurredAt: act.occurredAt,
          });
        }
      }
      continue;
    }
    const candidateAccountIds = act.companyLinkIdAtTime
      ? accountIdsByCompanyId.get(act.companyLinkIdAtTime) ?? []
      : act.goldAccountId
        ? [act.goldAccountId]
        : [];
    for (const accId of candidateAccountIds) {
      const folkCompanyLinkId = accountCompanyIdMap.get(accId);
      if (!folkCompanyLinkId) continue;
      if (
        !isActivityReliablyAttributedToCompany(act, {
          folkCompanyLinkId,
          goldAccountId: accId,
        })
      ) {
        continue;
      }
      if (!lastActivityByAcc.has(accId)) {
        lastActivityByAcc.set(accId, act.occurredAt);
      }
    }
  }

  const enriched = accounts.map((acc) => {
    if (acc.status === "active") {
      ownerCounts[acc.ownerUserId] = (ownerCounts[acc.ownerUserId] ?? 0) + 1;
    }
    const company = companyMap.get(acc.folkCompanyLinkId);
    const owner = founderMap.get(acc.ownerUserId);
    const coverage = contactsByAcc.get(acc.id) ?? {
      mapped: 0,
      gaps: 0,
      former: 0,
      mappedRows: [],
    };
    const latestSignal = latestSignalByAcc.get(acc.id) ?? null;

    const bestMapped =
      coverage.mappedRows.find((c) => c.isPrimaryDecisionMaker) ??
      coverage.mappedRows.find((c) => c.roleCategory === "cmo") ??
      coverage.mappedRows[0] ??
      null;
    const primaryPerson =
      bestMapped?.folkPersonLinkId
        ? personMap.get(bestMapped.folkPersonLinkId) ?? null
        : null;

    const upcomingStatuses: string[] = [];
    for (const c of coverage.mappedRows) {
      if (!c.folkPersonLinkId) continue;
      for (const st of upcomingInvitesByPerson.get(c.folkPersonLinkId) ?? []) {
        upcomingStatuses.push(st);
      }
    }
    const upcomingBreakfastLabel =
      upcomingStatuses.includes("accepted")
        ? "Accepted"
        : upcomingStatuses.includes("maybe")
          ? "Maybe"
          : upcomingStatuses.includes("no_response")
            ? "Invited"
            : upcomingStatuses.includes("interested_next_time")
              ? "Interested next"
              : upcomingStatuses.includes("provisional")
                ? "Not invited yet"
                : null;

    return {
      ...acc,
      companyName: company?.name ?? "Unknown Company",
      companyDomain: company?.domain ?? null,
      folkCompanyId: company?.folkCompanyId ?? null,
      ownerName: owner?.name ?? "Unassigned",
      fit: evaluateAccountFit({
        marketingTeamSize: acc.marketingTeamSize,
        legacySetupNotes: acc.legacySetupNotes,
      }),
      mappedContactsCount: coverage.mapped,
      coverageGapsCount: coverage.gaps,
      formerContactsCount: coverage.former,
      primaryContact:
        bestMapped && primaryPerson
          ? {
              personLinkId: primaryPerson.id,
              fullName: primaryPerson.fullName,
              roleCategory: bestMapped.roleCategory,
              email: primaryPerson.email,
              contactSuppressed: primaryPerson.contactSuppressed,
            }
          : null,
      dimensionsCovered: Array.from(dimensionsByAcc.get(acc.id) ?? []),
      latestSignal: latestSignal
        ? {
            id: latestSignal.id,
            signalType: latestSignal.signalType,
            title: latestSignal.title,
            factType: latestSignal.factType,
            signalDate: latestSignal.signalDate,
          }
        : null,
      openActionsCount: openActionsByAcc.get(acc.id) ?? 0,
      needsReviewActionsCount: needsReviewByAcc.get(acc.id) ?? 0,
      overdueActionsCount: overdueByAcc.get(acc.id) ?? 0,
      upcomingBreakfastCount: upcomingStatuses.length,
      upcomingBreakfastLabel,
      lastActivityAt: lastActivityByAcc.get(acc.id) ?? null,
      unverifiedContactActivity: contactActivity.get(acc.id) ?? null,
    };
  });

  return {
    founders,
    ownerCounts,
    accounts: enriched,
  };
}

export async function getGoldAccountsNextActions(
  db: AppDatabase,
  params?: {
    ownerUserId?: string | null;
    ownerEmail?: string | null;
    includeOnHold?: boolean;
    onlyStale?: boolean;
    limit?: number;
    now?: Date;
  },
) {
  const now = params?.now ?? new Date();
  const limit = Math.max(1, Math.min(100, params?.limit ?? 20));
  const summary = await listGoldAccountsSummary(db);

  let matchingOwnerId: string | null = null;
  if (params?.ownerUserId && params.ownerUserId.trim()) {
    const wantedId = params.ownerUserId.trim();
    const matchedFounder = summary.founders.find((f) => f.id === wantedId);
    if (!matchedFounder) {
      return {
        generatedAt: now.toISOString(),
        totalActive: 0,
        totalOnHold: 0,
        returnedCount: 0,
        items: [],
      };
    }
    matchingOwnerId = matchedFounder.id;
  } else if (params?.ownerEmail && params.ownerEmail.trim()) {
    const wantedRaw = params.ownerEmail.trim();
    const wantedLower = wantedRaw.toLowerCase();
    const matchedFounder = summary.founders.find(
      (f) => f.email.toLowerCase() === wantedLower || f.id === wantedRaw,
    );
    if (!matchedFounder) {
      return {
        generatedAt: now.toISOString(),
        totalActive: 0,
        totalOnHold: 0,
        returnedCount: 0,
        items: [],
      };
    }
    matchingOwnerId = matchedFounder.id;
  }

  const scopedActive = summary.accounts.filter(
    (a) =>
      a.status === "active" &&
      (matchingOwnerId === null || a.ownerUserId === matchingOwnerId),
  );

  let totalOnHold = 0;

  const scored = scopedActive.map((acc) => {
    const onHold = isAccountOnHold(acc.holdUntil, now);
    if (onHold) totalOnHold += 1;

    const cue = computeAccountMomentumCue(
      {
        mappedContactsCount: acc.mappedContactsCount,
        formerContactsCount: acc.formerContactsCount,
        needsReviewActionsCount: acc.needsReviewActionsCount,
        overdueActionsCount: acc.overdueActionsCount,
        latestSignal: acc.latestSignal,
        lastActivityAt: acc.lastActivityAt,
        upcomingBreakfastLabel: acc.upcomingBreakfastLabel,
        dimensionsCoveredCount: acc.dimensionsCovered.length,
        holdUntil: acc.holdUntil,
        holdReason: acc.holdReason,
        lastVerifiedAt: acc.lastVerifiedAt,
      },
      now,
    );

    const daysSinceActivity = acc.lastActivityAt
      ? Math.max(
          0,
          Math.floor(
            (now.getTime() - acc.lastActivityAt.getTime()) /
              (24 * 60 * 60 * 1000),
          ),
        )
      : null;

    const daysSinceVerified = acc.lastVerifiedAt
      ? Math.max(
          0,
          Math.floor(
            (now.getTime() - acc.lastVerifiedAt.getTime()) /
              (24 * 60 * 60 * 1000),
          ),
        )
      : null;

    const needsVerification =
      daysSinceVerified === null || daysSinceVerified >= 30;
    const triggerStrengthScore = computeSignalStrengthScore(
      acc.latestSignal,
      now,
    );

    return {
      accountId: acc.id,
      companyName: acc.companyName,
      companyDomain: acc.companyDomain,
      ownerUserId: acc.ownerUserId,
      ownerName: acc.ownerName,
      cue,
      triggerStrengthScore,
      isOnHold: onHold,
      holdUntil: acc.holdUntil ? acc.holdUntil.toISOString() : null,
      holdReason: acc.holdReason ?? null,
      primaryContact: acc.primaryContact,
      mappedContactsCount: acc.mappedContactsCount,
      coverageGapsCount: acc.coverageGapsCount,
      formerContactsCount: acc.formerContactsCount,
      dimensionsCovered: acc.dimensionsCovered,
      latestSignal: acc.latestSignal
        ? {
            ...acc.latestSignal,
            signalDate: acc.latestSignal.signalDate
              ? acc.latestSignal.signalDate.toISOString()
              : null,
          }
        : null,
      openActionsCount: acc.openActionsCount,
      needsReviewActionsCount: acc.needsReviewActionsCount,
      overdueActionsCount: acc.overdueActionsCount,
      upcomingBreakfastLabel: acc.upcomingBreakfastLabel,
      daysSinceActivity,
      daysSinceVerified,
      needsVerification,
      lastActivityAt: acc.lastActivityAt ? acc.lastActivityAt.toISOString() : null,
      lastVerifiedAt: acc.lastVerifiedAt ? acc.lastVerifiedAt.toISOString() : null,
    };
  });

  const filtered = scored
    .filter((item) => {
      if (
        !params?.includeOnHold &&
        item.isOnHold &&
        item.needsReviewActionsCount === 0
      ) {
        return false;
      }
      if (params?.onlyStale && !item.needsVerification) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (b.cue.priorityScore !== a.cue.priorityScore) {
        return b.cue.priorityScore - a.cue.priorityScore;
      }
      if (b.triggerStrengthScore !== a.triggerStrengthScore) {
        return b.triggerStrengthScore - a.triggerStrengthScore;
      }
      const aSignalMs = a.latestSignal?.signalDate
        ? new Date(a.latestSignal.signalDate).getTime()
        : 0;
      const bSignalMs = b.latestSignal?.signalDate
        ? new Date(b.latestSignal.signalDate).getTime()
        : 0;
      if (bSignalMs !== aSignalMs) {
        return bSignalMs - aSignalMs;
      }
      return a.companyName.localeCompare(b.companyName);
    })
    .slice(0, limit);

  return {
    generatedAt: now.toISOString(),
    totalActive: scopedActive.length,
    totalOnHold,
    returnedCount: filtered.length,
    items: filtered,
  };
}

export async function loadGoldAccountWorkspace(
  db: AppDatabase,
  goldAccountId: string,
) {
  const founders = await ensureAllowlistedFounders(db);
  const ownerCounts = await getActiveGoldCountsByOwner(db);

  const [account] = await db
    .select()
    .from(schema.goldAccounts)
    .where(eq(schema.goldAccounts.id, goldAccountId))
    .limit(1);

  if (!account) {
    throw new Error(`Gold account ${goldAccountId} not found`);
  }

  const [
    [company],
    contacts,
    intelligence,
    signals,
    rawActivities,
    actions,
    upcomingBreakfasts,
  ] = await Promise.all([
    db
      .select()
      .from(schema.folkCompaniesLink)
      .where(eq(schema.folkCompaniesLink.id, account.folkCompanyLinkId))
      .limit(1),
    db
      .select()
      .from(schema.goldAccountContacts)
      .where(eq(schema.goldAccountContacts.goldAccountId, goldAccountId))
      .orderBy(desc(schema.goldAccountContacts.isPrimaryDecisionMaker)),
    db
      .select()
      .from(schema.accountIntelligence)
      .where(eq(schema.accountIntelligence.goldAccountId, goldAccountId))
      .orderBy(desc(schema.accountIntelligence.createdAt)),
    db
      .select()
      .from(schema.buyingSignals)
      .where(eq(schema.buyingSignals.goldAccountId, goldAccountId))
      .orderBy(desc(schema.buyingSignals.signalDate)),
    db
      .select()
      .from(schema.outreachActivities)
      .where(
        or(
          eq(
            schema.outreachActivities.companyLinkIdAtTime,
            account.folkCompanyLinkId,
          ),
          eq(schema.outreachActivities.goldAccountId, goldAccountId),
        ),
      )
      .orderBy(desc(schema.outreachActivities.occurredAt)),
    db
      .select()
      .from(schema.followUpActions)
      .where(eq(schema.followUpActions.goldAccountId, goldAccountId))
      .orderBy(asc(schema.followUpActions.dueDate)),
    db
      .select({
        id: schema.breakfastEvents.id,
        title: schema.breakfastEvents.title,
        locale: schema.breakfastEvents.locale,
        eventDate: schema.breakfastEvents.eventDate,
        status: schema.breakfastEvents.status,
      })
      .from(schema.breakfastEvents)
      .where(
        inArray(schema.breakfastEvents.status, [
          "planning",
          "inviting",
          "confirmed",
        ]),
      )
      .orderBy(asc(schema.breakfastEvents.eventDate)),
  ]);

  const attributedActivities = rawActivities.filter((act) =>
    isActivityReliablyAttributedToCompany(act, {
      folkCompanyLinkId: account.folkCompanyLinkId,
      goldAccountId: account.id,
    }),
  );

  const personIds = Array.from(
    new Set(
      [
        ...contacts.map((c) => c.folkPersonLinkId),
        ...attributedActivities.map((a) => a.folkPersonLinkId),
        ...actions.map((a) => a.folkPersonLinkId),
      ].filter(Boolean) as string[],
    ),
  );

  const [people, breakfastInvites] = await Promise.all([
    personIds.length > 0
      ? db
          .select()
          .from(schema.folkPeopleLink)
          .where(inArray(schema.folkPeopleLink.id, personIds))
      : Promise.resolve([]),
    personIds.length > 0
      ? db
          .select()
          .from(schema.breakfastInvitations)
          .where(inArray(schema.breakfastInvitations.folkPersonLinkId, personIds))
      : Promise.resolve([]),
  ]);

  const eventIds = Array.from(
    new Set(breakfastInvites.map((bi) => bi.eventId)),
  );
  const events =
    eventIds.length > 0
      ? await db
          .select()
          .from(schema.breakfastEvents)
          .where(inArray(schema.breakfastEvents.id, eventIds))
      : [];

  const personMap = new Map(people.map((p) => [p.id, p]));
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const founderMap = new Map(founders.map((f) => [f.id, f]));

  const dedupedActivities = deduplicateTimelineActivities(attributedActivities);

  return {
    account: {
      ...account,
      fit: evaluateAccountFit({
        marketingTeamSize: account.marketingTeamSize,
        legacySetupNotes: account.legacySetupNotes,
      }),
    },
    company: company ?? null,
    founders,
    ownerCounts,
    contacts: contacts.map((c) => ({
      ...c,
      person: c.folkPersonLinkId ? personMap.get(c.folkPersonLinkId) ?? null : null,
    })),
    intelligence,
    signals,
    activities: dedupedActivities.map((act) => ({
      ...act,
      personName: act.folkPersonLinkId
        ? personMap.get(act.folkPersonLinkId)?.fullName ?? null
        : null,
      ownerName: act.ownerUserId
        ? founderMap.get(act.ownerUserId)?.name ?? null
        : null,
    })),
    actions: actions.map((a) => ({
      ...a,
      personName: a.folkPersonLinkId
        ? personMap.get(a.folkPersonLinkId)?.fullName ?? null
        : null,
      ownerName: founderMap.get(a.ownerUserId)?.name ?? "Unknown",
    })),
    relatedBreakfasts: breakfastInvites.map((bi) => {
      const ev = eventMap.get(bi.eventId);
      const p = personMap.get(bi.folkPersonLinkId);
      return {
        invitationId: bi.id,
        eventId: bi.eventId,
        folkPersonLinkId: bi.folkPersonLinkId,
        eventTitle: ev?.title ?? "Breakfast",
        locale: ev?.locale ?? "",
        eventDate: ev?.eventDate ?? null,
        personName: p?.fullName ?? "Unknown",
        responseStatus: bi.responseStatus,
        attendanceOutcome: bi.attendanceOutcome,
      };
    }),
    upcomingBreakfasts,
  };
}
