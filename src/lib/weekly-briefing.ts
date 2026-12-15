import { asc, count, eq, inArray } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import {
  calculateBreakfastCapacity,
  isPaymentOverdue,
} from "@/lib/breakfasts/rules";
import { ensureAllowlistedFounders, type FounderOption } from "@/lib/founders";
import { getGoldAccountsNextActions } from "@/lib/gold-lists/queries";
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
  hasOverduePayment: boolean;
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

export interface WeeklyBriefingPayload {
  generatedAt: string;
  weekEnding: string;
  ownerUserId: string;
  founders: FounderOption[];
  pendingReviewsCount: number;
  conflictProposalsCount: number;
  awaitingApprovalMessagesCount: number;
  breakfasts: WeeklyBreakfastSummary[];
  warmListDue: SerializedWarmListItem[];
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
  },
): Promise<WeeklyBriefingPayload> {
  const now = params?.now ?? new Date();
  const startOfToday = getStartOfTodayUtc(now);
  const endOfWeek = getEndOfCurrentWeekUtc(now);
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
    [pendingProp],
    [conflictProp],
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
        linkedinUrl: schema.folkPeopleLink.linkedinUrl,
      })
      .from(schema.folkPeopleLink),
    db
      .select({ value: count() })
      .from(schema.changeProposals)
      .where(eq(schema.changeProposals.status, "pending_review")),
    db
      .select({ value: count() })
      .from(schema.changeProposals)
      .where(eq(schema.changeProposals.status, "conflict")),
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
      limit: 6,
      now,
    }),
  ]);

  const founderMap = new Map(founders.map((f) => [f.id, f.name]));
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const companyMap = new Map(companies.map((c) => [c.id, c]));
  const personMap = new Map(people.map((p) => [p.id, p]));

  const chaseCutoffMs = now.getTime() - 4 * 24 * 60 * 60 * 1000;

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
      (i) => i.responseStatus === "no_response",
    );
    const needsChaseCount = awaitingReplyInvites.filter(
      (i) =>
        i.chaseStatus === "invited" ||
        i.chaseStatus === "none" ||
        i.updatedAt.getTime() < chaseCutoffMs,
    ).length;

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
      hasOverduePayment: depositOverdue || balanceOverdue,
    };
  });

  const warmActiveItems = warmAllItems.filter(
    (w) => w.status === "active" || w.status === "waiting",
  );
  const warmListDue = warmActiveItems.filter(
    (w) => w.dueBucket === "overdue" || w.dueBucket === "due_this_week",
  );
  const warmListUpcomingCount = warmActiveItems.filter(
    (w) => w.dueBucket === "upcoming",
  ).length;

  const goldFollowUpActions: WeeklyGoldActionItem[] = actionRows
    .filter((a) => {
      if (ownerFilter !== "all" && a.ownerUserId !== ownerFilter) {
        return false;
      }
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

  return {
    generatedAt: now.toISOString(),
    weekEnding: endOfWeek.toISOString(),
    ownerUserId: ownerFilter,
    founders,
    pendingReviewsCount: Number(pendingProp?.value ?? 0),
    conflictProposalsCount: Number(conflictProp?.value ?? 0),
    awaitingApprovalMessagesCount: Number(awaitingMsg?.value ?? 0),
    breakfasts,
    warmListDue,
    warmListTotalActive: warmActiveItems.length,
    warmListUpcomingCount,
    goldFollowUpActions,
    goldPriorityAccounts,
  };
}
