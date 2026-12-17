import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import {
  formatCoverageStatusLabel,
  formatInvitationHistoryLine,
  formatRoleCategoryLabel,
  matchesContactSearch,
} from "@/lib/contacts/format";
import { ensureAllowlistedFounders } from "@/lib/founders";
import {
  getSuppressedPersonSet,
  matchesSuppressedSet,
} from "@/lib/governance/do-not-contact";
import {
  loadCompanyRelationshipContext,
  type CompanyRelationshipContext,
} from "@/lib/relationships/company-profile";
import {
  classifyBreakfastInvitationOutbound,
  classifyOutreachActivityMeaning,
  summarizeMeaningfulInteractions,
  type ActivityMeaningClass,
  type ContactMeaningfulSummary,
} from "@/lib/relationships/meaningful-activity";
import {
  loadContactRelationshipWarnings,
  type RelationshipWarning,
} from "@/lib/relationships/warnings";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ContactDirectoryItem {
  id: string;
  folkPersonId: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  linkedinUrl: string | null;
  companyName: string | null;
  contactSuppressed: boolean;
  suppressionReason: string | null;
  breakfastCount: number;
  invitedCount: number;
  acceptedCount: number;
  attendedCount: number;
  latestBreakfast: {
    eventId: string;
    title: string;
    locale: string;
    eventDate: string;
    responseStatus: string;
  } | null;
  queuedLocales: string[];
  hasNotes: boolean;
  goldAccountId: string | null;
  goldAccountCompanyName: string | null;
  goldRoleCategory: string | null;
  isPrimaryDecisionMaker: boolean;
  goldCoverageStatus: string | null;
  goldContactNotes: string | null;
  searchableNotes: string[];
  searchableBreakfasts: string[];
  searchableLocales: string[];
}

export interface ContactHistoryInvitation {
  id: string;
  eventId: string;
  eventTitle: string;
  eventLocale: string;
  eventDate: string;
  eventStatus: string;
  isPastEvent: boolean;
  venueName: string | null;
  responseStatus: string;
  attendanceOutcome: string;
  waitlistStatus: string;
  chaseStatus: string;
  carriedForwardFromEventId: string | null;
  carriedForwardFromTitle: string | null;
  carryForwardReason: string | null;
  carryForwardLocales: string[];
  specialRequests: string | null;
  dietaryNotes: string | null;
  earlyDepartureNote: string | null;
  createdAt: string;
  updatedAt: string;
  history: Array<{
    id: string;
    previousResponseStatus: string | null;
    newResponseStatus: string | null;
    previousAttendanceOutcome: string | null;
    newAttendanceOutcome: string | null;
    previousWaitlistStatus: string | null;
    newWaitlistStatus: string | null;
    note: string | null;
    changedByName: string | null;
    createdAt: string;
  }>;
}

export interface UnifiedTimelineEntry {
  id: string;
  occurredAt: string;
  category: "communication" | "breakfast" | "warm" | "draft" | "admin";
  meaningClass: ActivityMeaningClass;
  section: "gold" | "breakfast" | "warm" | "folk" | "tracker";
  channel: string;
  direction: "outbound" | "inbound" | "note" | "system";
  founderUserId: string | null;
  founderName: string | null;
  sourceLabel: string;
  title: string;
  summary: string | null;
  bodyPreview: string | null;
  visibilityRestricted: boolean;
  isUncertain: boolean;
  evidenceHref: string | null;
}

export interface ContactFullHistory {
  person: {
    id: string;
    folkPersonId: string;
    folkCompanyLinkId: string | null;
    folkProfileUrl: string;
    fullName: string;
    email: string | null;
    jobTitle: string | null;
    linkedinUrl: string | null;
    companyName: string | null;
    contactSuppressed: boolean;
    suppressionReason: string | null;
    bouncedEmailAddress: string | null;
    emailBouncedAt: string | null;
    lastInteractionsSyncAt: string | null;
    lastInteractionsSyncNote: string | null;
    lastSyncedAt: string | null;
    strongestConnectionName: string | null;
    openConflictCount: number;
    goldAccountId: string | null;
    goldCompanyName: string | null;
  };
  founders: Array<{ id: string; name: string }>;
  summary: {
    totalBreakfasts: number;
    invitedCount: number;
    acceptedCount: number;
    attendedCount: number;
    interestedNextTimeCount: number;
    declinedCount: number;
    activeQueueCount: number;
    openFollowUpCount: number;
  };
  meaningfulSummary: ContactMeaningfulSummary;
  warnings: RelationshipWarning[];
  dismissedWarningCount: number;
  companyContext: CompanyRelationshipContext | null;
  unifiedTimeline: UnifiedTimelineEntry[];
  goldMemberships: Array<{
    id: string;
    goldAccountId: string;
    companyName: string;
    accountStatus: string;
    ownerName: string | null;
    roleCategory: string | null;
    isPrimaryDecisionMaker: boolean;
    coverageStatus: string | null;
    notes: string | null;
  }>;
  followUpActions: Array<{
    id: string;
    title: string;
    notes: string | null;
    dueDate: string;
    status: string;
    ownerName: string | null;
    breakfastEventId: string | null;
    breakfastTitle: string | null;
    goldAccountId: string | null;
    isOverdue: boolean;
  }>;
  activeQueues: Array<{
    id: string;
    locale: string;
    reason: string;
    sourceEventId: string;
    sourceEventTitle: string;
    createdAt: string;
  }>;
  invitations: ContactHistoryInvitation[];
  outreachActivities: Array<{
    id: string;
    channel: string;
    direction: string;
    subject: string | null;
    bodyPreview: string | null;
    sourceSystem: string;
    occurredAt: string;
    breakfastEventId: string | null;
    breakfastTitle: string | null;
  }>;
  messages: Array<{
    id: string;
    channel: string;
    subject: string | null;
    body: string;
    status: string;
    createdAt: string;
    executedAt: string | null;
    breakfastEventId: string | null;
    breakfastTitle: string | null;
  }>;
  warmListEntries?: Array<{
    id: string;
    status: string;
    temperature: string;
    relationshipType: string;
    nextFollowUpDate: string | null;
    nextAction: string | null;
    notes: string | null;
    agentBriefingNote: string | null;
    ownerName: string;
  }>;
}

