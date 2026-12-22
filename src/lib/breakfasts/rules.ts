import {
  getEndOfCurrentWeekUtc,
  getStartOfTodayUtc,
} from "@/lib/warm-list/rules";

export type ResponseStatus =
  | "provisional"
  | "no_response"
  | "accepted"
  | "maybe"
  | "interested_next_time"
  | "declined";

export type AttendanceOutcome =
  | "pending"
  | "attended"
  | "cancelled_in_advance"
  | "no_show";

export type WaitlistStatus =
  | "none"
  | "waitlisted"
  | "offered_place"
  | "confirmed_replacement";

export interface CapacityInvitationInput {
  responseStatus: ResponseStatus | string;
  attendanceOutcome: AttendanceOutcome | string;
  waitlistStatus: WaitlistStatus | string;
}

export interface BreakfastCapacityMetrics {
  totalCapacity: number;
  attendingHostCount: number;
  guestCapacity: number;
  confirmedGuestCount: number;
  waitlistedCount: number;
  offeredPlaceCount: number;
  availableGuestPlaces: number;
  isFull: boolean;
  hasFreedPlaceForWaitlist: boolean;
}

export class BreakfastRuleError extends Error {
  readonly status: number;

  constructor(message: string, status = 409) {
    super(message);
    this.name = "BreakfastRuleError";
    this.status = status;
  }
}

export function normalizeLocale(locale: string): string {
  return locale.trim().toLowerCase();
}

