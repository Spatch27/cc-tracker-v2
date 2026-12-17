import { createHash } from "node:crypto";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import {
  evaluateBreakfastChaseSchedule,
  type BreakfastInviteChannel,
} from "@/lib/breakfasts/rules";
import { ensureAllowlistedFounders } from "@/lib/founders";
import {
  classifyOutreachActivityMeaning,
  resolveBreakfastAcceptedAt,
  type BreakfastInvitationHistoryLike,
  type OutreachActivityLike,
} from "@/lib/relationships/meaningful-activity";

export const RECENT_INBOUND_REPLY_DAYS = 14;
export const OTHER_FOUNDER_RECENT_CONTACT_DAYS = 14;
export const COMPANY_RECENT_ACTIVITY_DAYS = 21;
export const SYNC_STALE_HOURS = 36;

export type WarningLevel = "block" | "review" | "info";

export type RelationshipWarningCode =
  | "CONTACT_SUPPRESSED"
  | "EMAIL_BOUNCED"
  | "APPROVAL_REQUIRED"
  | "SUBSTANTIVE_INBOUND_REPLY"
  | "OTHER_FOUNDER_RECENT_CONTACT"
  | "OTHER_FOUNDER_OPEN_ACTION"
  | "STALE_CHASE_AFTER_CONVERSATION"
  | "IDENTITY_CONFLICT"
  | "BREAKFAST_RESPONSE_CONFLICT"
  | "CROSS_LIST_MEMBERSHIP"
  | "UPCOMING_BREAKFAST"
  | "COMPANY_RECENT_ACTIVITY"
  | "WARM_INTRO_ROUTE"
  | "RECENT_ROLE_OR_COMPANY_CHANGE"
  | "SYNC_STALE_OR_INCOMPLETE";

export interface RelationshipWarning {
  level: WarningLevel;
  code: RelationshipWarningCode;
  fingerprint: string;
  dismissible: boolean;
  summary: string;
  who: string | null;
  when: string | null;
  why: string;
  evidenceUrl: string | null;
}

export interface EvaluateWarningsInput {
  now?: Date;
  viewingFounderId?: string | null;
  intendedChannel?: string | null;
  intendedRecipientAddress?: string | null;
  intendedBreakfastEventId?: string | null;
  requiresApprovalGate?: boolean;
  person: {
    id: string;
    folkPersonId?: string | null;
    fullName: string;
    email?: string | null;
    folkCompanyLinkId?: string | null;
    companyName?: string | null;
    contactSuppressed: boolean;
    suppressionReason?: string | null;
    bouncedEmailAddress?: string | null;
    emailBouncedAt?: Date | null;
    lastInteractionsSyncAt?: Date | null;
    lastInteractionsSyncNote?: string | null;
    lastSyncedAt?: Date | null;
  };
  activities: readonly OutreachActivityLike[];
  invitations?: ReadonlyArray<{
    id: string;
    eventId: string;
    eventTitle: string;
    eventDate: Date;
    responseStatus: string;
    attendanceOutcome: string;
    chaseStatus: string;
    inviteChannel?: BreakfastInviteChannel | null;
    emailBounced?: boolean;
    invitedAt?: Date | null;
    lastChasedAt?: Date | null;
    acceptedAt?: Date | null;
    history?: readonly BreakfastInvitationHistoryLike[];
    updatedAt: Date;
  }>;
  goldMemberships?: ReadonlyArray<{
    goldAccountId: string;
    companyName: string;
    accountStatus: string;
    ownerUserId?: string | null;
    ownerName?: string | null;
    coverageStatus?: string | null;
  }>;
  warmEntries?: ReadonlyArray<{
    id: string;
    status: string;
    temperature: string;
    relationshipType: string;
    ownerUserId?: string | null;
    sharedWithBothFounders?: boolean;
    ownerName?: string | null;
    nextFollowUpDate?: Date | null;
    nextAction?: string | null;
  }>;
  followUpActions?: ReadonlyArray<{
    id: string;
    title: string;
    dueDate: Date;
    status: string;
    ownerUserId: string;
    ownerName?: string | null;
    createdAt?: Date;
  }>;
  companyColleagueActivities?: ReadonlyArray<{
    activityId: string;
    personLinkId: string;
    personName: string;
    ownerUserId?: string | null;
    ownerName?: string | null;
    channel: string;
    occurredAt: Date;
  }>;
  companyWarmIntros?: ReadonlyArray<{
    warmItemId: string;
    personLinkId: string;
    fullName: string;
    jobTitle?: string | null;
    ownerName?: string | null;
    temperature: string;
    relationshipType: string;
  }>;
  openConflictCount?: number;
}

function buildFingerprint(code: string, parts: Array<string | null | undefined>): string {
  const normalized = [code, ...parts.map((p) => p ?? "")].join("|");
  return createHash("sha256").update(normalized).digest("hex").slice(0, 24);
}

function formatDaysAgoLabel(date: Date, now: Date): string {
  const diffDays = Math.max(
    0,
    Math.floor((now.getTime() - date.getTime()) / (24 * 60 * 60 * 1000)),
  );
  if (diffDays === 0) return "today";
  if (diffDays === 1) return "yesterday";
  return `${diffDays} days ago`;
}

/**
 * Pure deterministic evaluator for cross-list and cross-founder warnings across
 * Gold Lists, CMO Breakfasts, and Warm List.
 */