export async function listContactsDirectory(
  db: AppDatabase,
  opts?: {
    q?: string;
    onlyBreakfastInvitees?: boolean;
    onlyGoldList?: boolean;
    limit?: number;
  },
): Promise<ContactDirectoryItem[]> {
  const [
    peopleRows,
    companyRows,
    invitationRows,
    eventRows,
    queueRows,
    goldAccountRows,
    goldContactRows,
    suppressedSet,
  ] = await Promise.all([
    db.select().from(schema.folkPeopleLink),
    db.select().from(schema.folkCompaniesLink),
    db.select().from(schema.breakfastInvitations),
    db.select().from(schema.breakfastEvents),
    db
      .select()
      .from(schema.localeCarryForwardQueue)
      .where(isNull(schema.localeCarryForwardQueue.consumedByEventId)),
    db.select().from(schema.goldAccounts),
    db.select().from(schema.goldAccountContacts),
    getSuppressedPersonSet(db),
  ]);

  const companyById = new Map(companyRows.map((c) => [c.id, c]));
  const eventById = new Map(eventRows.map((e) => [e.id, e]));
  const goldById = new Map(
    goldAccountRows.map((g) => [
      g.id,
      {
        id: g.id,
        companyName: companyById.get(g.folkCompanyLinkId)?.name ?? null,
      },
    ]),
  );
  const goldByCompanyId = new Map(
    goldAccountRows.map((g) => [g.folkCompanyLinkId, g.id]),
  );
  const goldContactsByPerson = new Map<
    string,
    Array<(typeof goldContactRows)[number]>
  >();
  for (const gc of goldContactRows) {
    if (!gc.folkPersonLinkId) continue;
    const arr = goldContactsByPerson.get(gc.folkPersonLinkId) ?? [];
    arr.push(gc);
    goldContactsByPerson.set(gc.folkPersonLinkId, arr);
  }

  const invitationsByPerson = new Map<
    string,
    Array<(typeof invitationRows)[number]>
  >();
  for (const inv of invitationRows) {
    const arr = invitationsByPerson.get(inv.folkPersonLinkId) ?? [];
    arr.push(inv);
    invitationsByPerson.set(inv.folkPersonLinkId, arr);
  }

  const queuedLocalesByPerson = new Map<string, Set<string>>();
  for (const q of queueRows) {
    const set = queuedLocalesByPerson.get(q.folkPersonLinkId) ?? new Set<string>();
    set.add(q.locale);
    queuedLocalesByPerson.set(q.folkPersonLinkId, set);
  }

  const qNormalized = opts?.q?.trim() ?? "";
  const qLower = qNormalized.toLowerCase();

  let items: ContactDirectoryItem[] = [];

  for (const person of peopleRows) {
    const company = person.folkCompanyLinkId
      ? companyById.get(person.folkCompanyLinkId) ?? null
      : null;

    const personInvs = (invitationsByPerson.get(person.id) ?? [])
      .map((inv) => {
        const event = eventById.get(inv.eventId) ?? null;
        return event ? { inv, event } : null;
      })
      .filter(
        (
          entry,
        ): entry is {
          inv: (typeof invitationRows)[number];
          event: (typeof eventRows)[number];
        } => entry !== null,
      )
      .sort((a, b) => b.event.eventDate.getTime() - a.event.eventDate.getTime());

    const queuedLocales = Array.from(
      queuedLocalesByPerson.get(person.id) ?? [],
    );

    if (
      opts?.onlyBreakfastInvitees &&
      personInvs.length === 0 &&
      queuedLocales.length === 0
    ) {
      continue;
    }

    let invitedCount = 0;
    let acceptedCount = 0;
    let attendedCount = 0;
    let hasNotes = false;
    const notesSnippets: string[] = [];
    const breakfastTitles: string[] = [];
    const breakfastLocales = new Set<string>(queuedLocales);

    for (const { inv, event } of personInvs) {
      if (inv.responseStatus !== "provisional") invitedCount += 1;
      if (inv.responseStatus === "accepted") acceptedCount += 1;
      if (inv.attendanceOutcome === "attended") attendedCount += 1;

      breakfastTitles.push(event.title);
      breakfastLocales.add(event.locale);

      for (const snippet of [
        inv.specialRequests,
        inv.dietaryNotes,
        inv.earlyDepartureNote,
        inv.carryForwardReason,
      ]) {
        const trimmed = snippet?.trim();
        if (trimmed) {
          hasNotes = true;
          notesSnippets.push(trimmed);
        }
      }
      if (Array.isArray(inv.carryForwardLocales)) {
        for (const loc of inv.carryForwardLocales) {
          breakfastLocales.add(loc);
        }
      }
    }

    const personGoldContacts = goldContactsByPerson.get(person.id) ?? [];
    const primaryGoldContact =
      personGoldContacts.find((gc) => gc.isPrimaryDecisionMaker) ??
      personGoldContacts[0] ??
      null;
    const goldAccountId =
      primaryGoldContact?.goldAccountId ??
      (person.folkCompanyLinkId
        ? goldByCompanyId.get(person.folkCompanyLinkId) ?? null
        : null);

    if (opts?.onlyGoldList && !goldAccountId) {
      continue;
    }

    const goldAccountCompanyName = goldAccountId
      ? goldById.get(goldAccountId)?.companyName ?? company?.name ?? null
      : null;
    const goldRoleCategory = primaryGoldContact?.roleCategory ?? null;
    const isPrimaryDecisionMaker = personGoldContacts.some(
      (gc) => gc.isPrimaryDecisionMaker,
    );
    const goldCoverageStatus = primaryGoldContact?.coverageStatus ?? null;
    const goldContactNotes =
      personGoldContacts
        .map((gc) => gc.notes?.trim())
        .filter((n): n is string => Boolean(n))
        .join(" · ") || null;

    for (const gc of personGoldContacts) {
      const trimmedNote = gc.notes?.trim();
      if (trimmedNote) {
        hasNotes = true;
        notesSnippets.push(trimmedNote);
      }
    }

    const latest = personInvs[0] ?? null;
    const effectiveSuppressed =
      person.contactSuppressed ||
      matchesSuppressedSet(suppressedSet, {
        folkPersonLinkId: person.id,
        recipientAddress: person.email,
      });

    const item: ContactDirectoryItem = {
      id: person.id,
      folkPersonId: person.folkPersonId,
      fullName: person.fullName,
      email: person.email,
      jobTitle: person.jobTitle,
      linkedinUrl: person.linkedinUrl,
      companyName: company?.name ?? null,
      contactSuppressed: effectiveSuppressed,
      suppressionReason: person.suppressionReason ?? null,
      breakfastCount: personInvs.length,
      invitedCount,
      acceptedCount,
      attendedCount,
      latestBreakfast: latest
        ? {
            eventId: latest.event.id,
            title: latest.event.title,
            locale: latest.event.locale,
            eventDate: latest.event.eventDate.toISOString(),
            responseStatus: latest.inv.responseStatus,
          }
        : null,
      queuedLocales,
      hasNotes,
      goldAccountId,
      goldAccountCompanyName,
      goldRoleCategory,
      isPrimaryDecisionMaker,
      goldCoverageStatus,
      goldContactNotes,
      searchableNotes: notesSnippets,
      searchableBreakfasts: breakfastTitles,
      searchableLocales: Array.from(breakfastLocales),
    };

    if (
      qNormalized &&
      !matchesContactSearch(
        {
          fullName: item.fullName,
          email: item.email,
          jobTitle: item.jobTitle,
          companyName: item.companyName,
          breakfastTitles: item.searchableBreakfasts,
          breakfastLocales: item.searchableLocales,
          notesSnippets: item.searchableNotes,
          tags: [
            item.goldAccountId ? "gold list" : "",
            item.goldAccountCompanyName ?? "",
            formatRoleCategoryLabel(item.goldRoleCategory),
            formatCoverageStatusLabel(item.goldCoverageStatus),
          ].filter(Boolean),
        },
        qNormalized,
      )
    ) {
      continue;
    }

    items.push(item);
  }

  items.sort((a, b) => {
    if (qLower) {
      const aNameStarts = a.fullName.toLowerCase().startsWith(qLower) ? 1 : 0;
      const bNameStarts = b.fullName.toLowerCase().startsWith(qLower) ? 1 : 0;
      if (aNameStarts !== bNameStarts) return bNameStarts - aNameStarts;

      const aNameMatches = a.fullName.toLowerCase().includes(qLower) ? 1 : 0;
      const bNameMatches = b.fullName.toLowerCase().includes(qLower) ? 1 : 0;
      if (aNameMatches !== bNameMatches) return bNameMatches - aNameMatches;
    }

    const aHasBreakfast = a.breakfastCount > 0 ? 1 : 0;
    const bHasBreakfast = b.breakfastCount > 0 ? 1 : 0;
    if (aHasBreakfast !== bHasBreakfast) return bHasBreakfast - aHasBreakfast;

    if (a.breakfastCount !== b.breakfastCount) {
      return b.breakfastCount - a.breakfastCount;
    }

    const aDate = a.latestBreakfast
      ? new Date(a.latestBreakfast.eventDate).getTime()
      : 0;
    const bDate = b.latestBreakfast
      ? new Date(b.latestBreakfast.eventDate).getTime()
      : 0;
    if (aDate !== bDate) return bDate - aDate;

    return a.fullName.localeCompare(b.fullName);
  });

  if (opts?.limit && opts.limit > 0) {
    items = items.slice(0, opts.limit);
  }

  return items;
}

