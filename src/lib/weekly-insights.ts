import { createHash } from "node:crypto";
import { desc, eq, gte, inArray, isNull, and, lt, gt, or } from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
import {
  isAccountOnHold,
  isActivityReliablyAttributedToCompany,
} from "@/lib/gold-lists/rules";
import {
  classifyOutreachActivityMeaning,
  classifyBreakfastInvitationOutbound,
} from "@/lib/relationships/meaningful-activity";
import {
  listAcknowledgedFingerprints,
  RECENT_INBOUND_REPLY_DAYS,
  SYNC_STALE_HOURS,
} from "@/lib/relationships/warnings";
import { londonDay } from "./plan-weeks";
import { planWeeks } from "@/lib/weekly-plan";

const DAY = 86400000;
const date = (d: Date) =>
  d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
type Source = {
  source: "gold" | "warm" | "followup" | "invitation";
  sourceId: string;
  ownerId: string | null;
  subject: string;
  href: string;
};
type Finding = Source & {
  category: "Risks" | "Opportunities";
  title: string;
  evidence: string;
  action: string;
  outcome: string;
  code: string;
  fingerprint: string;
  dismissed: boolean;
  at: string;
  priority: number;
};
export interface WeeklyInsights {
  scopeKey: string;
  generatedAt: string;
  items: Finding[];
  incomplete: number;
}