export function evaluateRelationshipWarnings(
  input: EvaluateWarningsInput,
): RelationshipWarning[] {
  const now = input.now ?? new Date();
  const warnings: RelationshipWarning[] = [];
  const p = input.person;
  const contactUrl = `/contacts/${p.id}`;
  const intendedChannel = input.intendedChannel?.trim().toLowerCase() ?? null;
  const intendedEmail =
    (input.intendedRecipientAddress ?? p.email ?? "").trim().toLowerCase() || null;

  // -------------------------------------------------------------------------
  // LEVEL 1 — BLOCK (never dismissible)
  // -------------------------------------------------------------------------
  if (p.contactSuppressed) {
    warnings.push({
      level: "block",
      code: "CONTACT_SUPPRESSED",
      fingerprint: buildFingerprint("CONTACT_SUPPRESSED", [
        p.id,
        p.suppressionReason,
      ]),
      dismissible: false,
      summary: `${p.fullName} is marked Do Not Contact`,
      who: p.fullName,
      when: null,
      why: p.suppressionReason?.trim()
        ? `Suppressed (${p.suppressionReason.trim()}). All outbound drafts and approvals are blocked.`
        : "Suppressed in tracker governance. All outbound outreach is blocked.",
      evidenceUrl: contactUrl,
    });
  }

  const bouncedAddress = p.bouncedEmailAddress?.trim().toLowerCase() || null;
  const normalizedPersonEmail = p.email?.trim().toLowerCase() || null;
  const hasBouncedInvitation = (input.invitations ?? []).some(
    (inv) => Boolean(inv.emailBounced),
  );
  const isKnownBouncedTarget =
    intendedChannel === "email" &&
    Boolean(
      (bouncedAddress && intendedEmail && bouncedAddress === intendedEmail) ||
        (!bouncedAddress &&
          hasBouncedInvitation &&
          normalizedPersonEmail &&
          intendedEmail === normalizedPersonEmail),
    );
  if (isKnownBouncedTarget) {
    const failedAddress = bouncedAddress ?? intendedEmail ?? "recorded email";
    warnings.push({
      level: "block",
      code: "EMAIL_BOUNCED",
      fingerprint: buildFingerprint("EMAIL_BOUNCED", [p.id, failedAddress]),
      dismissible: false,
      summary: `Known bounced email address (${failedAddress})`,
      who: p.fullName,
      when: p.emailBouncedAt ? p.emailBouncedAt.toISOString() : null,
      why: `Previous delivery failed to ${failedAddress}. Choose LinkedIn, phone, postcard, or update the email in Folk first.`,
      evidenceUrl: contactUrl,
    });
  }

  if (input.requiresApprovalGate) {
    warnings.push({
      level: "block",
      code: "APPROVAL_REQUIRED",
      fingerprint: buildFingerprint("APPROVAL_REQUIRED", [p.id]),
      dismissible: false,
      summary: "Human approval required before external sending",
      who: p.fullName,
      when: null,
      why: "Agent-proposed messages remain blocked from execution until explicitly approved by a founder.",
      evidenceUrl: "/approvals",
    });
  }

  // Sort activities newest-first once
  const sortedActivities = [...input.activities].sort(
    (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime(),
  );

  // -------------------------------------------------------------------------
  // LEVEL 2 — REVIEW (dismissible per founder until evidence changes)
  // -------------------------------------------------------------------------
  const recentInboundCutoff = new Date(
    now.getTime() - RECENT_INBOUND_REPLY_DAYS * 24 * 60 * 60 * 1000,
  );
  const latestInbound = sortedActivities.find((act) => {
    const meaning = classifyOutreachActivityMeaning(act, now);
    return (
      meaning === "inbound_substantive" &&
      act.occurredAt >= recentInboundCutoff
    );
  });

  if (latestInbound) {
    warnings.push({
      level: "review",
      code: "SUBSTANTIVE_INBOUND_REPLY",
      fingerprint: buildFingerprint("SUBSTANTIVE_INBOUND_REPLY", [
        p.id,
        latestInbound.id,
        latestInbound.occurredAt.toISOString(),
      ]),
      dismissible: true,
      summary: `${p.fullName} replied ${formatDaysAgoLabel(latestInbound.occurredAt, now)}`,
      who: latestInbound.ownerName ?? p.fullName,
      when: latestInbound.occurredAt.toISOString(),
      why: latestInbound.subject?.trim()
        ? `Substantive inbound reply ("${latestInbound.subject.trim()}") should be reviewed before sending automated or routine follow-ups.`
        : "Substantive inbound reply recorded recently — review conversation before sending another outreach.",
      evidenceUrl: contactUrl,
    });
  }

  if (input.viewingFounderId) {
    const otherFounderCutoff = new Date(
      now.getTime() - OTHER_FOUNDER_RECENT_CONTACT_DAYS * 24 * 60 * 60 * 1000,
    );
    const otherRecent = sortedActivities.find((act) => {
      if (!act.ownerUserId || act.ownerUserId === input.viewingFounderId) {
        return false;
      }
      if (act.occurredAt < otherFounderCutoff) return false;
      const meaning = classifyOutreachActivityMeaning(act, now);
      return (
        meaning === "outbound_sent" ||
        meaning === "outbound_attempted" ||
        meaning === "meeting_held"
      );
    });

    if (otherRecent) {
      const actorLabel = otherRecent.ownerName?.trim() || "The other founder";
      warnings.push({
        level: "review",
        code: "OTHER_FOUNDER_RECENT_CONTACT",
        fingerprint: buildFingerprint("OTHER_FOUNDER_RECENT_CONTACT", [
          p.id,
          otherRecent.id,
          otherRecent.ownerUserId,
        ]),
        dismissible: true,
        summary: `${actorLabel} contacted ${p.fullName} ${formatDaysAgoLabel(otherRecent.occurredAt, now)} via ${otherRecent.channel}`,
        who: actorLabel,
        when: otherRecent.occurredAt.toISOString(),
        why: "Coordinate with the other founder before sending separate outreach to avoid overlapping messages.",
        evidenceUrl: contactUrl,
      });
    }

    const otherOpenAction = (input.followUpActions ?? []).find(
      (a) =>
        (a.status === "open" || a.status === "needs_review") &&
        a.ownerUserId !== input.viewingFounderId,
    );
    if (otherOpenAction) {
      const ownerLabel = otherOpenAction.ownerName?.trim() || "The other founder";
      warnings.push({
        level: "review",
        code: "OTHER_FOUNDER_OPEN_ACTION",
        fingerprint: buildFingerprint("OTHER_FOUNDER_OPEN_ACTION", [
          p.id,
          otherOpenAction.id,
          otherOpenAction.dueDate.toISOString(),
        ]),
        dismissible: true,
        summary: `${ownerLabel} already owns an open action ("${otherOpenAction.title}")`,
        who: ownerLabel,
        when: otherOpenAction.dueDate.toISOString(),
        why: "Check existing action ownership before scheduling or sending competing outreach.",
        evidenceUrl: "/actions",
      });
    }
  }

  // Detect stale planned chase or open action that predates a newer substantive conversation
  const latestMeaningful = sortedActivities.find((act) => {
    const meaning = classifyOutreachActivityMeaning(act, now);
    return (
      meaning === "inbound_substantive" ||
      meaning === "meeting_held" ||
      meaning === "outbound_sent"
    );
  });
  if (latestMeaningful) {
    const activeBreakfastChase = (input.invitations ?? []).find((inv) => {
      if (inv.responseStatus !== "no_response") return false;
      const sched = evaluateBreakfastChaseSchedule(inv, now);
      if (!sched.eligible || sched.chaseComplete) return false;
      const anchor = inv.lastChasedAt ?? inv.invitedAt ?? null;
      if (!anchor) return false;
      return latestMeaningful.occurredAt.getTime() > anchor.getTime();
    });
    const staleOpenFollowUp = (input.followUpActions ?? []).find(
      (fu) =>
        fu.status === "open" &&
        fu.createdAt &&
        latestMeaningful.occurredAt.getTime() > fu.createdAt.getTime(),
    );
    if (activeBreakfastChase) {
      warnings.push({
        level: "review",
        code: "STALE_CHASE_AFTER_CONVERSATION",
        fingerprint: buildFingerprint("STALE_CHASE_AFTER_CONVERSATION", [
          p.id,
          activeBreakfastChase.id,
          latestMeaningful.id,
        ]),
        dismissible: true,
        summary: `Breakfast chase on "${activeBreakfastChase.eventTitle}" may be stale after newer activity`,
        who: latestMeaningful.ownerName ?? p.fullName,
        when: latestMeaningful.occurredAt.toISOString(),
        why: `A newer ${latestMeaningful.channel} ${latestMeaningful.direction} interaction occurred after the last breakfast invite/chase.`,
        evidenceUrl: `/breakfasts/${activeBreakfastChase.eventId}`,
      });
    } else if (staleOpenFollowUp) {
      warnings.push({
        level: "review",
        code: "STALE_CHASE_AFTER_CONVERSATION",
        fingerprint: buildFingerprint("STALE_CHASE_AFTER_CONVERSATION", [
          p.id,
          staleOpenFollowUp.id,
          latestMeaningful.id,
        ]),
        dismissible: true,
        summary: `Follow-up "${staleOpenFollowUp.title}" predates newer conversation`,
        who: staleOpenFollowUp.ownerName ?? p.fullName,
        when: latestMeaningful.occurredAt.toISOString(),
        why: "Review whether this follow-up is still appropriate following more recent contact.",
        evidenceUrl: contactUrl,
      });
    }
  }

  if ((input.openConflictCount ?? 0) > 0) {
    warnings.push({
      level: "review",
      code: "IDENTITY_CONFLICT",
      fingerprint: buildFingerprint("IDENTITY_CONFLICT", [
        p.id,
        String(input.openConflictCount),
      ]),
      dismissible: true,
      summary: `${input.openConflictCount} unresolved identity or CRM conflict(s) in Review Queue`,
      who: p.fullName,
      when: null,
      why: "Role, email, or company details may have changed in Folk; verify before outreach.",
      evidenceUrl: "/reviews",
    });
  }

  if (input.intendedBreakfastEventId) {
    const conflictingInvite = (input.invitations ?? []).find(
      (inv) =>
        inv.eventId === input.intendedBreakfastEventId &&
        (inv.responseStatus === "accepted" || inv.responseStatus === "declined"),
    );
    if (conflictingInvite) {
      const responseTimestamp =
        conflictingInvite.responseStatus === "accepted"
          ? resolveBreakfastAcceptedAt(conflictingInvite)
          : null;
      warnings.push({
        level: "review",
        code: "BREAKFAST_RESPONSE_CONFLICT",
        fingerprint: buildFingerprint("BREAKFAST_RESPONSE_CONFLICT", [
          p.id,
          conflictingInvite.eventId,
          conflictingInvite.responseStatus,
        ]),
        dismissible: true,
        summary: `Already marked "${conflictingInvite.responseStatus}" for ${conflictingInvite.eventTitle}`,
        who: p.fullName,
        when: responseTimestamp ? responseTimestamp.toISOString() : null,
        why: "Check breakfast response before sending another invitation or chase for the same event.",
        evidenceUrl: `/breakfasts/${conflictingInvite.eventId}`,
      });
    }
  }

  // -------------------------------------------------------------------------
  // LEVEL 3 — INFORMATION (helpful commercial context, dismissible)
  // -------------------------------------------------------------------------
  const goldCount = (input.goldMemberships ?? []).filter(
    (g) => g.accountStatus === "active",
  ).length;
  const breakfastCount = (input.invitations ?? []).length;
  const warmCount = (input.warmEntries ?? []).filter(
    (w) => w.status === "active" || w.status === "waiting",
  ).length;

  const activeSections: string[] = [];
  if (goldCount > 0) activeSections.push("Gold List");
  if (breakfastCount > 0) activeSections.push("CMO Breakfasts");
  if (warmCount > 0) activeSections.push("Warm List");

  if (activeSections.length >= 2) {
    warnings.push({
      level: "info",
      code: "CROSS_LIST_MEMBERSHIP",
      fingerprint: buildFingerprint("CROSS_LIST_MEMBERSHIP", [
        p.id,
        activeSections.join(","),
      ]),
      dismissible: true,
      summary: `Active across ${activeSections.join(" · ")}`,
      who: p.fullName,
      when: null,
      why: "This contact spans multiple commercial workflows — review combined history before drafting outreach.",
      evidenceUrl: contactUrl,
    });
  }

  const upcomingInvites = (input.invitations ?? []).filter(
    (inv) =>
      inv.eventDate.getTime() >= now.getTime() - 24 * 60 * 60 * 1000 &&
      (inv.responseStatus === "accepted" ||
        inv.responseStatus === "no_response" ||
        inv.responseStatus === "maybe"),
  );
  if (upcomingInvites.length > 0) {
    const nextInv = upcomingInvites[0];
    warnings.push({
      level: "info",
      code: "UPCOMING_BREAKFAST",
      fingerprint: buildFingerprint("UPCOMING_BREAKFAST", [
        p.id,
        nextInv.eventId,
        nextInv.responseStatus,
      ]),
      dismissible: true,
      summary: `${nextInv.responseStatus === "accepted" ? "Attending" : "Invited to"} ${nextInv.eventTitle}`,
      who: p.fullName,
      when: nextInv.eventDate.toISOString(),
      why: "Useful event context for upcoming outreach (does not block Gold or Warm outreach).",
      evidenceUrl: `/breakfasts/${nextInv.eventId}`,
    });
  }

  const hasFormerGold = (input.goldMemberships ?? []).some(
    (g) => g.coverageStatus === "former",
  );
  if (hasFormerGold) {
    warnings.push({
      level: "info",
      code: "RECENT_ROLE_OR_COMPANY_CHANGE",
      fingerprint: buildFingerprint("RECENT_ROLE_OR_COMPANY_CHANGE", [p.id]),
      dismissible: true,
      summary: "Marked as former contact on a Gold account",
      who: p.fullName,
      when: null,
      why: "Historical activity at their previous employer stays isolated from any new company.",
      evidenceUrl: contactUrl,
    });
  }

  const companyCutoff = new Date(
    now.getTime() - COMPANY_RECENT_ACTIVITY_DAYS * 24 * 60 * 60 * 1000,
  );
  const recentColleague = (input.companyColleagueActivities ?? [])
    .filter((a) => a.personLinkId !== p.id && a.occurredAt >= companyCutoff)
    .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0];
  if (recentColleague) {
    const whoLabel = recentColleague.ownerName?.trim() || "A founder";
    warnings.push({
      level: "info",
      code: "COMPANY_RECENT_ACTIVITY",
      fingerprint: buildFingerprint("COMPANY_RECENT_ACTIVITY", [
        p.id,
        recentColleague.activityId,
      ]),
      dismissible: true,
      summary: `${whoLabel} contacted colleague ${recentColleague.personName} at ${p.companyName ?? "this company"} ${formatDaysAgoLabel(recentColleague.occurredAt, now)}`,
      who: whoLabel,
      when: recentColleague.occurredAt.toISOString(),
      why: "Awareness of parallel outreach within the same organisation without blocking this contact.",
      evidenceUrl: `/contacts/${recentColleague.personLinkId}`,
    });
  }

  const warmIntro = (input.companyWarmIntros ?? []).find(
    (w) => w.personLinkId !== p.id,
  );
  if (warmIntro) {
    const ownerLabel = warmIntro.ownerName?.trim() || "A founder";
    warnings.push({
      level: "info",
      code: "WARM_INTRO_ROUTE",
      fingerprint: buildFingerprint("WARM_INTRO_ROUTE", [
        p.id,
        warmIntro.warmItemId,
      ]),
      dismissible: true,
      summary: `${ownerLabel} has an existing warm relationship with ${warmIntro.fullName}${warmIntro.jobTitle ? ` (${warmIntro.jobTitle})` : ""} at ${p.companyName ?? "this organisation"}`,
      who: warmIntro.fullName,
      when: null,
      why: "Confirmed Warm List relationship at the same organisation — may be worth checking before cold outreach.",
      evidenceUrl: `/contacts/${warmIntro.personLinkId}`,
    });
  }

  const staleSyncCutoff = new Date(
    now.getTime() - SYNC_STALE_HOURS * 60 * 60 * 1000,
  );
  const syncNote = p.lastInteractionsSyncNote?.trim() ?? "";
  const isSyncFailed =
    syncNote.startsWith("Failed ") || syncNote.startsWith("Partial ");
  if (
    p.folkPersonId &&
    (!p.lastInteractionsSyncAt ||
      p.lastInteractionsSyncAt < staleSyncCutoff ||
      isSyncFailed)
  ) {
    warnings.push({
      level: "info",
      code: "SYNC_STALE_OR_INCOMPLETE",
      fingerprint: buildFingerprint("SYNC_STALE_OR_INCOMPLETE", [
        p.id,
        p.lastInteractionsSyncAt?.toISOString() ?? "never",
        isSyncFailed ? "err" : "stale",
      ]),
      dismissible: true,
      summary: isSyncFailed
        ? "Last Folk interaction sync failed or was incomplete"
        : p.lastInteractionsSyncAt
          ? "Folk interaction sync is more than 36 hours old"
          : "Folk interactions have not been synced for this contact yet",
      who: p.fullName,
      when: p.lastInteractionsSyncAt?.toISOString() ?? null,
      why: "Absence of logged Folk interactions may reflect incomplete syncing rather than genuine inactivity.",
      evidenceUrl: contactUrl,
    });
  }

  // Always order: BLOCK -> REVIEW -> INFO
  const rank: Record<WarningLevel, number> = { block: 0, review: 1, info: 2 };
  return warnings.sort((a, b) => rank[a.level] - rank[b.level]);
}

