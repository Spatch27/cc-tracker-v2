import { pendingReplies } from "@/lib/breakfasts/replies";
import { asc, count, desc, eq, inArray } from "drizzle-orm";
import { londonDay } from "./plan-weeks";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import {
  calculateBreakfastCapacity,
  evaluateBreakfastChaseSchedule,
  isPaymentOverdue,
  type BreakfastNextChaseStatus,
} from "@/lib/breakfasts/rules";
import { ensureAllowlistedFounders, type FounderOption } from "@/lib/founders";
import { getGoldAccountsNextActions } from "@/lib/gold-lists/queries";
import {
  buildProposalContextMap,
  matchesProposalOwnerFilter,
  type ProposalContextLink,
} from "@/lib/governance/review-context";
import { listWarmListItems, type SerializedWarmListItem } from "@/lib/warm-list/queries";
import {
  getEndOfCurrentWeekUtc,
  getStartOfTodayUtc,
} from "@/lib/warm-list/rules";

export interface WeeklyBreakfastSummary {
  id: string;
  title: string;
  locale: string;
  eventDate: string;
  venueName: string | null;
  status: string;
  confirmedGuestCount: number;
  guestCapacity: number;
  inviteeCount: number;
  notInvitedCount: number;
  awaitingReplyCount: number;
  needsChaseCount: number;
  firstChaseDueCount: number;
  secondChaseDueCount: number;
  finalChaseDueCount: number;
  chaseCompleteCount: number;
  hasOverduePayment: boolean;
}

export interface WeeklyBreakfastChaseItem {
  invitationId: string;
  eventId: string;
  eventTitle: string;
  eventLocale: string;
  eventDate: string;
  folkPersonLinkId: string;
  fullName: string;
  companyName: string | null;
  email: string | null;
  linkedinUrl: string | null;
  currentChaseStatus: string;
  nextChaseStatus: BreakfastNextChaseStatus;
  nextChaseLabel: string;
  chaseNumber: 1 | 2 | 3;
  inviteChannel: string | null;
  emailBounced: boolean;
  recommendedChannel: string | null;
  invitedAt: string | null;
  lastChasedAt: string | null;
  nextChaseDueAt: string;
  dueBucket: "overdue" | "due_this_week";
  notes: string | null;
}

export interface WeeklyGoldActionItem {
  id: string;
  title: string;
  notes: string | null;
  status: "open" | "needs_review" | "completed" | "cancelled";
  dueDate: string;
  isOverdue: boolean;
  ownerUserId: string;
  ownerName: string;
  goldAccountId: string | null;
  companyName: string | null;
  personName: string | null;
  folkPersonLinkId: string | null;
}

export interface WeeklyGoldPriorityAccount {
  accountId: string;
  companyName: string;
  companyDomain: string | null;
  ownerUserId: string;
  ownerName: string;
  cueLabel: string;
  cueTone: string;
  primaryContactName: string | null;
  primaryContactRole: string | null;
  primaryContactEmail: string | null;
  primaryContactLinkedinUrl: string | null;
  latestSignalTitle: string | null;
  latestSignalDate: string | null;
  lastActivityAt: string | null;
  daysSinceActivity: number | null;
  openActionsCount: number;
}

export interface WeeklyPendingReviewItem {
  id: string;
  summary: string;
  status: string;
  targetSystem: string;
  entityType: string;
  createdAt: string;
  links: ProposalContextLink[];
  reviewUrl: string;
}

export interface WeeklyBriefingPayload {
  generatedAt: string;
  weekEnding: string;
  ownerUserId: string;
  founders: FounderOption[];
  pendingReviewsCount: number;
  conflictProposalsCount: number;
  pendingReviewItems: WeeklyPendingReviewItem[];
  awaitingApprovalMessagesCount: number;
  breakfasts: WeeklyBreakfastSummary[];
  breakfastReplies?: {eventId:string;eventTitle:string;invitationId:string;name:string;received:string;basis:string;suggestion:string|null;version?:string;excerpt?:string|null}[];
  breakfastChasesDue: WeeklyBreakfastChaseItem[];
  warmListDue: SerializedWarmListItem[];
  warmPlanOptions?: Array<Pick<SerializedWarmListItem,
    "id" | "fullName" | "companyOrRole" | "nextAction" | "ownerUserId" | "dueBucket"
  > & { suppressed: boolean }>;
  warmListTotalActive: number;
  warmListUpcomingCount: number;
  goldFollowUpActions: WeeklyGoldActionItem[];
  goldPriorityAccounts: WeeklyGoldPriorityAccount[];
}

