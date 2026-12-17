import { isRealOutreachActivity } from "@/lib/gold-lists/rules";

export type ActivityMeaningClass =
  | "outbound_sent"
  | "outbound_attempted"
  | "inbound_substantive"
  | "inbound_auto_reply"
  | "inbound_bounce"
  | "meeting"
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
  occurredAt: string;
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
}

const ADMIN_OR_NON_CONVERSATION_CHANNELS = new Set(["other"]);

export function classifyOutreachActivityMeaning(
  act: OutreachActivityLike,
): ActivityMeaningClass {
  if (act.activitySubtype === "bounce") return "inbound_bounce";
  if (act.activitySubtype === "auto_reply") return "inbound_auto_reply";
  if (act.executionStatus === "failed") {
    return act.channel === "email" ? "inbound_bounce" : "outbound_attempted";
  }

  if (act.channel === "meeting") {
    if (act.direction === "note" && act.sourceSystem === "tracker_manual") {
      return "admin_update";
    }
    return "meeting";
  }

  if (ADMIN_OR_NON_CONVERSATION_CHANNELS.has(act.channel)) {
    return "admin_update";
  }

  if (act.direction === "inbound") {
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
      Boolean(act.visibilityRestricted),
  };
}

/**
 * Computes consistent commercial interaction milestones for a contact while keeping
 * drafts, admin edits, bounces, and OOO auto-replies strictly separate from real
 * two-way commercial conversations.
 */
export function summarizeMeaningfulInteractions(params: {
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
  const sorted = [...params.activities].sort(
    (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime(),
  );

  let lastAttemptedOutbound: MeaningfulEventRef | null = null;
  let lastSuccessfulOutbound: MeaningfulEventRef | null = null;
  let lastSubstantiveInbound: MeaningfulEventRef | null = null;
  let lastMeaningfulInteraction: MeaningfulEventRef | null = null;
  let lastMeeting: MeaningfulEventRef | null = null;
  let latestAdminUpdate: MeaningfulEventRef | null = null;
  let hasUncertainDirection = false;

  const foundersMap = new Map<string, string>();
  const addFounder = (uid?: string | null, name?: string | null) => {
    if (uid && !foundersMap.has(uid)) {
      foundersMap.set(uid, name?.trim() || "Founder");
    }
  };

  for (const act of sorted) {
    const meaning = classifyOutreachActivityMeaning(act);

    if (
      meaning === "outbound_sent" ||
      meaning === "outbound_attempted" ||
      meaning === "inbound_substantive" ||
      meaning === "meeting"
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
    } else if (meaning === "meeting") {
      const ref = toRef(meaning, act);
      if (!lastMeeting) lastMeeting = ref;
      if (!lastMeaningfulInteraction) lastMeaningfulInteraction = ref;
    } else if (meaning === "admin_update") {
      if (!latestAdminUpdate) {
        latestAdminUpdate = toRef("admin_update", act);
      }
    }
  }

  // Factor breakfast invitation outbound dates & accepted/attended outcomes cleanly
  for (const inv of params.invitations ?? []) {
    const outboundDate = inv.lastChasedAt ?? inv.invitedAt ?? null;
    if (outboundDate) {
      const ref: MeaningfulEventRef = {
        kind: inv.emailBounced ? "outbound_attempted" : "breakfast_invite",
        occurredAt: outboundDate.toISOString(),
        channel: inv.inviteChannel ?? "email",
        ownerUserId: null,
        ownerName: null,
        summary: `${inv.eventTitle}${inv.emailBounced ? " (email bounced)" : ""}`,
        source: "breakfast_invitation",
        isUncertain: Boolean(inv.emailBounced),
      };
      if (
        !lastAttemptedOutbound ||
        outboundDate.getTime() > new Date(lastAttemptedOutbound.occurredAt).getTime()
      ) {
        lastAttemptedOutbound = ref;
      }
      if (
        !inv.emailBounced &&
        (!lastSuccessfulOutbound ||
          outboundDate.getTime() > new Date(lastSuccessfulOutbound.occurredAt).getTime())
      ) {
        lastSuccessfulOutbound = ref;
      }
      if (
        !inv.emailBounced &&
        (!lastMeaningfulInteraction ||
          outboundDate.getTime() >
            new Date(lastMeaningfulInteraction.occurredAt).getTime())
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
      if (
        !lastMeeting ||
        inv.eventDate.getTime() > new Date(lastMeeting.occurredAt).getTime()
      ) {
        lastMeeting = ref;
      }
      if (
        !lastMeaningfulInteraction ||
        inv.eventDate.getTime() >
          new Date(lastMeaningfulInteraction.occurredAt).getTime()
      ) {
        lastMeaningfulInteraction = ref;
      }
    } else if (inv.responseStatus === "accepted") {
      const ref: MeaningfulEventRef = {
        kind: "breakfast_accepted",
        occurredAt: inv.updatedAt.toISOString(),
        channel: inv.inviteChannel ?? "email",
        ownerUserId: null,
        ownerName: null,
        summary: `Accepted ${inv.eventTitle}`,
        source: "breakfast_response",
        isUncertain: false,
      };
      if (
        !lastSubstantiveInbound ||
        inv.updatedAt.getTime() > new Date(lastSubstantiveInbound.occurredAt).getTime()
      ) {
        lastSubstantiveInbound = ref;
      }
      if (
        !lastMeaningfulInteraction ||
        inv.updatedAt.getTime() >
          new Date(lastMeaningfulInteraction.occurredAt).getTime()
      ) {
        lastMeaningfulInteraction = ref;
      }
    }
  }

  for (const adminEv of params.adminEvents ?? []) {
    if (
      !latestAdminUpdate ||
      adminEv.occurredAt.getTime() >
        new Date(latestAdminUpdate.occurredAt).getTime()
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

  // Note: Unsent drafts (`draft`, `awaiting_approval`, `approved`) NEVER update
  // lastSuccessfulOutbound or lastMeaningfulInteraction — only admin latest update.
  for (const msg of params.messages ?? []) {
    if (
      msg.status === "draft" ||
      msg.status === "awaiting_approval" ||
      msg.status === "approved"
    ) {
      if (
        !latestAdminUpdate ||
        msg.createdAt.getTime() > new Date(latestAdminUpdate.occurredAt).getTime()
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

  // Determine earliest active next planned action across follow-up actions and Warm List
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
    latestAdminUpdate,
    nextPlannedAction,
    foundersInvolved: Array.from(foundersMap.entries()).map(([userId, name]) => ({
      userId,
      name,
    })),
    hasUncertainDirection,
  };
}
