import type { FolkInteraction } from "@/lib/folk/types";

export const MAX_GOLD_ACCOUNTS_PER_FOUNDER = 50;

export class GoldListRuleError extends Error {
  readonly status: number;

  constructor(message: string, status = 409) {
    super(message);
    this.name = "GoldListRuleError";
    this.status = status;
  }
}

export function assertFounderGoldCap(params: {
  ownerUserId: string;
  ownerName?: string | null;
  activeCountForOwner: number;
  alreadyActiveUnderOwner?: boolean;
}): void {
  if (params.alreadyActiveUnderOwner) return;
  if (params.activeCountForOwner >= MAX_GOLD_ACCOUNTS_PER_FOUNDER) {
    const label = params.ownerName?.trim() || "This founder";
    throw new GoldListRuleError(
      `${label} already has ${MAX_GOLD_ACCOUNTS_PER_FOUNDER} active Gold-list companies (maximum cap). Archive or reassign an existing company first.`,
      409,
    );
  }
}

export interface AccountFitSummary {
  meetsTeamSizeCriteria: boolean | null;
  hasLegacySetup: boolean;
  summaryLabel: string;
}

export function evaluateAccountFit(params: {
  marketingTeamSize: number | null;
  legacySetupNotes: string | null;
}): AccountFitSummary {
  const meetsTeamSizeCriteria =
    params.marketingTeamSize === null
      ? null
      : params.marketingTeamSize > 10;
  const hasLegacySetup = Boolean(
    params.legacySetupNotes && params.legacySetupNotes.trim().length > 0,
  );

  const parts: string[] = [];
  if (meetsTeamSizeCriteria === true) {
    parts.push(`Team > 10 (${params.marketingTeamSize})`);
  } else if (meetsTeamSizeCriteria === false) {
    parts.push(`Team ≤ 10 (${params.marketingTeamSize})`);
  } else {
    parts.push("Team size unknown");
  }
  if (hasLegacySetup) {
    parts.push("Legacy setup noted");
  }

  return {
    meetsTeamSizeCriteria,
    hasLegacySetup,
    summaryLabel: parts.join(" · "),
  };
}

export type ActivityChannel =
  | "email"
  | "linkedin"
  | "postcard"
  | "call"
  | "meeting"
  | "other";

export type ActivityDirection = "outbound" | "inbound" | "note";

export type ActivitySubtype =
  | "genuine"
  | "auto_reply"
  | "bounce"
  | "uncertain"
  | "meeting_invitation"
  | "meeting_scheduled"
  | "meeting_accepted"
  | "meeting_cancelled"
  | "meeting_held"
  | "meeting_attendance_unknown";

export const NON_HELD_MEETING_SUBTYPES = new Set<string>([
  "meeting_invitation",
  "meeting_scheduled",
  "meeting_accepted",
  "meeting_cancelled",
  "meeting_attendance_unknown",
]);

export const REAL_OUTREACH_CHANNELS = new Set<string>([
  "email",
  "linkedin",
  "postcard",
  "call",
  "meeting",
]);

/**
 * Counts only genuine outreach & reply touchpoints (outbound/inbound across real
 * channels, plus synced Folk email/held-meeting entries even when sender is masked).
 * Notes, research updates, bounces, OOO auto-replies, unverified/scheduled calendar
 * invitations, and channel="other" entries never count as meaningful conversations.
 */
export function isRealOutreachActivity(activity: {
  channel?: string | null;
  direction?: string | null;
  sourceSystem?: string | null;
  activitySubtype?: string | null;
}): boolean {
  if (
    activity.activitySubtype === "bounce" ||
    activity.activitySubtype === "auto_reply" ||
    (activity.activitySubtype &&
      NON_HELD_MEETING_SUBTYPES.has(activity.activitySubtype))
  ) {
    return false;
  }
  const dir = (activity.direction ?? "").toLowerCase();
  // Backward compatibility for callers that only provide direction without channel
  if (activity.channel === undefined) {
    return dir !== "note";
  }
  const channel = (activity.channel ?? "").toLowerCase();
  if (!REAL_OUTREACH_CHANNELS.has(channel)) {
    return false;
  }
  if (dir === "outbound" || dir === "inbound") {
    return true;
  }
  if (
    dir === "note" &&
    (activity.sourceSystem === "folk_gmail" ||
      activity.sourceSystem === "folk_logged")
  ) {
    return true;
  }
  return false;
}

const CORRECTION_SIGNAL_PREFIX =
  /^(correction|erratum|data\s+fix|duplicate|retraction)\s*:/i;

export function isCorrectionSignalTitle(
  title: string | null | undefined,
): boolean {
  if (!title) return false;
  return CORRECTION_SIGNAL_PREFIX.test(title.trim());
}

const SIGNAL_BASE_WEIGHTS: Record<string, number> = {
  leadership_change: 50,
  acquisition: 45,
  consolidation: 42,
  integration: 38,
  funding: 35,
  other: 15,
};

/**
 * Scores a buying signal by trigger type strength, recency (dated triggers outrank
 * undated headlines), and verification confidence. Returns 0 for superseded or correction notes.
 */
export function computeSignalStrengthScore(
  signal:
    | {
        signalType: string;
        title?: string | null;
        factType?: string | null;
        signalDate: Date | null;
        supersededAt?: Date | null;
      }
    | null
    | undefined,
  now: Date = new Date(),
): number {
  if (!signal) return 0;
  if (signal.supersededAt) return 0;
  if (isCorrectionSignalTitle(signal.title)) return 0;

  const base = SIGNAL_BASE_WEIGHTS[signal.signalType] ?? 15;
  let score: number;
  if (signal.signalDate) {
    const daysAgo = Math.max(
      0,
      Math.floor(
        (now.getTime() - signal.signalDate.getTime()) / (24 * 60 * 60 * 1000),
      ),
    );
    const recencyBonus =
      daysAgo <= 30
        ? 40
        : daysAgo <= 90
          ? 30
          : daysAgo <= 180
            ? 20
            : daysAgo <= 365
              ? 10
              : 5;
    score = base + recencyBonus;
  } else {
    score = Math.floor(base / 2);
  }

  if (signal.factType === "verified") score += 5;
  else if (signal.factType === "interpretation") score += 2;

  return score;
}

/**
 * Selects the newest dated, active buying signal (skipping superseded signals and
 * correction headlines), falling back to undated active signals only if no dated signal exists.
 */
export function selectLatestBuyingSignal<
  T extends {
    signalType: string;
    title: string;
    factType?: string | null;
    signalDate: Date | null;
    observedAt: Date;
    supersededAt?: Date | null;
  },