export function formatLocaleLabel(locale: string): string {
  return locale
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

export function isConfirmedGuestSeat(inv: CapacityInvitationInput): boolean {
  if (
    inv.attendanceOutcome === "cancelled_in_advance" ||
    inv.attendanceOutcome === "no_show"
  ) {
    return false;
  }
  if (inv.waitlistStatus === "confirmed_replacement") {
    return true;
  }
  return inv.responseStatus === "accepted" && inv.waitlistStatus === "none";
}

export function calculateBreakfastCapacity(params: {
  totalCapacity: number;
  attendingHostCount: number;
  invitations: readonly CapacityInvitationInput[];
}): BreakfastCapacityMetrics {
  const totalCapacity = Math.max(0, params.totalCapacity);
  const attendingHostCount = Math.max(0, params.attendingHostCount);
  const guestCapacity = Math.max(0, totalCapacity - attendingHostCount);

  let confirmedGuestCount = 0;
  let waitlistedCount = 0;
  let offeredPlaceCount = 0;

  for (const inv of params.invitations) {
    if (isConfirmedGuestSeat(inv)) {
      confirmedGuestCount += 1;
    }
    if (inv.waitlistStatus === "waitlisted") {
      waitlistedCount += 1;
    } else if (inv.waitlistStatus === "offered_place") {
      offeredPlaceCount += 1;
    }
  }

  const availableGuestPlaces = Math.max(0, guestCapacity - confirmedGuestCount);
  const isFull = availableGuestPlaces === 0;
  const hasFreedPlaceForWaitlist =
    availableGuestPlaces > 0 && waitlistedCount > 0;

  return {
    totalCapacity,
    attendingHostCount,
    guestCapacity,
    confirmedGuestCount,
    waitlistedCount,
    offeredPlaceCount,
    availableGuestPlaces,
    isFull,
    hasFreedPlaceForWaitlist,
  };
}

/**
 * Evaluates an acceptance without silently overbooking a full breakfast.
 * When no guest seat is open, the invitee enters `waitlisted`.
 */
export function evaluateInvitationAcceptance(
  capacity: BreakfastCapacityMetrics,
  currentInvitation?: CapacityInvitationInput | null,
): {
  responseStatus: "accepted";
  attendanceOutcome: "pending";
  waitlistStatus: "none" | "waitlisted" | "confirmed_replacement";
  wasWaitlisted: boolean;
} {
  if (currentInvitation && isConfirmedGuestSeat(currentInvitation)) {
    return {
      responseStatus: "accepted",
      attendanceOutcome: "pending",
      waitlistStatus:
        currentInvitation.waitlistStatus === "confirmed_replacement"
          ? "confirmed_replacement"
          : "none",
      wasWaitlisted: false,
    };
  }

  if (capacity.availableGuestPlaces > 0) {
    return {
      responseStatus: "accepted",
      attendanceOutcome: "pending",
      waitlistStatus: "none",
      wasWaitlisted: false,
    };
  }

  return {
    responseStatus: "accepted",
    attendanceOutcome: "pending",
    waitlistStatus: "waitlisted",
    wasWaitlisted: true,
  };
}

export function evaluateManualWaitlistOffer(
  capacity: BreakfastCapacityMetrics,
  invitation: CapacityInvitationInput,
  actorType: "human" | "agent",
): { waitlistStatus: "offered_place" } {
  if (actorType !== "human") {
    throw new BreakfastRuleError(
      "Only Tim or Ben can manually offer a waitlist place.",
      403,
    );
  }
  if (invitation.waitlistStatus !== "waitlisted") {
    throw new BreakfastRuleError(
      "Only a waitlisted invitee can be offered a freed place.",
      409,
    );
  }
  if (capacity.availableGuestPlaces <= 0) {
    throw new BreakfastRuleError(
      "No guest seats are currently free; cannot offer a waitlist place without overbooking.",
      409,
    );
  }
  return { waitlistStatus: "offered_place" };
}

export function evaluateManualWaitlistConfirm(
  capacity: BreakfastCapacityMetrics,
  invitation: CapacityInvitationInput,
  actorType: "human" | "agent",
): {
  responseStatus: "accepted";
  attendanceOutcome: "pending";
  waitlistStatus: "confirmed_replacement";
} {
  if (actorType !== "human") {
    throw new BreakfastRuleError(
      "Only Tim or Ben can manually confirm a replacement attendee.",
      403,
    );
  }
  if (invitation.waitlistStatus !== "offered_place") {
    throw new BreakfastRuleError(
      "Waitlist place must be manually offered before confirming replacement attendance.",
      409,
    );
  }
  if (capacity.availableGuestPlaces <= 0) {
    throw new BreakfastRuleError(
      "No guest seats are currently free; cannot confirm replacement without overbooking.",
      409,
    );
  }
  return {
    responseStatus: "accepted",
    attendanceOutcome: "pending",
    waitlistStatus: "confirmed_replacement",
  };
}

export function evaluateCancellation(invitation: CapacityInvitationInput): {
  responseStatus: string;
  attendanceOutcome: "cancelled_in_advance";
  waitlistStatus: "none";
} {
  return {
    responseStatus: invitation.responseStatus,
    attendanceOutcome: "cancelled_in_advance",
    waitlistStatus: "none",
  };
}

export function deriveChaseCount(chaseStatus: string | null | undefined): number {
  const val = (chaseStatus ?? "").trim().toLowerCase();
  if (!val || val === "none" || val === "invited") return 0;
  if (val === "chased_1" || val === "chase_1") return 1;
  if (val === "chased_2" || val === "chase_2") return 2;
  if (val === "final_chase" || val === "chased_3" || val === "chase_3") return 3;
  const match = val.match(/_(\d+)$/);
  return match ? Number(match[1]) : 1;
}

export function normalizeCarryForwardLocales(
  locales: readonly string[] | null | undefined,
  fallbackLocale?: string | null,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of locales ?? []) {
    const cleaned = formatLocaleLabel(raw);
    const key = normalizeLocale(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }

  if (result.length === 0 && fallbackLocale && fallbackLocale.trim()) {
    result.push(formatLocaleLabel(fallbackLocale));
  }

  return result;
}

export interface CarryForwardSourceRecord {
  folkPersonLinkId: string;
  responseStatus: string;
  attendanceOutcome: string;
  contactSuppressed: boolean;
  carryForwardReason?: string | null;
  carryForwardLocales?: readonly string[] | null;
  dietaryNotes?: string | null;
  specialRequests?: string | null;
  earlyDepartureNote?: string | null;
}

export interface CarryForwardDraftInvitation {
  folkPersonLinkId: string;
  targetLocale: string;
  carryForwardReason: string | null;
  responseStatus: "provisional";
  attendanceOutcome: "pending";
  waitlistStatus: "none";
  chaseStatus: "none";
  carriedForwardFromEventId: string;
  dietaryNotes: null;
  specialRequests: null;
  earlyDepartureNote: null;
}

/**
 * Selects automatic carry-forward candidates across one or more target cities:
 * - Includes ONLY people marked `responseStatus === "interested_next_time"`
 *   who are not suppressed (`!contactSuppressed`) and not `attended`/`no_show`.
 * - Plain `declined`, `no_response`, `provisional`, `maybe`, and suppressed contacts
 *   are never carried forward automatically.
 * - Defaults `carryForwardLocales` to `[sourceLocale]` when omitted/empty.
 * - Strips all event-specific notes (dietary, special requests, early departure).
 */
export function selectAutomaticCarryForwardCandidates(params: {
  sourceEventId: string;
  sourceLocale?: string | null;
  sourceInvitations: readonly CarryForwardSourceRecord[];
  existingTargetPersonIds?: readonly string[];
  existingTargetPersonIdsByLocale?: Record<string, readonly string[]>;
}): CarryForwardDraftInvitation[] {
  const globalExisting = new Set(params.existingTargetPersonIds ?? []);
  const seenByLocale = new Map<string, Set<string>>();

  const getSeenForLocale = (normLoc: string): Set<string> => {
    let set = seenByLocale.get(normLoc);
    if (!set) {
      set = new Set([
        ...globalExisting,
        ...(params.existingTargetPersonIdsByLocale?.[normLoc] ?? []),
      ]);
      seenByLocale.set(normLoc, set);
    }
    return set;
  };

  const drafts: CarryForwardDraftInvitation[] = [];

  for (const inv of params.sourceInvitations) {
    if (inv.contactSuppressed) continue;
    if (inv.responseStatus !== "interested_next_time") continue;
    if (inv.attendanceOutcome === "no_show" || inv.attendanceOutcome === "attended") {
      continue;
    }

    const targetLocales = normalizeCarryForwardLocales(
      inv.carryForwardLocales,
      params.sourceLocale,
    );
    const reason = inv.carryForwardReason?.trim() || null;

    for (const targetLocale of targetLocales) {
      const normLoc = normalizeLocale(targetLocale);
      const seen = getSeenForLocale(normLoc);
      if (seen.has(inv.folkPersonLinkId)) continue;
      seen.add(inv.folkPersonLinkId);

      drafts.push({
        folkPersonLinkId: inv.folkPersonLinkId,
        targetLocale,
        carryForwardReason: reason,
        responseStatus: "provisional",
        attendanceOutcome: "pending",
        waitlistStatus: "none",
        chaseStatus: "none",
        carriedForwardFromEventId: params.sourceEventId,
        dietaryNotes: null,
        specialRequests: null,
        earlyDepartureNote: null,
      });
    }
  }

  return drafts;
}

export function planCarryForwardDiff(params: {
  wasInterested: boolean;
  isNowInterested: boolean;
  previousLocales?: readonly string[] | null;
  nextLocales?: readonly string[] | null;
  sourceLocale?: string | null;
}): {
  activeTargetLocales: string[];
  addedTargetLocales: string[];
  removedNormalizedLocales: string[];
} {
  const prev = params.wasInterested
    ? params.previousLocales != null
      ? normalizeCarryForwardLocales(params.previousLocales)
      : normalizeCarryForwardLocales([], params.sourceLocale)
    : [];
  const next = params.isNowInterested
    ? params.nextLocales != null
      ? normalizeCarryForwardLocales(params.nextLocales)
      : normalizeCarryForwardLocales([], params.sourceLocale)
    : [];

  const prevNormSet = new Set(prev.map((l) => normalizeLocale(l)));
  const nextNormSet = new Set(next.map((l) => normalizeLocale(l)));

  const addedTargetLocales: string[] = [];
  for (const n of next) {
    const norm = normalizeLocale(n);
    if (!prevNormSet.has(norm)) {
      addedTargetLocales.push(n);
    }
  }

  const removedNormalizedLocales: string[] = [];
  for (const p of prev) {
    const norm = normalizeLocale(p);
    if (!nextNormSet.has(norm) && !removedNormalizedLocales.includes(norm)) {
      removedNormalizedLocales.push(norm);
    }
  }

  return {
    activeTargetLocales: next,
    addedTargetLocales,
    removedNormalizedLocales,
  };
}

export function shouldRunCarryForwardSync(params: {
  previousResponseStatus: string;
  nextResponseStatus: string;
  previousLocales: readonly string[] | null;
  nextLocales: readonly string[] | null;
  previousReason: string | null;
  nextReason: string | null;
  previousSuppressed: boolean;
  nextSuppressed: boolean;
}): boolean {
  const responseChanged =
    params.previousResponseStatus !== params.nextResponseStatus;

  const prevNorm =
    params.previousLocales === null
      ? null
      : normalizeCarryForwardLocales(params.previousLocales)
          .map((l) => normalizeLocale(l))
          .sort();
  const nextNorm =
    params.nextLocales === null
      ? null
      : normalizeCarryForwardLocales(params.nextLocales)
          .map((l) => normalizeLocale(l))
          .sort();
  const localesChanged = JSON.stringify(prevNorm) !== JSON.stringify(nextNorm);

  const reasonChanged =
    (params.previousReason?.trim() ?? "") !== (params.nextReason?.trim() ?? "");
  const suppressedChanged = params.previousSuppressed !== params.nextSuppressed;

  if (
    !responseChanged &&
    !localesChanged &&
    !reasonChanged &&
    !suppressedChanged
  ) {
    return false;
  }

  return (
    params.previousResponseStatus === "interested_next_time" ||
    params.nextResponseStatus === "interested_next_time" ||
    (suppressedChanged && params.nextSuppressed)
  );
}

export function removeLocaleFromCarryForward(
  currentLocales: readonly string[] | null | undefined,
  localeToRemove: string,
  fallbackSourceLocale?: string | null,
): { nextLocales: string[]; isEmpty: boolean } {
  const baseLocales =
    currentLocales !== null && currentLocales !== undefined
      ? normalizeCarryForwardLocales(currentLocales)
      : normalizeCarryForwardLocales([], fallbackSourceLocale);
  const removeKey = normalizeLocale(localeToRemove);
  const nextLocales = baseLocales.filter(
    (l) => normalizeLocale(l) !== removeKey,
  );
  return {
    nextLocales,
    isEmpty: nextLocales.length === 0,
  };
}

export function shouldDemoteForOverbooking(
  capacity: BreakfastCapacityMetrics,
  isConfirmedSeat: boolean,
): boolean {
  return isConfirmedSeat && capacity.confirmedGuestCount > capacity.guestCapacity;
}

export function shouldRunPostSaveCapacityCheck(params: {
  wasConfirmedSeat: boolean;
  isNowConfirmedSeat: boolean;
}): boolean {
  return !params.wasConfirmedSeat && params.isNowConfirmedSeat;
}

export function selectDeterministicSeatWinnerId(
  candidates: readonly { id: string }[],
): string | null {
  if (candidates.length === 0) return null;
  let winner = candidates[0].id;
  for (let i = 1; i < candidates.length; i += 1) {
    if (candidates[i].id < winner) {
      winner = candidates[i].id;
    }
  }
  return winner;
}

export function isActiveOrSentPreEventInviteDraft(
  msg: { status: string; subject?: string | null; createdAt: Date | string },
  eventDate: Date | string,
): boolean {
  return (
    ["draft", "awaiting_approval", "approved", "sent"].includes(msg.status) &&
    !isPostEventMessage(msg, eventDate)
  );
}

export function partitionConsumableQueueRows<
  T extends { id: string; folkPersonLinkId: string },
>(
  matchingQueue: readonly T[],
  suppressedPersonIds: ReadonlySet<string>,
): {
  consumableRows: T[];
  skippedSuppressedRows: T[];
} {
  const consumableRows: T[] = [];
  const skippedSuppressedRows: T[] = [];
  for (const row of matchingQueue) {
    if (suppressedPersonIds.has(row.folkPersonLinkId)) {
      skippedSuppressedRows.push(row);
    } else {
      consumableRows.push(row);
    }
  }
  return { consumableRows, skippedSuppressedRows };
}

export function isPreEventInviteSubject(subject?: string | null): boolean {
  const s = subject?.trim().toLowerCase() ?? "";
  if (!s) return false;
  return s.startsWith("invitation:") || s.startsWith("seat opened:");
}

export function isExplicitPostEventSubject(subject?: string | null): boolean {
  const s = subject?.trim().toLowerCase() ?? "";
  if (!s) return false;
  return (
    s.startsWith("great to see you") ||
    s.startsWith("post-event") ||
    s.includes("thank you") ||
    s.includes("thank-you") ||
    s.includes("thanks for joining")
  );
}

export function isPostEventMessage(
  msg: { subject?: string | null; createdAt: Date | string },
  eventDate: Date | string,
): boolean {
  if (isPreEventInviteSubject(msg.subject)) return false;
  if (isExplicitPostEventSubject(msg.subject)) return true;
  return new Date(msg.createdAt).getTime() >= new Date(eventDate).getTime();
}

export function isPostEventActivity(
  act: { subject?: string | null; occurredAt: Date | string },
  eventDate: Date | string,
): boolean {
  if (isPreEventInviteSubject(act.subject)) return false;
  if (isExplicitPostEventSubject(act.subject)) return true;
  return new Date(act.occurredAt).getTime() >= new Date(eventDate).getTime();
}

export function partitionBreakfastEvents<
  T extends { eventDate: Date | string; status: string },
>(
  events: readonly T[],
  now: Date = new Date(),
): { upcoming: T[]; past: T[] } {
  const nowMs = now.getTime();
  const upcoming: T[] = [];
  const past: T[] = [];

  for (const ev of events) {
    const evMs = new Date(ev.eventDate).getTime();
    if (ev.status === "completed" || ev.status === "cancelled" || evMs < nowMs) {
      past.push(ev);
    } else {
      upcoming.push(ev);
    }
  }

  upcoming.sort(
    (a, b) => new Date(a.eventDate).getTime() - new Date(b.eventDate).getTime(),
  );
  past.sort(
    (a, b) => new Date(b.eventDate).getTime() - new Date(a.eventDate).getTime(),
  );

  return { upcoming, past };
}

export function buildInviteDraftMessage(params: {
  firstName: string;
  locale: string;
  eventTitle: string;
  eventDate: Date | string;
  venueName?: string | null;
  isWaitlistOffer: boolean;
}): { subject: string; body: string } {
  const d = new Date(params.eventDate);
  const formattedDate = Number.isNaN(d.getTime())
    ? null
    : d.toLocaleString("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "long",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/London",
      });
  const venueTrimmed = params.venueName?.trim() || null;

  const detailsParts = [
    formattedDate ? `on ${formattedDate}` : null,
    venueTrimmed ? `at ${venueTrimmed}` : null,
  ].filter(Boolean);
  const detailsClause = detailsParts.length > 0 ? ` ${detailsParts.join(" ")}` : "";

  const subject = params.isWaitlistOffer
    ? `Seat opened: ${params.eventTitle}`
    : `Invitation: ${params.eventTitle}`;

  const body = params.isWaitlistOffer
    ? `Hi ${params.firstName},\n\nA place has just opened up for our ${params.locale} CMO breakfast (${params.eventTitle})${detailsClause}. Would you like me to confirm your seat?`
    : `Hi ${params.firstName},\n\nWe're hosting a small CMO breakfast in ${params.locale} (${params.eventTitle})${detailsClause} and would love to have you join us.`;

  return { subject, body };
}