// Read projections in batches. No per-prospect API calls, CRM sync or writes.
export async function loadWeeklyInsights(
  db: AppDatabase,
  viewer: string | null,
  now = new Date(),
): Promise<WeeklyInsights> {
  const scopeKey = "weekly:" + planWeeks(now).current;
  const since = (days: number) => new Date(now.getTime() - days * DAY);
  const today = londonDay(now);
  const p = s.folkPeopleLink,
    g = s.goldAccounts,
    w = s.warmListItems,
    f = s.followUpActions,
    a = s.outreachActivities,
    i = s.breakfastInvitations,
    e = s.breakfastEvents,
    c = s.goldAccountContacts,
    b = s.buyingSignals;
  const activityColumns = {
    id: a.id,
    person: a.folkPersonLinkId,
    owner: a.ownerUserId,
    goldAccountId: a.goldAccountId,
    companyLinkIdAtTime: a.companyLinkIdAtTime,
    channel: a.channel,
    direction: a.direction,
    occurredAt: a.occurredAt,
    sourceSystem: a.sourceSystem,
    activitySubtype: a.activitySubtype,
    executionStatus: a.executionStatus,
    subject: a.subject,
    bodyPreview: a.bodyPreview,
    private: a.visibilityRestricted,
    thread: a.conversationKey,
    reply: a.replyToActivityId,
  };
  const [
    dismissed,
    people,
    accounts,
    warm,
    actions,
    invites,
    activities,
    participants,
    mappings,
    signals,
  ] = await Promise.all([
    listAcknowledgedFingerprints(db, { userId: viewer, scopeKey }),
    db
      .select({
        id: p.id,
        name: p.fullName,
        company: p.folkCompanyLinkId,
        dnc: p.contactSuppressed,
        synced: p.lastInteractionsSyncAt,
        note: p.lastInteractionsSyncNote,
        error: p.syncError,
      })
      .from(p),
    db
      .select({
        id: g.id,
        company: g.folkCompanyLinkId,
        name: s.folkCompaniesLink.name,
        owner: g.ownerUserId,
        hold: g.holdUntil,
        status: g.status,
        created: g.createdAt,
        synced: g.lastInteractionsSyncAt,
        note: g.lastInteractionsSyncNote,
      })
      .from(g)
      .innerJoin(
        s.folkCompaniesLink,
        eq(s.folkCompaniesLink.id, g.folkCompanyLinkId),
      ),
    db
      .select({
        id: w.id,
        name: w.fullName,
        owner: w.ownerUserId,
        person: w.folkPersonLinkId,
        due: w.nextFollowUpDate,
        last: w.lastContactedAt,
        temperature: w.temperature,
        shared: w.sharedWithBothFounders,
      })
      .from(w)
      .where(inArray(w.status, ["active", "waiting"])),
    db
      .select({
        id: f.id,
        person: f.folkPersonLinkId,
        account: f.goldAccountId,
        owner: f.ownerUserId,
        title: f.title,
        status: f.status,
        due: f.dueDate,
        reply: f.flaggedByReplyActivityId,
        updated: f.updatedAt,
      })
      .from(f)
      .where(inArray(f.status, ["open", "needs_review"])),
    db
      .select({
        id: i.id,
        person: i.folkPersonLinkId,
        eventId: e.id,
        eventTitle: e.title,
        eventDate: e.eventDate,
        attended: i.attendanceOutcome,
        responseStatus: i.responseStatus,
        inviteChannel: i.inviteChannel,
        emailBounced: i.emailBounced,
        sent: i.invitedAt,
        chased: i.lastChasedAt,
        eventStatus: e.status,
      })
      .from(i)
      .innerJoin(e, eq(e.id, i.eventId)),
    db
      .select(activityColumns)
      .from(a)
      .where(gte(a.occurredAt, since(91)))
      .orderBy(desc(a.occurredAt), a.id),
    db
      .select({
        person: s.outreachActivityParticipants.folkPersonLinkId,
        id: a.id,
      })
      .from(s.outreachActivityParticipants)
      .innerJoin(a, eq(a.id, s.outreachActivityParticipants.activityId))
      .where(gte(a.occurredAt, since(91))),
    db
      .select({
        person: c.folkPersonLinkId,
        account: c.goldAccountId,
        status: c.coverageStatus,
      })
      .from(c),
    db
      .select({
        id: b.id,
        account: b.goldAccountId,
        title: b.title,
        at: b.signalDate,
      })
      .from(b)
      .where(
        and(
          isNull(b.supersededAt),
          eq(b.factType, "verified"),
          gte(b.signalDate, since(30)),
        ),
      )
      .orderBy(desc(b.signalDate), b.id),
  ]);
  const items: Finding[] = [];
  function add(
    src: Source,
    category: Finding["category"],
    priority: number,
    code: string,
    at: Date,
    key: string,
    title: string,
    evidence: string,
    action: string,
    outcome: string,
  ) {
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          src.source,
          src.sourceId,
          src.ownerId,
          code,
          at,
          key,
          evidence,
        ]),
      )
      .digest("hex");
    items.push({
      ...src,
      category,
      priority,
      code,
      at: at.toISOString(),
      fingerprint,
      dismissed: dismissed.has(code + ":" + fingerprint),
      title,
      evidence,
      action,
      outcome,
    });
  }
  const active = accounts.filter(
    (x) => x.status === "active" && !isAccountOnHold(x.hold, now),
  );
  const accountMap = new Map(active.map((x) => [x.id, x]));
  const peopleMap = new Map(people.map((x) => [x.id, x]));
  const fresh = (x: { synced: Date | null; note: string | null }) =>
    !!x.synced &&
    x.synced >= since(SYNC_STALE_HOURS / 24) &&
    !/^\s*(Failed|Partial|Truncated)/i.test(x.note || "");
  const former = (id: string, account: string) =>
    mappings.some(
      (m) => m.person === id && m.account === account && m.status === "former",
    );
  const incomplete = new Set<string>();
  const gold = (x: (typeof active)[number]): Source => ({
    source: "gold",
    sourceId: x.id,
    ownerId: x.owner,
    subject: x.name,
    href: "/gold-lists/" + x.id,
  });
  const warmSource = (x: (typeof warm)[number]): Source => ({
    source: "warm",
    sourceId: x.id,
    ownerId: x.shared ? null : x.owner,
    subject: x.name,
    href: x.person ? "/contacts/" + x.person : "/warm-list",
  });
  const follow = (x: (typeof actions)[number]): Source => ({
    source: "followup",
    sourceId: x.id,
    ownerId: x.owner,
    subject: x.title,
    href: x.person
      ? "/contacts/" + x.person
      : x.account
        ? "/gold-lists/" + x.account
        : "/actions",
  });
  const invitation = (x: (typeof invites)[number]): Source => ({
    source: "invitation",
    sourceId: x.id,
    ownerId: null,
    subject: peopleMap.get(x.person)?.name || x.eventTitle,
    href: "/breakfasts/" + x.eventId,
  });
  const links = new Map<string, Set<string>>();
  for (const row of participants) {
    const ids = links.get(row.id) ?? new Set<string>();
    ids.add(row.person);
    links.set(row.id, ids);
  }
  const describe = (
    x: (typeof activities)[number],
    participants = links.get(x.id),
  ) => ({
    ...x,
    ids: new Set([...(participants ?? []), ...(x.person ? [x.person] : [])]),
    meaning: classifyOutreachActivityMeaning(x, now),
    uncertain:
      x.private ||
      x.activitySubtype === "uncertain" ||
      x.executionStatus === "outcome_unknown",
  });
  const events = activities.map((x) => describe(x));
  const real = (x: (typeof events)[number]) =>
    !x.uncertain &&
    x.occurredAt <= now &&
    ["inbound_substantive", "outbound_sent", "meeting_held"].includes(
      x.meaning,
    );
  const scheduled = (x: (typeof events)[number]) =>
    x.occurredAt > now &&
    ["meeting_scheduled", "meeting_accepted"].includes(x.meaning);
  const sentAt = (x: (typeof invites)[number]) =>
    classifyBreakfastInvitationOutbound(x).isActiveEmailBounceOnly
      ? null
      : (x.chased ?? x.sent);
  const liveInvites = invites.filter((x) => x.eventStatus !== "cancelled");
  // Older evidence is needed only for quiet dates. Keep the conversation
  // rules bounded and reduce each page to verified/uncertain timestamps.
  type Stamp = { id: string; occurredAt: Date };
  const historical = new Map<string, Stamp>();
  const uncertain = new Map<string, Date>();
  const recentlyVerified = events.filter(real);
  const verifiedPeople = new Set(recentlyVerified.flatMap((x) => [...x.ids]));
  const quietAccounts = active.filter(
    (acc) =>
      !recentlyVerified.some((event) =>
        isActivityReliablyAttributedToCompany(event, {
          goldAccountId: acc.id,
          folkCompanyLinkId: acc.company,
        }),
      ),
  );
  const warmIds = [
    ...new Set(
      warm.flatMap((w) =>
        w.person &&
        !verifiedPeople.has(w.person) &&
        !peopleMap.get(w.person)?.dnc &&
        w.temperature !== "cold"
          ? [w.person]
          : [],
      ),
    ),
  ];
  const participantsTable = s.outreachActivityParticipants;
  const companies = new Set(quietAccounts.map((acc) => acc.company));
  const peopleIds = new Set(warmIds);
  const cutoff = since(91);
  let cursor: string | undefined;
  while (warmIds.length || quietAccounts.length) {
    const batch: typeof activities = await db
      .select(activityColumns)
      .from(a)
      .where(
        and(
          lt(a.occurredAt, cutoff),
          cursor ? gt(a.id, cursor) : undefined,
          or(
            inArray(a.folkPersonLinkId, warmIds),
            inArray(a.companyLinkIdAtTime, [...companies]),
            inArray(
              a.goldAccountId,
              quietAccounts.map((acc) => acc.id),
            ),
            inArray(
              a.id,
              db
                .select({ id: participantsTable.activityId })
                .from(participantsTable)
                .where(inArray(participantsTable.folkPersonLinkId, warmIds)),
            ),
          ),
        ),
      )
      .orderBy(a.id)
      .limit(500);
    if (!batch.length) break;
    const extra = new Map<string, Set<string>>();
    if (warmIds.length) {
      const rows = await db
        .select({
          person: participantsTable.folkPersonLinkId,
          id: participantsTable.activityId,
        })
        .from(participantsTable)
        .where(
          and(
            inArray(
              participantsTable.activityId,
              batch.map((x) => x.id),
            ),
            inArray(participantsTable.folkPersonLinkId, warmIds),
          ),
        );
      for (const row of rows) {
        const ids = extra.get(row.id) ?? new Set<string>();
        ids.add(row.person);
        extra.set(row.id, ids);
      }
    }
    for (const row of batch) {
      const event = describe(row, extra.get(row.id));
      const keys = [...event.ids]
        .filter((id) => peopleIds.has(id))
        .map((id) => "person:" + id);
      const account =
        event.goldAccountId && accountMap.get(event.goldAccountId);
      if (event.companyLinkIdAtTime && companies.has(event.companyLinkIdAtTime))
        keys.push("company:" + event.companyLinkIdAtTime);
      else if (
        account &&
        isActivityReliablyAttributedToCompany(event, {
          goldAccountId: account.id,
          folkCompanyLinkId: account.company,
        })
      )
        keys.push("account:" + account.id);
      for (const key of keys) {
        if (
          real(event) &&
          +(historical.get(key)?.occurredAt ?? 0) < +row.occurredAt
        )
          historical.set(key, { id: row.id, occurredAt: row.occurredAt });
        if (
          (event.uncertain || event.meaning === "uncertain_communication") &&
          +(uncertain.get(key) ?? 0) < +row.occurredAt
        )
          uncertain.set(key, row.occurredAt);
      }
    }
    if (batch.length < 500) break;
    cursor = batch[batch.length - 1].id;
  }
  for (const x of actions) {
    if (x.person && peopleMap.get(x.person)?.dnc) continue;
    if (x.account && !accountMap.has(x.account)) continue;
    if (x.status === "needs_review") {
      add(
        follow(x),
        "Risks",
        0,
        "REVIEW",
        x.updated,
        x.reply ?? x.title,
        "Review before following up",
        "The tracker flagged this follow-up for review. Check the latest conversation first.",
        "Check whether the planned follow-up still makes sense",
        "Agree the next step or close the stale follow-up",
      );
    } else if (x.due < today) {
      add(
        follow(x),
        "Risks",
        2,
        "OVERDUE",
        x.due,
        x.title,
        "Overdue follow-up",
        "This task is still open. Due " + date(x.due) + ".",
        "Check what was promised and agree a revised next step",
        "Confirm a new date or resolve the outstanding promise",
      );
    }
  }
  for (const x of warm) {
    if (x.person && peopleMap.get(x.person)?.dnc) continue;
    if (x.due && x.due < today)
      add(
        warmSource(x),
        "Risks",
        2,
        "WARM_DUE",
        x.due,
        x.id,
        "Warm follow-up overdue",
        "The Warm List still shows a follow-up due " + date(x.due) + ".",
        "Review the outstanding follow-up",
        "Agree the next step with " + x.name,
      );
  }
  for (const person of people) {
    if (person.dnc) continue;
    const id = person.id;
    const warmItem = warm.find((x) => x.person === id);
    const tasks = actions
      .filter(
        (x) => x.person === id && (!x.account || accountMap.has(x.account)),
      )
      .sort((l, r) => +l.due - +r.due);
    const task = tasks.find((x) => x.status === "needs_review") ?? tasks[0];
    const differentOwner = tasks.find((x) => x.owner !== task?.owner);
    if (task && differentOwner) {
      add(
        { ...follow(task), ownerId: null },
        "Risks",
        0,
        "OVERLAP",
        task.due,
        differentOwner.id +
          ":" +
          differentOwner.due.toISOString() +
          ":" +
          differentOwner.owner,
        "Coordinate both founders",
        person.name +
          " has open follow-ups with different owners, due " +
          date(task.due) +
          " and " +
          date(differentOwner.due) +
          ".",
        "Compare both follow-ups before contacting " + person.name,
        "Agree one owner or confirm two distinct next steps",
      );
    }
    const account = active.find(
      (x) =>
        x.company === person.company &&
        !former(id, x.id) &&
        mappings.some(
          (m) => m.account === x.id && m.person === id && m.status === "mapped",
        ),
    );
    const breakfasts = liveInvites
      .filter((x) => x.person === id)
      .sort((l, r) => r.eventDate.getTime() - l.eventDate.getTime());
    const attended = breakfasts.find(
      (x) => x.attended === "attended" && x.eventDate <= now,
    );
    const pending = breakfasts.find(
      (x) =>
        x.responseStatus === "no_response" && x.eventDate >= today && sentAt(x),
    );
    const source = task
      ? follow(task)
      : warmItem
        ? warmSource(warmItem)
        : pending
          ? invitation(pending)
          : attended
            ? invitation(attended)
            : account
              ? gold(account)
              : null;
    if (!source) continue;
    if (!fresh(person) || person.error) {
      incomplete.add(id);
      continue;
    }
    const history = events.filter((x) => x.ids.has(id));
    const touches = history.filter(real);
    // Person-level evidence remains visible on their own timeline. An account-only
    // recommendation also needs evidence tying the touch to that employer.
    const attributable = (x: (typeof events)[number]) =>
      source.source !== "gold" ||
      (!!account &&
        isActivityReliablyAttributedToCompany(x, {
          goldAccountId: account.id,
          folkCompanyLinkId: account.company,
        }));
    const unknownAfter = (at: Date) =>
      history.some(
        (x) =>
          x.occurredAt >= at &&
          x.occurredAt <= now &&
          (x.uncertain || x.meaning === "uncertain_communication"),
      );
    const contactedAfter = (at: Date) =>
      !!(warmItem?.last && warmItem.last >= at) ||
      breakfasts.some((x) => {
        const sent = sentAt(x);
        return !!sent && sent >= at && sent <= now;
      });
    const booked =
      history.some(scheduled) ||
      breakfasts.some(
        (x) => x.eventDate >= today && x.responseStatus === "accepted",
      );
    const inbound = touches.find(
      (x) =>
        x.meaning === "inbound_substantive" &&
        x.ids.size === 1 &&
        x.occurredAt >= since(RECENT_INBOUND_REPLY_DAYS),
    );
    const replied =
      inbound &&
      touches.some(
        (x) =>
          x.occurredAt >= inbound.occurredAt &&
          (x.meaning === "meeting_held" ||
            (x.meaning === "outbound_sent" &&
              (x.reply === inbound.id ||
                !x.thread ||
                !inbound.thread ||
                x.thread === inbound.thread))),
      );
    if (
      inbound &&
      attributable(inbound) &&
      !replied &&
      !booked &&
      !unknownAfter(inbound.occurredAt) &&
      !contactedAfter(inbound.occurredAt) &&
      (!attended || attended.eventDate < inbound.occurredAt) &&
      task?.status !== "needs_review" &&
      (inbound.occurredAt <= since(2) || !!pending)
    ) {
      const staleChase = pending && sentAt(pending)! < inbound.occurredAt;
      const src = staleChase ? invitation(pending) : source;
      add(
        { ...src, href: "/contacts/" + id },
        "Risks",
        1,
        "REPLY",
        inbound.occurredAt,
        inbound.id,
        staleChase
          ? "Check the reply before chasing"
          : "Check for an unanswered reply",
        person.name +
          " · Inbound " +
          inbound.channel +
          " on " +
          date(inbound.occurredAt) +
          ". " +
          (staleChase
            ? "The " +
              pending.eventTitle +
              " invitation still shows no response."
            : "No later reply is visible in the recorded conversation."),
        "Read the conversation and agree who should respond",
        "Resolve the question or agree the next step",
      );
      continue;
    }
    if (booked) continue;
    const recent = touches.filter((x) => x.occurredAt >= since(30));
    const stop = recent.findIndex(
      (x) => x.meaning !== "outbound_sent" || !attributable(x),
    );
    const streak = stop < 0 ? recent : recent.slice(0, stop);
    if (
      streak.length >= 3 &&
      !unknownAfter(streak[2].occurredAt) &&
      !contactedAfter(streak[2].occurredAt) &&
      (!attended || attended.eventDate < streak[2].occurredAt)
    ) {
      add(
        { ...source, href: "/contacts/" + id },
        "Risks",
        3,
        "REPEATED",
        streak[0].occurredAt,
        streak.map((x) => x.id).join(","),
        "Repeated outreach",
        person.name +
          " · " +
          streak.length +
          " consecutive outbound touches in 30 days. No subsequent substantive reply is recorded.",
        "Pause the sequence and review the approach",
        "Agree a better route or put outreach on hold",
      );
      continue;
    }
    if (task || warmItem?.due || pending) continue;
    if (
      attended &&
      attended.eventDate <= since(2) &&
      attended.eventDate >= since(90) &&
      !unknownAfter(attended.eventDate) &&
      !contactedAfter(attended.eventDate) &&
      !touches.some((x) => x.occurredAt >= attended.eventDate)
    ) {
      add(
        invitation(attended),
        "Opportunities",
        1,
        "GUEST",
        attended.eventDate,
        id,
        "Breakfast follow-up",
        "Attended " +
          attended.eventTitle +
          " on " +
          date(attended.eventDate) +
          ". No later contact or open personal follow-up is recorded.",
        "Check the breakfast notes for an agreed follow-up",
        "Agree whether a further conversation would help",
      );
    } else if (warmItem && warmItem.temperature !== "cold") {
      const last = [
        warmItem.last,
        touches[0]?.occurredAt ?? historical.get("person:" + id)?.occurredAt,
        attended?.eventDate,
        ...breakfasts.map(sentAt),
      ]
        .filter((v): v is Date => !!v)
        .sort((l, r) => +r - +l)[0];
      if (
        last &&
        last <= since(42) &&
        !unknownAfter(last) &&
        +(uncertain.get("person:" + id) ?? 0) < +last
      ) {
        add(
          warmSource(warmItem),
          "Opportunities",
          4,
          "QUIET",
          last,
          id,
          "Reconnect with a Warm contact",
          "Latest recorded touch " +
            date(last) +
            ". No next follow-up date is set.",
          "Check whether the previous conversation is still relevant",
          "Confirm a current priority or agree when to revisit",
        );
      }
    }
  }
  for (const acc of active) {
    const hasAction = actions.some(
      (x) =>
        x.account === acc.id && (!x.person || !peopleMap.get(x.person)?.dnc),
    );
    const src = gold(acc);
    const current = people.filter(
      (x) => x.company === acc.company && !former(x.id, acc.id),
    );
    if (current.length && current.every((x) => x.dnc)) continue;
    // Do not turn a shared employer alone into a referral recommendation.
    const route = warm.find(
      (x) =>
        x.person &&
        x.temperature !== "cold" &&
        current.some((y) => y.id === x.person && !y.dnc),
    );
    if (route && !hasAction) {
      add(
        src,
        "Opportunities",
        0,
        "INTRO",
        route.last ?? acc.created,
        route.id + ":" + route.owner,
        "Possible introduction",
        route.name +
          " is a current contact at " +
          acc.name +
          " and on the active Warm List. Confirm the relationship before asking.",
        "Check with the Warm List owner whether an introduction makes sense",
        "Get an introduction to the relevant decision maker",
      );
    }
    const related = events.filter((x) =>
      isActivityReliablyAttributedToCompany(x, {
        goldAccountId: acc.id,
        folkCompanyLinkId: acc.company,
      }),
    );
    if (related.some(scheduled)) continue;
    const keys = ["company:" + acc.company, "account:" + acc.id];
    const latest =
      related.find(real) ??
      keys
        .flatMap((k) => historical.get(k) ?? [])
        .sort((l, r) => +r.occurredAt - +l.occurredAt)[0];
    const signal = signals.find(
      (x) => x.account === acc.id && x.at && x.at <= now,
    );
    if (signal?.at && (!latest || latest.occurredAt < signal.at)) {
      add(
        src,
        "Opportunities",
        2,
        "SIGNAL",
        signal.at,
        signal.id,
        "Review a buying signal",
        date(signal.at) +
          " · " +
          signal.title +
          ". Check the relationship history for relevance before acting.",
        "Review the signal and identify who it affects",
        "Validate a live client need or rule out the signal",
      );
      continue;
    }
    if (route || hasAction) continue;
    if (!fresh(acc)) {
      incomplete.add(acc.id);
      continue;
    }
    const last = latest?.occurredAt ?? acc.created;
    if (
      last <= since(30) &&
      keys.every((k) => +(uncertain.get(k) ?? 0) < +last) &&
      !related.some((x) => x.occurredAt >= last && x.uncertain) &&
      !events.some(
        (x) =>
          x.occurredAt >= since(30) &&
          (real(x) || scheduled(x) || x.uncertain) &&
          current.some((y) => x.ids.has(y.id)),
      )
    ) {
      add(
        src,
        "Opportunities",
        5,
        "GOLD_QUIET",
        last,
        latest?.id ?? acc.id,
        "Review an inactive Gold account",
        (latest
          ? "Last verified company interaction " + date(last)
          : "Account added " + date(last)) +
          ". No recent verified company activity or open Gold task.",
        "Reassess the account and identify a route in",
        "Confirm a relevant contact or decide to pause the account",
      );
    }
  }
  items.sort(
    (l, r) =>
      l.category.localeCompare(r.category) ||
      l.priority - r.priority ||
      (l.priority === 2 && l.category === "Risks"
        ? l.at.localeCompare(r.at)
        : r.at.localeCompare(l.at)) ||
      l.fingerprint.localeCompare(r.fingerprint),
  );
  return {
    scopeKey,
    generatedAt: now.toISOString(),
    items,
    incomplete: incomplete.size,
  };
}