>(signals: readonly T[], now: Date = new Date()): T | null {
  const candidates = signals.filter(
    (s) => !s.supersededAt && !isCorrectionSignalTitle(s.title),
  );
  if (candidates.length === 0) return null;

  return [...candidates].sort((a, b) => {
    const aHasDate = a.signalDate ? 1 : 0;
    const bHasDate = b.signalDate ? 1 : 0;
    if (bHasDate !== aHasDate) return bHasDate - aHasDate;

    if (a.signalDate && b.signalDate) {
      const dateDiff = b.signalDate.getTime() - a.signalDate.getTime();
      if (dateDiff !== 0) return dateDiff;
    }

    const strengthDiff =
      computeSignalStrengthScore(b, now) - computeSignalStrengthScore(a, now);
    if (strengthDiff !== 0) return strengthDiff;

    return b.observedAt.getTime() - a.observedAt.getTime();
  })[0];
}

/**
 * Extracts normalized subject, body text, and raw object metadata (if Folk returns
 * structured email content such as `{ subject, snippet }`) from a Folk interaction.
 */
export function extractFolkInteractionParts(interaction: FolkInteraction): {
  subject: string | null;
  bodyText: string | null;
  contentRecord: Record<string, unknown> | null;
} {
  const titleText =
    typeof interaction.title === "string" && interaction.title.trim().length > 0
      ? interaction.title.trim()
      : null;

  if (typeof interaction.content === "string") {
    const trimmed = interaction.content.trim();
    return {
      subject: titleText,
      bodyText: trimmed.length > 0 ? trimmed : null,
      contentRecord: null,
    };
  }

  if (interaction.content && typeof interaction.content === "object") {
    const rec = interaction.content as Record<string, unknown>;
    const pickNonEmpty = (val: unknown): string | null =>
      typeof val === "string" && val.trim().length > 0 ? val.trim() : null;

    const contentSubject = pickNonEmpty(rec.subject);
    const contentBody =
      pickNonEmpty(rec.snippet) ??
      pickNonEmpty(rec.text) ??
      pickNonEmpty(rec.body) ??
      pickNonEmpty(rec.description);

    return {
      subject: titleText ?? contentSubject ?? null,
      bodyText: contentBody ?? contentSubject ?? null,
      contentRecord: rec,
    };
  }

  return {
    subject: titleText,
    bodyText: null,
    contentRecord: null,
  };
}

function isStructuredEmailRecord(contentRecord: Record<string, unknown> | null): boolean {
  if (!contentRecord) return false;
  return (
    typeof contentRecord.subject === "string" ||
    typeof contentRecord.snippet === "string" ||
    contentRecord.from !== undefined ||
    contentRecord.to !== undefined ||
    contentRecord.sender !== undefined ||
    contentRecord.recipients !== undefined
  );
}

export function inferFolkInteractionChannel(
  interaction: FolkInteraction,
): ActivityChannel {
  const raw = [
    interaction.importedType,
    interaction.interactionType,
    interaction.activityType,
    interaction.type,
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ")
    .toLowerCase();

  if (raw.includes("email") || raw.includes("gmail")) return "email";
  if (raw.includes("linkedin")) return "linkedin";
  if (raw.includes("postcard") || raw.includes("direct mail")) return "postcard";
  if (raw.includes("call") || raw.includes("phone")) return "call";
  if (raw.includes("meeting") || raw.includes("calendar")) return "meeting";

  const parts = extractFolkInteractionParts(interaction);
  const textHints = [parts.subject, parts.bodyText]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (textHints.includes("postcard")) return "postcard";

  const isEmailReplySubject = /^(re|fw|fwd):\s/i.test(parts.subject ?? "");
  const hasCalendarLocation =
    typeof parts.contentRecord?.location === "string" &&
    parts.contentRecord.location.trim().length > 0;
  if (hasCalendarLocation && !isEmailReplySubject) {
    return "meeting";
  }

  // Synced Gmail emails in Folk often arrive as `type: "message"` with
  // `content: { subject, snippet }`. Recognise those as email BEFORE checking
  // free-text keywords like "breakfast" so breakfast invite emails are not
  // misclassified as meetings.
  if (isStructuredEmailRecord(parts.contentRecord) || isEmailReplySubject) {
    return "email";
  }

  if (textHints.includes("linkedin")) return "linkedin";
  if (/\b(phone call|called|call with|voicemail)\b/.test(textHints)) {
    return "call";
  }
  if (/\b(meeting|met with|breakfast|coffee|intro call|zoom|teams)\b/.test(textHints)) {
    return "meeting";
  }

  if (raw.includes("message") || raw.includes("dm") || raw.includes("sms")) {
    return "email";
  }

  return "other";
}

function collectEmailsFromField(val: unknown, out: Set<string>): void {
  if (!val) return;
  if (typeof val === "string") {
    const trimmed = val.trim().toLowerCase();
    if (trimmed.includes("@")) {
      const match = trimmed.match(/<([^>\s]+@[^>\s]+)>/);
      out.add(match ? match[1] : trimmed);
    }
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      collectEmailsFromField(item, out);
    }
    return;
  }
  if (typeof val === "object") {
    const rec = val as Record<string, unknown>;
    for (const key of ["email", "address", "value"]) {
      if (typeof rec[key] === "string") {
        collectEmailsFromField(rec[key], out);
      }
    }
    if (rec.user) collectEmailsFromField(rec.user, out);
    if (rec.entity) collectEmailsFromField(rec.entity, out);
    if (rec.emails) collectEmailsFromField(rec.emails, out);
  }
}

function collectEntityIdsFromField(val: unknown, out: Set<string>): void {
  if (!val) return;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (/^(usr|per|user)_[a-z0-9-]+$/i.test(trimmed)) {
      out.add(trimmed);
    }
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      collectEntityIdsFromField(item, out);
    }
    return;
  }
  if (typeof val === "object") {
    const rec = val as Record<string, unknown>;
    for (const key of ["id", "userId", "entityId"]) {
      if (typeof rec[key] === "string" && rec[key].trim().length > 0) {
        out.add((rec[key] as string).trim());
      }
    }
    if (rec.user) collectEntityIdsFromField(rec.user, out);
    if (rec.entity) collectEntityIdsFromField(rec.entity, out);
  }
}

function extractFirstEmailFromField(val: unknown): string | null {
  const set = new Set<string>();
  collectEmailsFromField(val, set);
  return set.values().next().value ?? null;
}

/**
 * Resolves a single committed founder UUID from a Folk interaction when exposed
 * unambiguously via Folk's user/author/sender/recipient/participant metadata
 * (supporting both email addresses and Folk `usr_...` entity IDs on `from`/`to`).
 * Returns null honestly when Folk omits attribution or matches both founders.
 */