export function deriveInvitationPatchForSentMessage(params: {
  messageSubject?: string | null;
  messageCreatedAt: Date | string;
  eventDate: Date | string;
  currentResponseStatus: string;
  currentChaseStatus: string;
}): { responseStatus: ResponseStatus; chaseStatus: string } | null {
  if (
    isPostEventMessage(
      { subject: params.messageSubject, createdAt: params.messageCreatedAt },
      params.eventDate,
    )
  ) {
    return null;
  }

  const nextResponse =
    params.currentResponseStatus === "provisional"
      ? "no_response"
      : (params.currentResponseStatus as ResponseStatus);
  const nextChase =
    params.currentChaseStatus === "none" ? "invited" : params.currentChaseStatus;

  if (
    nextResponse === params.currentResponseStatus &&
    nextChase === params.currentChaseStatus
  ) {
    return null;
  }

  return { responseStatus: nextResponse, chaseStatus: nextChase };
}

export function computeInviteeLastActivityAt(params: {
  outreachOccurredAt: readonly (Date | string | null | undefined)[];
  historyCreatedAt: readonly (Date | string | null | undefined)[];
}): string | null {
  const timestamps: number[] = [];
  for (const raw of [
    ...params.outreachOccurredAt,
    ...params.historyCreatedAt,
  ]) {
    if (!raw) continue;
    const d = raw instanceof Date ? raw : new Date(raw);
    const ms = d.getTime();
    if (!Number.isNaN(ms)) {
      timestamps.push(ms);
    }
  }
  if (timestamps.length === 0) return null;
  return new Date(Math.max(...timestamps)).toISOString();
}

