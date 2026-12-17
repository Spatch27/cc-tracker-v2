import {
  classifyMeetingActivitySubtype,
  isAutomatedReplyInteraction,
  isBounceInteraction,
  isRealOutreachActivity,
} from "@/lib/gold-lists/rules";

export type ActivityMeaningClass =
  | "outbound_sent"
  | "outbound_attempted"
  | "inbound_substantive"
  | "inbound_auto_reply"
  | "inbound_bounce"
  | "meeting_held"
  | "meeting_scheduled"
  | "meeting_invitation"
  | "meeting_accepted"
  | "meeting_cancelled"
  | "meeting_attendance_unknown"
  | "breakfast_invite"
  | "breakfast_accepted"
  | "breakfast_attended"
  | "draft_unsent"
  | "admin_update"
  | "uncertain_communication";

export interface OutreachActivityLike {
  id: string;
  channel: string;
  direction: string;
  sourceSystem: string;
  ownerUserId?: string | null;
  ownerName?: string | null;
  subject?: string | null;
  bodyPreview?: string | null;
  executionStatus?: string | null;
  activitySubtype?: string | null;
  visibilityRestricted?: boolean;
  goldAccountId?: string | null;
  breakfastEventId?: string | null;
  warmListItemId?: string | null;
  companyLinkIdAtTime?: string | null;
  occurredAt: Date;
}

export interface BreakfastInvitationHistoryLike {
  previousResponseStatus?: string | null;
  newResponseStatus?: string | null;
  createdAt: Date;
}

export interface BreakfastInvitationSummaryLike {
  id: string;
  eventId: string;
  eventTitle: string;
  eventDate: Date;
  responseStatus: string;
  attendanceOutcome: string;
  inviteChannel?: string | null;
  emailBounced?: boolean;
  invitedAt?: Date | null;
  lastChasedAt?: Date | null;
  acceptedAt?: Date | null;
  history?: readonly BreakfastInvitationHistoryLike[];
  updatedAt: Date;
}

export interface FollowUpActionSummaryLike {
  id: string;
  title: string;
  dueDate: Date;
  status: string;
  ownerUserId: string;
  ownerName?: string | null;
  goldAccountId?: string | null;
  breakfastEventId?: string | null;
}

export interface WarmListSummaryLike {
  id: string;
  status: string;
  temperature: string;
  relationshipType: string;
  ownerUserId?: string | null;
  sharedWithBothFounders?: boolean;
  ownerName?: string | null;
  nextFollowUpDate?: Date | null;
  nextAction?: string | null;
  lastTouchpointSummary?: string | null;
  lastContactedAt?: Date | null;
  updatedAt?: Date | null;
}

export interface MessageDraftSummaryLike {
  id: string;
  channel: string;
  subject?: string | null;
  status: string;
  senderUserId: string;
  senderName?: string | null;
  createdAt: Date;
  executedAt?: Date | null;
  linkedActivityId?: string | null;
}

export interface MeaningfulEventRef {
  kind: ActivityMeaningClass;
  occurredAt: string | null;
  channel: string;
  ownerUserId: string | null;
  ownerName: string | null;
  summary: string;
  source: string;
  isUncertain: boolean;
}

export interface ContactMeaningfulSummary {
  lastAttemptedOutbound: MeaningfulEventRef | null;
  lastSuccessfulOutbound: MeaningfulEventRef | null;
  lastSubstantiveInbound: MeaningfulEventRef | null;
  lastMeaningfulInteraction: MeaningfulEventRef | null;
  lastMeeting: MeaningfulEventRef | null;
  upcomingScheduledMeeting: MeaningfulEventRef | null;
  latestAdminUpdate: MeaningfulEventRef | null;
  nextPlannedAction: {
    title: string;
    dueDate: string | null;
    source: "follow_up" | "warm_list" | "breakfast_chase";
    ownerUserId: string | null;
    ownerName: string | null;
    status: string;
  } | null;
  foundersInvolved: Array<{ userId: string; name: string }>;
  hasUncertainDirection: boolean;
  hasUnverifiedMeetings: boolean;
}

const ADMIN_OR_NON_CONVERSATION_CHANNELS = new Set(["other"]);