export function extractFolkInteractionFounderId(
  interaction: FolkInteraction,
  ctx: {
    founderByEmail: ReadonlyMap<string, string>;
    folkUserIdToFounderId: ReadonlyMap<string, string>;
  },
): string | null {
  const extra = interaction as Record<string, unknown>;
  const parts = extractFolkInteractionParts(interaction);
  const contentRecord = parts.contentRecord;

  const userCandidates: Array<{ id?: string | null; email?: string | null } | null | undefined> = [
    interaction.user,
    interaction.createdBy,
    interaction.author,
    interaction.owner,
  ];
  for (const candidate of userCandidates) {
    if (!candidate) continue;
    const email = candidate.email?.trim().toLowerCase();
    if (email && ctx.founderByEmail.has(email)) {
      return ctx.founderByEmail.get(email)!;
    }
    if (candidate.id && ctx.folkUserIdToFounderId.has(candidate.id)) {
      return ctx.folkUserIdToFounderId.get(candidate.id)!;
    }
  }

  if (interaction.userId && ctx.folkUserIdToFounderId.has(interaction.userId)) {
    return ctx.folkUserIdToFounderId.get(interaction.userId)!;
  }

  const fromFields = [
    extra.from,
    extra.sender,
    extra.fromEmail,
    extra.senderEmail,
    contentRecord?.from,
    contentRecord?.sender,
    contentRecord?.fromEmail,
    contentRecord?.senderEmail,
  ];
  const fromEmails = new Set<string>();
  const fromIds = new Set<string>();
  for (const f of fromFields) {
    collectEmailsFromField(f, fromEmails);
    collectEntityIdsFromField(f, fromIds);
  }
  for (const em of fromEmails) {
    if (ctx.founderByEmail.has(em)) return ctx.founderByEmail.get(em)!;
  }
  for (const id of fromIds) {
    if (ctx.folkUserIdToFounderId.has(id)) return ctx.folkUserIdToFounderId.get(id)!;
  }

  const matchedFounders = new Set<string>();
  const otherEmails = new Set<string>();
  const otherIds = new Set<string>();
  for (const f of [
    extra.to,
    extra.recipients,
    extra.participants,
    contentRecord?.to,
    contentRecord?.recipients,
  ]) {
    collectEmailsFromField(f, otherEmails);
    collectEntityIdsFromField(f, otherIds);
  }
  for (const em of otherEmails) {
    const fId = ctx.founderByEmail.get(em);
    if (fId) matchedFounders.add(fId);
  }
  for (const id of otherIds) {
    const fId = ctx.folkUserIdToFounderId.get(id);
    if (fId) matchedFounders.add(fId);
  }
  if (matchedFounders.size === 1) {
    return matchedFounders.values().next().value ?? null;
  }

  return null;
}

export function inferFolkInteractionDirection(
  interaction: FolkInteraction,
  founderEmails: readonly string[] = [],
  folkFounderUserIds: readonly string[] = [],
): ActivityDirection {
  const extra = interaction as Record<string, unknown>;
  const parts = extractFolkInteractionParts(interaction);
  const contentRecord = parts.contentRecord;

  const rawDir =
    typeof extra.direction === "string"
      ? extra.direction
      : typeof contentRecord?.direction === "string"
        ? contentRecord.direction
        : "";
  const explicitDir = rawDir.toLowerCase();
  if (explicitDir.includes("out") || explicitDir.includes("sent")) {
    return "outbound";
  }
  if (explicitDir.includes("in") || explicitDir.includes("receiv")) {
    return "inbound";
  }

  const normalizedFounderEmails = new Set(
    founderEmails.map((e) => e.trim().toLowerCase()).filter(Boolean),
  );
  const normalizedFounderIds = new Set(
    folkFounderUserIds.map((id) => id.trim()).filter(Boolean),
  );

  const fromEmail =
    extractFirstEmailFromField(extra.from) ??
    extractFirstEmailFromField(extra.sender) ??
    extractFirstEmailFromField(extra.fromEmail) ??
    extractFirstEmailFromField(extra.senderEmail) ??
    extractFirstEmailFromField(contentRecord?.from) ??
    extractFirstEmailFromField(contentRecord?.sender) ??
    extractFirstEmailFromField(contentRecord?.fromEmail) ??
    extractFirstEmailFromField(contentRecord?.senderEmail);

  const fromIds = new Set<string>();
  for (const f of [
    extra.from,
    extra.sender,
    contentRecord?.from,
    contentRecord?.sender,
  ]) {
    collectEntityIdsFromField(f, fromIds);
  }

  const channel = inferFolkInteractionChannel(interaction);
  const isEmail =
    (interaction.importedType ?? "").toLowerCase() === "email" ||
    (interaction.type ?? "").toLowerCase() === "email" ||
    channel === "email";

  if (fromEmail) {
    if (normalizedFounderEmails.has(fromEmail)) {
      return "outbound";
    }
    if (normalizedFounderEmails.size > 0 || isEmail) {
      return "inbound";
    }
  }

  if (fromIds.size > 0) {
    for (const id of fromIds) {
      if (normalizedFounderIds.has(id)) {
        return "outbound";
      }
    }
    if (normalizedFounderIds.size > 0 || isEmail) {
      return "inbound";
    }
  }

  if (channel === "postcard") {
    return "outbound";
  }

  const actorEmail =
    interaction.user?.email?.trim().toLowerCase() ??
    interaction.createdBy?.email?.trim().toLowerCase() ??
    interaction.author?.email?.trim().toLowerCase() ??
    null;
  if (
    actorEmail &&
    normalizedFounderEmails.has(actorEmail) &&
    (isEmail ||
      channel === "linkedin" ||
      channel === "call" ||
      channel === "meeting")
  ) {
    return "outbound";
  }

  const rawType = [
    interaction.importedType,
    interaction.interactionType,
    interaction.activityType,
    interaction.type,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (rawType.includes("outbound") || rawType.includes("sent")) {
    return "outbound";
  }
  if (rawType.includes("inbound") || rawType.includes("received")) {
    return "inbound";
  }

  if (rawType.includes("message") && parts.subject) {
    if (/\b(sent|emailed|messaged|outreach)\b/i.test(parts.subject)) {
      return "outbound";
    }
    if (/\b(replied|received|inbound)\b/i.test(parts.subject)) {
      return "inbound";
    }
  }

  return "note";
}

const AUTOMATED_REPLY_SUBJECT_OR_BODY_RE =
  /\b(out of office|automatic reply|auto[- ]?reply|auto[- ]?response|ooo\b|on annual leave|away from the office|vacation reply)\b/i;

const BOUNCE_OR_NDR_RE =
  /\b(undeliverable|delivery status notification|mail delivery subsystem|mailer-daemon|returned mail|delivery(?: has)? failed|failed to deliver|address not found|mailbox unavailable|permanent error|recipient address rejected)\b/i;

export function isBounceInteraction(activity: {
  subject?: string | null;
  bodyPreview?: string | null;
}): boolean {
  const text = [activity.subject, activity.bodyPreview]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ");
  return Boolean(text && BOUNCE_OR_NDR_RE.test(text));
}

export function isAutomatedReplyInteraction(activity: {
  subject?: string | null;
  bodyPreview?: string | null;
}): boolean {
  const text = [activity.subject, activity.bodyPreview]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ");
  return Boolean(text && AUTOMATED_REPLY_SUBJECT_OR_BODY_RE.test(text));
}

/**
 * Returns true when an inbound email appears to be an out-of-office auto-reply
 * or delivery bounce/NDR rather than a genuine personal reply.
 */
export function isAutomatedOrBounceInteraction(activity: {
  subject?: string | null;
  bodyPreview?: string | null;
}): boolean {
  return isBounceInteraction(activity) || isAutomatedReplyInteraction(activity);
}

const SYSTEM_BOUNCE_LOCAL_PARTS =
  /^(mailer-daemon|postmaster|noreply|no-reply|donotreply|do-not-reply|bounce|bounces|daemon|automailer)$/i;

const EXPLICIT_FAILED_RECIPIENT_PATTERNS: RegExp[] = [
  /(?:final-recipient|original-recipient)\s*:\s*(?:rfc822\s*;\s*)?<?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})>?/gi,
  /(?:delivery(?:\s+has)?\s+failed(?:\s+permanently)?|failed\s+to\s+deliver|undeliverable|cannot\s+be\s+delivered|could\s+not\s+be\s+delivered|couldn't\s+be\s+delivered|wasn't\s+delivered|message\s+not\s+delivered|returned\s+mail|rejected|bounced)\s+(?:to|for)\s+(?:recipient\s+)?<?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})>?/gi,
  /(?:address\s+not\s+found|mailbox\s+(?:unavailable|not\s+found)|user\s+unknown|no\s+such\s+user|recipient\s+address\s+rejected)\s*[:\-(]?\s*<?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})>?/gi,
  /(?:your\s+message\s+(?:wasn't|could\s+not\s+be)\s+delivered\s+to)\s+<?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})>?/gi,
  /<?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})>?\s*(?:could\s+not\s+be\s+found|was\s+not\s+found|does\s+not\s+exist|is\s+undeliverable|bounced|rejected|mailbox\s+unavailable|address\s+not\s+found)/gi,
];