export async function listAcknowledgedFingerprints(
  db: AppDatabase,
  params: { userId: string | null | undefined; scopeKey: string },
): Promise<Set<string>> {
  if (!params.userId) return new Set();
  const rows = await db
    .select({
      warningCode: schema.warningAcknowledgements.warningCode,
      fingerprint: schema.warningAcknowledgements.fingerprint,
    })
    .from(schema.warningAcknowledgements)
    .where(
      and(
        eq(schema.warningAcknowledgements.userId, params.userId),
        eq(schema.warningAcknowledgements.scopeKey, params.scopeKey),
      ),
    );
  return new Set(rows.map((r) => `${r.warningCode}:${r.fingerprint}`));
}

export async function acknowledgeWarning(
  db: AppDatabase,
  params: {
    userId: string;
    scopeKey: string;
    warningCode: string;
    fingerprint: string;
  },
): Promise<void> {
  await db
    .insert(schema.warningAcknowledgements)
    .values({
      userId: params.userId,
      scopeKey: params.scopeKey,
      warningCode: params.warningCode,
      fingerprint: params.fingerprint,
    })
    .onConflictDoNothing({
      target: [
        schema.warningAcknowledgements.userId,
        schema.warningAcknowledgements.scopeKey,
        schema.warningAcknowledgements.warningCode,
        schema.warningAcknowledgements.fingerprint,
      ],
    });
}