const EXPLICIT_MEETING_SUBTYPES = new Set<ActivityMeaningClass>([
  "meeting_invitation",
  "meeting_scheduled",
  "meeting_accepted",
  "meeting_cancelled",
  "meeting_held",
  "meeting_attendance_unknown",
]);

export function classifyBreakfastInvitationOutbound(inv: {
  eventTitle: string;
  inviteChannel?: string | null;
  emailBounced?: boolean | null;
  responseStatus?: string | null;
}): {
  channel: string;
  isActiveEmailBounceOnly: boolean;
  hasHistoricalEmailBounce: boolean;
  meaningClass: "outbound_attempted" | "breakfast_invite";
  summaryRefText: string;
  timelineSummary: string;
  isUncertain: boolean;
} {
  const channel = (inv.inviteChannel ?? "email").trim().toLowerCase() || "email";
  const isActiveEmailBounceOnly =
    Boolean(inv.emailBounced) && channel === "email";
  const hasHistoricalEmailBounce =
    Boolean(inv.emailBounced) && channel !== "email";
  const meaningClass: "outbound_attempted" | "breakfast_invite" =
    isActiveEmailBounceOnly ? "outbound_attempted" : "breakfast_invite";

  const summaryRefText = isActiveEmailBounceOnly
    ? `${inv.eventTitle} (email bounced)`
    : hasHistoricalEmailBounce
      ? `${inv.eventTitle} (${channel} after email bounce)`
      : inv.eventTitle;

  const timelineSummary = isActiveEmailBounceOnly
    ? "Email invite bounced"
    : hasHistoricalEmailBounce
      ? `Invited via ${channel} after earlier email bounce${inv.responseStatus ? ` · Status: ${inv.responseStatus}` : ""}`
      : inv.responseStatus
        ? `Status: ${inv.responseStatus}`
        : inv.eventTitle;

  return {
    channel,
    isActiveEmailBounceOnly,
    hasHistoricalEmailBounce,
    meaningClass,
    summaryRefText,
    timelineSummary,
    isUncertain: isActiveEmailBounceOnly,
  };
}

export function classifyOutreachActivityMeaning(
  act: OutreachActivityLike,
  now: Date = new Date(),
): ActivityMeaningClass {
  if (act.activitySubtype === "bounce") return "inbound_bounce";
  if (act.activitySubtype === "auto_reply") return "inbound_auto_reply";
  if (act.executionStatus === "failed") {
    return act.channel === "email" ? "inbound_bounce" : "outbound_attempted";
  }

  if (act.channel === "meeting") {
    if (
      act.activitySubtype &&
      EXPLICIT_MEETING_SUBTYPES.has(act.activitySubtype as ActivityMeaningClass)
    ) {
      return act.activitySubtype as ActivityMeaningClass;
    }
    return classifyMeetingActivitySubtype({
      subject: act.subject,
      bodyPreview: act.bodyPreview,
      sourceSystem: act.sourceSystem,
      occurredAt: act.occurredAt,
      now,
    });
  }

  if (ADMIN_OR_NON_CONVERSATION_CHANNELS.has(act.channel)) {
    return "admin_update";
  }

  if (act.direction === "inbound") {
    if (isBounceInteraction(act)) return "inbound_bounce";
    if (isAutomatedReplyInteraction(act)) return "inbound_auto_reply";
    return "inbound_substantive";
  }
  if (act.direction === "outbound") {
    return act.executionStatus === "outcome_unknown"
      ? "outbound_attempted"
      : "outbound_sent";
  }

  // Folk synced Gmail/LinkedIn/Call items where Folk omitted sender/direction metadata
  if (
    act.sourceSystem === "folk_gmail" ||
    act.sourceSystem === "folk_logged"
  ) {
    return "uncertain_communication";
  }

  return "admin_update";
}

export function isSubstantiveInboundActivity(
  act: OutreachActivityLike,
  now: Date = new Date(),
): boolean {
  return classifyOutreachActivityMeaning(act, now) === "inbound_substantive";
}