/**
 * Extracts the specific recipient email address that bounced from bounce/NDR text,
 * prioritizing explicit failed-recipient evidence and ignoring system daemon senders
 * and founders. When multiple addresses appear and the failed recipient cannot be
 * reliably isolated, returns null rather than guessing or blocking a replacement address.
 */
export function extractBouncedEmailFromActivity(
  activity: {
    subject?: string | null;
    bodyPreview?: string | null;
  },
  options?: {
    founderEmails?: readonly string[];
    currentPersonEmail?: string | null;
  },
): string | null {
  const text = [activity.subject, activity.bodyPreview]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ");
  if (!text) return null;

  const ignoredFounders = new Set(
    (options?.founderEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean),
  );
  const isEligibleCandidate = (rawEmail: string): string | null => {
    const email = rawEmail.trim().toLowerCase();
    if (!email) return null;
    const local = email.split("@", 1)[0] ?? "";
    if (ignoredFounders.has(email) || SYSTEM_BOUNCE_LOCAL_PARTS.test(local)) {
      return null;
    }
    return email;
  };

  // 1. Prioritize explicit failed-recipient phrasing so forwarding/replacement hints
  // ("Please use new@example.org instead") never hijack old@example.org.
  const explicitFailed: string[] = [];
  for (const pattern of EXPLICIT_FAILED_RECIPIENT_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const candidate = m[1] ? isEligibleCandidate(m[1]) : null;
      if (candidate && !explicitFailed.includes(candidate)) {
        explicitFailed.push(candidate);
      }
    }
  }
  if (explicitFailed.length === 1) {
    return explicitFailed[0];
  }
  if (explicitFailed.length > 1) {
    return null;
  }

  // 2. Fallback only when the bounce text mentions a single non-system, non-founder address.
  const matches = text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? [];
  const candidates: string[] = [];
  for (const raw of matches) {
    const candidate = isEligibleCandidate(raw);
    if (candidate && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  }

  if (candidates.length === 1) {
    return candidates[0];
  }
  return null;
}

const MEETING_CANCELLED_RE = /\b(cancelled|canceled|declined)\b/i;
const MEETING_INVITE_RE = /^(invitation|invite):|\b(calendar invite|meeting invitation)\b/i;
const MEETING_ACCEPTED_RE = /^accepted:\s|\b(accepted invitation|calendar acceptance)\b/i;
const MEETING_PRE_AGENDA_RE =
  /\b(agenda|topics to discuss|proposed agenda|pre-read|prep notes)\b\s*[:\-]/i;
const MEETING_HELD_EVIDENCE_RE =
  /\b(met with|we met|had (?:a|our|the) (?:call|meeting|coffee|breakfast|catch[- ]?up)|great (?:to )?(?:meet|meeting|chat|catching up)|good (?:to )?(?:meet|meeting|chat|speaking)|thanks for (?:meeting|joining|your time|catching up)|thank you for (?:meeting|joining|your time)|meeting notes|notes from (?:our|the) (?:meeting|call)|follow[- ]?up (?:from|after) (?:our|the) (?:meeting|call)|attended (?:the|our) (?:meeting|call|breakfast|session)|spoke with|caught up with)\b/i;

export function classifyMeetingActivitySubtype(params: {
  subject?: string | null;
  bodyPreview?: string | null;
  rawType?: string | null;
  status?: string | null;
  sourceSystem?: string | null;
  occurredAt: Date;
  now?: Date;
}):
  | "meeting_invitation"
  | "meeting_scheduled"
  | "meeting_accepted"
  | "meeting_cancelled"
  | "meeting_held"
  | "meeting_attendance_unknown" {
  const now = params.now ?? new Date();
  const status = params.status?.trim().toLowerCase() ?? "";
  const rawType = params.rawType?.trim().toLowerCase() ?? "";
  const text = [params.subject, params.bodyPreview]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ");

  if (status === "cancelled" || status === "canceled" || status === "declined" || MEETING_CANCELLED_RE.test(text)) {
    return "meeting_cancelled";
  }
  if (status === "accepted" || MEETING_ACCEPTED_RE.test(text)) {
    return "meeting_accepted";
  }
  if (status === "invited" || status === "tentative" || MEETING_INVITE_RE.test(text)) {
    return "meeting_invitation";
  }
  if (params.occurredAt.getTime() > now.getTime()) {
    return "meeting_scheduled";
  }
  if (
    status === "held" ||
    status === "completed" ||
    status === "attended" ||
    params.sourceSystem === "tracker_manual" ||
    rawType.includes("completed")
  ) {
    return "meeting_held";
  }
  if (!MEETING_PRE_AGENDA_RE.test(text) && MEETING_HELD_EVIDENCE_RE.test(text)) {
    return "meeting_held";
  }
  return "meeting_attendance_unknown";
}

