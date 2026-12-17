import { asc, desc, eq, inArray, or } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { ensureAllowlistedFounders } from "@/lib/founders";
import {
  classifyOutreachActivityMeaning,
  summarizeMeaningfulInteractions,
} from "@/lib/relationships/meaningful-activity";

export interface CompanyColleagueSummary {
  personLinkId: string;
  folkPersonId: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  linkedinUrl: string | null;
  folkProfileUrl: string;
  contactSuppressed: boolean;
  goldRoleCategory: string | null;
  isPrimaryDecisionMaker: boolean;
  goldCoverageStatus: string | null;
  warmListEntry: {
    id: string;
    status: string;
    temperature: string;
    relationshipType: string;
    ownerName: string;
    nextAction: string | null;
    nextFollowUpDate: string | null;
  } | null;
  strongestConnectionName: string | null;
  foundersWhoInteracted: string[];
  lastMeaningfulAt: string | null;
  lastMeaningfulSummary: string | null;
  breakfastSummary: {
    invitedCount: number;
    acceptedCount: number;
    attendedCount: number;
    latestEventTitle: string | null;
  } | null;
}

export interface CompanyWarmIntroRoute {
  warmItemId: string;
  personLinkId: string;
  fullName: string;
  jobTitle: string | null;
  ownerName: string;
  relationshipType: string;
  temperature: string;
  status: string;
  explanation: string;
  contactHref: string;
  warmListHref: string;
}

export interface CompanyActivitySummary {
  id: string;
  folkPersonLinkId: string | null;
  personName: string | null;
  founderUserId: string | null;
  founderName: string | null;
  channel: string;
  direction: string;
  activitySubtype: string | null;
  visibilityRestricted: boolean;
  subject: string | null;
  bodyPreview: string | null;
  sourceSystem: string;
  occurredAt: string;
}

export interface CompanyOpenActionSummary {
  id: string;
  title: string;
  status: string;
  dueDate: string;
  ownerName: string | null;
  personLinkId: string | null;
  personName: string | null;
  isOverdue: boolean;
}

export interface CompanyBreakfastSummary {
  invitationId: string;
  eventId: string;
  eventTitle: string;
  eventDate: string;
  personLinkId: string;
  personName: string;
  responseStatus: string;
  attendanceOutcome: string;
}

export interface CompanyRelationshipContext {
  company: {
    id: string;
    folkCompanyId: string;
    name: string;
    domain: string | null;
    goldAccountId: string | null;
    goldAccountStatus: string | null;
    goldOwnerUserId: string | null;
    goldOwnerName: string | null;
  };
  currentContacts: CompanyColleagueSummary[];
  formerContacts: CompanyColleagueSummary[];
  warmIntroRoutes: CompanyWarmIntroRoute[];
  recentCompanyActivities: CompanyActivitySummary[];
  openActions: CompanyOpenActionSummary[];
  breakfastHistory: CompanyBreakfastSummary[];
}

function buildFolkPersonUrl(folkPersonId: string): string {
  return `https://app.folk.app/apps/contacts/people/${encodeURIComponent(folkPersonId)}`;
}

/**
 * Loads a unified, company-scoped relationship context for any confirmed
 * `folk_companies_link` record (works for both Gold accounts and non-Gold companies).
 * Preserves job-move isolation via `companyLinkIdAtTime` and separates former
 * Gold contacts from current colleagues.
 */