export async function getWeeklyBriefingData(
  db: AppDatabase,
  params?: {
    ownerUserId?: string;
    now?: Date;
    includePlanOptions?: boolean;
  },
): Promise<WeeklyBriefingPayload> {
  const now = params?.now ?? new Date();
  const startOfToday = getStartOfTodayUtc(londonDay(now));
  const endOfWeek = getEndOfCurrentWeekUtc(londonDay(now));
  const ownerFilter = params?.ownerUserId?.trim() || "all";

  const [
    founders,
    eventRows,
    invitationRows,
    hostRows,
    actionRows,
    accounts,
    companies,
    people,
    activeProposalRows,
    [awaitingMsg],
    warmAllItems,
    goldNext,
  ] = await Promise.all([
    ensureAllowlistedFounders(db),
    db
      .select()
      .from(schema.breakfastEvents)
      .where(
        inArray(schema.breakfastEvents.status, [
          "planning",
          "inviting",
          "confirmed",
        ]),
      )
      .orderBy(asc(schema.breakfastEvents.eventDate)),
    db.select().from(schema.breakfastInvitations),
    db.select().from(schema.breakfastHosts),
    db
      .select()
      .from(schema.followUpActions)
      .where(inArray(schema.followUpActions.status, ["open", "needs_review"]))
      .orderBy(asc(schema.followUpActions.dueDate)),
    db.select().from(schema.goldAccounts),
    db.select().from(schema.folkCompaniesLink),
    db
      .select({
        id: schema.folkPeopleLink.id,
        fullName: schema.folkPeopleLink.fullName,
        email: schema.folkPeopleLink.email,
        linkedinUrl: schema.folkPeopleLink.linkedinUrl,
        folkCompanyLinkId: schema.folkPeopleLink.folkCompanyLinkId,
        contactSuppressed: schema.folkPeopleLink.contactSuppressed,
      })
      .from(schema.folkPeopleLink),
    db
      .select()
      .from(schema.changeProposals)
      .where(
        inArray(schema.changeProposals.status, ["pending_review", "conflict"]),
      )
      .orderBy(desc(schema.changeProposals.createdAt))
      .limit(50),
    db
      .select({ value: count() })
      .from(schema.messageApprovals)
      .where(eq(schema.messageApprovals.status, "awaiting_approval")),
    listWarmListItems(db, {
      ownerUserId: ownerFilter === "all" ? undefined : ownerFilter,
      status: "all",
      now,
    }),
    getGoldAccountsNextActions(db, {
      ownerUserId: ownerFilter === "all" ? undefined : ownerFilter,
      includeOnHold: false,
      limit: params?.includePlanOptions ? 100 : 6,
      now,
    }),
  ]);

  const founderMap = new Map(founders.map((f) => [f.id, f.name]));
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const companyMap = new Map(companies.map((c) => [c.id, c]));
  const personMap = new Map(people.map((p) => [p.id, p]));

  const pending = await pendingReplies(db,invitationRows,eventRows,now);
  const breakfastReplies=invitationRows.flatMap(inv=>{
    const reply=pending.get(inv.id);
    const event=eventRows.find(e=>e.id===inv.eventId);
    return reply && event ? [{eventId:event.id,eventTitle:event.title,invitationId:inv.id,name:personMap.get(inv.folkPersonLinkId)?.fullName??"Guest",received:reply.received,basis:reply.basis,suggestion:reply.suggestion,...(params?.includePlanOptions?{version:reply.version,excerpt:reply.excerpt}:{})}]:[];
  });
  const breakfastChasesDue: WeeklyBreakfastChaseItem[] = [];

  const breakfasts: WeeklyBreakfastSummary[] = eventRows.map((ev) => {
    const invs = invitationRows.filter((i) => i.eventId === ev.id);
    const hosts = hostRows.filter((h) => h.eventId === ev.id && h.attending);
    const cap = calculateBreakfastCapacity({
      totalCapacity: ev.totalCapacity,
      attendingHostCount: hosts.length,
      invitations: invs,
    });
    const notInvitedCount = invs.filter(
      (i) => i.responseStatus === "provisional",
    ).length;
    const awaitingReplyInvites = invs.filter(
      (i) => i.responseStatus === "no_response" && !pending.has(i.id),
    );

    let firstChaseDueCount = 0;
    let secondChaseDueCount = 0;
    let finalChaseDueCount = 0;
    let chaseCompleteCount = 0;

    for (const inv of awaitingReplyInvites) {
      const person = personMap.get(inv.folkPersonLinkId);
      const schedule = evaluateBreakfastChaseSchedule(
        {
          responseStatus: inv.responseStatus,
          chaseStatus: inv.chaseStatus,
          invitedAt: inv.invitedAt,
          lastChasedAt: inv.lastChasedAt,
          updatedAt: inv.updatedAt,
          eventDate: ev.eventDate,
          eventStatus: ev.status,
          contactSuppressed: person?.contactSuppressed ?? false,
          inviteChannel: inv.inviteChannel ?? null,
          emailBounced: inv.emailBounced ?? false,
        },
        now,
      );

      if (schedule.chaseComplete) {
        chaseCompleteCount += 1;
        continue;
      }

      if (
        schedule.eligible &&
        schedule.isDueThisWeek &&
        schedule.nextChaseStatus &&
        schedule.nextChaseDueAt &&
        (schedule.dueBucket === "overdue" ||
          schedule.dueBucket === "due_this_week")
      ) {
        if (schedule.chaseNumber === 1) firstChaseDueCount += 1;
        else if (schedule.chaseNumber === 2) secondChaseDueCount += 1;
        else if (schedule.chaseNumber === 3) finalChaseDueCount += 1;

        const comp = person?.folkCompanyLinkId
          ? companyMap.get(person.folkCompanyLinkId)
          : undefined;
        breakfastChasesDue.push({
          invitationId: inv.id,
          eventId: ev.id,
          eventTitle: ev.title,
          eventLocale: ev.locale,
          eventDate: ev.eventDate.toISOString(),
          folkPersonLinkId: inv.folkPersonLinkId,
          fullName: person?.fullName ?? "Unknown",
          companyName: comp?.name ?? null,
          email: person?.email ?? null,
          linkedinUrl: person?.linkedinUrl ?? null,
          currentChaseStatus: inv.chaseStatus,
          nextChaseStatus: schedule.nextChaseStatus,
          nextChaseLabel: schedule.nextChaseLabel,
          chaseNumber: schedule.chaseNumber as 1 | 2 | 3,
          inviteChannel: inv.inviteChannel ?? null,
          emailBounced: inv.emailBounced ?? false,
          recommendedChannel: schedule.recommendedChannel ?? null,
          invitedAt: schedule.sentAt,
          lastChasedAt: schedule.lastChasedAt,
          nextChaseDueAt: schedule.nextChaseDueAt,
          dueBucket: schedule.dueBucket,
          notes: inv.specialRequests ?? null,
        });
      }
    }

    const needsChaseCount =
      firstChaseDueCount + secondChaseDueCount + finalChaseDueCount;

    const depositOverdue = isPaymentOverdue(
      ev.depositDueDate,
      ev.depositPaid,
      now,
    );
    const balanceOverdue = isPaymentOverdue(
      ev.balanceDueDate,
      ev.balancePaid,
      now,
    );

    return {
      id: ev.id,
      title: ev.title,
      locale: ev.locale,
      eventDate: ev.eventDate.toISOString(),
      venueName: ev.venueName ?? null,
      status: ev.status,
      confirmedGuestCount: cap.confirmedGuestCount,
      guestCapacity: cap.guestCapacity,
      inviteeCount: invs.length,
      notInvitedCount,
      awaitingReplyCount: awaitingReplyInvites.length,
      needsChaseCount,
      firstChaseDueCount,
      secondChaseDueCount,
      finalChaseDueCount,
      chaseCompleteCount,
      hasOverduePayment: depositOverdue || balanceOverdue,
    };
  });

  breakfastChasesDue.sort((a, b) => {
    if (a.dueBucket !== b.dueBucket) {
      return a.dueBucket === "overdue" ? -1 : 1;
    }
    const eventDiff =
      new Date(a.eventDate).getTime() - new Date(b.eventDate).getTime();
    if (eventDiff !== 0) return eventDiff;
    if (a.chaseNumber !== b.chaseNumber) return b.chaseNumber - a.chaseNumber;
    const dueDiff =
      new Date(a.nextChaseDueAt).getTime() -
      new Date(b.nextChaseDueAt).getTime();
    if (dueDiff !== 0) return dueDiff;
    return a.fullName.localeCompare(b.fullName);
  });

  const warmActiveItems = warmAllItems.filter(
    (w) => w.status === "active" || w.status === "waiting",
  );
  const warmListDue = warmActiveItems.filter(
    (w) => !w.folkPerson?.contactSuppressed && (w.dueBucket === "overdue" || w.dueBucket === "due_this_week"),
  );
  const warmListUpcomingCount = warmActiveItems.filter(
    (w) => w.dueBucket === "upcoming",
  ).length;

  const goldFollowUpActions: WeeklyGoldActionItem[] = actionRows
    .filter((a) => {
      if (ownerFilter !== "all" && a.ownerUserId !== ownerFilter) {
        return false;
      }
      if (a.folkPersonLinkId && personMap.get(a.folkPersonLinkId)?.contactSuppressed) return false;
      if (a.status === "needs_review") return true;
      return a.dueDate.getTime() <= endOfWeek.getTime();
    })
    .map((a) => {
      const acc = a.goldAccountId ? accountMap.get(a.goldAccountId) : undefined;
      const comp = acc ? companyMap.get(acc.folkCompanyLinkId) : undefined;
      const p = a.folkPersonLinkId ? personMap.get(a.folkPersonLinkId) : undefined;
      return {
        id: a.id,
        title: a.title,
        notes: a.notes ?? null,
        status: a.status,
        dueDate: a.dueDate.toISOString(),
        isOverdue: a.dueDate.getTime() < startOfToday.getTime(),
        ownerUserId: a.ownerUserId,
        ownerName: founderMap.get(a.ownerUserId) ?? "Unknown",
        goldAccountId: a.goldAccountId ?? null,
        companyName: comp?.name ?? null,
        personName: p?.fullName ?? null,
        folkPersonLinkId: a.folkPersonLinkId ?? null,
      };
    });

  const goldPriorityAccounts: WeeklyGoldPriorityAccount[] = goldNext.items.map(
    (item) => ({
      accountId: item.accountId,
      companyName: item.companyName,
      companyDomain: item.companyDomain,
      ownerUserId: item.ownerUserId,
      ownerName: item.ownerName,
      cueLabel: item.cue.label,
      cueTone: item.cue.tone,
      primaryContactName: item.primaryContact?.fullName ?? null,
      primaryContactRole: item.primaryContact?.roleCategory ?? null,
      primaryContactEmail: item.primaryContact?.email ?? null,
      primaryContactLinkedinUrl: item.primaryContact?.personLinkId
        ? personMap.get(item.primaryContact.personLinkId)?.linkedinUrl ?? null
        : null,
      latestSignalTitle: item.latestSignal?.title ?? null,
      latestSignalDate: item.latestSignal?.signalDate ?? null,
      lastActivityAt: item.lastActivityAt,
      daysSinceActivity: item.daysSinceActivity,
      openActionsCount: item.openActionsCount,
    }),
  );

  const proposalContextById = await buildProposalContextMap(
    db,
    activeProposalRows,
  );
  const reviewUrl =
    ownerFilter === "all" ? "/reviews?owner=all" : `/reviews?owner=${ownerFilter}`;
  const ownerScopedProposals = activeProposalRows.filter((p) =>
    matchesProposalOwnerFilter(
      proposalContextById[p.id]?.ownerUserIds,
      ownerFilter,
    ),
  );
  const pendingReviewsCount = ownerScopedProposals.filter(
    (p) => p.status === "pending_review",
  ).length;
  const conflictProposalsCount = ownerScopedProposals.filter(
    (p) => p.status === "conflict",
  ).length;
  const pendingReviewItems: WeeklyPendingReviewItem[] = ownerScopedProposals
    .slice(0, 15)
    .map((p) => ({
      id: p.id,
      summary: p.summary,
      status: p.status,
      targetSystem: p.targetSystem,
      entityType: p.entityType,
      createdAt: p.createdAt.toISOString(),
      links: proposalContextById[p.id]?.links ?? [],
      reviewUrl,
    }));

  return {
    generatedAt: now.toISOString(),
    weekEnding: endOfWeek.toISOString(),
    ownerUserId: ownerFilter,
    founders,
    pendingReviewsCount,
    conflictProposalsCount,
    pendingReviewItems,
    awaitingApprovalMessagesCount: Number(awaitingMsg?.value ?? 0),
    breakfasts,
    breakfastReplies,
    breakfastChasesDue,
    warmListDue,
    ...(params?.includePlanOptions ? {
      warmPlanOptions: warmActiveItems.map(w => ({
        id: w.id, fullName: w.fullName, companyOrRole: w.companyOrRole,
        nextAction: w.nextAction, ownerUserId: w.ownerUserId, dueBucket: w.dueBucket,
        suppressed: Boolean(w.folkPerson?.contactSuppressed),
      })),
    } : {}),
    warmListTotalActive: warmActiveItems.length,
    warmListUpcomingCount,
    goldFollowUpActions,
    goldPriorityAccounts,
  };
}