export function normalizeFolkInteraction(
  interaction: FolkInteraction,
  ctx: {
    goldAccountId?: string | null;
    warmListItemId?: string | null;
    companyLinkIdAtTime?: string | null;
    folkPersonLinkId: string;
    ownerUserId?: string | null;
    founderEmails?: readonly string[];
    folkFounderUserIds?: readonly string[];
    direction?: ActivityDirection;
    now?: Date;
  },
) {
  const occurredAtRaw =
    interaction.dateTime ?? interaction.datetime ?? interaction.createdAt;
  const parsedDate = occurredAtRaw ? new Date(occurredAtRaw) : new Date();
  const occurredAt = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

  const parts = extractFolkInteractionParts(interaction);
  const channel = inferFolkInteractionChannel(interaction);
  const isEmail =
    channel === "email" &&
    ((interaction.importedType ?? "").toLowerCase().includes("email") ||
      (interaction.importedType ?? "").toLowerCase().includes("gmail") ||
      (interaction.interactionType ?? "").toLowerCase().includes("email") ||
      (interaction.type ?? "").toLowerCase().includes("email") ||
      isStructuredEmailRecord(parts.contentRecord) ||
      /^(re|fw|fwd):\s/i.test(parts.subject ?? ""));
  const direction =
    ctx.direction ??
    inferFolkInteractionDirection(
      interaction,
      ctx.founderEmails ?? [],
      ctx.folkFounderUserIds ?? [],
    );
  const privacyLevel = interaction.privacyLevel?.trim() ?? "";
  const visibilityRestricted =
    Boolean(interaction.privacyRestricted) ||
    /^(private|restricted|personal|only_me|onlyme)$/i.test(privacyLevel);

  const previewSource = visibilityRestricted
    ? "[Visibility restricted by Folk privacy settings]"
    : parts.bodyText;
  const bodyPreview = previewSource ? previewSource.slice(0, 400) : null;

  let activitySubtype: ActivitySubtype = "genuine";
  if (isBounceInteraction({ subject: parts.subject, bodyPreview })) {
    activitySubtype = "bounce";
  } else if (
    isAutomatedReplyInteraction({ subject: parts.subject, bodyPreview })
  ) {
    activitySubtype = "auto_reply";
  } else if (channel === "meeting") {
    const extra = interaction as Record<string, unknown>;
    activitySubtype = classifyMeetingActivitySubtype({
      subject: parts.subject,
      bodyPreview: visibilityRestricted ? null : bodyPreview,
      rawType: [
        interaction.importedType,
        interaction.interactionType,
        interaction.activityType,
        interaction.type,
      ]
        .filter(Boolean)
        .join(" "),
      status:
        typeof extra.status === "string"
          ? extra.status
          : typeof parts.contentRecord?.status === "string"
            ? parts.contentRecord.status
            : null,
      sourceSystem: "folk_logged",
      occurredAt,
      now: ctx.now,
    });
  } else if (
    direction === "note" &&
    (channel === "email" || channel === "linkedin")
  ) {
    activitySubtype = "uncertain";
  }

  return {
    goldAccountId: ctx.goldAccountId ?? null,
    breakfastEventId: null,
    warmListItemId: ctx.warmListItemId ?? null,
    companyLinkIdAtTime: ctx.companyLinkIdAtTime ?? null,
    folkPersonLinkId: ctx.folkPersonLinkId,
    channel,
    direction,
    ownerUserId: ctx.ownerUserId ?? null,
    actorAgentId: null,
    conversationKey:
      interaction.threadId ?? interaction.conversationId ?? null,
    replyToActivityId: null,
    subject: parts.subject,
    bodyPreview,
    sourceSystem: (isEmail ? "folk_gmail" : "folk_logged") as
      | "folk_gmail"
      | "folk_logged",
    folkInteractionId: interaction.id,
    idempotencyKey: `folk_int_${interaction.id}`,
    executionStatus: "logged" as const,
    visibilityRestricted,
    activitySubtype,
    occurredAt,
    syncedAt: new Date(),
  };
}

const FREE_WEBMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.co.uk",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
]);

