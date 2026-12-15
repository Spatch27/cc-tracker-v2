export const RESPONSE_STATUS_LABELS: Record<string, string> = {
  provisional: "Not invited yet",
  no_response: "Invited (no reply)",
  accepted: "Accepted",
  maybe: "Maybe",
  interested_next_time: "Interested – next time",
  declined: "Declined",
};

export const CHASE_STATUS_LABELS: Record<string, string> = {
  none: "Not chased",
  invited: "Invite sent",
  chased_1: "Chased (1st)",
  chased_2: "Chased (2nd)",
  final_chase: "Final chase",
};

export const ATTENDANCE_LABELS: Record<string, string> = {
  pending: "Upcoming",
  attended: "Attended",
  cancelled_in_advance: "Cancelled in advance",
  no_show: "No-show",
};

export const WAITLIST_LABELS: Record<string, string> = {
  none: "None",
  waitlisted: "Waitlisted",
  offered_place: "Offered place",
  confirmed_replacement: "Confirmed replacement",
};

export const ROLE_CATEGORY_LABELS: Record<string, string> = {
  cmo: "CMO",
  vp_marketing: "VP Marketing",
  marketing_director: "Marketing Director",
  marketing_ops: "Marketing Ops",
  other: "Other",
};

export const COVERAGE_STATUS_LABELS: Record<string, string> = {
  mapped: "Mapped",
  gap: "Gap",
  former: "Former",
};

export function formatRoleCategoryLabel(role: string | null | undefined): string {
  if (!role) return "";
  return ROLE_CATEGORY_LABELS[role] ?? role;
}

export function formatCoverageStatusLabel(
  status: string | null | undefined,
): string {
  if (!status) return "";
  return COVERAGE_STATUS_LABELS[status] ?? status;
}

export function formatResponseStatusLabel(status: string | null | undefined): string {
  if (!status) return "Unknown";
  return RESPONSE_STATUS_LABELS[status] ?? status;
}

export function formatChaseStatusLabel(status: string | null | undefined): string {
  if (!status) return "Not chased";
  return CHASE_STATUS_LABELS[status] ?? status;
}

export function formatAttendanceLabel(status: string | null | undefined): string {
  if (!status) return "Upcoming";
  return ATTENDANCE_LABELS[status] ?? status;
}

export function formatWaitlistLabel(status: string | null | undefined): string {
  if (!status) return "None";
  return WAITLIST_LABELS[status] ?? status;
}

export interface ContactSearchableFields {
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  companyName: string | null;
  breakfastTitles?: string[];
  breakfastLocales?: string[];
  notesSnippets?: string[];
  tags?: string[];
}

/**
 * Matches multi-token queries across a contact's name, email, role, company,
 * breakfast titles/cities, and note text (every whitespace-separated token must match).
 */
export function matchesContactSearch(
  searchable: ContactSearchableFields,
  query: string,
): boolean {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return true;

  const haystack = [
    searchable.fullName,
    searchable.email,
    searchable.jobTitle,
    searchable.companyName,
    ...(searchable.breakfastTitles ?? []),
    ...(searchable.breakfastLocales ?? []),
    ...(searchable.notesSnippets ?? []),
    ...(searchable.tags ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

export interface InvitationHistoryEntryLike {
  previousResponseStatus: string | null;
  newResponseStatus: string | null;
  previousAttendanceOutcome: string | null;
  newAttendanceOutcome: string | null;
  previousWaitlistStatus: string | null;
  newWaitlistStatus: string | null;
  note: string | null;
}

/**
 * Converts a raw invitation history row into a single plain-English summary line,
 * omitting unchanged fields and default initial states (pending attendance / none waitlist).
 */
export function formatInvitationHistoryLine(
  entry: InvitationHistoryEntryLike,
): string {
  const parts: string[] = [];

  if (
    entry.newResponseStatus &&
    entry.newResponseStatus !== entry.previousResponseStatus
  ) {
    const fromLbl = entry.previousResponseStatus
      ? formatResponseStatusLabel(entry.previousResponseStatus)
      : null;
    const toLbl = formatResponseStatusLabel(entry.newResponseStatus);
    parts.push(fromLbl ? `Invite: ${fromLbl} → ${toLbl}` : `Invite: ${toLbl}`);
  }

  if (
    entry.newAttendanceOutcome &&
    entry.newAttendanceOutcome !== entry.previousAttendanceOutcome &&
    (entry.previousAttendanceOutcome !== null ||
      entry.newAttendanceOutcome !== "pending")
  ) {
    const fromLbl = entry.previousAttendanceOutcome
      ? formatAttendanceLabel(entry.previousAttendanceOutcome)
      : null;
    const toLbl = formatAttendanceLabel(entry.newAttendanceOutcome);
    parts.push(
      fromLbl ? `Attendance: ${fromLbl} → ${toLbl}` : `Attendance: ${toLbl}`,
    );
  }

  if (
    entry.newWaitlistStatus &&
    entry.newWaitlistStatus !== entry.previousWaitlistStatus &&
    (entry.previousWaitlistStatus !== null || entry.newWaitlistStatus !== "none")
  ) {
    const fromLbl = entry.previousWaitlistStatus
      ? formatWaitlistLabel(entry.previousWaitlistStatus)
      : null;
    const toLbl = formatWaitlistLabel(entry.newWaitlistStatus);
    parts.push(
      fromLbl ? `Waitlist: ${fromLbl} → ${toLbl}` : `Waitlist: ${toLbl}`,
    );
  }

  const noteTrimmed = entry.note?.trim();
  if (noteTrimmed) {
    parts.push(noteTrimmed);
  }

  return parts.length > 0 ? parts.join(" · ") : "Updated invitation";
}