export function selectBulkInviteDraftCandidates<
  T extends {
    responseStatus: string;
    person: { email: string | null; contactSuppressed: boolean } | null;
    inviteDraft?: { status: string } | null;
  },
>(invitations: readonly T[]): T[] {
  return invitations.filter((inv) => {
    if (inv.responseStatus !== "provisional") return false;
    if (!inv.person || inv.person.contactSuppressed) return false;
    if (!inv.person.email?.trim()) return false;
    if (
      inv.inviteDraft &&
      ["draft", "awaiting_approval", "approved", "sent"].includes(
        inv.inviteDraft.status,
      )
    ) {
      return false;
    }
    return true;
  });
}

export function isPaymentOverdue(
  dueDate: Date | string | null | undefined,
  paid: boolean,
  now: Date = new Date(),
): boolean {
  if (paid || !dueDate) return false;
  const d = dueDate instanceof Date ? dueDate : new Date(dueDate);
  if (Number.isNaN(d.getTime())) return false;
  const dueUtcDay = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
  );
  const nowUtcDay = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  return dueUtcDay < nowUtcDay;
}

export const BREAKFAST_CHASE_INTERVAL_DAYS = 7;

const UK_BANK_HOLIDAYS = new Set([
  // 2026 (England & Wales)
  "2026-01-01",
  "2026-04-03",
  "2026-04-06",
  "2026-05-04",
  "2026-05-25",
  "2026-08-31",
  "2026-12-25",
  "2026-12-28",
  // 2027 (England & Wales)
  "2027-01-01",
  "2027-03-26",
  "2027-03-29",
  "2027-05-03",
  "2027-05-31",
  "2027-08-30",
  "2027-12-27",
  "2027-12-28",
  // 2028 (England & Wales)
  "2028-01-03",
  "2028-04-14",
  "2028-04-17",
  "2028-05-01",
  "2028-05-29",
  "2028-08-28",
  "2028-12-25",
  "2028-12-26",
]);

const londonDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const londonWeekdayFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
});

/**
 * Roll a date forward to the next UK working day (skipping weekends,
 * England & Wales bank holidays, and the 24 Dec – 1 Jan Christmas shutdown).
 */
export function adjustToNextUkWorkingDay(date: Date): Date {
  let cursor = new Date(date.getTime());
  for (let i = 0; i < 31; i += 1) {
    const weekday = londonWeekdayFormatter.format(cursor);
    const isoDate = londonDateFormatter.format(cursor);
    const monthDay = isoDate.slice(5);
    const isWeekend = weekday === "Sat" || weekday === "Sun";
    const isChristmasShutdown =
      monthDay === "01-01" || (monthDay >= "12-24" && monthDay <= "12-31");
    const isBankHoliday = UK_BANK_HOLIDAYS.has(isoDate);
    if (!isWeekend && !isChristmasShutdown && !isBankHoliday) {
      return cursor;
    }
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return cursor;
}

export const BREAKFAST_INVITE_CHANNELS = [
  "email",
  "linkedin",
  "phone",
  "in_person",
  "other",
] as const;

export type BreakfastInviteChannel =
  (typeof BREAKFAST_INVITE_CHANNELS)[number];

export function formatBreakfastChannelLabel(
  channel: string | null | undefined,
): string {
  switch ((channel ?? "").trim().toLowerCase()) {
    case "email":
      return "Email";
    case "linkedin":
      return "LinkedIn";
    case "phone":
      return "Phone";
    case "in_person":
      return "In person";
    case "other":
      return "Other";
    default:
      return "Email";
  }
}

export type BreakfastNextChaseStatus = "chased_1" | "chased_2" | "final_chase";

export interface BreakfastChaseSchedule {
  eligible: boolean;
  chaseComplete: boolean;
  nextChaseStatus: BreakfastNextChaseStatus | null;
  nextChaseLabel: string;
  chaseNumber: 0 | 1 | 2 | 3;
  sentAt: string | null;
  lastChasedAt: string | null;
  nextChaseDueAt: string | null;
  dueBucket: "overdue" | "due_this_week" | "upcoming" | "complete" | "not_applicable";
  isDueThisWeek: boolean;
  recommendedChannel: BreakfastInviteChannel | null;
  blockedReason: "email_bounced" | "reply_pending" | null;
}

function toValidDate(val: Date | string | null | undefined): Date | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function normalizeInviteChannel(
  raw: string | null | undefined,
): BreakfastInviteChannel | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if ((BREAKFAST_INVITE_CHANNELS as readonly string[]).includes(cleaned)) {
    return cleaned as BreakfastInviteChannel;
  }
  return null;
}