export async function loadCompanyRelationshipContext(
  db: AppDatabase,
  folkCompanyLinkId: string,
  opts?: {
    excludePersonLinkId?: string | null;
    now?: Date;
  },
): Promise<CompanyRelationshipContext | null> {
  const now = opts?.now ?? new Date();
  const [company] = await db
    .select()
    .from(schema.folkCompaniesLink)
    .where(eq(schema.folkCompaniesLink.id, folkCompanyLinkId))
    .limit(1);

  if (!company) return null;

  const [founders, goldAccountRows, companyPeopleRows] = await Promise.all([
    ensureAllowlistedFounders(db),
    db
      .select()
      .from(schema.goldAccounts)
      .where(eq(schema.goldAccounts.folkCompanyLinkId, company.id))
      .limit(1),
    db
      .select()
      .from(schema.folkPeopleLink)
      .where(eq(schema.folkPeopleLink.folkCompanyLinkId, company.id))
      .orderBy(asc(schema.folkPeopleLink.fullName)),
  ]);

  const founderNameById = new Map(founders.map((f) => [f.id, f.name ?? f.email]));
  const goldAccount = goldAccountRows[0] ?? null;

  // Also check mapped Gold contacts who might have since left (marked former or moved companies)
  const goldContacts = goldAccount
    ? await db
        .select()
        .from(schema.goldAccountContacts)
        .where(eq(schema.goldAccountContacts.goldAccountId, goldAccount.id))
    : [];

  const goldContactByPersonId = new Map<
    string,
    (typeof goldContacts)[number]
  >();
  for (const gc of goldContacts) {
    if (gc.folkPersonLinkId && !goldContactByPersonId.has(gc.folkPersonLinkId)) {
      goldContactByPersonId.set(gc.folkPersonLinkId, gc);
    }
  }

  const companyPersonMap = new Map(companyPeopleRows.map((p) => [p.id, p]));
  const missingFormerPersonIds = goldContacts
    .filter(
      (gc) =>
        gc.folkPersonLinkId &&
        !companyPersonMap.has(gc.folkPersonLinkId),
    )
    .map((gc) => gc.folkPersonLinkId!) as string[];

  const extraFormerPeople =
    missingFormerPersonIds.length > 0
      ? await db
          .select()
          .from(schema.folkPeopleLink)
          .where(inArray(schema.folkPeopleLink.id, missingFormerPersonIds))
      : [];

  const allPeople = [...companyPeopleRows, ...extraFormerPeople];
  const allPersonMap = new Map(allPeople.map((p) => [p.id, p]));

  const currentPersonIds: string[] = [];
  const formerPersonIds = new Set<string>();

  for (const p of companyPeopleRows) {
    const gc = goldContactByPersonId.get(p.id);
    if (gc?.coverageStatus === "former") {
      formerPersonIds.add(p.id);
    } else {
      currentPersonIds.push(p.id);
    }
  }
  for (const p of extraFormerPeople) {
    formerPersonIds.add(p.id);
  }

  const allPersonIds = allPeople.map((p) => p.id);

  // Scoped company activities: match companyLinkIdAtTime directly OR legacy null rows belonging
  // to this Gold account / current colleagues. Never pull activities stamped for another company.
  const activityConditions = [
    eq(schema.outreachActivities.companyLinkIdAtTime, company.id),
  ];
  if (goldAccount) {
    activityConditions.push(eq(schema.outreachActivities.goldAccountId, goldAccount.id));
  }
  if (currentPersonIds.length > 0) {
    activityConditions.push(
      inArray(schema.outreachActivities.folkPersonLinkId, currentPersonIds),
    );
  }

  const [
    rawCompanyActivities,
    warmRows,
    invitationRows,
    followUpRows,
  ] = await Promise.all([
    db
      .select()
      .from(schema.outreachActivities)
      .where(or(...activityConditions))
      .orderBy(desc(schema.outreachActivities.occurredAt))
      .limit(120),
    allPersonIds.length > 0
      ? db
          .select()
          .from(schema.warmListItems)
          .where(inArray(schema.warmListItems.folkPersonLinkId, allPersonIds))
      : Promise.resolve([]),
    allPersonIds.length > 0
      ? db
          .select()
          .from(schema.breakfastInvitations)
          .where(
            inArray(schema.breakfastInvitations.folkPersonLinkId, allPersonIds),
          )
      : Promise.resolve([]),
    goldAccount || allPersonIds.length > 0
      ? db
          .select()
          .from(schema.followUpActions)
          .where(
            goldAccount && allPersonIds.length > 0
              ? or(
                  eq(schema.followUpActions.goldAccountId, goldAccount.id),
                  inArray(schema.followUpActions.folkPersonLinkId, allPersonIds),
                )
              : goldAccount
                ? eq(schema.followUpActions.goldAccountId, goldAccount.id)
                : inArray(schema.followUpActions.folkPersonLinkId, allPersonIds),
          )
          .orderBy(asc(schema.followUpActions.dueDate))
      : Promise.resolve([]),
  ]);

  const eventIds = Array.from(new Set(invitationRows.map((i) => i.eventId)));
  const invitationIds = invitationRows.map((i) => i.id);
  const [eventRows, invHistoryRows] = await Promise.all([
    eventIds.length > 0
      ? db
          .select()
          .from(schema.breakfastEvents)
          .where(inArray(schema.breakfastEvents.id, eventIds))
      : Promise.resolve([]),
    invitationIds.length > 0
      ? db
          .select()
          .from(schema.breakfastInvitationHistory)
          .where(
            inArray(
              schema.breakfastInvitationHistory.invitationId,
              invitationIds,
            ),
          )
      : Promise.resolve([]),
  ]);

  const eventById = new Map(eventRows.map((e) => [e.id, e]));
  const historyByInvId = new Map<
    string,
    Array<{
      previousResponseStatus: string | null;
      newResponseStatus: string | null;
      createdAt: Date;
    }>
  >();
  for (const h of invHistoryRows) {
    const arr = historyByInvId.get(h.invitationId) ?? [];
    arr.push({
      previousResponseStatus: h.previousResponseStatus,
      newResponseStatus: h.newResponseStatus,
      createdAt: h.createdAt,
    });
    historyByInvId.set(h.invitationId, arr);
  }

  // Isolate company activities strictly against job moves (`companyLinkIdAtTime`).
  const seenActivityKeys = new Set<string>();
  const scopedActivities: Array<(typeof rawCompanyActivities)[number]> = [];
  for (const act of rawCompanyActivities) {
    if (
      act.companyLinkIdAtTime &&
      act.companyLinkIdAtTime !== company.id
    ) {
      continue;
    }
    if (
      !act.companyLinkIdAtTime &&
      act.folkPersonLinkId &&
      formerPersonIds.has(act.folkPersonLinkId) &&
      (!goldAccount || act.goldAccountId !== goldAccount.id)
    ) {
      continue;
    }
    const dedupeKey = act.folkInteractionId
      ? `folk:${act.folkInteractionId}`
      : `id:${act.id}`;
    if (seenActivityKeys.has(dedupeKey)) continue;
    seenActivityKeys.add(dedupeKey);
    scopedActivities.push(act);
  }

  const warmByPersonId = new Map<string, (typeof warmRows)[number]>();
  for (const w of warmRows) {
    if (!w.folkPersonLinkId) continue;
    const prev = warmByPersonId.get(w.folkPersonLinkId);
    if (!prev || (prev.status !== "active" && w.status === "active")) {
      warmByPersonId.set(w.folkPersonLinkId, w);
    }
  }

  const invsByPersonId = new Map<string, Array<(typeof invitationRows)[number]>>();
  for (const inv of invitationRows) {
    const arr = invsByPersonId.get(inv.folkPersonLinkId) ?? [];
    arr.push(inv);
    invsByPersonId.set(inv.folkPersonLinkId, arr);
  }

  const actsByPersonId = new Map<string, Array<(typeof scopedActivities)[number]>>();
  for (const act of scopedActivities) {
    if (!act.folkPersonLinkId) continue;
    const arr = actsByPersonId.get(act.folkPersonLinkId) ?? [];
    arr.push(act);
    actsByPersonId.set(act.folkPersonLinkId, arr);
  }

  const buildColleague = (
    person: (typeof allPeople)[number],
  ): CompanyColleagueSummary => {
    const gc = goldContactByPersonId.get(person.id) ?? null;
    const warm = warmByPersonId.get(person.id) ?? null;
    const pInvs = invsByPersonId.get(person.id) ?? [];
    const pActs = actsByPersonId.get(person.id) ?? [];

    const summary = summarizeMeaningfulInteractions({
      now,
      activities: pActs.map((a) => ({
        ...a,
        ownerName: a.ownerUserId ? founderNameById.get(a.ownerUserId) ?? null : null,
      })),
      invitations: pInvs
        .map((inv) => {
          const ev = eventById.get(inv.eventId);
          if (!ev) return null;
          return {
            ...inv,
            eventTitle: ev.title,
            eventDate: ev.eventDate,
            history: historyByInvId.get(inv.id) ?? [],
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null),
    });

    const foundersSet = new Set<string>();
    for (const f of summary.foundersInvolved) {
      foundersSet.add(f.name || (founderNameById.get(f.userId) ?? "Founder"));
    }

    let breakfastSummary: CompanyColleagueSummary["breakfastSummary"] = null;
    if (pInvs.length > 0) {
      const sorted = pInvs
        .map((inv) => ({ inv, ev: eventById.get(inv.eventId) ?? null }))
        .filter((x) => x.ev !== null)
        .sort((a, b) => b.ev!.eventDate.getTime() - a.ev!.eventDate.getTime());
      breakfastSummary = {
        invitedCount: pInvs.filter((i) => i.responseStatus !== "provisional").length,
        acceptedCount: pInvs.filter((i) => i.responseStatus === "accepted").length,
        attendedCount: pInvs.filter((i) => i.attendanceOutcome === "attended").length,
        latestEventTitle: sorted[0]?.ev?.title ?? null,
      };
    }

    return {
      personLinkId: person.id,
      folkPersonId: person.folkPersonId,
      fullName: person.fullName,
      email: person.email ?? null,
      jobTitle: person.jobTitle ?? null,
      linkedinUrl: person.linkedinUrl ?? null,
      folkProfileUrl: buildFolkPersonUrl(person.folkPersonId),
      contactSuppressed: person.contactSuppressed,
      goldRoleCategory: gc?.roleCategory ?? null,
      isPrimaryDecisionMaker: gc?.isPrimaryDecisionMaker ?? false,
      goldCoverageStatus: gc?.coverageStatus ?? null,
      warmListEntry: warm
        ? {
            id: warm.id,
            status: warm.status,
            temperature: warm.temperature,
            relationshipType: warm.relationshipType,
            ownerName: warm.sharedWithBothFounders
              ? "Tim & Ben"
              : warm.ownerUserId
                ? founderNameById.get(warm.ownerUserId) ?? "Unassigned"
                : "Unassigned",
            nextAction: warm.nextAction ?? null,
            nextFollowUpDate: warm.nextFollowUpDate
              ? warm.nextFollowUpDate.toISOString()
              : null,
          }
        : null,
      strongestConnectionName: person.strongestConnectionUserId
        ? founderNameById.get(person.strongestConnectionUserId) ?? null
        : null,
      foundersWhoInteracted: Array.from(foundersSet),
      lastMeaningfulAt: summary.lastMeaningfulInteraction?.occurredAt ?? null,
      lastMeaningfulSummary: summary.lastMeaningfulInteraction?.summary ?? null,
      breakfastSummary,
    };
  };

  const currentContacts: CompanyColleagueSummary[] = [];
  const formerContacts: CompanyColleagueSummary[] = [];
  for (const person of allPeople) {
    const built = buildColleague(person);
    if (formerPersonIds.has(person.id)) {
      formerContacts.push(built);
    } else {
      currentContacts.push(built);
    }
  }

  // Confirmed potential warm intro routes: ONLY active/waiting Warm List records
  // on current colleagues (excluding the currently viewed person if requested).
  const warmIntroRoutes: CompanyWarmIntroRoute[] = [];
  for (const col of currentContacts) {
    if (opts?.excludePersonLinkId && col.personLinkId === opts.excludePersonLinkId) {
      continue;
    }
    const warm = col.warmListEntry;
    if (!warm || (warm.status !== "active" && warm.status !== "waiting")) {
      continue;
    }
    const ownerLabel =
      warm.ownerName && warm.ownerName !== "Unassigned"
        ? warm.ownerName
        : "Committed Citizens";
    warmIntroRoutes.push({
      warmItemId: warm.id,
      personLinkId: col.personLinkId,
      fullName: col.fullName,
      jobTitle: col.jobTitle,
      ownerName: ownerLabel,
      relationshipType: warm.relationshipType,
      temperature: warm.temperature,
      status: warm.status,
      explanation: `${ownerLabel} has a confirmed ${warm.temperature} ${warm.relationshipType} relationship on the Warm List with ${col.fullName}${col.jobTitle ? ` (${col.jobTitle})` : ""} at ${company.name}.`,
      contactHref: `/contacts/${col.personLinkId}`,
      warmListHref: `/warm-list`,
    });
  }

  const recentCompanyActivities: CompanyActivitySummary[] = [];
  for (const act of scopedActivities) {
    const meaning = classifyOutreachActivityMeaning(act, now);
    if (meaning === "admin_update" || meaning === "draft_unsent") {
      continue;
    }
    const person = act.folkPersonLinkId
      ? allPersonMap.get(act.folkPersonLinkId) ?? null
      : null;
    recentCompanyActivities.push({
      id: act.id,
      folkPersonLinkId: act.folkPersonLinkId ?? null,
      personName: person?.fullName ?? null,
      founderUserId: act.ownerUserId ?? null,
      founderName: act.ownerUserId
        ? founderNameById.get(act.ownerUserId) ?? null
        : null,
      channel: act.channel,
      direction: act.direction,
      activitySubtype: act.activitySubtype ?? null,
      visibilityRestricted: act.visibilityRestricted,
      subject: act.subject ?? null,
      bodyPreview: act.visibilityRestricted
        ? "[Visibility restricted by Folk privacy settings]"
        : act.bodyPreview ?? null,
      sourceSystem: act.sourceSystem,
      occurredAt: act.occurredAt.toISOString(),
    });
    if (recentCompanyActivities.length >= 25) break;
  }

  const startOfTodayUtc = new Date(now);
  startOfTodayUtc.setUTCHours(0, 0, 0, 0);

  const openActions: CompanyOpenActionSummary[] = followUpRows
    .filter((f) => f.status === "open" || f.status === "needs_review")
    .filter((f) => !f.folkPersonLinkId || !formerPersonIds.has(f.folkPersonLinkId))
    .map((f) => ({
      id: f.id,
      title: f.title,
      status: f.status,
      dueDate: f.dueDate.toISOString(),
      ownerName: founderNameById.get(f.ownerUserId) ?? null,
      personLinkId: f.folkPersonLinkId ?? null,
      personName: f.folkPersonLinkId
        ? allPersonMap.get(f.folkPersonLinkId)?.fullName ?? null
        : null,
      isOverdue: f.dueDate < startOfTodayUtc,
    }));

  const breakfastHistory: CompanyBreakfastSummary[] = invitationRows
    .map((inv): CompanyBreakfastSummary | null => {
      const ev = eventById.get(inv.eventId);
      const person = allPersonMap.get(inv.folkPersonLinkId);
      if (!ev || !person) return null;
      return {
        invitationId: inv.id,
        eventId: ev.id,
        eventTitle: ev.title,
        eventDate: ev.eventDate.toISOString(),
        personLinkId: person.id,
        personName: person.fullName,
        responseStatus: inv.responseStatus,
        attendanceOutcome: inv.attendanceOutcome,
      };
    })
    .filter((x): x is CompanyBreakfastSummary => x !== null)
    .sort((a, b) => Date.parse(b.eventDate) - Date.parse(a.eventDate));

  return {
    company: {
      id: company.id,
      folkCompanyId: company.folkCompanyId,
      name: company.name,
      domain: company.domain ?? null,
      goldAccountId: goldAccount?.id ?? null,
      goldAccountStatus: goldAccount?.status ?? null,
      goldOwnerUserId: goldAccount?.ownerUserId ?? null,
      goldOwnerName: goldAccount?.ownerUserId
        ? founderNameById.get(goldAccount.ownerUserId) ?? null
        : null,
    },
    currentContacts,
    formerContacts,
    warmIntroRoutes,
    recentCompanyActivities,
    openActions,
    breakfastHistory,
  };
}