function toRef(
  kind: ActivityMeaningClass,
  act: OutreachActivityLike,
): MeaningfulEventRef {
  return {
    kind,
    occurredAt: act.occurredAt.toISOString(),
    channel: act.channel,
    ownerUserId: act.ownerUserId ?? null,
    ownerName: act.ownerName ?? null,
    summary:
      act.subject?.trim() ||
      act.bodyPreview?.trim()?.slice(0, 120) ||
      `${act.channel} activity`,
    source: act.sourceSystem,
    isUncertain:
      kind === "uncertain_communication" ||
      kind === "outbound_attempted" ||
      kind === "meeting_attendance_unknown" ||
      Boolean(act.visibilityRestricted),
  };
}

/**
 * Resolves the genuine response transition date when a contact accepted a
 * breakfast invitation. Never falls back to `updatedAt`, so administrative
 * edits (e.g. updating dietary/special request notes) never manufacture a false reply date.
 */
export function resolveBreakfastAcceptedAt(
  inv: Pick<BreakfastInvitationSummaryLike, "acceptedAt" | "history">,
): Date | null {
  if (inv.acceptedAt) return inv.acceptedAt;
  const acceptedTransitions = (inv.history ?? [])
    .filter(
      (h) =>
        h.newResponseStatus === "accepted" &&
        h.previousResponseStatus !== "accepted",
    )
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return acceptedTransitions[0]?.createdAt ?? null;
}

function getRefMs(ref: MeaningfulEventRef | null): number {
  if (!ref?.occurredAt) return 0;
  return new Date(ref.occurredAt).getTime();
}

/**
 * Computes consistent commercial interaction milestones for a contact while keeping
 * drafts, admin edits, bounces, OOO auto-replies, and scheduled/unverified
 * calendar records strictly separate from genuine commercial conversations.
 */