export async function loadContactFullHistory(
  db: AppDatabase,
  personLinkId: string,
  opts?: {
    viewingFounderId?: string | null;
    now?: Date;
  },
): Promise<ContactFullHistory | null> {
  if (!UUID_REGEX.test(personLinkId.trim())) {
    return null;
  }

  const [person] = await db
    .select()
    .from(schema.folkPeopleLink)
    .where(eq(schema.folkPeopleLink.id, personLinkId))
    .limit(1);

  if (!person) {
    return null;
  }

  const now = opts?.now ?? new Date();
  const nowMs = now.getTime();

  const [
    founders,
    companyRows,
    invitationRows,
    queueRows,
    goldContactRows,
    goldCompanyRows,
    followUpRows,
    directActivityRows,
    participantRows,
    messageRows,
    userRows,
    suppressedSet,
    warmRows,
    openProposals,
    warningResult,
    companyContext,
  ] = await Promise.all([
    ensureAllowlistedFounders(db),
    person.folkCompanyLinkId
      ? db
          .select()
          .from(schema.folkCompaniesLink)
          .where(eq(schema.folkCompaniesLink.id, person.folkCompanyLinkId))
          .limit(1)
      : Promise.resolve([]),
    db
      .select()
      .from(schema.breakfastInvitations)
      .where(eq(schema.breakfastInvitations.folkPersonLinkId, person.id)),
    db
      .select()
      .from(schema.localeCarryForwardQueue)
      .where(eq(schema.localeCarryForwardQueue.folkPersonLinkId, person.id)),
    db
      .select({
        id: schema.goldAccountContacts.id,
        goldAccountId: schema.goldAccounts.id,
        companyName: schema.folkCompaniesLink.name,
        accountStatus: schema.goldAccounts.status,
        ownerUserId: schema.goldAccounts.ownerUserId,
        roleCategory: schema.goldAccountContacts.roleCategory,
        isPrimaryDecisionMaker:
          schema.goldAccountContacts.isPrimaryDecisionMaker,
        coverageStatus: schema.goldAccountContacts.coverageStatus,
        notes: schema.goldAccountContacts.notes,
      })
      .from(schema.goldAccountContacts)
      .innerJoin(
        schema.goldAccounts,
        eq(schema.goldAccountContacts.goldAccountId, schema.goldAccounts.id),
      )
      .innerJoin(
        schema.folkCompaniesLink,
        eq(schema.goldAccounts.folkCompanyLinkId, schema.folkCompaniesLink.id),
      )
      .where(eq(schema.goldAccountContacts.folkPersonLinkId, person.id)),
    person.folkCompanyLinkId
      ? db
          .select({
            goldAccountId: schema.goldAccounts.id,
            companyName: schema.folkCompaniesLink.name,
            accountStatus: schema.goldAccounts.status,
            ownerUserId: schema.goldAccounts.ownerUserId,
          })
          .from(schema.goldAccounts)
          .innerJoin(
            schema.folkCompaniesLink,
            eq(
              schema.goldAccounts.folkCompanyLinkId,
              schema.folkCompaniesLink.id,
            ),
          )
          .where(
            eq(schema.goldAccounts.folkCompanyLinkId, person.folkCompanyLinkId),
          )
          .limit(1)
      : Promise.resolve([]),
    db
      .select()
      .from(schema.followUpActions)
      .where(eq(schema.followUpActions.folkPersonLinkId, person.id))
      .orderBy(asc(schema.followUpActions.dueDate))
      .limit(30),
    db
      .select()
      .from(schema.outreachActivities)
      .where(eq(schema.outreachActivities.folkPersonLinkId, person.id))
      .orderBy(desc(schema.outreachActivities.occurredAt))
      .limit(80),
    db
      .select({ activityId: schema.outreachActivityParticipants.activityId })
      .from(schema.outreachActivityParticipants)
      .where(eq(schema.outreachActivityParticipants.folkPersonLinkId, person.id))
      .limit(80)
      .catch(() => []),
    db
      .select()
      .from(schema.messageApprovals)
      .where(eq(schema.messageApprovals.folkPersonLinkId, person.id))
      .orderBy(desc(schema.messageApprovals.createdAt))
      .limit(40),
    db
      .select({ id: schema.users.id, name: schema.users.name })
      .from(schema.users),
    getSuppressedPersonSet(db),
    db
      .select()
      .from(schema.warmListItems)
      .where(eq(schema.warmListItems.folkPersonLinkId, person.id))
      .catch(() => []),
    db
      .select({ id: schema.changeProposals.id })
      .from(schema.changeProposals)
      .where(
        and(
          eq(schema.changeProposals.folkRecordId, person.folkPersonId),
          inArray(schema.changeProposals.status, ["pending_review", "conflict"]),
        ),
      )
      .catch(() => []),
    loadContactRelationshipWarnings(db, {
      folkPersonLinkId: person.id,
      viewingFounderId: opts?.viewingFounderId ?? null,
      now,
    }),
    person.folkCompanyLinkId
      ? loadCompanyRelationshipContext(db, person.folkCompanyLinkId, {
          excludePersonLinkId: person.id,
          now,
        })
      : Promise.resolve(null),
  ]);

  const directActIds = new Set(directActivityRows.map((a) => a.id));
  const extraActIds = Array.from(
    new Set(
      participantRows
        .map((r) => r.activityId)
        .filter((id) => !directActIds.has(id)),
    ),
  );
  const extraActivityRows =
    extraActIds.length > 0
      ? await db
          .select()
          .from(schema.outreachActivities)
          .where(inArray(schema.outreachActivities.id, extraActIds))
      : [];

  // Deduplicate merged activities by id and folkInteractionId, sorted newest first.
  const seenActivityKeys = new Set<string>();
  const activityRows = [...directActivityRows, ...extraActivityRows]
    .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
    .filter((act) => {
      const key = act.folkInteractionId
        ? `folk:${act.folkInteractionId}`
        : `id:${act.id}`;
      if (seenActivityKeys.has(key) || seenActivityKeys.has(`id:${act.id}`)) {
        return false;
      }
      seenActivityKeys.add(key);
      seenActivityKeys.add(`id:${act.id}`);
      return true;
    });

  const company = companyRows[0] ?? null;
  const userNameById = new Map<string, string>();
  for (const u of userRows) {
    userNameById.set(u.id, u.name ?? "Founder");
  }
  for (const f of founders) {
    userNameById.set(f.id, f.name ?? f.email);
  }

  const eventIds = new Set<string>();
  for (const inv of invitationRows) {
    eventIds.add(inv.eventId);
    if (inv.carriedForwardFromEventId) {
      eventIds.add(inv.carriedForwardFromEventId);
    }
  }
  for (const q of queueRows) {
    eventIds.add(q.sourceEventId);
  }
  for (const fu of followUpRows) {
    if (fu.breakfastEventId) eventIds.add(fu.breakfastEventId);
  }
  for (const a of activityRows) {
    if (a.breakfastEventId) eventIds.add(a.breakfastEventId);
  }
  for (const m of messageRows) {
    if (m.breakfastEventId) eventIds.add(m.breakfastEventId);
  }

  const invitationIds = invitationRows.map((i) => i.id);

  const [eventRows, historyRows] = await Promise.all([
    eventIds.size > 0
      ? db
          .select()
          .from(schema.breakfastEvents)
          .where(inArray(schema.breakfastEvents.id, Array.from(eventIds)))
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
          .orderBy(desc(schema.breakfastInvitationHistory.createdAt))
      : Promise.resolve([]),
  ]);

  const eventById = new Map(eventRows.map((e) => [e.id, e]));
  const historyByInvitation = new Map<
    string,
    Array<(typeof historyRows)[number]>
  >();
  for (const h of historyRows) {
    const arr = historyByInvitation.get(h.invitationId) ?? [];
    arr.push(h);
    historyByInvitation.set(h.invitationId, arr);
  }

  const invitations: ContactHistoryInvitation[] = invitationRows
    .map((inv) => {
      const ev = eventById.get(inv.eventId);
      if (!ev) return null;
      const carriedSource = inv.carriedForwardFromEventId
        ? eventById.get(inv.carriedForwardFromEventId) ?? null
        : null;
      const entries = (historyByInvitation.get(inv.id) ?? []).map((h) => ({
        id: h.id,
        previousResponseStatus: h.previousResponseStatus,
        newResponseStatus: h.newResponseStatus,
        previousAttendanceOutcome: h.previousAttendanceOutcome,
        newAttendanceOutcome: h.newAttendanceOutcome,
        previousWaitlistStatus: h.previousWaitlistStatus,
        newWaitlistStatus: h.newWaitlistStatus,
        note: h.note,
        changedByName: h.changedByUserId
          ? userNameById.get(h.changedByUserId) ?? null
          : null,
        createdAt: h.createdAt.toISOString(),
      }));

      const invitation: ContactHistoryInvitation = {
        id: inv.id,
        eventId: ev.id,
        eventTitle: ev.title,
        eventLocale: ev.locale,
        eventDate: ev.eventDate.toISOString(),
        eventStatus: ev.status,
        isPastEvent: ev.eventDate.getTime() < nowMs || ev.status === "completed",
        venueName: ev.venueName ?? null,
        responseStatus: inv.responseStatus,
        attendanceOutcome: inv.attendanceOutcome,
        waitlistStatus: inv.waitlistStatus,
        chaseStatus: inv.chaseStatus,
        carriedForwardFromEventId: inv.carriedForwardFromEventId,
        carriedForwardFromTitle: carriedSource?.title ?? null,
        carryForwardReason: inv.carryForwardReason ?? null,
        carryForwardLocales: inv.carryForwardLocales ?? [],
        specialRequests: inv.specialRequests ?? null,
        dietaryNotes: inv.dietaryNotes ?? null,
        earlyDepartureNote: inv.earlyDepartureNote ?? null,
        createdAt: inv.createdAt.toISOString(),
        updatedAt: inv.updatedAt.toISOString(),
        history: entries,
      };

      return {
        invitation,
        eventDateMs: ev.eventDate.getTime(),
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => b.eventDateMs - a.eventDateMs)
    .map((row) => row.invitation);

  const activeQueues = queueRows
    .filter((q) => !q.consumedByEventId)
    .map((q) => ({
      id: q.id,
      locale: q.locale,
      reason: q.reason,
      sourceEventId: q.sourceEventId,
      sourceEventTitle: eventById.get(q.sourceEventId)?.title ?? "Breakfast",
      createdAt: q.createdAt.toISOString(),
    }));

  const effectiveSuppressed =
    person.contactSuppressed ||
    matchesSuppressedSet(suppressedSet, {
      folkPersonLinkId: person.id,
      recipientAddress: person.email,
    });

  const goldLink = goldContactRows[0] ?? goldCompanyRows[0] ?? null;

  const goldMemberships =
    goldContactRows.length > 0
      ? goldContactRows.map((gc) => ({
          id: gc.id,
          goldAccountId: gc.goldAccountId,
          companyName: gc.companyName,
          accountStatus: gc.accountStatus,
          ownerName: userNameById.get(gc.ownerUserId) ?? null,
          roleCategory: gc.roleCategory,
          isPrimaryDecisionMaker: gc.isPrimaryDecisionMaker,
          coverageStatus: gc.coverageStatus,
          notes: gc.notes ?? null,
        }))
      : goldCompanyRows.map((ga) => ({
          id: ga.goldAccountId,
          goldAccountId: ga.goldAccountId,
          companyName: ga.companyName,
          accountStatus: ga.accountStatus,
          ownerName: userNameById.get(ga.ownerUserId) ?? null,
          roleCategory: null,
          isPrimaryDecisionMaker: false,
          coverageStatus: null,
          notes: null,
        }));

  const startOfTodayUtc = new Date(nowMs);
  startOfTodayUtc.setUTCHours(0, 0, 0, 0);

  const followUpActions = followUpRows.map((fu) => {
    const isActive = fu.status === "open" || fu.status === "needs_review";
    return {
      id: fu.id,
      title: fu.title,
      notes: fu.notes ?? null,
      dueDate: fu.dueDate.toISOString(),
      status: fu.status,
      ownerName: userNameById.get(fu.ownerUserId) ?? null,
      breakfastEventId: fu.breakfastEventId ?? null,
      breakfastTitle: fu.breakfastEventId
        ? eventById.get(fu.breakfastEventId)?.title ?? null
        : null,
      goldAccountId: fu.goldAccountId ?? null,
      isOverdue: isActive && fu.dueDate < startOfTodayUtc,
    };
  });

  const openFollowUpCount = followUpActions.filter(
    (a) => a.status === "open" || a.status === "needs_review",
  ).length;

  const meaningfulSummary = summarizeMeaningfulInteractions({
    now,
    activities: activityRows.map((a) => ({
      ...a,
      ownerName: a.ownerUserId ? userNameById.get(a.ownerUserId) ?? null : null,
    })),
    invitations: invitationRows
      .map((inv) => {
        const ev = eventById.get(inv.eventId);
        if (!ev) return null;
        return {
          ...inv,
          eventTitle: ev.title,
          eventDate: ev.eventDate,
          history: (historyByInvitation.get(inv.id) ?? []).map((h) => ({
            previousResponseStatus: h.previousResponseStatus,
            newResponseStatus: h.newResponseStatus,
            createdAt: h.createdAt,
          })),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
    followUpActions: followUpRows.map((f) => ({
      ...f,
      ownerName: userNameById.get(f.ownerUserId) ?? null,
    })),
    warmListItems: warmRows.map((w) => ({
      ...w,
      ownerName: w.sharedWithBothFounders
        ? "Tim & Ben"
        : w.ownerUserId
          ? userNameById.get(w.ownerUserId) ?? "Unassigned"
          : "Unassigned",
    })),
    messages: messageRows.map((m) => ({
      ...m,
      senderName: userNameById.get(m.senderUserId) ?? null,
    })),
  });

  // Build single chronological unified timeline without double-counting executed messages
  const coveredActivityIds = new Set(activityRows.map((a) => a.id));
  const unifiedTimeline: UnifiedTimelineEntry[] = [];

  for (const act of activityRows) {
    const meaningClass = classifyOutreachActivityMeaning(act, now);
    const section: UnifiedTimelineEntry["section"] = act.goldAccountId
      ? "gold"
      : act.breakfastEventId
        ? "breakfast"
        : act.warmListItemId
          ? "warm"
          : act.sourceSystem.startsWith("folk")
            ? "folk"
            : "tracker";
    const category: UnifiedTimelineEntry["category"] =
      meaningClass === "admin_update" || meaningClass === "draft_unsent"
        ? "admin"
        : "communication";
    const sourceLabel =
      act.sourceSystem === "folk_gmail"
        ? "Folk Gmail sync"
        : act.sourceSystem === "folk_logged"
          ? "Folk CRM"
          : act.sourceSystem === "agent"
            ? "Agent"
            : "Tracker manual log";
    const evidenceHref = act.goldAccountId
      ? `/gold-lists/${act.goldAccountId}`
      : act.breakfastEventId
        ? `/breakfasts/${act.breakfastEventId}`
        : null;

    unifiedTimeline.push({
      id: `act:${act.id}`,
      occurredAt: act.occurredAt.toISOString(),
      category,
      meaningClass,
      section,
      channel: act.channel,
      direction: act.direction,
      founderUserId: act.ownerUserId ?? null,
      founderName: act.ownerUserId
        ? userNameById.get(act.ownerUserId) ?? null
        : null,
      sourceLabel,
      title:
        act.subject?.trim() ||
        `${act.channel} (${act.direction})`,
      summary: act.visibilityRestricted
        ? "Logged in Folk CRM (content hidden by privacy settings)"
        : act.activitySubtype === "meeting_attendance_unknown"
          ? "Past calendar entry — attendance unverified"
          : act.activitySubtype === "meeting_scheduled"
            ? "Scheduled upcoming meeting"
            : null,
      bodyPreview: act.visibilityRestricted
        ? "[Visibility restricted by Folk privacy settings]"
        : act.bodyPreview ?? null,
      visibilityRestricted: act.visibilityRestricted,
      isUncertain:
        act.visibilityRestricted ||
        act.activitySubtype === "meeting_attendance_unknown" ||
        act.activitySubtype === "uncertain",
      evidenceHref,
    });
  }

  for (const inv of invitationRows) {
    const ev = eventById.get(inv.eventId);
    if (!ev) continue;
    const outboundClass = classifyBreakfastInvitationOutbound({
      eventTitle: ev.title,
      inviteChannel: inv.inviteChannel,
      emailBounced: inv.emailBounced,
      responseStatus: inv.responseStatus,
    });
    if (inv.invitedAt) {
      unifiedTimeline.push({
        id: `inv-sent:${inv.id}`,
        occurredAt: inv.invitedAt.toISOString(),
        category: "breakfast",
        meaningClass: outboundClass.meaningClass,
        section: "breakfast",
        channel: outboundClass.channel,
        direction: "outbound",
        founderUserId: null,
        founderName: null,
        sourceLabel: "CMO Breakfasts",
        title: `Breakfast invite (${outboundClass.channel}): ${ev.title}`,
        summary: outboundClass.timelineSummary,
        bodyPreview: null,
        visibilityRestricted: false,
        isUncertain: outboundClass.isUncertain,
        evidenceHref: `/breakfasts/${ev.id}`,
      });
    }
    for (const h of historyByInvitation.get(inv.id) ?? []) {
      const statusChanged =
        h.previousResponseStatus !== h.newResponseStatus ||
        h.previousAttendanceOutcome !== h.newAttendanceOutcome ||
        h.previousWaitlistStatus !== h.newWaitlistStatus;
      const isAcceptance =
        h.newResponseStatus === "accepted" &&
        h.previousResponseStatus !== "accepted";
      const isAttended =
        h.newAttendanceOutcome === "attended" &&
        h.previousAttendanceOutcome !== "attended";
      unifiedTimeline.push({
        id: `inv-hist:${h.id}`,
        occurredAt: h.createdAt.toISOString(),
        category: statusChanged ? "breakfast" : "admin",
        meaningClass: isAttended
          ? "breakfast_attended"
          : isAcceptance
            ? "breakfast_accepted"
            : "admin_update",
        section: "breakfast",
        channel: "other",
        direction: isAcceptance || isAttended ? "inbound" : "system",
        founderUserId: h.changedByUserId ?? null,
        founderName: h.changedByUserId
          ? userNameById.get(h.changedByUserId) ?? null
          : null,
        sourceLabel: "CMO Breakfasts",
        title: `${ev.title} — ${formatInvitationHistoryLine(h)}`,
        summary: statusChanged ? null : "Administrative note/status edit",
        bodyPreview: h.note ?? null,
        visibilityRestricted: false,
        isUncertain: false,
        evidenceHref: `/breakfasts/${ev.id}`,
      });
    }
  }

  for (const w of warmRows) {
    if (!w.lastContactedAt) continue;
    const hasMatchingWarmAct = activityRows.some(
      (a) =>
        a.warmListItemId === w.id &&
        Math.abs(a.occurredAt.getTime() - w.lastContactedAt!.getTime()) <
          5 * 60_000,
    );
    if (hasMatchingWarmAct) continue;
    const ownerLabel = w.sharedWithBothFounders
      ? "Tim & Ben"
      : w.ownerUserId
        ? userNameById.get(w.ownerUserId) ?? "Unassigned"
        : "Unassigned";
    unifiedTimeline.push({
      id: `warm:${w.id}`,
      occurredAt: w.lastContactedAt.toISOString(),
      category: "warm",
      meaningClass: "uncertain_communication",
      section: "warm",
      channel: "other",
      direction: "note",
      founderUserId: null,
      founderName: null,
      sourceLabel: "Warm List",
      title: `Warm List touchpoint logged (${w.relationshipType} · ${w.temperature})`,
      summary: `${w.lastTouchpointSummary ? `${w.lastTouchpointSummary} · ` : ""}Direction & founder unverified (Warm List owner: ${ownerLabel})`,
      bodyPreview: w.notes ?? null,
      visibilityRestricted: false,
      isUncertain: true,
      evidenceHref: "/warm-list",
    });
  }

  for (const m of messageRows) {
    if (m.linkedActivityId && coveredActivityIds.has(m.linkedActivityId)) {
      continue;
    }
    const isSent = m.status === "sent";
    unifiedTimeline.push({
      id: `msg:${m.id}`,
      occurredAt: (m.executedAt ?? m.createdAt).toISOString(),
      category: isSent ? "communication" : "draft",
      meaningClass: isSent ? "outbound_sent" : "draft_unsent",
      section: m.goldAccountId
        ? "gold"
        : m.breakfastEventId
          ? "breakfast"
          : "tracker",
      channel: m.channel,
      direction: isSent ? "outbound" : "note",
      founderUserId: m.senderUserId,
      founderName: userNameById.get(m.senderUserId) ?? null,
      sourceLabel: isSent ? "Approved message (sent)" : `Message (${m.status})`,
      title: m.subject?.trim() || `${m.channel} message (${m.status})`,
      summary: isSent
        ? "Executed via Message Approvals"
        : `Draft/approval status: ${m.status} (not sent)`,
      bodyPreview: m.body.slice(0, 400),
      visibilityRestricted: false,
      isUncertain: m.status === "outcome_unknown",
      evidenceHref: "/approvals",
    });
  }

  for (const fu of followUpRows) {
    if (fu.status !== "completed" && fu.status !== "needs_review") continue;
    unifiedTimeline.push({
      id: `fu:${fu.id}`,
      occurredAt: (fu.completedAt ?? fu.updatedAt).toISOString(),
      category: "admin",
      meaningClass: "admin_update",
      section: fu.goldAccountId
        ? "gold"
        : fu.breakfastEventId
          ? "breakfast"
          : "tracker",
      channel: "other",
      direction: "system",
      founderUserId: fu.ownerUserId,
      founderName: userNameById.get(fu.ownerUserId) ?? null,
      sourceLabel: "Follow-up Action",
      title: `Action (${fu.status}): ${fu.title}`,
      summary: fu.notes ?? null,
      bodyPreview: null,
      visibilityRestricted: false,
      isUncertain: false,
      evidenceHref: "/actions",
    });
  }

  unifiedTimeline.sort(
    (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
  );

  return {
    person: {
      id: person.id,
      folkPersonId: person.folkPersonId,
      folkCompanyLinkId: person.folkCompanyLinkId ?? null,
      folkProfileUrl: `https://app.folk.app/apps/contacts/people/${encodeURIComponent(person.folkPersonId)}`,
      fullName: person.fullName,
      email: person.email,
      jobTitle: person.jobTitle,
      linkedinUrl: person.linkedinUrl,
      companyName: company?.name ?? null,
      contactSuppressed: effectiveSuppressed,
      suppressionReason: person.suppressionReason ?? null,
      bouncedEmailAddress: person.bouncedEmailAddress ?? null,
      emailBouncedAt: person.emailBouncedAt
        ? person.emailBouncedAt.toISOString()
        : null,
      lastInteractionsSyncAt: person.lastInteractionsSyncAt
        ? person.lastInteractionsSyncAt.toISOString()
        : null,
      lastInteractionsSyncNote: person.lastInteractionsSyncNote ?? null,
      lastSyncedAt: person.lastSyncedAt ? person.lastSyncedAt.toISOString() : null,
      strongestConnectionName: person.strongestConnectionUserId
        ? userNameById.get(person.strongestConnectionUserId) ?? null
        : null,
      openConflictCount: openProposals.length,
      goldAccountId: goldLink?.goldAccountId ?? null,
      goldCompanyName: goldLink?.companyName ?? null,
    },
    founders: founders.map((f) => ({ id: f.id, name: f.name ?? f.email })),
    summary: {
      totalBreakfasts: invitations.length,
      invitedCount: invitations.filter((i) => i.responseStatus !== "provisional")
        .length,
      acceptedCount: invitations.filter((i) => i.responseStatus === "accepted")
        .length,
      attendedCount: invitations.filter(
        (i) => i.attendanceOutcome === "attended",
      ).length,
      interestedNextTimeCount: invitations.filter(
        (i) => i.responseStatus === "interested_next_time",
      ).length,
      declinedCount: invitations.filter((i) => i.responseStatus === "declined")
        .length,
      activeQueueCount: activeQueues.length,
      openFollowUpCount,
    },
    meaningfulSummary,
    warnings: warningResult.warnings,
    dismissedWarningCount: warningResult.dismissedCount,
    companyContext,
    unifiedTimeline,
    goldMemberships,
    followUpActions,
    activeQueues,
    invitations,
    outreachActivities: activityRows.map((a) => ({
      id: a.id,
      channel: a.channel,
      direction: a.direction,
      subject: a.subject ?? null,
      bodyPreview: a.visibilityRestricted
        ? "[Visibility restricted by Folk privacy settings]"
        : a.bodyPreview ?? null,
      sourceSystem: a.sourceSystem,
      occurredAt: a.occurredAt.toISOString(),
      breakfastEventId: a.breakfastEventId ?? null,
      breakfastTitle: a.breakfastEventId
        ? eventById.get(a.breakfastEventId)?.title ?? null
        : null,
    })),
    messages: messageRows.map((m) => ({
      id: m.id,
      channel: m.channel,
      subject: m.subject ?? null,
      body: m.body,
      status: m.status,
      createdAt: m.createdAt.toISOString(),
      executedAt: m.executedAt ? m.executedAt.toISOString() : null,
      breakfastEventId: m.breakfastEventId ?? null,
      breakfastTitle: m.breakfastEventId
        ? eventById.get(m.breakfastEventId)?.title ?? null
        : null,
    })),
    warmListEntries: warmRows.map((w) => ({
      id: w.id,
      status: w.status,
      temperature: w.temperature,
      relationshipType: w.relationshipType,
      nextFollowUpDate: w.nextFollowUpDate
        ? w.nextFollowUpDate.toISOString()
        : null,
      nextAction: w.nextAction ?? null,
      notes: w.notes ?? null,
      agentBriefingNote: w.agentBriefingNote ?? null,
      ownerName: w.sharedWithBothFounders
        ? "Tim & Ben"
        : w.ownerUserId
          ? userNameById.get(w.ownerUserId) ?? "Unassigned"
          : "Unassigned",
    })),
  };
}