function normalizeDomainHost(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  cleaned = cleaned.replace(/^https?:\/\//, "");
  cleaned = cleaned.split(/[/?#]/, 1)[0] ?? "";
  cleaned = cleaned.replace(/:\d+$/, "").replace(/^www\./, "");
  if (!cleaned.includes(".") || cleaned.includes("@")) return null;
  return cleaned;
}

/**
 * Attributes a Folk interaction to a company (`company_link_id_at_time`) ONLY when
 * corroborated by explicit Folk company entity linkage, a matching corporate email domain,
 * or a future scheduled interaction for a currently employed contact. Prevents historical
 * interactions from a prior employer being silently stamped onto a person's new employer.
 */
export function resolveCompanyLinkIdForFolkInteraction(
  interaction: FolkInteraction,
  ctx: {
    company?: {
      id: string;
      folkCompanyId?: string | null;
      domain?: string | null;
    } | null;
    founderEmails?: readonly string[];
    occurredAt: Date;
    now?: Date;
  },
): string | null {
  const company = ctx.company;
  if (!company?.id) return null;

  const folkCompanyId = company.folkCompanyId?.trim() ?? "";
  if (folkCompanyId) {
    if (interaction.entity?.id === folkCompanyId) {
      return company.id;
    }
    if (interaction.entities?.some((e) => e.id === folkCompanyId)) {
      return company.id;
    }
  }

  const normalizedCompanyDomain = normalizeDomainHost(company.domain);
  if (
    normalizedCompanyDomain &&
    !FREE_WEBMAIL_DOMAINS.has(normalizedCompanyDomain)
  ) {
    const ignoredFounders = new Set(
      (ctx.founderEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean),
    );
    const extra = interaction as Record<string, unknown>;
    const parts = extractFolkInteractionParts(interaction);
    const contentRecord = parts.contentRecord;
    const allEmails = new Set<string>();
    for (const field of [
      extra.from,
      extra.sender,
      extra.fromEmail,
      extra.senderEmail,
      extra.to,
      extra.recipients,
      extra.participants,
      extra.cc,
      extra.bcc,
      contentRecord?.from,
      contentRecord?.sender,
      contentRecord?.fromEmail,
      contentRecord?.senderEmail,
      contentRecord?.to,
      contentRecord?.recipients,
    ]) {
      collectEmailsFromField(field, allEmails);
    }

    for (const email of allEmails) {
      if (ignoredFounders.has(email)) continue;
      const domain = email.split("@")[1]?.trim().toLowerCase();
      if (!domain || FREE_WEBMAIL_DOMAINS.has(domain)) continue;
      if (
        domain === normalizedCompanyDomain ||
        domain.endsWith(`.${normalizedCompanyDomain}`)
      ) {
        return company.id;
      }
    }
  }

  const now = ctx.now ?? new Date();
  if (ctx.occurredAt.getTime() > now.getTime()) {
    return company.id;
  }

  return null;
}

export const UPCOMING_CALENDAR_PAGE_LIMIT = 20;

/**
 * Determines whether an outreach activity has reliable company attribution
 * for a given company / Gold account. Prevents historical Folk interactions
 * from before a contact changed jobs (or lacking companyLinkIdAtTime) from
 * polluting the current employer's Gold metrics or company relationship view,
 * while preserving explicit manual/agent Gold account logs and corroborated
 * Folk activities where `companyLinkIdAtTime` matches.
 */
export function isActivityReliablyAttributedToCompany(
  act: {
    companyLinkIdAtTime?: string | null;
    goldAccountId?: string | null;
    sourceSystem?: string | null;
  },
  target: {
    folkCompanyLinkId: string;
    goldAccountId?: string | null;
  },
): boolean {
  if (act.companyLinkIdAtTime) {
    return act.companyLinkIdAtTime === target.folkCompanyLinkId;
  }
  return (
    Boolean(target.goldAccountId) &&
    act.goldAccountId === target.goldAccountId &&
    (act.sourceSystem === "tracker_manual" || act.sourceSystem === "agent")
  );
}

/**
 * Infers the `activitySubtype` for tracker- or agent-logged outreach activities
 * so manual and MCP-logged bounces, OOO auto-replies, and meetings match Folk sync.
 */
export function inferLoggedActivitySubtype(params: {
  channel: ActivityChannel;
  direction: ActivityDirection;
  subject?: string | null;
  bodyPreview?: string | null;
  sourceSystem?: string | null;
  occurredAt: Date;
  now?: Date;
}): ActivitySubtype | null {
  if (params.channel === "meeting") {
    return classifyMeetingActivitySubtype({
      subject: params.subject,
      bodyPreview: params.bodyPreview,
      sourceSystem: params.sourceSystem,
      occurredAt: params.occurredAt,
      now: params.now,
    });
  }
  if (params.direction === "inbound") {
    if (
      isBounceInteraction({
        subject: params.subject,
        bodyPreview: params.bodyPreview,
      })
    ) {
      return "bounce";
    }
    if (
      isAutomatedReplyInteraction({
        subject: params.subject,
        bodyPreview: params.bodyPreview,
      })
    ) {
      return "auto_reply";
    }
    return "genuine";
  }
  return null;
}

export function formatUpcomingCalendarCoverageNote(params: {
  available: boolean;
  recordsRead: number;
  truncated: boolean;
}): string {
  if (!params.available) {
    return "upcoming calendar coverage unavailable";
  }
  if (params.truncated) {
    return `${params.recordsRead} upcoming calendar item(s) checked (truncated at ${UPCOMING_CALENDAR_PAGE_LIMIT}-item limit — more may exist in Folk)`;
  }
  if (params.recordsRead > 0) {
    return `${params.recordsRead} upcoming calendar item(s) checked (${UPCOMING_CALENDAR_PAGE_LIMIT}-item window)`;
  }
  return `upcoming calendar checked (0 items in ${UPCOMING_CALENDAR_PAGE_LIMIT}-item window)`;
}

export interface TimelineActivityLike {
  id: string;
  folkInteractionId: string | null;
  idempotencyKey: string | null;
  occurredAt: Date;
}

/**
 * Deduplicates timeline activities across Folk interaction IDs, idempotency keys,
 * and internal row IDs while keeping separate conversations distinct.
 */
export function deduplicateTimelineActivities<T extends TimelineActivityLike>(
  activities: readonly T[],
): T[] {
  const seenFolkIds = new Set<string>();
  const seenIdempotencyKeys = new Set<string>();
  const seenIds = new Set<string>();
  const unique: T[] = [];

  for (const act of activities) {
    if (act.folkInteractionId) {
      if (seenFolkIds.has(act.folkInteractionId)) continue;
      seenFolkIds.add(act.folkInteractionId);
    }
    if (act.idempotencyKey) {
      if (seenIdempotencyKeys.has(act.idempotencyKey)) continue;
      seenIdempotencyKeys.add(act.idempotencyKey);
    }
    if (seenIds.has(act.id)) continue;
    seenIds.add(act.id);
    unique.push(act);
  }

  return unique.sort(
    (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime(),
  );
}

export interface ClassifiableAction {
  id: string;
  dueDate: Date;
  status: "open" | "needs_review" | "completed" | "cancelled";
}

export function classifyFollowUpActions<T extends ClassifiableAction>(
  actions: readonly T[],
  now: Date = new Date(),
): {
  needsReview: T[];
  overdue: T[];
  dueToday: T[];
  upcoming: T[];
  completed: T[];
} {
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  const endOfToday = new Date(now);
  endOfToday.setUTCHours(23, 59, 59, 999);

  const needsReview: T[] = [];
  const overdue: T[] = [];
  const dueToday: T[] = [];
  const upcoming: T[] = [];
  const completed: T[] = [];

  for (const action of actions) {
    if (action.status === "completed" || action.status === "cancelled") {
      completed.push(action);
      continue;
    }
    if (action.status === "needs_review") {
      needsReview.push(action);
    }
    if (action.dueDate < startOfToday) {
      overdue.push(action);
    } else if (action.dueDate <= endOfToday) {
      dueToday.push(action);
    } else {
      upcoming.push(action);
    }
  }

  return { needsReview, overdue, dueToday, upcoming, completed };
}

export type GoldRoleCategory =
  | "cmo"
  | "vp_marketing"
  | "marketing_director"
  | "marketing_ops"
  | "other";

export type GoldSignalType =
  | "leadership_change"
  | "funding"
  | "consolidation"
  | "integration"
  | "acquisition"
  | "other";

export type GoldDimension = "team" | "process" | "data" | "tech";

export const GOLD_ROLE_LABELS: Record<GoldRoleCategory, string> = {
  cmo: "CMO",
  vp_marketing: "VP Marketing",
  marketing_director: "Marketing Director",
  marketing_ops: "Marketing Ops",
  other: "Other",
};

export const GOLD_SIGNAL_TYPE_LABELS: Record<GoldSignalType, string> = {
  leadership_change: "Leadership change",
  funding: "Funding raised",
  consolidation: "Brand consolidation",
  integration: "Integration",
  acquisition: "Acquisition",
  other: "Signal",
};

export const GOLD_DIMENSION_META: Record<
  GoldDimension,
  { label: string; short: string; prompt: string }
> = {
  team: {
    label: "Team",
    short: "T",
    prompt: "Structure, headcount, key hires, or recent leadership changes",
  },
  process: {
    label: "Process",
    short: "P",
    prompt: "Campaign cadence, agency model, approvals, or planning bottlenecks",
  },
  data: {
    label: "Data",
    short: "D",
    prompt: "Attribution, customer data, CRM hygiene, or reporting gaps",
  },
  tech: {
    label: "Tech",
    short: "T",
    prompt: "CMS, MAP, CRM, analytics, or disconnected legacy tools",
  },
};

export function formatGoldRoleLabel(role: string | null | undefined): string {
  if (!role) return "Other";
  return GOLD_ROLE_LABELS[role as GoldRoleCategory] ?? role;
}

export function formatGoldSignalTypeLabel(
  signalType: string | null | undefined,
): string {
  if (!signalType) return "Signal";
  return GOLD_SIGNAL_TYPE_LABELS[signalType as GoldSignalType] ?? signalType;
}

export type SuggestedMoveActionKind =
  | "review_reply"
  | "overdue_action"
  | "map_contact"
  | "draft_message"
  | "invite_breakfast"
  | "log_activity"
  | "add_intel";

export interface SuggestedNextMove {
  id: string;
  priority: "high" | "medium" | "low";
  badge: string;
  title: string;
  reason: string;
  actionKind: SuggestedMoveActionKind;
  actionLabel: string;
  targetPersonLinkId?: string | null;
  targetPersonName?: string | null;
  targetActionId?: string | null;
  missingDimensions?: GoldDimension[];
}

export interface SuggestedMovesInput {
  contacts: ReadonlyArray<{
    id: string;
    folkPersonLinkId: string | null;
    roleCategory: string;
    isPrimaryDecisionMaker: boolean;
    coverageStatus: "mapped" | "gap" | "former";
    fullName: string | null;
    email: string | null;
    contactSuppressed?: boolean;
  }>;
  signals: ReadonlyArray<{
    signalType: string;
    title: string;
    signalDate: Date | null;
    observedAt: Date;
  }>;
  activities: ReadonlyArray<{
    direction: string;
    occurredAt: Date;
    channel?: string | null;
    sourceSystem?: string | null;
  }>;
  actions: ReadonlyArray<{
    id: string;
    title: string;
    status: "open" | "needs_review" | "completed" | "cancelled";
    dueDate: Date;
  }>;
  coveredDimensions: readonly GoldDimension[];
  marketingTeamSize: number | null;
  hasUpcomingBreakfastInvite: boolean;
  hasAvailableUpcomingBreakfasts: boolean;
  holdUntil?: Date | null;
  holdReason?: string | null;
}

export function isAccountOnHold(
  holdUntil: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!holdUntil) return false;
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  return holdUntil.getTime() >= startOfToday.getTime();
}

function pickPrimaryActiveContact<
  T extends {
    folkPersonLinkId: string | null;
    roleCategory: string;
    isPrimaryDecisionMaker: boolean;
    coverageStatus: string;
    fullName: string | null;
    contactSuppressed?: boolean;
  },
>(contacts: readonly T[]): T | null {
  const active = contacts.filter(
    (c) => c.coverageStatus === "mapped" && Boolean(c.folkPersonLinkId),
  );
  if (active.length === 0) return null;
  return (
    active.find((c) => c.isPrimaryDecisionMaker && !c.contactSuppressed) ??
    active.find((c) => c.roleCategory === "cmo" && !c.contactSuppressed) ??
    active.find((c) => !c.contactSuppressed) ??
    active[0]
  );
}

/**
 * Generates up to 3 concrete, prioritized next moves for a Gold List account
 * based on active leadership, recent signals, outreach recency, breakfast status,
 * open actions, and Team/Process/Data/Tech coverage.
 */
export function computeSuggestedNextMoves(
  input: SuggestedMovesInput,
  now: Date = new Date(),
): SuggestedNextMove[] {
  const moves: SuggestedNextMove[] = [];
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);

  const activeContacts = input.contacts.filter(
    (c) => c.coverageStatus === "mapped" && Boolean(c.folkPersonLinkId),
  );
  const formerContacts = input.contacts.filter(
    (c) => c.coverageStatus === "former",
  );
  const primary = pickPrimaryActiveContact(input.contacts);
  const primaryCanBeContacted = Boolean(
    primary && primary.folkPersonLinkId && !primary.contactSuppressed,
  );

  // 1. Reply arrived (needs_review action)
  const needsReviewAction = input.actions.find(
    (a) => a.status === "needs_review",
  );
  if (needsReviewAction) {
    moves.push({
      id: "review_reply",
      priority: "high",
      badge: "Reply arrived",
      title: `Review reply & follow up: ${needsReviewAction.title}`,
      reason: "An inbound reply arrived and flagged this follow-up action.",
      actionKind: "review_reply",
      actionLabel: "Open Actions",
      targetActionId: needsReviewAction.id,
    });
  }

  if (isAccountOnHold(input.holdUntil, now)) {
    return moves.slice(0, 3);
  }

  // 2. Overdue open action
  const overdueAction = input.actions.find(
    (a) => a.status === "open" && a.dueDate < startOfToday,
  );
  if (overdueAction) {
    const daysOverdue = Math.max(
      1,
      Math.floor(
        (startOfToday.getTime() - overdueAction.dueDate.getTime()) /
          (24 * 60 * 60 * 1000),
      ),
    );
    moves.push({
      id: "overdue_action",
      priority: "high",
      badge: `${daysOverdue}d overdue`,
      title: overdueAction.title,
      reason: "Follow-up due date has passed — complete or snooze with a new date.",
      actionKind: "overdue_action",
      actionLabel: "View Action",
      targetActionId: overdueAction.id,
    });
  }

  // 3. No active decision-maker mapped
  if (activeContacts.length === 0) {
    moves.push({
      id: "map_contact",
      priority: "high",
      badge: formerContacts.length > 0 ? "Former only" : "Needs contact",
      title:
        formerContacts.length > 0
          ? "Map the replacement marketing leader from Folk"
          : "Map a CMO or marketing decision-maker from Folk",
      reason:
        formerContacts.length > 0
          ? "Only former contacts remain on this account — search Folk for their successor."
          : "No active marketing contact is mapped yet for outreach or breakfast invites.",
      actionKind: "map_contact",
      actionLabel: "Map from Folk",
    });
  }

  // 4. Recent leadership change within 90 days without follow-up outreach since
  const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
  const recentLeadershipSignal = input.signals.find((s) => {
    if (s.signalType !== "leadership_change") return false;
    if (isCorrectionSignalTitle(s.title)) return false;
    const refDate = s.signalDate ?? s.observedAt;
    return now.getTime() - refDate.getTime() <= ninetyDaysMs;
  });
  if (recentLeadershipSignal && primaryCanBeContacted && primary) {
    const sigDate =
      recentLeadershipSignal.signalDate ?? recentLeadershipSignal.observedAt;
    const outboundSinceSignal = input.activities.some(
      (a) => a.direction === "outbound" && a.occurredAt >= sigDate,
    );
    if (!outboundSinceSignal) {
      moves.push({
        id: "new_leader",
        priority: "high",
        badge: "New leader",
        title: `Reach out to ${primary.fullName ?? "new leader"} on the move`,
        reason: recentLeadershipSignal.title,
        actionKind: "draft_message",
        actionLabel: "Draft Intro",
        targetPersonLinkId: primary.folkPersonLinkId,
        targetPersonName: primary.fullName,
      });
    }
  }

  // 5. Invite active contact to an upcoming CMO Breakfast
  if (
    primaryCanBeContacted &&
    primary &&
    !input.hasUpcomingBreakfastInvite &&
    input.hasAvailableUpcomingBreakfasts
  ) {
    moves.push({
      id: "invite_breakfast",
      priority: "medium",
      badge: "Breakfast fit",
      title: `Invite ${primary.fullName ?? "decision-maker"} to an upcoming CMO Breakfast`,
      reason: "Active contact has not been added to any upcoming breakfast list yet.",
      actionKind: "invite_breakfast",
      actionLabel: "Invite to Breakfast",
      targetPersonLinkId: primary.folkPersonLinkId,
      targetPersonName: primary.fullName,
    });
  }

  // 6. Quiet > 30 days or untouched
  if (primaryCanBeContacted && primary) {
    const latestActivity = input.activities
      .filter((act) => isRealOutreachActivity(act))
      .reduce<Date | null>(
        (latest, act) =>
          !latest || act.occurredAt > latest ? act.occurredAt : latest,
        null,
      );
    const daysQuiet = latestActivity
      ? Math.floor(
          (now.getTime() - latestActivity.getTime()) / (24 * 60 * 60 * 1000),
        )
      : null;

    if (daysQuiet === null || daysQuiet >= 30) {
      moves.push({
        id: "quiet_account",
        priority: "medium",
        badge: daysQuiet === null ? "No outreach" : `${daysQuiet}d quiet`,
        title:
          daysQuiet === null
            ? `Start outreach with ${primary.fullName ?? "contact"} (postcard or LinkedIn)`
            : `No activity in ${daysQuiet} days — log a touchpoint with ${primary.fullName ?? "contact"}`,
        reason:
          daysQuiet === null
            ? "No outreach or Folk interactions recorded on this account yet."
            : "Account momentum has cooled over the last 30+ days.",
        actionKind: "log_activity",
        actionLabel: "Log Outreach",
        targetPersonLinkId: primary.folkPersonLinkId,
        targetPersonName: primary.fullName,
      });
    }
  }

  // 7. Thin marketing picture (< 2/4 TPDT dimensions or team size unknown)
  const coveredSet = new Set(input.coveredDimensions);
  const allDims: GoldDimension[] = ["team", "process", "data", "tech"];
  const missingDimensions = allDims.filter((d) => !coveredSet.has(d));
  if (coveredSet.size < 2 || input.marketingTeamSize === null) {
    moves.push({
      id: "build_picture",
      priority: "low",
      badge: `${coveredSet.size}/4 T·P·D·T`,
      title:
        input.marketingTeamSize === null
          ? "Confirm marketing team size & fill out Team / Process / Data / Tech"
          : `Fill out ${missingDimensions.map((d) => GOLD_DIMENSION_META[d].label).join(" / ")} notes`,
      reason: "Building out how the marketing function operates sharpens breakfast & pitch angles.",
      actionKind: "add_intel",
      actionLabel: "Build Picture",
      missingDimensions,
    });
  }

  return moves.slice(0, 3);
}

export interface AccountMomentumCue {
  label: string;
  tone: "danger" | "warning" | "accent" | "success" | "muted";
  priorityScore: number;
}

/**
 * Summarizes an account's single highest-priority cue + score for the /gold-lists index.
 */
export function computeAccountMomentumCue(
  input: {
    mappedContactsCount: number;
    formerContactsCount: number;
    needsReviewActionsCount: number;
    overdueActionsCount: number;
    latestSignal: { signalType: string; signalDate: Date | null } | null;
    lastActivityAt: Date | null;
    upcomingBreakfastLabel: string | null;
    dimensionsCoveredCount: number;
    holdUntil?: Date | null;
    holdReason?: string | null;
    lastVerifiedAt?: Date | null;
  },
  now: Date = new Date(),
): AccountMomentumCue {
  if (input.needsReviewActionsCount > 0) {
    return { label: "Reply arrived", tone: "warning", priorityScore: 100 };
  }
  if (isAccountOnHold(input.holdUntil, now)) {
    const formatted = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(input.holdUntil!);
    return {
      label: `On hold until ${formatted}`,
      tone: "muted",
      priorityScore: 5,
    };
  }
  if (input.overdueActionsCount > 0) {
    return { label: "Overdue action", tone: "danger", priorityScore: 90 };
  }
  if (input.mappedContactsCount === 0) {
    return {
      label: input.formerContactsCount > 0 ? "Former only" : "Needs contact",
      tone: "warning",
      priorityScore: 80,
    };
  }
  if (
    input.latestSignal?.signalType === "leadership_change" &&
    (!input.latestSignal.signalDate ||
      now.getTime() - input.latestSignal.signalDate.getTime() <=
        90 * 24 * 60 * 60 * 1000)
  ) {
    return { label: "New leader", tone: "accent", priorityScore: 70 };
  }
  if (!input.lastActivityAt) {
    return { label: "No outreach", tone: "muted", priorityScore: 60 };
  }
  const daysQuiet = Math.floor(
    (now.getTime() - input.lastActivityAt.getTime()) / (24 * 60 * 60 * 1000),
  );
  if (daysQuiet >= 30) {
    return { label: `${daysQuiet}d quiet`, tone: "warning", priorityScore: 50 };
  }
  if (input.upcomingBreakfastLabel) {
    return {
      label: `Breakfast: ${input.upcomingBreakfastLabel}`,
      tone: "success",
      priorityScore: 30,
    };
  }
  if (input.lastVerifiedAt) {
    const daysSinceVerified = Math.floor(
      (now.getTime() - input.lastVerifiedAt.getTime()) / (24 * 60 * 60 * 1000),
    );
    if (daysSinceVerified >= 30) {
      return {
        label: `Check due (${daysSinceVerified}d)`,
        tone: "muted",
        priorityScore: 28,
      };
    }
  }
  if (input.dimensionsCoveredCount < 2) {
    return { label: "Build picture", tone: "muted", priorityScore: 25 };
  }
  return { label: "Active", tone: "success", priorityScore: 10 };
}
