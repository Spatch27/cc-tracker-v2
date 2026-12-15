import { desc, eq, inArray, isNull } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { matchesContactSearch } from "@/lib/contacts/format";
import {
  getSuppressedPersonSet,
  matchesSuppressedSet,
} from "@/lib/governance/do-not-contact";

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

export interface ContactFullHistory {
  person: {
    id: string;
    folkPersonId: string;
    fullName: string;
    email: string | null;
    jobTitle: string | null;
    linkedinUrl: string | null;
    companyName: string | null;
    contactSuppressed: boolean;
    suppressionReason: string | null;
    goldAccountId: string | null;
    goldCompanyName: string | null;
  };
  summary: {
    totalBreakfasts: number;
    invitedCount: number;
    acceptedCount: number;
    attendedCount: number;
    interestedNextTimeCount: number;
    declinedCount: number;
    activeQueueCount: number;
  };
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
}

export async function listContactsDirectory(
  db: AppDatabase,
  opts?: {
    q?: string;
    onlyBreakfastInvitees?: boolean;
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
  const goldByCompanyId = new Map(
    goldAccountRows.map((g) => [g.folkCompanyLinkId, g.id]),
  );
  const goldByPersonId = new Map<string, string>();
  for (const gc of goldContactRows) {
    if (gc.folkPersonLinkId && !goldByPersonId.has(gc.folkPersonLinkId)) {
      goldByPersonId.set(gc.folkPersonLinkId, gc.goldAccountId);
    }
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

    const latest = personInvs[0] ?? null;
    const effectiveSuppressed =
      person.contactSuppressed ||
      matchesSuppressedSet(suppressedSet, {
        folkPersonLinkId: person.id,
        recipientAddress: person.email,
      });

    const goldAccountId =
      goldByPersonId.get(person.id) ??
      (person.folkCompanyLinkId
        ? goldByCompanyId.get(person.folkCompanyLinkId) ?? null
        : null);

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

  const [
    companyRows,
    invitationRows,
    queueRows,
    goldContactRows,
    goldCompanyRows,
    activityRows,
    messageRows,
    userRows,
    suppressedSet,
  ] = await Promise.all([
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
        goldAccountId: schema.goldAccounts.id,
        companyName: schema.folkCompaniesLink.name,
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
      .where(eq(schema.goldAccountContacts.folkPersonLinkId, person.id))
      .limit(1),
    person.folkCompanyLinkId
      ? db
          .select({
            goldAccountId: schema.goldAccounts.id,
            companyName: schema.folkCompaniesLink.name,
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
      .from(schema.outreachActivities)
      .where(eq(schema.outreachActivities.folkPersonLinkId, person.id))
      .orderBy(desc(schema.outreachActivities.occurredAt))
      .limit(50),
    db
      .select()
      .from(schema.messageApprovals)
      .where(eq(schema.messageApprovals.folkPersonLinkId, person.id))
      .orderBy(desc(schema.messageApprovals.createdAt))
      .limit(30),
    db
      .select({ id: schema.users.id, name: schema.users.name })
      .from(schema.users),
    getSuppressedPersonSet(db),
  ]);

  const company = companyRows[0] ?? null;
  const userNameById = new Map(
    userRows.map((u) => [u.id, u.name ?? "Founder"]),
  );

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

  const nowMs = Date.now();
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

  return {
    person: {
      id: person.id,
      folkPersonId: person.folkPersonId,
      fullName: person.fullName,
      email: person.email,
      jobTitle: person.jobTitle,
      linkedinUrl: person.linkedinUrl,
      companyName: company?.name ?? null,
      contactSuppressed: effectiveSuppressed,
      suppressionReason: person.suppressionReason ?? null,
      goldAccountId: goldLink?.goldAccountId ?? null,
      goldCompanyName: goldLink?.companyName ?? null,
    },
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
    },
    activeQueues,
    invitations,
    outreachActivities: activityRows.map((a) => ({
      id: a.id,
      channel: a.channel,
      direction: a.direction,
      subject: a.subject ?? null,
      bodyPreview: a.bodyPreview ?? null,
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
  };
}