export function summarizeMeaningfulInteractions(params: {
  now?: Date;
  activities: readonly OutreachActivityLike[];
  invitations?: readonly BreakfastInvitationSummaryLike[];
  followUpActions?: readonly FollowUpActionSummaryLike[];
  warmListItems?: readonly WarmListSummaryLike[];
  messages?: readonly MessageDraftSummaryLike[];
  adminEvents?: ReadonlyArray<{
    occurredAt: Date;
    summary: string;
    ownerUserId?: string | null;
    ownerName?: string | null;
    source?: string;
  }>;
}): ContactMeaningfulSummary {
  const now = params.now ?? new Date();
  const sorted = [...params.activities].sort(
    (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime(),
  );

  let lastAttemptedOutbound: MeaningfulEventRef | null = null;
  let lastSuccessfulOutbound: MeaningfulEventRef | null = null;
  let lastSubstantiveInbound: MeaningfulEventRef | null = null;
  let lastMeaningfulInteraction: MeaningfulEventRef | null = null;
  let lastMeeting: MeaningfulEventRef | null = null;
  let upcomingScheduledMeeting: MeaningfulEventRef | null = null;
  let latestAdminUpdate: MeaningfulEventRef | null = null;
  let hasUncertainDirection = false;
  let hasUnverifiedMeetings = false;

  const foundersMap = new Map<string, string>();
  const addFounder = (uid?: string | null, name?: string | null) => {
    if (uid && !foundersMap.has(uid)) {
      foundersMap.set(uid, name?.trim() || "Founder");
    }
  };

  for (const act of sorted) {
    const meaning = classifyOutreachActivityMeaning(act, now);

    if (
      meaning === "outbound_sent" ||
      meaning === "outbound_attempted" ||
      meaning === "inbound_substantive" ||
      meaning === "meeting_held"
    ) {
      addFounder(act.ownerUserId, act.ownerName);
    }

    if (meaning === "uncertain_communication") {
      hasUncertainDirection = true;
      addFounder(act.ownerUserId, act.ownerName);
      if (!lastMeaningfulInteraction && isRealOutreachActivity(act)) {
        lastMeaningfulInteraction = toRef(meaning, act);
      }
      continue;
    }

    if (meaning === "outbound_sent") {
      const ref = toRef(meaning, act);
      if (!lastSuccessfulOutbound) lastSuccessfulOutbound = ref;
      if (!lastAttemptedOutbound) lastAttemptedOutbound = ref;
      if (!lastMeaningfulInteraction) lastMeaningfulInteraction = ref;
    } else if (meaning === "outbound_attempted" || meaning === "inbound_bounce") {
      if (!lastAttemptedOutbound) {
        lastAttemptedOutbound = toRef(meaning, act);
      }
    } else if (meaning === "inbound_substantive") {
      const ref = toRef(meaning, act);
      if (!lastSubstantiveInbound) lastSubstantiveInbound = ref;
      if (!lastMeaningfulInteraction) lastMeaningfulInteraction = ref;
    } else if (meaning === "meeting_held") {
      const ref = toRef(meaning, act);
      if (!lastMeeting) lastMeeting = ref;
      if (!lastMeaningfulInteraction) lastMeaningfulInteraction = ref;
    } else if (
      meaning === "meeting_scheduled" ||
      meaning === "meeting_invitation" ||
      meaning === "meeting_accepted"
    ) {
      hasUnverifiedMeetings = true;
      if (
        act.occurredAt.getTime() >= now.getTime() &&
        (!upcomingScheduledMeeting ||
          act.occurredAt.getTime() < getRefMs(upcomingScheduledMeeting))
      ) {
        upcomingScheduledMeeting = toRef(meaning, act);
      }
    } else if (meaning === "meeting_attendance_unknown") {
      hasUnverifiedMeetings = true;
    } else if (meaning === "admin_update") {
      if (!latestAdminUpdate) {
        latestAdminUpdate = toRef("admin_update", act);
      }
    }
  }

  // Factor breakfast invitation outbound dates & accepted/attended outcomes cleanly
  for (const inv of params.invitations ?? []) {
    const outboundDate = inv.lastChasedAt ?? inv.invitedAt ?? null;
    const outboundClass = classifyBreakfastInvitationOutbound(inv);
    const effectiveChannel = outboundClass.channel;

    if (outboundDate) {
      const ref: MeaningfulEventRef = {
        kind: outboundClass.meaningClass,
        occurredAt: outboundDate.toISOString(),
        channel: effectiveChannel,
        ownerUserId: null,
        ownerName: null,
        summary: outboundClass.summaryRefText,
        source: "breakfast_invitation",
        isUncertain: outboundClass.isUncertain,
      };
      if (
        !lastAttemptedOutbound ||
        outboundDate.getTime() > getRefMs(lastAttemptedOutbound)
      ) {
        lastAttemptedOutbound = ref;
      }
      if (
        !outboundClass.isActiveEmailBounceOnly &&
        (!lastSuccessfulOutbound ||
          outboundDate.getTime() > getRefMs(lastSuccessfulOutbound))
      ) {
        lastSuccessfulOutbound = ref;
      }
      if (
        !outboundClass.isActiveEmailBounceOnly &&
        (!lastMeaningfulInteraction ||
          outboundDate.getTime() > getRefMs(lastMeaningfulInteraction))
      ) {
        lastMeaningfulInteraction = ref;
      }
    }

    if (inv.attendanceOutcome === "attended") {
      const ref: MeaningfulEventRef = {
        kind: "breakfast_attended",
        occurredAt: inv.eventDate.toISOString(),
        channel: "meeting",
        ownerUserId: null,
        ownerName: null,
        summary: `Attended ${inv.eventTitle}`,
        source: "breakfast_attendance",
        isUncertain: false,
      };
      if (!lastMeeting || inv.eventDate.getTime() > getRefMs(lastMeeting)) {
        lastMeeting = ref;
      }
      if (
        !lastMeaningfulInteraction ||
        inv.eventDate.getTime() > getRefMs(lastMeaningfulInteraction)
      ) {
        lastMeaningfulInteraction = ref;
      }
    } else if (inv.responseStatus === "accepted") {
      const acceptedAt = resolveBreakfastAcceptedAt(inv);
      const ref: MeaningfulEventRef = {
        kind: "breakfast_accepted",
        occurredAt: acceptedAt ? acceptedAt.toISOString() : null,
        channel: effectiveChannel,
        ownerUserId: null,
        ownerName: null,
        summary: acceptedAt
          ? `Accepted ${inv.eventTitle}`
          : `Accepted ${inv.eventTitle} (response date unknown)`,
        source: "breakfast_response",
        isUncertain: !acceptedAt,
      };
      if (acceptedAt) {
        if (
          !lastSubstantiveInbound ||
          !lastSubstantiveInbound.occurredAt ||
          acceptedAt.getTime() > getRefMs(lastSubstantiveInbound)
        ) {
          lastSubstantiveInbound = ref;
        }
        if (
          !lastMeaningfulInteraction ||
          !lastMeaningfulInteraction.occurredAt ||
          acceptedAt.getTime() > getRefMs(lastMeaningfulInteraction)
        ) {
          lastMeaningfulInteraction = ref;
        }
      } else {
        // Response date unknown: preserve accepted status without fabricating a timestamp
        if (!lastSubstantiveInbound) {
          lastSubstantiveInbound = ref;
        }
        if (!lastMeaningfulInteraction) {
          lastMeaningfulInteraction = ref;
        }
      }
    }
  }

  for (const adminEv of params.adminEvents ?? []) {
    if (
      !latestAdminUpdate ||
      adminEv.occurredAt.getTime() > getRefMs(latestAdminUpdate)
    ) {
      latestAdminUpdate = {
        kind: "admin_update",
        occurredAt: adminEv.occurredAt.toISOString(),
        channel: "other",
        ownerUserId: adminEv.ownerUserId ?? null,
        ownerName: adminEv.ownerName ?? null,
        summary: adminEv.summary,
        source: adminEv.source ?? "tracker_admin",
        isUncertain: false,
      };
    }
  }

  // Unsent drafts NEVER count as outbound/meaningful outreach
  for (const msg of params.messages ?? []) {
    if (
      msg.status === "draft" ||
      msg.status === "awaiting_approval" ||
      msg.status === "approved"
    ) {
      if (
        !latestAdminUpdate ||
        msg.createdAt.getTime() > getRefMs(latestAdminUpdate)
      ) {
        latestAdminUpdate = {
          kind: "draft_unsent",
          occurredAt: msg.createdAt.toISOString(),
          channel: msg.channel,
          ownerUserId: msg.senderUserId,
          ownerName: msg.senderName ?? null,
          summary: `Draft (${msg.status.replace(/_/g, " ")}): ${msg.subject?.trim() || "Untitled"}`,
          source: "message_approval",
          isUncertain: false,
        };
      }
    }
  }

  const candidates: Array<{
    sortMs: number;
    title: string;
    dueDate: string | null;
    source: "follow_up" | "warm_list";
    ownerUserId: string | null;
    ownerName: string | null;
    status: string;
  }> = [];

  for (const fu of params.followUpActions ?? []) {
    if (fu.status !== "open" && fu.status !== "needs_review") continue;
    candidates.push({
      sortMs: fu.dueDate.getTime(),
      title: fu.title,
      dueDate: fu.dueDate.toISOString(),
      source: "follow_up",
      ownerUserId: fu.ownerUserId,
      ownerName: fu.ownerName ?? null,
      status: fu.status,
    });
  }

  for (const warm of params.warmListItems ?? []) {
    if (warm.status !== "active" && warm.status !== "waiting") continue;
    if (!warm.nextAction?.trim() && !warm.nextFollowUpDate) continue;
    candidates.push({
      sortMs: warm.nextFollowUpDate
        ? warm.nextFollowUpDate.getTime()
        : Number.MAX_SAFE_INTEGER - 1,
      title: warm.nextAction?.trim() || "Warm List follow-up",
      dueDate: warm.nextFollowUpDate ? warm.nextFollowUpDate.toISOString() : null,
      source: "warm_list",
      ownerUserId: warm.ownerUserId ?? null,
      ownerName: warm.ownerName ?? null,
      status: warm.status,
    });
  }

  candidates.sort((a, b) => a.sortMs - b.sortMs);
  const nextPlannedAction = candidates[0]
    ? {
        title: candidates[0].title,
        dueDate: candidates[0].dueDate,
        source: candidates[0].source,
        ownerUserId: candidates[0].ownerUserId,
        ownerName: candidates[0].ownerName,
        status: candidates[0].status,
      }
    : null;

  return {
    lastAttemptedOutbound,
    lastSuccessfulOutbound,
    lastSubstantiveInbound,
    lastMeaningfulInteraction,
    lastMeeting,
    upcomingScheduledMeeting,
    latestAdminUpdate,
    nextPlannedAction,
    foundersInvolved: Array.from(foundersMap.entries()).map(([userId, name]) => ({
      userId,
      name,
    })),
    hasUncertainDirection,
    hasUnverifiedMeetings,
  };
}