/**
 * Evaluates the weekly 3-round non-reply chase cadence:
 *   Invited (none/invited) -> +7d -> 1st chase (chased_1)
 *   1st chase (chased_1)   -> +7d -> 2nd chase (chased_2)
 *   2nd chase (chased_2)   -> +7d -> Final chase (final_chase)
 *   Final chase            -> complete (stops after 3 chases)
 *
 * Bounce safeguard: when `emailBounced` is true and no valid non-email invitation
 * has been sent (`!invitedAt` or `inviteChannel` is null/"email"), chasing is blocked
 * until resent via another channel (recommending LinkedIn).
 */
export function evaluateBreakfastChaseSchedule(
  params: {
    replyPending?: boolean;
    responseStatus: string;
    chaseStatus: string;
    invitedAt?: Date | string | null;
    lastChasedAt?: Date | string | null;
    updatedAt?: Date | string | null;
    eventDate: Date | string;
    eventStatus?: string;
    contactSuppressed?: boolean;
    inviteChannel?: string | null;
    emailBounced?: boolean;
  },
  now: Date = new Date(),
): BreakfastChaseSchedule {
  const invitedDate = toValidDate(params.invitedAt);
  const lastChasedDate = toValidDate(params.lastChasedAt);
  const updatedDate = toValidDate(params.updatedAt);
  const eventDateObj = toValidDate(params.eventDate);
  const startOfToday = getStartOfTodayUtc(now);
  const parsedChannel = normalizeInviteChannel(params.inviteChannel);
  const bounced = Boolean(params.emailBounced);
  if (params.replyPending) return {
    eligible:false,chaseComplete:false,nextChaseStatus:null,nextChaseLabel:"Reply awaiting review",
    chaseNumber:0,sentAt:invitedDate?.toISOString()??null,lastChasedAt:lastChasedDate?.toISOString()??null,
    nextChaseDueAt:null,dueBucket:"not_applicable",isDueThisWeek:false,recommendedChannel:null,blockedReason:"reply_pending"
  };

  const recommendedChannel: BreakfastInviteChannel =
    bounced && (!parsedChannel || parsedChannel === "email")
      ? "linkedin"
      : parsedChannel ?? "email";

  if (
    bounced &&
    (!invitedDate || !parsedChannel || parsedChannel === "email") &&
    !params.contactSuppressed &&
    params.responseStatus !== "accepted" &&
    params.responseStatus !== "declined" &&
    params.eventStatus !== "completed" &&
    params.eventStatus !== "cancelled" &&
    eventDateObj &&
    eventDateObj.getTime() >= startOfToday.getTime()
  ) {
    return {
      eligible: false,
      chaseComplete: false,
      nextChaseStatus: null,
      nextChaseLabel: "Email bounced — resend via LinkedIn",
      chaseNumber: 0,
      sentAt: invitedDate ? invitedDate.toISOString() : null,
      lastChasedAt: lastChasedDate ? lastChasedDate.toISOString() : null,
      nextChaseDueAt: null,
      dueBucket: "not_applicable",
      isDueThisWeek: false,
      recommendedChannel: "linkedin",
      blockedReason: "email_bounced",
    };
  }

  if (
    params.contactSuppressed ||
    params.responseStatus !== "no_response" ||
    params.eventStatus === "completed" ||
    params.eventStatus === "cancelled" ||
    !eventDateObj ||
    eventDateObj.getTime() < startOfToday.getTime()
  ) {
    return {
      eligible: false,
      chaseComplete: false,
      nextChaseStatus: null,
      nextChaseLabel: "Not eligible",
      chaseNumber: 0,
      sentAt: invitedDate ? invitedDate.toISOString() : null,
      lastChasedAt: lastChasedDate ? lastChasedDate.toISOString() : null,
      nextChaseDueAt: null,
      dueBucket: "not_applicable",
      isDueThisWeek: false,
      recommendedChannel,
      blockedReason: null,
    };
  }

  if (params.chaseStatus === "final_chase") {
    return {
      eligible: false,
      chaseComplete: true,
      nextChaseStatus: null,
      nextChaseLabel: "All 3 chases sent",
      chaseNumber: 3,
      sentAt: invitedDate ? invitedDate.toISOString() : null,
      lastChasedAt: lastChasedDate ? lastChasedDate.toISOString() : null,
      nextChaseDueAt: null,
      dueBucket: "complete",
      isDueThisWeek: false,
      recommendedChannel,
      blockedReason: null,
    };
  }

  let nextChaseStatus: BreakfastNextChaseStatus;
  let nextChaseLabel: string;
  let chaseNumber: 1 | 2 | 3;
  let referenceDate: Date;

  if (params.chaseStatus === "chased_2") {
    nextChaseStatus = "final_chase";
    nextChaseLabel = "Final chase";
    chaseNumber = 3;
    referenceDate = lastChasedDate ?? invitedDate ?? updatedDate ?? now;
  } else if (params.chaseStatus === "chased_1") {
    nextChaseStatus = "chased_2";
    nextChaseLabel = "2nd chase";
    chaseNumber = 2;
    referenceDate = lastChasedDate ?? invitedDate ?? updatedDate ?? now;
  } else {
    nextChaseStatus = "chased_1";
    nextChaseLabel = "1st chase";
    chaseNumber = 1;
    referenceDate = invitedDate ?? updatedDate ?? now;
  }

  const nextChaseDueAt = adjustToNextUkWorkingDay(
    new Date(referenceDate.getTime() + BREAKFAST_CHASE_INTERVAL_DAYS * 86_400_000),
  );
  const endOfWeek = getEndOfCurrentWeekUtc(now);
  const dueBucket: "overdue" | "due_this_week" | "upcoming" =
    nextChaseDueAt.getTime() < startOfToday.getTime()
      ? "overdue"
      : nextChaseDueAt.getTime() <= endOfWeek.getTime()
        ? "due_this_week"
        : "upcoming";

  return {
    eligible: true,
    chaseComplete: false,
    nextChaseStatus,
    nextChaseLabel,
    chaseNumber,
    sentAt: (invitedDate ?? updatedDate)?.toISOString() ?? null,
    lastChasedAt: lastChasedDate ? lastChasedDate.toISOString() : null,
    nextChaseDueAt: nextChaseDueAt.toISOString(),
    dueBucket,
    isDueThisWeek: dueBucket === "overdue" || dueBucket === "due_this_week",
    recommendedChannel,
    blockedReason: null,
  };
}