export async function unacknowledgeWarning(
  db: AppDatabase,
  params: {
    userId: string;
    scopeKey: string;
    warningCode: string;
    fingerprint: string;
  },
): Promise<void> {
  await db
    .delete(schema.warningAcknowledgements)
    .where(
      and(
        eq(schema.warningAcknowledgements.userId, params.userId),
        eq(schema.warningAcknowledgements.scopeKey, params.scopeKey),
        eq(schema.warningAcknowledgements.warningCode, params.warningCode),
        eq(schema.warningAcknowledgements.fingerprint, params.fingerprint),
      ),
    );
}

/**
 * Loads relationship warnings for any linked contact directly from the database,
 * filtering out advisory warnings acknowledged by the viewing founder while preserving
 * all Level 1 Block warnings.
 */
export async function loadContactRelationshipWarnings(
  db: AppDatabase,
  params: {
    folkPersonLinkId: string;
    viewingFounderId?: string | null;
    intendedChannel?: string | null;
    intendedRecipientAddress?: string | null;
    intendedBreakfastEventId?: string | null;
    includeDismissed?: boolean;
    now?: Date;
  },
): Promise<{
  warnings: RelationshipWarning[];
  dismissedCount: number;
}> {
  const [person] = await db
    .select()
    .from(schema.folkPeopleLink)
    .where(eq(schema.folkPeopleLink.id, params.folkPersonLinkId))
    .limit(1);

  if (!person) {
    return { warnings: [], dismissedCount: 0 };
  }

  const [
    founders,
    companyRows,
    directActivities,
    participantRows,
    invitations,
    goldContactRows,
    warmRows,
    followUps,
    openProposals,
    acknowledgedKeys,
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
      .from(schema.outreachActivities)
      .where(eq(schema.outreachActivities.folkPersonLinkId, person.id))
      .orderBy(desc(schema.outreachActivities.occurredAt))
      .limit(40),
    db
      .select({ activityId: schema.outreachActivityParticipants.activityId })
      .from(schema.outreachActivityParticipants)
      .where(eq(schema.outreachActivityParticipants.folkPersonLinkId, person.id))
      .limit(40)
      .catch(() => []),
    db
      .select()
      .from(schema.breakfastInvitations)
      .where(eq(schema.breakfastInvitations.folkPersonLinkId, person.id)),
    db
      .select({
        goldAccountId: schema.goldAccounts.id,
        companyName: schema.folkCompaniesLink.name,
        accountStatus: schema.goldAccounts.status,
        ownerUserId: schema.goldAccounts.ownerUserId,
        coverageStatus: schema.goldAccountContacts.coverageStatus,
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
    db
      .select()
      .from(schema.warmListItems)
      .where(eq(schema.warmListItems.folkPersonLinkId, person.id)),
    db
      .select()
      .from(schema.followUpActions)
      .where(eq(schema.followUpActions.folkPersonLinkId, person.id)),
    db
      .select({ id: schema.changeProposals.id })
      .from(schema.changeProposals)
      .where(
        and(
          eq(schema.changeProposals.folkRecordId, person.folkPersonId),
          inArray(schema.changeProposals.status, ["pending_review", "conflict"]),
        ),
      ),
    listAcknowledgedFingerprints(db, {
      userId: params.viewingFounderId,
      scopeKey: `contact:${person.id}`,
    }),
  ]);

  const founderNameById = new Map(
    founders.map((f) => [f.id, f.name ?? f.email]),
  );

  // Merge direct + participant-table activities (deduped by id)
  const extraActIds = participantRows
    .map((r) => r.activityId)
    .filter((id) => !directActivities.some((a) => a.id === id));
  const extraActs =
    extraActIds.length > 0
      ? await db
          .select()
          .from(schema.outreachActivities)
          .where(inArray(schema.outreachActivities.id, extraActIds))
      : [];
  const mergedActivities = [...directActivities, ...extraActs];

  const eventIds = Array.from(new Set(invitations.map((i) => i.eventId)));
  const invitationIds = invitations.map((i) => i.id);
  const [events, invitationHistoryRows] = await Promise.all([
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
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const historyByInvitationId = new Map<
    string,
    BreakfastInvitationHistoryLike[]
  >();
  for (const h of invitationHistoryRows) {
    const arr = historyByInvitationId.get(h.invitationId) ?? [];
    arr.push({
      previousResponseStatus: h.previousResponseStatus,
      newResponseStatus: h.newResponseStatus,
      createdAt: h.createdAt,
    });
    historyByInvitationId.set(h.invitationId, arr);
  }

  // Company-level colleagues & warm intro routes (confirmed company only)
  const company = companyRows[0] ?? null;
  let colleagueActs: EvaluateWarningsInput["companyColleagueActivities"] = [];
  let companyWarmIntros: EvaluateWarningsInput["companyWarmIntros"] = [];

  if (person.folkCompanyLinkId) {
    const companyPeople = await db
      .select({
        id: schema.folkPeopleLink.id,
        fullName: schema.folkPeopleLink.fullName,
        jobTitle: schema.folkPeopleLink.jobTitle,
      })
      .from(schema.folkPeopleLink)
      .where(eq(schema.folkPeopleLink.folkCompanyLinkId, person.folkCompanyLinkId));

    const otherIds = companyPeople
      .map((cp) => cp.id)
      .filter((id) => id !== person.id);
    const otherNameMap = new Map(companyPeople.map((cp) => [cp.id, cp]));

    if (otherIds.length > 0) {
      const [colActs, colWarms] = await Promise.all([
        db
          .select()
          .from(schema.outreachActivities)
          .where(
            and(
              inArray(schema.outreachActivities.folkPersonLinkId, otherIds),
              or(
                eq(schema.outreachActivities.companyLinkIdAtTime, person.folkCompanyLinkId),
                eq(schema.outreachActivities.direction, "outbound"),
                eq(schema.outreachActivities.direction, "inbound"),
              ),
            ),
          )
          .orderBy(desc(schema.outreachActivities.occurredAt))
          .limit(20),
        db
          .select()
          .from(schema.warmListItems)
          .where(
            and(
              inArray(schema.warmListItems.folkPersonLinkId, otherIds),
              inArray(schema.warmListItems.status, ["active", "waiting"]),
            ),
          ),
      ]);

      colleagueActs = colActs
        .filter(
          (a) =>
            Boolean(a.folkPersonLinkId) &&
            (!a.companyLinkIdAtTime ||
              a.companyLinkIdAtTime === person.folkCompanyLinkId),
        )
        .map((a) => ({
          activityId: a.id,
          personLinkId: a.folkPersonLinkId!,
          personName: otherNameMap.get(a.folkPersonLinkId!)?.fullName ?? "Colleague",
          ownerUserId: a.ownerUserId,
          ownerName: a.ownerUserId
            ? founderNameById.get(a.ownerUserId) ?? null
            : null,
          channel: a.channel,
          occurredAt: a.occurredAt,
        }));

      companyWarmIntros = colWarms
        .filter((w) => Boolean(w.folkPersonLinkId))
        .map((w) => ({
          warmItemId: w.id,
          personLinkId: w.folkPersonLinkId!,
          fullName: w.fullName,
          jobTitle: otherNameMap.get(w.folkPersonLinkId!)?.jobTitle ?? null,
          ownerName: w.sharedWithBothFounders
            ? "Tim & Ben"
            : w.ownerUserId
              ? founderNameById.get(w.ownerUserId) ?? null
              : null,
          temperature: w.temperature,
          relationshipType: w.relationshipType,
        }));
    }
  }

  const allWarnings = evaluateRelationshipWarnings({
    now: params.now,
    viewingFounderId: params.viewingFounderId,
    intendedChannel: params.intendedChannel,
    intendedRecipientAddress: params.intendedRecipientAddress,
    intendedBreakfastEventId: params.intendedBreakfastEventId,
    person: {
      id: person.id,
      folkPersonId: person.folkPersonId,
      fullName: person.fullName,
      email: person.email,
      folkCompanyLinkId: person.folkCompanyLinkId,
      companyName: company?.name ?? null,
      contactSuppressed: person.contactSuppressed,
      suppressionReason: person.suppressionReason,
      bouncedEmailAddress: person.bouncedEmailAddress,
      emailBouncedAt: person.emailBouncedAt,
      lastInteractionsSyncAt: person.lastInteractionsSyncAt,
      lastInteractionsSyncNote: person.lastInteractionsSyncNote,
      lastSyncedAt: person.lastSyncedAt,
    },
    activities: mergedActivities.map((a) => ({
      ...a,
      ownerName: a.ownerUserId
        ? founderNameById.get(a.ownerUserId) ?? null
        : null,
    })),
    invitations: invitations
      .map((inv) => {
        const ev = eventMap.get(inv.eventId);
        if (!ev) return null;
        return {
          id: inv.id,
          eventId: ev.id,
          eventTitle: ev.title,
          eventDate: ev.eventDate,
          responseStatus: inv.responseStatus,
          attendanceOutcome: inv.attendanceOutcome,
          chaseStatus: inv.chaseStatus,
          inviteChannel: inv.inviteChannel,
          emailBounced: inv.emailBounced,
          invitedAt: inv.invitedAt,
          lastChasedAt: inv.lastChasedAt,
          history: historyByInvitationId.get(inv.id) ?? [],
          updatedAt: inv.updatedAt,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
    goldMemberships: goldContactRows.map((g) => ({
      ...g,
      ownerName: founderNameById.get(g.ownerUserId) ?? null,
    })),
    warmEntries: warmRows.map((w) => ({
      ...w,
      ownerName: w.sharedWithBothFounders
        ? "Tim & Ben"
        : w.ownerUserId
          ? founderNameById.get(w.ownerUserId) ?? null
          : null,
    })),
    followUpActions: followUps.map((f) => ({
      ...f,
      ownerName: founderNameById.get(f.ownerUserId) ?? null,
    })),
    companyColleagueActivities: colleagueActs,
    companyWarmIntros,
    openConflictCount: openProposals.length,
  });

  if (params.includeDismissed) {
    return { warnings: allWarnings, dismissedCount: 0 };
  }

  let dismissedCount = 0;
  const visible = allWarnings.filter((w) => {
    if (!w.dismissible) return true;
    const isAck = acknowledgedKeys.has(`${w.code}:${w.fingerprint}`);
    if (isAck) {
      dismissedCount += 1;
      return false;
    }
    return true;
  });

  return { warnings: visible, dismissedCount };
}

export interface BatchWarningRequest {
  key?: string;
  folkPersonLinkId: string;
  intendedChannel?: string | null;
  intendedRecipientAddress?: string | null;
  intendedBreakfastEventId?: string | null;
  requiresApprovalGate?: boolean;
}

/**
 * Loads relationship warnings for a batch of contacts (e.g. a Breakfast event,
 * Warm List, Gold Account contacts, or Message Approvals queue) in a bounded set
 * of parallel queries, applying identical rules and per-founder acknowledgements.
 */
export async function loadBatchContactRelationshipWarnings(
  db: AppDatabase,
  params: {
    folkPersonLinkIds?: readonly string[];
    items?: readonly BatchWarningRequest[];
    viewingFounderId?: string | null;
    intendedChannel?: string | null;
    intendedBreakfastEventId?: string | null;
    includeDismissed?: boolean;
    now?: Date;
  },
): Promise<Map<string, { warnings: RelationshipWarning[]; dismissedCount: number }>> {
  const requests: BatchWarningRequest[] = params.items
    ? [...params.items]
    : (params.folkPersonLinkIds ?? []).map((id) => ({
        key: id,
        folkPersonLinkId: id,
        intendedChannel: params.intendedChannel,
        intendedBreakfastEventId: params.intendedBreakfastEventId,
      }));

  const resultMap = new Map<
    string,
    { warnings: RelationshipWarning[]; dismissedCount: number }
  >();
  if (requests.length === 0) return resultMap;

  const uniquePersonIds = Array.from(
    new Set(requests.map((r) => r.folkPersonLinkId).filter(Boolean)),
  );
  if (uniquePersonIds.length === 0) return resultMap;

  const [
    founders,
    people,
    directActivities,
    participantRows,
    invitations,
    goldContactRows,
    warmRows,
    followUps,
    ackRows,
  ] = await Promise.all([
    ensureAllowlistedFounders(db),
    db
      .select()
      .from(schema.folkPeopleLink)
      .where(inArray(schema.folkPeopleLink.id, uniquePersonIds)),
    db
      .select()
      .from(schema.outreachActivities)
      .where(inArray(schema.outreachActivities.folkPersonLinkId, uniquePersonIds))
      .orderBy(desc(schema.outreachActivities.occurredAt)),
    db
      .select({
        activityId: schema.outreachActivityParticipants.activityId,
        folkPersonLinkId: schema.outreachActivityParticipants.folkPersonLinkId,
      })
      .from(schema.outreachActivityParticipants)
      .where(
        inArray(
          schema.outreachActivityParticipants.folkPersonLinkId,
          uniquePersonIds,
        ),
      )
      .catch(() => []),
    db
      .select()
      .from(schema.breakfastInvitations)
      .where(inArray(schema.breakfastInvitations.folkPersonLinkId, uniquePersonIds)),
    db
      .select({
        folkPersonLinkId: schema.goldAccountContacts.folkPersonLinkId,
        goldAccountId: schema.goldAccounts.id,
        companyName: schema.folkCompaniesLink.name,
        accountStatus: schema.goldAccounts.status,
        ownerUserId: schema.goldAccounts.ownerUserId,
        coverageStatus: schema.goldAccountContacts.coverageStatus,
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
      .where(
        inArray(schema.goldAccountContacts.folkPersonLinkId, uniquePersonIds),
      ),
    db
      .select()
      .from(schema.warmListItems)
      .where(inArray(schema.warmListItems.folkPersonLinkId, uniquePersonIds)),
    db
      .select()
      .from(schema.followUpActions)
      .where(inArray(schema.followUpActions.folkPersonLinkId, uniquePersonIds)),
    params.viewingFounderId && !params.includeDismissed
      ? db
          .select({
            scopeKey: schema.warningAcknowledgements.scopeKey,
            warningCode: schema.warningAcknowledgements.warningCode,
            fingerprint: schema.warningAcknowledgements.fingerprint,
          })
          .from(schema.warningAcknowledgements)
          .where(
            and(
              eq(schema.warningAcknowledgements.userId, params.viewingFounderId),
              inArray(
                schema.warningAcknowledgements.scopeKey,
                uniquePersonIds.map((id) => `contact:${id}`),
              ),
            ),
          )
      : Promise.resolve([]),
  ]);

  const founderNameById = new Map(
    founders.map((f) => [f.id, f.name ?? f.email]),
  );
  const personById = new Map(people.map((p) => [p.id, p]));
  const companyIds = Array.from(
    new Set(
      people
        .map((p) => p.folkCompanyLinkId)
        .filter((v): v is string => Boolean(v)),
    ),
  );
  const folkPersonIds = people.map((p) => p.folkPersonId).filter(Boolean);

  const directActivityById = new Map(directActivities.map((a) => [a.id, a]));
  const missingParticipantActIds = Array.from(
    new Set(
      participantRows
        .map((r) => r.activityId)
        .filter((id) => !directActivityById.has(id)),
    ),
  );
  const eventIds = Array.from(new Set(invitations.map((i) => i.eventId)));
  const invitationIds = invitations.map((i) => i.id);

  const [
    companies,
    extraParticipantActs,
    events,
    invitationHistoryRows,
    openProposals,
    companyColleagues,
  ] = await Promise.all([
    companyIds.length > 0
      ? db
          .select()
          .from(schema.folkCompaniesLink)
          .where(inArray(schema.folkCompaniesLink.id, companyIds))
      : Promise.resolve([]),
    missingParticipantActIds.length > 0
      ? db
          .select()
          .from(schema.outreachActivities)
          .where(inArray(schema.outreachActivities.id, missingParticipantActIds))
      : Promise.resolve([]),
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
    folkPersonIds.length > 0
      ? db
          .select({
            id: schema.changeProposals.id,
            folkRecordId: schema.changeProposals.folkRecordId,
          })
          .from(schema.changeProposals)
          .where(
            and(
              inArray(schema.changeProposals.folkRecordId, folkPersonIds),
              inArray(schema.changeProposals.status, [
                "pending_review",
                "conflict",
              ]),
            ),
          )
      : Promise.resolve([]),
    companyIds.length > 0
      ? db
          .select({
            id: schema.folkPeopleLink.id,
            folkCompanyLinkId: schema.folkPeopleLink.folkCompanyLinkId,
            fullName: schema.folkPeopleLink.fullName,
            jobTitle: schema.folkPeopleLink.jobTitle,
          })
          .from(schema.folkPeopleLink)
          .where(inArray(schema.folkPeopleLink.folkCompanyLinkId, companyIds))
      : Promise.resolve([]),
  ]);

  const colleagueIds = companyColleagues.map((c) => c.id);
  const [colleagueActsRaw, colleagueWarmRaw] = await Promise.all([
    colleagueIds.length > 0
      ? db
          .select()
          .from(schema.outreachActivities)
          .where(
            and(
              inArray(schema.outreachActivities.folkPersonLinkId, colleagueIds),
              or(
                eq(schema.outreachActivities.direction, "outbound"),
                eq(schema.outreachActivities.direction, "inbound"),
              ),
            ),
          )
          .orderBy(desc(schema.outreachActivities.occurredAt))
          .limit(Math.max(120, colleagueIds.length * 4))
      : Promise.resolve([]),
    colleagueIds.length > 0
      ? db
          .select()
          .from(schema.warmListItems)
          .where(
            and(
              inArray(schema.warmListItems.folkPersonLinkId, colleagueIds),
              inArray(schema.warmListItems.status, ["active", "waiting"]),
            ),
          )
      : Promise.resolve([]),
  ]);

  const companyById = new Map(companies.map((c) => [c.id, c]));
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const allActById = new Map<string, (typeof directActivities)[number]>(
    directActivityById,
  );
  for (const a of extraParticipantActs) allActById.set(a.id, a);

  const actsByPerson = new Map<string, Array<(typeof directActivities)[number]>>();
  const pushAct = (personId: string, act: (typeof directActivities)[number]) => {
    const arr = actsByPerson.get(personId) ?? [];
    if (!arr.some((x) => x.id === act.id)) arr.push(act);
    actsByPerson.set(personId, arr);
  };
  for (const act of directActivities) {
    if (act.folkPersonLinkId) pushAct(act.folkPersonLinkId, act);
  }
  for (const pRow of participantRows) {
    const act = allActById.get(pRow.activityId);
    if (act) pushAct(pRow.folkPersonLinkId, act);
  }

  const historyByInvitationId = new Map<
    string,
    BreakfastInvitationHistoryLike[]
  >();
  for (const h of invitationHistoryRows) {
    const arr = historyByInvitationId.get(h.invitationId) ?? [];
    arr.push({
      previousResponseStatus: h.previousResponseStatus,
      newResponseStatus: h.newResponseStatus,
      createdAt: h.createdAt,
    });
    historyByInvitationId.set(h.invitationId, arr);
  }

  const invsByPerson = new Map<string, Array<(typeof invitations)[number]>>();
  for (const inv of invitations) {
    const arr = invsByPerson.get(inv.folkPersonLinkId) ?? [];
    arr.push(inv);
    invsByPerson.set(inv.folkPersonLinkId, arr);
  }

  const goldByPerson = new Map<string, Array<(typeof goldContactRows)[number]>>();
  for (const gc of goldContactRows) {
    if (!gc.folkPersonLinkId) continue;
    const arr = goldByPerson.get(gc.folkPersonLinkId) ?? [];
    arr.push(gc);
    goldByPerson.set(gc.folkPersonLinkId, arr);
  }

  const warmByPerson = new Map<string, Array<(typeof warmRows)[number]>>();
  for (const w of warmRows) {
    if (!w.folkPersonLinkId) continue;
    const arr = warmByPerson.get(w.folkPersonLinkId) ?? [];
    arr.push(w);
    warmByPerson.set(w.folkPersonLinkId, arr);
  }

  const followUpsByPerson = new Map<string, Array<(typeof followUps)[number]>>();
  for (const f of followUps) {
    if (!f.folkPersonLinkId) continue;
    const arr = followUpsByPerson.get(f.folkPersonLinkId) ?? [];
    arr.push(f);
    followUpsByPerson.set(f.folkPersonLinkId, arr);
  }

  const conflictCountByFolkId = new Map<string, number>();
  for (const cp of openProposals) {
    if (!cp.folkRecordId) continue;
    conflictCountByFolkId.set(
      cp.folkRecordId,
      (conflictCountByFolkId.get(cp.folkRecordId) ?? 0) + 1,
    );
  }

  const ackByScope = new Map<string, Set<string>>();
  for (const a of ackRows) {
    const set = ackByScope.get(a.scopeKey) ?? new Set<string>();
    set.add(`${a.warningCode}:${a.fingerprint}`);
    ackByScope.set(a.scopeKey, set);
  }

  const colleaguesByCompany = new Map<
    string,
    Array<(typeof companyColleagues)[number]>
  >();
  const colleagueById = new Map(companyColleagues.map((c) => [c.id, c]));
  for (const col of companyColleagues) {
    if (!col.folkCompanyLinkId) continue;
    const arr = colleaguesByCompany.get(col.folkCompanyLinkId) ?? [];
    arr.push(col);
    colleaguesByCompany.set(col.folkCompanyLinkId, arr);
  }

  const colleagueActsByPerson = new Map<
    string,
    Array<(typeof colleagueActsRaw)[number]>
  >();
  for (const act of colleagueActsRaw) {
    if (!act.folkPersonLinkId) continue;
    const arr = colleagueActsByPerson.get(act.folkPersonLinkId) ?? [];
    arr.push(act);
    colleagueActsByPerson.set(act.folkPersonLinkId, arr);
  }

  const colleagueWarmsByPerson = new Map<
    string,
    Array<(typeof colleagueWarmRaw)[number]>
  >();
  for (const w of colleagueWarmRaw) {
    if (!w.folkPersonLinkId) continue;
    const arr = colleagueWarmsByPerson.get(w.folkPersonLinkId) ?? [];
    arr.push(w);
    colleagueWarmsByPerson.set(w.folkPersonLinkId, arr);
  }

  for (const req of requests) {
    const key = req.key ?? req.folkPersonLinkId;
    const person = personById.get(req.folkPersonLinkId);
    if (!person) {
      resultMap.set(key, { warnings: [], dismissedCount: 0 });
      continue;
    }

    const company = person.folkCompanyLinkId
      ? companyById.get(person.folkCompanyLinkId) ?? null
      : null;

    const colleagueActs: Array<
      NonNullable<EvaluateWarningsInput["companyColleagueActivities"]>[number]
    > = [];
    const companyWarmIntros: Array<
      NonNullable<EvaluateWarningsInput["companyWarmIntros"]>[number]
    > = [];

    if (person.folkCompanyLinkId) {
      const peers = (colleaguesByCompany.get(person.folkCompanyLinkId) ?? [])
        .filter((c) => c.id !== person.id);
      for (const peer of peers) {
        for (const a of colleagueActsByPerson.get(peer.id) ?? []) {
          if (
            a.companyLinkIdAtTime &&
            a.companyLinkIdAtTime !== person.folkCompanyLinkId
          ) {
            continue;
          }
          colleagueActs.push({
            activityId: a.id,
            personLinkId: peer.id,
            personName: colleagueById.get(peer.id)?.fullName ?? "Colleague",
            ownerUserId: a.ownerUserId,
            ownerName: a.ownerUserId
              ? founderNameById.get(a.ownerUserId) ?? null
              : null,
            channel: a.channel,
            occurredAt: a.occurredAt,
          });
        }
        for (const w of colleagueWarmsByPerson.get(peer.id) ?? []) {
          companyWarmIntros.push({
            warmItemId: w.id,
            personLinkId: peer.id,
            fullName: w.fullName,
            jobTitle: peer.jobTitle ?? null,
            ownerName: w.sharedWithBothFounders
              ? "Tim & Ben"
              : w.ownerUserId
                ? founderNameById.get(w.ownerUserId) ?? null
                : null,
            temperature: w.temperature,
            relationshipType: w.relationshipType,
          });
        }
      }
      colleagueActs.sort(
        (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime(),
      );
      if (colleagueActs.length > 20) colleagueActs.length = 20;
    }

    const personInvs = (invsByPerson.get(person.id) ?? [])
      .map((inv) => {
        const ev = eventMap.get(inv.eventId);
        if (!ev) return null;
        return {
          id: inv.id,
          eventId: ev.id,
          eventTitle: ev.title,
          eventDate: ev.eventDate,
          responseStatus: inv.responseStatus,
          attendanceOutcome: inv.attendanceOutcome,
          chaseStatus: inv.chaseStatus,
          inviteChannel: inv.inviteChannel,
          emailBounced: inv.emailBounced,
          invitedAt: inv.invitedAt,
          lastChasedAt: inv.lastChasedAt,
          history: historyByInvitationId.get(inv.id) ?? [],
          updatedAt: inv.updatedAt,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const allWarnings = evaluateRelationshipWarnings({
      now: params.now,
      viewingFounderId: params.viewingFounderId,
      intendedChannel: req.intendedChannel ?? params.intendedChannel,
      intendedRecipientAddress: req.intendedRecipientAddress,
      intendedBreakfastEventId:
        req.intendedBreakfastEventId ?? params.intendedBreakfastEventId,
      requiresApprovalGate: req.requiresApprovalGate,
      person: {
        id: person.id,
        folkPersonId: person.folkPersonId,
        fullName: person.fullName,
        email: person.email,
        folkCompanyLinkId: person.folkCompanyLinkId,
        companyName: company?.name ?? null,
        contactSuppressed: person.contactSuppressed,
        suppressionReason: person.suppressionReason,
        bouncedEmailAddress: person.bouncedEmailAddress,
        emailBouncedAt: person.emailBouncedAt,
        lastInteractionsSyncAt: person.lastInteractionsSyncAt,
        lastInteractionsSyncNote: person.lastInteractionsSyncNote,
        lastSyncedAt: person.lastSyncedAt,
      },
      activities: (actsByPerson.get(person.id) ?? []).map((a) => ({
        ...a,
        ownerName: a.ownerUserId
          ? founderNameById.get(a.ownerUserId) ?? null
          : null,
      })),
      invitations: personInvs,
      goldMemberships: (goldByPerson.get(person.id) ?? []).map((g) => ({
        ...g,
        ownerName: founderNameById.get(g.ownerUserId) ?? null,
      })),
      warmEntries: (warmByPerson.get(person.id) ?? []).map((w) => ({
        ...w,
        ownerName: w.sharedWithBothFounders
          ? "Tim & Ben"
          : w.ownerUserId
            ? founderNameById.get(w.ownerUserId) ?? null
            : null,
      })),
      followUpActions: (followUpsByPerson.get(person.id) ?? []).map((f) => ({
        ...f,
        ownerName: founderNameById.get(f.ownerUserId) ?? null,
      })),
      companyColleagueActivities: colleagueActs,
      companyWarmIntros,
      openConflictCount: conflictCountByFolkId.get(person.folkPersonId) ?? 0,
    });

    if (params.includeDismissed) {
      resultMap.set(key, { warnings: allWarnings, dismissedCount: 0 });
      continue;
    }

    const acked = ackByScope.get(`contact:${person.id}`) ?? new Set<string>();
    let dismissedCount = 0;
    const visible = allWarnings.filter((w) => {
      if (!w.dismissible) return true;
      if (acked.has(`${w.code}:${w.fingerprint}`)) {
        dismissedCount += 1;
        return false;
      }
      return true;
    });
    resultMap.set(key, { warnings: visible, dismissedCount });
  }

  return resultMap;
}
