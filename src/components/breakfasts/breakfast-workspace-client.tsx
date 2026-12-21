"use client";
import { FocusNotice } from "@/components/founder-controls";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  CreditCard,
  History,
  Link2,
  MailPlus,
  MapPin,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import {
  RelationshipWarningsBanner,
  WarningCountPills,
} from "@/components/relationships/warnings-banner";
import type { FounderOption } from "@/lib/founders";
import type { RelationshipWarning } from "@/lib/relationships/warnings";
import {
  BREAKFAST_INVITE_CHANNELS,
  buildInviteDraftMessage,
  evaluateBreakfastChaseSchedule,
  formatBreakfastChannelLabel,
  isConfirmedGuestSeat,
  isPaymentOverdue,
  selectBulkInviteDraftCandidates,
  type BreakfastCapacityMetrics,
  type BreakfastInviteChannel,
} from "@/lib/breakfasts/rules";
import { normalizeLinkedinUrl } from "@/lib/urls";

export interface SerializedInvitee {
  pendingReply?: import("@/lib/breakfasts/replies").PendingReply | null;
  id: string;
  eventId: string;
  folkPersonLinkId: string;
  responseStatus:
    | "provisional"
    | "no_response"
    | "accepted"
    | "maybe"
    | "interested_next_time"
    | "declined";
  attendanceOutcome: "pending" | "attended" | "cancelled_in_advance" | "no_show";
  waitlistStatus: "none" | "waitlisted" | "offered_place" | "confirmed_replacement";
  chaseStatus: string;
  inviteChannel?: BreakfastInviteChannel | null;
  emailBounced?: boolean;
  invitedAt?: string | null;
  lastChasedAt?: string | null;
  carriedForwardFromEventId: string | null;
  dietaryNotes: string | null;
  specialRequests: string | null;
  earlyDepartureNote: string | null;
  carryForwardReason?: string | null;
  carryForwardLocales?: string[] | null;
  inviteDraft?: {
    id: string;
    status: string;
    createdAt: string;
  } | null;
  lastActivityAt?: string | null;
  person: {
    id: string;
    folkPersonId: string;
    fullName: string;
    email: string | null;
    jobTitle: string | null;
    linkedinUrl: string | null;
    contactSuppressed: boolean;
    suppressionReason: string | null;
    companyName: string | null;
  } | null;
  history: Array<{
    id: string;
    previousResponseStatus: string | null;
    newResponseStatus: string | null;
    previousAttendanceOutcome: string | null;
    newAttendanceOutcome: string | null;
    previousWaitlistStatus: string | null;
    newWaitlistStatus: string | null;
    note: string | null;
    createdAt: string;
  }>;
  postEventFollowUp?: {
    status: "not_started" | "drafted" | "approved" | "sent" | "replied";
    referralCount: number;
    latestMessageId: string | null;
  };
}

export interface SerializedBreakfastWorkspace {
  event: {
    id: string;
    locale: string;
    title: string;
    eventDate: string;
    venueName: string | null;
    venueAddress: string | null;
    totalCapacity: number;
    status: "planning" | "inviting" | "confirmed" | "completed" | "cancelled";
    bookingStatus: string | null;
    bookingReference: string | null;
    venueContact: string | null;
    bookingDocsUrl: string | null;
    depositAmountPence: number | null;
    depositDueDate: string | null;
    depositInvoiceRef: string | null;
    depositPaid: boolean;
    balanceAmountPence: number | null;
    balanceDueDate: string | null;
    balanceInvoiceRef: string | null;
    balancePaid: boolean;
    logisticsOwnerUserId: string | null;
    prereadUrl: string | null;
    prereadNotes: string | null;
  };
  founders: FounderOption[];
  hosts: Array<{ id: string; userId: string; attending: boolean }>;
  capacity: BreakfastCapacityMetrics;
  invitations: SerializedInvitee[];
  feedback: Array<{
    id: string;
    category: string;
    summary: string;
    createdAt: string;
  }>;
  referrals: Array<{
    id: string;
    referredByFolkPersonLinkId: string | null;
    referredName: string;
    referredCompany: string | null;
    referredRole: string | null;
    referredEmail: string | null;
    status: "new" | "researching" | "added_to_folk" | "invited" | "dismissed";
    notes: string | null;
    createdAt: string;
  }>;
  manualCarryForwardOptions: Array<{
    folkPersonLinkId: string;
    fullName: string;
    email: string | null;
    jobTitle: string | null;
    companyName: string | null;
    sourceEventId: string;
    sourceEventTitle: string;
    sourceResponseStatus: string;
    sourceAttendanceOutcome: string;
  }>;
}

interface FolkSearchPerson {
  folkPersonId: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  folkCompanyId: string | null;
  companyName: string | null;
  linkedinUrl: string | null;
}

function penceToGbpString(pence: number | null): string {
  if (pence === null || pence === undefined) return "";
  return (pence / 100).toFixed(2);
}

function gbpStringToPence(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (Number.isNaN(num) || num < 0) return null;
  return Math.round(num * 100);
}

function formatDateInput(iso: string | null): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

function formatDateTimeLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const RESPONSE_LABELS: Record<SerializedInvitee["responseStatus"], string> = {
  provisional: "Not invited yet",
  no_response: "Invited (no reply)",
  accepted: "Accepted",
  maybe: "Maybe",
  interested_next_time: "Interested – next time",
  declined: "Declined",
};

const ATTENDANCE_LABELS: Record<SerializedInvitee["attendanceOutcome"], string> = {
  pending: "Upcoming",
  attended: "Attended",
  cancelled_in_advance: "Cancelled",
  no_show: "No-show",
};

const CHASE_LABELS: Record<string, string> = {
  none: "Not chased",
  invited: "Invite sent",
  chased_1: "Chased (1st)",
  chased_2: "Chased (2nd)",
  final_chase: "Final chase",
};

function responseSelectTone(status: SerializedInvitee["responseStatus"]): string {
  switch (status) {
    case "accepted":
      return "border-success/40 text-success";
    case "declined":
      return "border-danger/40 text-danger";
    case "maybe":
    case "interested_next_time":
      return "border-warning/40 text-warning";
    case "no_response":
      return "border-accent/40 text-accent";
    default:
      return "border-border text-muted";
  }
}

function matchesInviteFilter(inv: SerializedInvitee, filter: string): boolean {
  if (filter === "all") return true;
  if (filter === "confirmed") {
    return (
      inv.attendanceOutcome !== "cancelled_in_advance" &&
      inv.attendanceOutcome !== "no_show" &&
      ((inv.responseStatus === "accepted" && inv.waitlistStatus === "none") ||
        inv.waitlistStatus === "confirmed_replacement")
    );
  }
  if (filter === "waitlist") {
    return (
      inv.waitlistStatus === "waitlisted" ||
      inv.waitlistStatus === "offered_place"
    );
  }
  if (filter === "cancelled_noshow") {
    return (
      inv.attendanceOutcome === "cancelled_in_advance" ||
      inv.attendanceOutcome === "no_show"
    );
  }
  return inv.responseStatus === filter;
}

function invitePriorityRank(inv: SerializedInvitee): number {
  if (
    inv.attendanceOutcome !== "cancelled_in_advance" &&
    inv.attendanceOutcome !== "no_show" &&
    ((inv.responseStatus === "accepted" && inv.waitlistStatus === "none") ||
      inv.waitlistStatus === "confirmed_replacement")
  ) {
    return 0;
  }
  if (inv.waitlistStatus === "waitlisted" || inv.waitlistStatus === "offered_place") {
    return 1;
  }
  if (inv.responseStatus === "maybe") return 2;
  if (inv.responseStatus === "interested_next_time") return 3;
  if (inv.responseStatus === "no_response") return 4;
  if (inv.responseStatus === "provisional") return 5;
  return 6;
}

const capacityPatchQueueByEvent = new Map<string, Promise<void>>();
const bulkDraftInFlightEvents = new Set<string>();

function enqueueCapacityPatch(
  eventId: string,
  task: () => Promise<void>,
): Promise<void> {
  const prev = capacityPatchQueueByEvent.get(eventId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  capacityPatchQueueByEvent.set(eventId, next);
  return next;
}

export function BreakfastWorkspaceClient({
  initialWorkspace,
  currentFounderUserId,
  nowIso,
  warningsByPersonId = {},
}: {
  initialWorkspace: SerializedBreakfastWorkspace;
  currentFounderUserId: string | null;
  nowIso?: string;
  warningsByPersonId?: Record<string, RelationshipWarning[]>;
}) {
  const router = useRouter();
  const focus = useSearchParams().get("focus");
  const [referenceNowIso] = useState(() => nowIso ?? new Date().toISOString());
  const [ws, setWs] = useState<SerializedBreakfastWorkspace>(initialWorkspace);
  const [activeTab, setActiveTab] = useState<
    "invitees" | "logistics" | "preread"
  >("invitees");
  const [inviteFilter, setInviteFilter] = useState<string>("all");
  const [inviteSearch, setInviteSearch] = useState<string>("");
  const [banner, setBanner] = useState<{
    kind: "info" | "warning" | "error";
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyInvIds, setBusyInvIds] = useState<Record<string, boolean>>({});
  const [savedInvIds, setSavedInvIds] = useState<Record<string, boolean>>({});
  const [pinnedOrderIds, setPinnedOrderIds] = useState<string[] | null>(null);

  // Edit event details modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editTitle, setEditTitle] = useState(ws.event.title);
  const [editLocale, setEditLocale] = useState(ws.event.locale);
  const [editEventDate, setEditEventDate] = useState(() =>
    formatDateTimeLocalInput(ws.event.eventDate),
  );
  const [editVenueName, setEditVenueName] = useState(ws.event.venueName ?? "");
  const [editTotalCapacity, setEditTotalCapacity] = useState(
    ws.event.totalCapacity,
  );

  // Folk search modal
  const [showFolkModal, setShowFolkModal] = useState(false);
  const [folkQuery, setFolkQuery] = useState("");
  const [folkPeople, setFolkPeople] = useState<FolkSearchPerson[]>([]);
  const [searchingFolk, setSearchingFolk] = useState(false);
  const [folkConfigured, setFolkConfigured] = useState(true);

  // Manual carry-forward modal
  const [showCarryModal, setShowCarryModal] = useState(false);

  // Expanded invitee drawer, row action menu & relink Folk contact picker
  const [expandedInvId, setExpandedInvId] = useState<string | null>(null);
  const [openMenuInvId, setOpenMenuInvId] = useState<string | null>(null);
  const [historyOpenById, setHistoryOpenById] = useState<Record<string, boolean>>({});
  const [noteEdits, setNoteEdits] = useState<
    Record<
      string,
      { dietaryNotes: string; specialRequests: string; earlyDepartureNote: string }
    >
  >({});
  const [carryEdits, setCarryEdits] = useState<
    Record<
      string,
      { reason: string; locales: string[]; customCity: string }
    >
  >({});
  const [relinkingInvId, setRelinkingInvId] = useState<string | null>(null);
  const [relinkQuery, setRelinkQuery] = useState("");
  const [relinkResults, setRelinkResults] = useState<FolkSearchPerson[]>([]);
  const [relinkLoading, setRelinkLoading] = useState(false);

  // Logistics form state
  const [venueName, setVenueName] = useState(ws.event.venueName ?? "");
  const [venueAddress, setVenueAddress] = useState(ws.event.venueAddress ?? "");
  const [bookingStatus, setBookingStatus] = useState(
    ws.event.bookingStatus ?? "unconfirmed",
  );
  const [bookingReference, setBookingReference] = useState(
    ws.event.bookingReference ?? "",
  );
  const [venueContact, setVenueContact] = useState(ws.event.venueContact ?? "");
  const [bookingDocsUrl, setBookingDocsUrl] = useState(
    ws.event.bookingDocsUrl ?? "",
  );
  const [logisticsOwnerUserId, setLogisticsOwnerUserId] = useState(
    ws.event.logisticsOwnerUserId ?? "",
  );
  const [depositGbp, setDepositGbp] = useState(
    penceToGbpString(ws.event.depositAmountPence),
  );
  const [depositDueDate, setDepositDueDate] = useState(
    formatDateInput(ws.event.depositDueDate),
  );
  const [depositInvoiceRef, setDepositInvoiceRef] = useState(
    ws.event.depositInvoiceRef ?? "",
  );
  const [depositPaid, setDepositPaid] = useState(ws.event.depositPaid);
  const [balanceGbp, setBalanceGbp] = useState(
    penceToGbpString(ws.event.balanceAmountPence),
  );
  const [balanceDueDate, setBalanceDueDate] = useState(
    formatDateInput(ws.event.balanceDueDate),
  );
  const [balanceInvoiceRef, setBalanceInvoiceRef] = useState(
    ws.event.balanceInvoiceRef ?? "",
  );
  const [balancePaid, setBalancePaid] = useState(ws.event.balancePaid);

  // Preread + Feedback + Referrals state
  const [prereadUrl, setPrereadUrl] = useState(ws.event.prereadUrl ?? "");
  const [prereadNotes, setPrereadNotes] = useState(ws.event.prereadNotes ?? "");
  const [copiedPreread, setCopiedPreread] = useState(false);

  const [fbCategory, setFbCategory] = useState<
    "event" | "format" | "venue" | "attendee_mix" | "content"
  >("event");
  const [fbSummary, setFbSummary] = useState("");

  const [refName, setRefName] = useState("");
  const [refCompany, setRefCompany] = useState("");
  const [refRole, setRefRole] = useState("");
  const [refEmail, setRefEmail] = useState("");
  const [refByPersonId, setRefByPersonId] = useState("");
  const [refNotes, setRefNotes] = useState("");

  async function reviewReply(inv: SerializedInvitee, decision: string) {
    if (!inv.pendingReply || !decision || busy) return;
    setBusy(true);
    try {
      const result = await fetch(
        "/api/breakfasts/" + ws.event.id + "/invitees/" + inv.id + "/reply",
        { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: inv.pendingReply.version, decision }) },
      );
      const payload = await result.json();
      await refreshWorkspace();
      setBanner(!result.ok ? { kind: "error", text: payload.error || "Refresh to review the latest reply." }
        : { kind: payload.waitlisted ? "warning" : "info",
            text: payload.waitlisted ? "Breakfast full. Guest added to the waitlist."
              : payload.dismissed ? "Reply dismissed. Normal chase rules apply."
              : "Response saved for " + inv.person?.fullName + "." });
    } catch {
      setBanner({kind:"error", text:"Refresh to check the current response before trying again."});
    } finally {
      setBusy(false);
    }
  }

  async function refreshWorkspace() {
    const res = await fetch(`/api/breakfasts/${ws.event.id}`);
    if (res.ok) {
      const data = await res.json();
      setWs(data);
    }
    router.refresh();
  }

  async function patchEvent(payload: Record<string, unknown>, message?: string) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/breakfasts/${ws.event.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: data.error ?? "Failed to update event" });
        return;
      }
      setWs(data);
      if (message) setBanner({ kind: "info", text: message });
      router.refresh();
    } catch {
      setBanner({ kind: "error", text: "Network error updating event" });
    } finally {
      setBusy(false);
    }
  }

  async function toggleHost(userId: string) {
    const current = ws.hosts.filter((h) => h.attending).map((h) => h.userId);
    const next = current.includes(userId)
      ? current.filter((id) => id !== userId)
      : [...current, userId];
    await patchEvent({ attendingHostUserIds: next });
  }

  async function searchFolk(q: string) {
    setSearchingFolk(true);
    try {
      const res = await fetch(`/api/folk/people?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      setFolkConfigured(data.folkConfigured !== false);
      setFolkPeople(data.people ?? []);
    } catch {
      setBanner({ kind: "error", text: "Failed to search Folk contacts" });
    } finally {
      setSearchingFolk(false);
    }
  }

  async function addFromFolk(person: FolkSearchPerson) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/breakfasts/${ws.event.id}/invitees`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "folk",
          folkPersonId: person.folkPersonId,
          fullName: person.fullName,
          email: person.email,
          jobTitle: person.jobTitle,
          folkCompanyId: person.folkCompanyId,
          companyName: person.companyName,
          linkedinUrl: person.linkedinUrl,
          initialResponseStatus: "provisional",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: data.error ?? "Could not add contact" });
        return;
      }
      setBanner({
        kind: "info",
        text: `Added ${person.fullName} to the provisional list.`,
      });
      await refreshWorkspace();
    } catch {
      setBanner({ kind: "error", text: "Network error adding invitee" });
    } finally {
      setBusy(false);
    }
  }

  async function addManualCarryForward(opt: SerializedBreakfastWorkspace["manualCarryForwardOptions"][number]) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/breakfasts/${ws.event.id}/invitees`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "existing_link",
          folkPersonLinkId: opt.folkPersonLinkId,
          carriedForwardFromEventId: opt.sourceEventId,
          initialResponseStatus: "provisional",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: data.error ?? "Could not carry forward" });
        return;
      }
      setBanner({
        kind: "info",
        text: `Carried forward ${opt.fullName} as provisional (zero event notes copied).`,
      });
      await refreshWorkspace();
    } finally {
      setBusy(false);
    }
  }

  async function removeInvitee(inv: SerializedInvitee) {
    const label = inv.person?.fullName ?? "this invitee";
    if (
      !window.confirm(
        `Remove ${label} from this breakfast list? Their Folk CRM contact will not be affected.`,
      )
    ) {
      return;
    }

    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/breakfasts/${ws.event.id}/invitees/${inv.id}`,
        { method: "DELETE" },
      );
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: data.error ?? "Failed to remove invitee" });
        return;
      }
      setExpandedInvId(null);
      const removedTitles =
        (data.carryForward?.removedEvents as Array<{ title: string }> | undefined)?.map(
          (e) => e.title,
        ) ?? [];
      const removedQueued =
        (data.carryForward?.removedQueuedLocales as string[] | undefined) ?? [];
      const cleanupNotes: string[] = [];
      if (removedTitles.length > 0) {
        cleanupNotes.push(`removed provisional copy from ${removedTitles.join(", ")}`);
      }
      if (removedQueued.length > 0) {
        cleanupNotes.push(`removed from queue: ${removedQueued.join(", ")}`);
      }
      setBanner({
        kind: "info",
        text:
          cleanupNotes.length > 0
            ? `Removed ${label} from this breakfast list (${cleanupNotes.join("; ")}; Folk CRM untouched).`
            : `Removed ${label} from this breakfast list (Folk CRM untouched).`,
      });
      await refreshWorkspace();
    } catch {
      setBanner({ kind: "error", text: "Network error removing invitee" });
    } finally {
      setBusy(false);
    }
  }

  async function queueAllPostEventDrafts() {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/breakfasts/${ws.event.id}/post-event-followup`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "queue_all_attendee_drafts",
            senderUserId: currentFounderUserId ?? ws.founders[0]?.id,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to queue post-event drafts",
        });
        return;
      }
      setBanner({
        kind: data.createdCount > 0 ? "info" : "warning",
        text: `Queued ${data.createdCount} thank-you & referral draft(s) in Message Approvals (${data.skippedCount} skipped).`,
      });
      await refreshWorkspace();
    } catch {
      setBanner({
        kind: "error",
        text: "Network error queueing post-event drafts",
      });
    } finally {
      setBusy(false);
    }
  }

  async function markPostEventFollowUpStatus(
    folkPersonLinkId: string,
    status: "sent" | "replied",
  ) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/breakfasts/${ws.event.id}/post-event-followup`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "mark_status",
            folkPersonLinkId,
            status,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to record post-event follow-up status",
        });
        return;
      }
      setBanner({
        kind: "info",
        text:
          status === "replied"
            ? "Marked attendee post-event reply received."
            : "Marked attendee post-event thank-you email sent.",
      });
      await refreshWorkspace();
    } catch {
      setBanner({
        kind: "error",
        text: "Network error recording post-event follow-up status",
      });
    } finally {
      setBusy(false);
    }
  }

  function markInviteeSaved(invitationId: string) {
    setSavedInvIds((prev) => ({ ...prev, [invitationId]: true }));
    window.setTimeout(() => {
      setSavedInvIds((prev) => {
        if (!prev[invitationId]) return prev;
        const next = { ...prev };
        delete next[invitationId];
        return next;
      });
    }, 1800);
  }

  function compareInviteesCanonical(a: SerializedInvitee, b: SerializedInvitee) {
    const rankDiff = invitePriorityRank(a) - invitePriorityRank(b);
    if (rankDiff !== 0) return rankDiff;
    return (a.person?.fullName ?? "").localeCompare(b.person?.fullName ?? "");
  }

  async function executePatchInvitee(
    invitationId: string,
    payload: Record<string, unknown>,
  ) {
    const needsFullReload = Boolean(
      payload.syncFromFolk || payload.relinkFolkPerson,
    );
    const previousInv = ws.invitations.find((i) => i.id === invitationId);

    if (needsFullReload) {
      setBusy(true);
    } else {
      setBusyInvIds((prev) => ({ ...prev, [invitationId]: true }));
      if (
        previousInv &&
        pinnedOrderIds === null &&
        ("responseStatus" in payload ||
          "attendanceOutcome" in payload ||
          "waitlistAction" in payload)
      ) {
        setPinnedOrderIds(
          [...ws.invitations]
            .sort(compareInviteesCanonical)
            .map((inv) => inv.id),
        );
      }

      if (previousInv) {
        setWs((prev) => ({
          ...prev,
          invitations: prev.invitations.map((inv) => {
            if (inv.id !== invitationId) return inv;
            return {
              ...inv,
              ...(typeof payload.responseStatus === "string"
                ? {
                    responseStatus:
                      payload.responseStatus as SerializedInvitee["responseStatus"],
                  }
                : {}),
              ...(typeof payload.attendanceOutcome === "string"
                ? {
                    attendanceOutcome:
                      payload.attendanceOutcome as SerializedInvitee["attendanceOutcome"],
                  }
                : {}),
              ...(typeof payload.chaseStatus === "string"
                ? { chaseStatus: payload.chaseStatus }
                : {}),
              ...(typeof payload.specialRequests === "string"
                ? { specialRequests: payload.specialRequests.trim() || null }
                : {}),
              ...(typeof payload.dietaryNotes === "string"
                ? { dietaryNotes: payload.dietaryNotes.trim() || null }
                : {}),
              ...(typeof payload.earlyDepartureNote === "string"
                ? {
                    earlyDepartureNote:
                      payload.earlyDepartureNote.trim() || null,
                  }
                : {}),
              ...(typeof payload.carryForwardReason === "string"
                ? {
                    carryForwardReason:
                      payload.carryForwardReason.trim() || null,
                  }
                : {}),
              ...(Array.isArray(payload.carryForwardLocales)
                ? {
                    carryForwardLocales: payload.carryForwardLocales as string[],
                  }
                : {}),
              person:
                inv.person && typeof payload.contactSuppressed === "boolean"
                  ? {
                      ...inv.person,
                      contactSuppressed: payload.contactSuppressed,
                    }
                  : inv.person,
            };
          }),
        }));
      }
    }
    setBanner(null);
    let bannerShown = false;
    try {
      const res = await fetch(
        `/api/breakfasts/${ws.event.id}/invitees/${invitationId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        if (!needsFullReload && previousInv) {
          setWs((prev) => ({
            ...prev,
            invitations: prev.invitations.map((inv) =>
              inv.id === invitationId ? previousInv : inv,
            ),
          }));
        }
        setBanner({ kind: "error", text: data.error ?? "Update failed" });
        return;
      }

      if (data.wasAutoWaitlisted) {
        bannerShown = true;
        setBanner({
          kind: "warning",
          text: "Event is at guest capacity — acceptance recorded on the waitlist (never overbooks).",
        });
      } else if (data.carryForwardAction === "skipped_suppressed") {
        bannerShown = true;
        const removedTitles =
          (data.carryForward?.removedEvents as Array<{ title: string }> | undefined)?.map(
            (e) => e.title,
          ) ?? [];
        const removedQueued =
          (data.carryForward?.removedQueuedLocales as string[] | undefined) ?? [];
        const cleanupNotes: string[] = [];
        if (removedTitles.length > 0) {
          cleanupNotes.push(`removed provisional copy from: ${removedTitles.join(", ")}`);
        }
        if (removedQueued.length > 0) {
          cleanupNotes.push(`removed from queue: ${removedQueued.join(", ")}`);
        }
        setBanner({
          kind: "warning",
          text:
            cleanupNotes.length > 0
              ? `Contact is marked Do Not Contact — excluded from automatic carry-forward (${cleanupNotes.join("; ")}).`
              : "Contact is marked Do Not Contact — excluded from automatic carry-forward.",
        });
      } else if (
        data.carryForwardAction === "carried_or_queued" ||
        data.carryForwardAction === "removed" ||
        data.carryForwardAction === "no_change"
      ) {
        const carriedTitles =
          (data.carryForward?.carriedEvents as Array<{ title: string }> | undefined)?.map(
            (e) => e.title,
          ) ?? [];
        const queuedCities =
          (data.carryForward?.queuedLocales as string[] | undefined) ?? [];
        const removedTitles =
          (data.carryForward?.removedEvents as Array<{ title: string }> | undefined)?.map(
            (e) => e.title,
          ) ?? [];
        const removedQueued =
          (data.carryForward?.removedQueuedLocales as string[] | undefined) ?? [];

        const msgParts: string[] = [];
        if (carriedTitles.length > 0) {
          msgParts.push(`Added to next breakfast(s): ${carriedTitles.join(", ")}`);
        }
        if (queuedCities.length > 0) {
          msgParts.push(`Queued for next ${queuedCities.join(", ")} breakfast(s)`);
        }
        if (removedTitles.length > 0) {
          msgParts.push(`Removed provisional copy from: ${removedTitles.join(", ")}`);
        }
        if (removedQueued.length > 0) {
          msgParts.push(`Removed from queue: ${removedQueued.join(", ")}`);
        }

        const shouldShowNoNewCarry =
          data.carryForwardAction === "no_change" &&
          ("responseStatus" in payload || "carryForwardLocales" in payload);

        if (msgParts.length > 0) {
          bannerShown = true;
          setBanner({
            kind: "info",
            text: `${msgParts.join(" · ")}.`,
          });
        } else if (shouldShowNoNewCarry) {
          bannerShown = true;
          setBanner({
            kind: "info",
            text: "No new carry-forward.",
          });
        }
      }

      if (needsFullReload || !data.invitation) {
        await refreshWorkspace();
      } else {
        const updatedInv = data.invitation as SerializedInvitee;
        const updatedCapacity = data.capacity as
          | BreakfastCapacityMetrics
          | undefined;
        const historyRaw = data.historyEntry as
          | (SerializedInvitee["history"][number] & { createdAt: string | Date })
          | null
          | undefined;
        const historyItem = historyRaw
          ? {
              ...historyRaw,
              createdAt:
                typeof historyRaw.createdAt === "string"
                  ? historyRaw.createdAt
                  : new Date(historyRaw.createdAt).toISOString(),
            }
          : null;

        setWs((prev) => ({
          ...prev,
          ...(updatedCapacity ? { capacity: updatedCapacity } : {}),
          invitations: prev.invitations.map((inv) => {
            if (inv.id !== invitationId) return inv;
            return {
              ...inv,
              responseStatus: updatedInv.responseStatus,
              attendanceOutcome: updatedInv.attendanceOutcome,
              waitlistStatus: updatedInv.waitlistStatus,
              chaseStatus: updatedInv.chaseStatus,
              inviteChannel:
                "inviteChannel" in updatedInv
                  ? (updatedInv.inviteChannel ?? null)
                  : inv.inviteChannel,
              emailBounced:
                "emailBounced" in updatedInv
                  ? Boolean(updatedInv.emailBounced)
                  : Boolean(inv.emailBounced),
              invitedAt:
                "invitedAt" in updatedInv
                  ? (updatedInv.invitedAt ?? null)
                  : inv.invitedAt,
              lastChasedAt:
                "lastChasedAt" in updatedInv
                  ? (updatedInv.lastChasedAt ?? null)
                  : inv.lastChasedAt,
              dietaryNotes: updatedInv.dietaryNotes,
              specialRequests: updatedInv.specialRequests,
              earlyDepartureNote: updatedInv.earlyDepartureNote,
              carryForwardReason: updatedInv.carryForwardReason ?? null,
              carryForwardLocales: updatedInv.carryForwardLocales ?? null,
              person:
                inv.person && typeof payload.contactSuppressed === "boolean"
                  ? {
                      ...inv.person,
                      contactSuppressed: payload.contactSuppressed,
                    }
                  : inv.person,
              history: historyItem ? [historyItem, ...inv.history] : inv.history,
              lastActivityAt: historyItem
                ? historyItem.createdAt
                : inv.lastActivityAt,
            };
          }),
        }));

        markInviteeSaved(invitationId);

        if (
          !bannerShown &&
          inviteFilter !== "all" &&
          previousInv &&
          matchesInviteFilter(previousInv, inviteFilter) &&
          !matchesInviteFilter(updatedInv, inviteFilter)
        ) {
          setBanner({
            kind: "info",
            text: `${previousInv.person?.fullName ?? "Contact"} moved to ${
              RESPONSE_LABELS[updatedInv.responseStatus] ??
              updatedInv.responseStatus
            }.`,
          });
        }
      }
    } catch {
      if (!needsFullReload && previousInv) {
        setWs((prev) => ({
          ...prev,
          invitations: prev.invitations.map((inv) =>
            inv.id === invitationId ? previousInv : inv,
          ),
        }));
      }
      setBanner({ kind: "error", text: "Network error updating invitee" });
    } finally {
      if (needsFullReload) {
        setBusy(false);
      } else {
        setBusyInvIds((prev) => {
          const next = { ...prev };
          delete next[invitationId];
          return next;
        });
      }
    }
  }

  function patchInvitee(
    invitationId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const isCapacityMutation =
      payload.responseStatus === "accepted" ||
      payload.waitlistAction === "confirm_replacement";
    if (!isCapacityMutation) {
      return executePatchInvitee(invitationId, payload);
    }
    return enqueueCapacityPatch(ws.event.id, () =>
      executePatchInvitee(invitationId, payload),
    );
  }

  async function searchRelinkFolk(queryText: string) {
    setRelinkLoading(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/folk/people?q=${encodeURIComponent(queryText.trim())}`,
      );
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: data.error ?? "Failed to search Folk CRM" });
        return;
      }
      setRelinkResults(data.people ?? []);
    } catch {
      setBanner({ kind: "error", text: "Network error searching Folk CRM" });
    } finally {
      setRelinkLoading(false);
    }
  }

  async function openRelinkPicker(inv: SerializedInvitee) {
    setExpandedInvId(inv.id);
    if (relinkingInvId === inv.id) {
      setRelinkingInvId(null);
      return;
    }
    const rawName = inv.person?.fullName?.trim() ?? "";
    const tokens = rawName.split(/\s+/).filter(Boolean);
    const defaultQ = tokens.length >= 2 ? tokens[tokens.length - 1] : rawName;
    setRelinkingInvId(inv.id);
    setRelinkQuery(defaultQ);
    setRelinkResults([]);
    await searchRelinkFolk(defaultQ);
  }

  async function applyRelinkFolk(
    inv: SerializedInvitee,
    picked: FolkSearchPerson,
  ) {
    await patchInvitee(inv.id, { relinkFolkPerson: picked });
    setRelinkingInvId(null);
    setBanner({
      kind: "info",
      text: `Updated Folk link to ${picked.fullName}${picked.email ? ` (${picked.email})` : ""}.`,
    });
  }

  async function draftApprovalMessage(inv: SerializedInvitee) {
    if (inv.person?.contactSuppressed) {
      setBanner({
        kind: "warning",
        text: `${inv.person.fullName} is marked Do Not Contact and cannot receive message drafts.`,
      });
      return;
    }
    if (!inv.person?.email) {
      setBanner({
        kind: "warning",
        text: `${inv.person?.fullName ?? "This contact"} has no email address linked in Folk yet.`,
      });
      return;
    }
    const senderId = currentFounderUserId ?? ws.founders[0]?.id;
    if (!senderId) {
      setBanner({ kind: "error", text: "No founder user record found" });
      return;
    }

    if (
      inv.inviteDraft &&
      ["draft", "awaiting_approval", "approved"].includes(inv.inviteDraft.status) &&
      !window.confirm(
        `An invite draft is already queued in Message Approvals for ${inv.person.fullName}. Create another draft anyway?`,
      )
    ) {
      return;
    }

    setBusyInvIds((prev) => ({ ...prev, [inv.id]: true }));
    try {
      const isWaitlistOffer = inv.waitlistStatus === "offered_place";
      const draft = buildInviteDraftMessage({
        firstName: inv.person.fullName.split(" ")[0] || inv.person.fullName,
        locale: ws.event.locale,
        eventTitle: ws.event.title,
        eventDate: ws.event.eventDate,
        venueName: ws.event.venueName,
        isWaitlistOffer,
      });
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          breakfastEventId: ws.event.id,
          folkPersonLinkId: inv.folkPersonLinkId,
          senderUserId: senderId,
          recipientName: inv.person.fullName,
          recipientAddress: inv.person.email,
          channel: "email",
          subject: draft.subject,
          body: draft.body,
          initialStatus: "awaiting_approval",
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: d.error ?? "Failed to create draft" });
        return;
      }
      if (d.message?.id) {
        setWs((prev) => ({
          ...prev,
          invitations: prev.invitations.map((row) =>
            row.id === inv.id
              ? {
                  ...row,
                  inviteDraft: {
                    id: d.message.id,
                    status: d.message.status ?? "awaiting_approval",
                    createdAt: d.message.createdAt ?? new Date().toISOString(),
                  },
                }
              : row,
          ),
        }));
      }
      setBanner({
        kind: "info",
        text: `Draft message queued in Message Approvals for ${inv.person.fullName} (approval required before sending).`,
      });
    } finally {
      setBusyInvIds((prev) => {
        const next = { ...prev };
        delete next[inv.id];
        return next;
      });
    }
  }

  async function bulkDraftInvites(candidateCount: number) {
    if (bulkDraftInFlightEvents.has(ws.event.id) || busy) {
      return;
    }
    bulkDraftInFlightEvents.add(ws.event.id);
    try {
      if (
        !window.confirm(
          `Queue ${candidateCount} invite draft(s) in Message Approvals for "Not invited yet" contacts with emails?\n\nNothing will be sent automatically — each draft requires founder approval in Message Approvals.`,
        )
      ) {
        return;
      }
      setBusy(true);
      setBanner(null);
      try {
        const senderId = currentFounderUserId ?? ws.founders[0]?.id;
        const res = await fetch(`/api/breakfasts/${ws.event.id}/invitees`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "bulk_draft_invites",
            ...(senderId ? { senderUserId: senderId } : {}),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setBanner({
            kind: "error",
            text: data.error ?? "Failed to queue invite drafts",
          });
          return;
        }
        setBanner({
          kind: "info",
          text: `Queued ${data.createdCount ?? 0} invite draft(s) in Message Approvals (${data.skippedCount ?? 0} skipped).`,
        });
        await refreshWorkspace();
      } catch {
        setBanner({
          kind: "error",
          text: "Network error queueing bulk invite drafts",
        });
      } finally {
        setBusy(false);
      }
    } finally {
      bulkDraftInFlightEvents.delete(ws.event.id);
    }
  }

  async function markAllConfirmedAttended() {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/breakfasts/${ws.event.id}/invitees`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark_all_confirmed_attended" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to mark confirmed guests attended",
        });
        return;
      }
      setBanner({
        kind: "info",
        text: `Marked ${data.updatedCount ?? 0} confirmed guest(s) as Attended.`,
      });
      await refreshWorkspace();
    } catch {
      setBanner({
        kind: "error",
        text: "Network error marking confirmed guests attended",
      });
    } finally {
      setBusy(false);
    }
  }

  async function copyPrereadContext() {
    const res = await fetch(`/api/breakfasts/${ws.event.id}/preread-context`);
    if (!res.ok) {
      setBanner({ kind: "error", text: "Failed to build preread context" });
      return;
    }
    const data = await res.json();
    await navigator.clipboard.writeText(data.markdown);
    setCopiedPreread(true);
    setTimeout(() => setCopiedPreread(false), 2000);
  }

  async function submitFeedback(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/breakfasts/${ws.event.id}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category: fbCategory, summary: fbSummary }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to save feedback",
        });
        return;
      }
      setFbSummary("");
      setBanner({ kind: "info", text: "Saved event feedback." });
      await refreshWorkspace();
    } catch {
      setBanner({ kind: "error", text: "Network error saving feedback" });
    } finally {
      setBusy(false);
    }
  }

  async function submitReferral(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/breakfasts/${ws.event.id}/referrals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referredByFolkPersonLinkId: refByPersonId || null,
          referredName: refName,
          referredCompany: refCompany || null,
          referredRole: refRole || null,
          referredEmail: refEmail || null,
          notes: refNotes || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to save referral",
        });
        return;
      }
      setRefName("");
      setRefCompany("");
      setRefRole("");
      setRefEmail("");
      setRefNotes("");
      setBanner({ kind: "info", text: "Saved referral." });
      await refreshWorkspace();
    } catch {
      setBanner({ kind: "error", text: "Network error saving referral" });
    } finally {
      setBusy(false);
    }
  }

  const attendingHostIds = new Set(
    ws.hosts.filter((h) => h.attending).map((h) => h.userId),
  );

  const normalizedSearch = inviteSearch.trim().toLowerCase();
  const matchingInvitees = ws.invitations.filter((inv) => {
    if (focus) return inv.id === focus;
    if (!matchesInviteFilter(inv, inviteFilter)) return false;
    if (!normalizedSearch) return true;
    const haystack = [
      inv.person?.fullName ?? "",
      inv.person?.companyName ?? "",
      inv.person?.jobTitle ?? "",
      inv.person?.email ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedSearch);
  });

  const canonicalFiltered = [...matchingInvitees].sort(compareInviteesCanonical);
  const pinnedIndexMap = pinnedOrderIds
    ? new Map(pinnedOrderIds.map((id, idx) => [id, idx]))
    : null;

  const filteredInvitees = pinnedIndexMap
    ? [...canonicalFiltered].sort((a, b) => {
        const idxA = pinnedIndexMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const idxB = pinnedIndexMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        if (idxA !== idxB) return idxA - idxB;
        return compareInviteesCanonical(a, b);
      })
    : canonicalFiltered;

  const isOrderOutOfSync =
    Boolean(pinnedIndexMap) &&
    filteredInvitees.some((inv, idx) => canonicalFiltered[idx]?.id !== inv.id);

  const existingPersonLinkIds = new Set(
    ws.invitations.map((i) => i.folkPersonLinkId),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            href="/breakfasts"
            className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All CMO Breakfasts
          </Link>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-semibold tracking-tight">
              {ws.event.title}
            </h1>
            <span className="inline-flex items-center gap-1 rounded-md bg-accent/15 px-2.5 py-0.5 text-xs font-medium text-accent">
              <MapPin className="h-3.5 w-3.5" />
              {ws.event.locale}
            </span>
          </div>
          <p className="text-xs text-muted flex items-center gap-2">
            <CalendarDays className="h-3.5 w-3.5" />
            {new Date(ws.event.eventDate).toLocaleString("en-GB", {
              weekday: "short",
              day: "numeric",
              month: "short",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
            · {ws.event.venueName ?? "Venue TBC"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted">Status:</label>
          <select
            value={ws.event.status}
            disabled={busy}
            onChange={(e) => patchEvent({ status: e.target.value })}
            className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium text-foreground"
          >
            <option value="planning">planning</option>
            <option value="inviting">inviting</option>
            <option value="confirmed">confirmed</option>
            <option value="completed">completed</option>
            <option value="cancelled">cancelled</option>
          </select>

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setEditTitle(ws.event.title);
              setEditLocale(ws.event.locale);
              setEditEventDate(formatDateTimeLocalInput(ws.event.eventDate));
              setEditVenueName(ws.event.venueName ?? "");
              setEditTotalCapacity(ws.event.totalCapacity);
              setShowEditModal(true);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium text-foreground hover:border-accent/60"
          >
            <Pencil className="h-3.5 w-3.5 text-accent" />
            Edit Details
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (
                !window.confirm(
                  `Permanently delete "${ws.event.title}"? Your Folk CRM contacts will not be affected.`,
                )
              ) {
                return;
              }
              setBusy(true);
              try {
                const res = await fetch(`/api/breakfasts/${ws.event.id}`, {
                  method: "DELETE",
                });
                if (!res.ok) {
                  const data = await res.json();
                  setBanner({
                    kind: "error",
                    text: data.error ?? "Failed to delete breakfast",
                  });
                  return;
                }
                router.push("/breakfasts");
                router.refresh();
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs text-danger hover:bg-danger/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border p-3.5 text-xs flex items-center justify-between gap-3 ${
            banner.kind === "error"
              ? "border-danger/40 bg-danger/10 text-danger"
              : banner.kind === "warning"
                ? "border-warning/40 bg-warning/10 text-warning"
                : "border-success/40 bg-success/10 text-success"
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {ws.invitations.some(inv => inv.pendingReply) && (
        <section id="replies" aria-label="Breakfast replies" className="space-y-3 rounded-xl border border-accent/40 bg-surface p-4 text-sm">
          <h2 className="font-semibold">Replies to review · {ws.invitations.filter(i => i.pendingReply).length}</h2>
          <p className="text-xs text-muted">Chases are paused for these guests. Check the reply before confirming.
            {ws.capacity.availableGuestPlaces === 0 && " No seats left. Acceptances will be waitlisted."}</p>
          {ws.invitations.map(inv => {
            const reply = inv.pendingReply;
            if (!reply) return null;
            const name = inv.person?.fullName ?? "Guest";
            return <form key={reply.version} className="space-y-2 border-t border-border pt-3 [overflow-wrap:anywhere]"
              onSubmit={e => { e.preventDefault(); void reviewReply(inv, String(new FormData(e.currentTarget).get("decision") ?? "")); }}>
              <a className="font-medium hover:underline" href={"/contacts/"+inv.folkPersonLinkId}>{name} →</a>
              <p className="text-xs text-muted">{new Date(reply.received).toLocaleString("en-GB",{timeZone:"Europe/London"})} UK · {reply.basis}{reply.subject && " · " + reply.subject}</p>
              <p>{reply.excerpt ?? "No visible reply text. Check the original conversation."}</p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted">{reply.suggestion ? "Suggested response" : "Manual review"}</span>
                <select name="decision" required aria-label={"Response for "+name} defaultValue={reply.suggestion ?? ""} disabled={busy}
                  className="rounded-lg border border-border bg-surface-elevated p-2 text-sm">
                  <option value="" disabled>Choose response</option>
                  <option value="accepted">Accepted</option>
                  <option value="maybe">Maybe</option>
                  <option value="declined">Declined</option>
                  <option value="interested_next_time">Interested next time · carry forward</option>
                  <option value="dismiss">Unrelated reply · resume normal chase rules</option>
                </select>
                <button type="submit" disabled={busy || !!busyInvIds[inv.id]} className="rounded-lg bg-accent px-3 py-2 font-semibold text-black">Confirm decision</button>
              </div>
            </form>;
          })}
        </section>
      )}

      {/* Capacity & Host-aware Strip */}
      <section className="rounded-xl border border-border bg-surface p-4 space-y-3">
        <div className="grid grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg bg-surface-elevated border border-border p-3">
            <span className="text-muted block">Confirmed</span>
            <span className="mt-1 block text-lg font-semibold text-foreground">
              {ws.capacity.confirmedGuestCount} / {ws.capacity.guestCapacity}
            </span>
          </div>
          <div className="rounded-lg bg-surface-elevated border border-border p-3">
            <span className="text-muted block">Open seats</span>
            <span className="mt-1 block text-lg font-semibold text-success">
              {ws.capacity.availableGuestPlaces}
            </span>
          </div>
          <div className="rounded-lg bg-surface-elevated border border-border p-3">
            <span className="text-muted block">Waitlist</span>
            <span className="mt-1 block text-lg font-semibold text-foreground">
              {ws.capacity.waitlistedCount}
              {ws.capacity.offeredPlaceCount > 0 && (
                <span className="text-xs font-normal text-warning ml-1.5">
                  ({ws.capacity.offeredPlaceCount} offered)
                </span>
              )}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted">Hosts attending (count toward room cap):</span>
          {ws.founders.map((f) => {
            const attending = attendingHostIds.has(f.id);
            return (
              <button
                key={f.id}
                type="button"
                disabled={busy}
                onClick={() => toggleHost(f.id)}
                className={`rounded-lg border px-2.5 py-1 transition-colors ${
                  attending
                    ? "border-accent bg-accent/15 text-accent font-medium"
                    : "border-border bg-surface-elevated text-muted"
                }`}
              >
                {attending ? "✓ " : ""}
                {f.name}
              </button>
            );
          })}
        </div>
      </section>

      {ws.capacity.hasFreedPlaceForWaitlist && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 flex items-start gap-3 text-xs text-warning">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              {ws.capacity.availableGuestPlaces} guest seat(s) free with{" "}
              {ws.capacity.waitlistedCount} contact(s) on the waitlist
            </p>
            <p className="mt-0.5 opacity-90">
              No automatic promotion or sending occurs. Choose a waitlisted
              person below and click <strong>Offer Place</strong> manually.
            </p>
          </div>
        </div>
      )}

      {/* Tabs */}
      {(() => {
        const anyPaymentOverdue =
          isPaymentOverdue(ws.event.depositDueDate, ws.event.depositPaid) ||
          isPaymentOverdue(ws.event.balanceDueDate, ws.event.balancePaid);
        return (
          <div className="flex gap-2 border-b border-border pb-2">
            {(
              [
                ["invitees", `Invitees & Waitlist (${ws.invitations.length})`],
                ["logistics", "Booking & Payments"],
                ["preread", "Preread & Follow-up"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === key
                    ? "bg-surface-elevated text-foreground border border-border"
                    : "text-muted hover:text-foreground"
                }`}
              >
                <span>{label}</span>
                {key === "logistics" && anyPaymentOverdue && (
                  <span className="rounded-full bg-danger/15 border border-danger/40 px-1.5 py-0.5 text-[10px] font-semibold text-danger">
                    Overdue
                  </span>
                )}
              </button>
            ))}
          </div>
        );
      })()}

      {/* TAB 1: Invitees & Waitlist */}
      {activeTab === "invitees" && (() => {
        const showAttendanceColumn =
          new Date(ws.event.eventDate) < new Date() ||
          ws.event.status === "completed";
        const confirmedPendingAttendanceCount = ws.invitations.filter(
          (inv) =>
            isConfirmedGuestSeat(inv) && inv.attendanceOutcome === "pending",
        ).length;
        const bulkDraftCandidates = selectBulkInviteDraftCandidates(
          ws.invitations,
        );
        const tableColSpan = showAttendanceColumn ? 6 : 5;

        return (
        <div className="space-y-4">
          <div hidden={!!focus} className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={inviteSearch}
                  onChange={(e) => {
                    setInviteSearch(e.target.value);
                    setPinnedOrderIds(null);
                  }}
                  placeholder="Search invitees by name, company, or role..."
                  className="w-full rounded-lg border border-border bg-surface pl-8 pr-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-accent"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {showAttendanceColumn && confirmedPendingAttendanceCount > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={markAllConfirmedAttended}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-success/40 bg-success/10 px-3.5 py-2 text-xs font-medium text-success hover:bg-success/15 disabled:opacity-40"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Mark confirmed attended ({confirmedPendingAttendanceCount})
                  </button>
                )}
                {!showAttendanceColumn && bulkDraftCandidates.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => bulkDraftInvites(bulkDraftCandidates.length)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent hover:bg-accent/15 disabled:opacity-40"
                  >
                    <MailPlus className="h-3.5 w-3.5" />
                    Draft invites ({bulkDraftCandidates.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowFolkModal(true);
                    searchFolk("");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-accent-foreground"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add from Folk CRM
                </button>
                <button
                  type="button"
                  onClick={() => setShowCarryModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-foreground hover:border-accent/50"
                >
                  Manual Carry-Forward ({ws.manualCarryForwardOptions.length})
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", "All"],
                  ["confirmed", "Confirmed"],
                  ["provisional", "Not invited yet"],
                  ["no_response", "Invited — no reply"],
                  ["maybe", "Maybe"],
                  ["interested_next_time", "Interested – next time"],
                  ["waitlist", "Waitlist"],
                  ["declined", "Declined"],
                  ["cancelled_noshow", "Cancelled / No-show"],
                ] as const
              ).map(([key, label]) => {
                const count = ws.invitations.filter((inv) =>
                  matchesInviteFilter(inv, key),
                ).length;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setInviteFilter(key);
                      setPinnedOrderIds(null);
                    }}
                    className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                      inviteFilter === key
                        ? "border-accent bg-accent/15 text-accent font-medium"
                        : "border-border bg-surface text-muted hover:text-foreground"
                    }`}
                  >
                    {label} ({count})
                  </button>
                );
              })}
              {isOrderOutOfSync && (
                <button
                  type="button"
                  onClick={() => setPinnedOrderIds(null)}
                  className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent/20"
                >
                  <RefreshCw className="h-3 w-3" />
                  Re-sort
                </button>
              )}
            </div>
          </div>
          {focus && <FocusNotice label="guest list" href={"/breakfasts/" + ws.event.id} />}
          {focus && !filteredInvitees.length ? (
            <p>This invitation is unavailable. Check the original commitment.</p>
          ) : filteredInvitees.length === 0 ? (
              <div className="rounded-xl border border-border bg-surface p-6 text-sm text-muted">
                No invitees match this view. Click{" "}
                <strong className="text-foreground">Add from Folk CRM</strong> to
                link prospects directly from Folk.
              </div>
            ) : (
              <div className="relative overflow-x-auto xl:overflow-visible rounded-xl border border-border bg-surface">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-surface-elevated text-muted border-b border-border">
                    <tr>
                      <th className="px-4 py-2.5 font-medium min-w-[240px]">
                        Contact
                      </th>
                      <th className="px-3 py-2.5 font-medium min-w-[180px] w-[220px]">
                        Notes
                      </th>
                      <th className="px-3 py-2.5 font-medium w-[180px]">
                        Invite Status
                      </th>
                      {showAttendanceColumn && (
                        <th className="px-3 py-2.5 font-medium w-[130px]">
                          Attendance
                        </th>
                      )}
                      <th className="px-3 py-2.5 font-medium w-[135px]">
                        Chase
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right w-[90px]">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredInvitees.map((inv) => {
                      const rowBusy = busy || Boolean(busyInvIds[inv.id]);
                      const isRowSaving = Boolean(busyInvIds[inv.id]);
                      const isRowSaved = Boolean(savedInvIds[inv.id]);
                      const isExpanded = expandedInvId === inv.id;
                      const isMenuOpen = openMenuInvId === inv.id;
                      const isHistoryOpen = Boolean(historyOpenById[inv.id]);
                      const notes = noteEdits[inv.id] ?? {
                        dietaryNotes: inv.dietaryNotes ?? "",
                        specialRequests: inv.specialRequests ?? "",
                        earlyDepartureNote: inv.earlyDepartureNote ?? "",
                      };
                      const carry = carryEdits[inv.id] ?? {
                        reason: inv.carryForwardReason ?? "",
                        locales: Array.isArray(inv.carryForwardLocales)
                          ? inv.carryForwardLocales
                          : [ws.event.locale],
                        customCity: "",
                      };
                      const standardCities = Array.from(
                        new Set([
                          ws.event.locale,
                          "London",
                          "Bristol",
                          "Exeter",
                          ...carry.locales,
                        ]),
                      );

                      return (
                        <Fragment key={inv.id}>
                          <tr
                            className={`transition-colors ${
                              isRowSaved
                                ? "bg-success/5"
                                : "hover:bg-surface-elevated/30"
                            }`}
                          >
                            <td className="px-4 py-3 align-top">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedInvId(isExpanded ? null : inv.id)
                                  }
                                  aria-expanded={isExpanded}
                                  title={
                                    isExpanded
                                      ? "Hide details"
                                      : "Show details (notes, carry-forward, history)"
                                  }
                                  className="group font-semibold text-foreground hover:text-accent text-left inline-flex items-center gap-1"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-accent" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted group-hover:text-accent" />
                                  )}
                                  <span className="underline decoration-dotted decoration-muted/50 underline-offset-2 group-hover:decoration-accent">
                                    {inv.person?.fullName ?? "Unknown Contact"}
                                  </span>
                                </button>
                                {inv.dietaryNotes?.trim() && (
                                  <span
                                    title={`Dietary: ${inv.dietaryNotes}`}
                                    className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] text-muted"
                                  >
                                    Dietary
                                  </span>
                                )}
                                {inv.earlyDepartureNote?.trim() && (
                                  <span
                                    title={`Timing: ${inv.earlyDepartureNote}`}
                                    className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] text-muted"
                                  >
                                    Timing
                                  </span>
                                )}
                                {inv.carriedForwardFromEventId && (
                                  <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                                    Carried forward
                                  </span>
                                )}
                                {inv.waitlistStatus !== "none" && (
                                  <span className="rounded bg-warning/15 border border-warning/30 px-1.5 py-0.5 text-[10px] font-mono text-warning">
                                    {inv.waitlistStatus === "offered_place"
                                      ? "offered place"
                                      : inv.waitlistStatus ===
                                          "confirmed_replacement"
                                        ? "replacement"
                                        : "waitlisted"}
                                  </span>
                                )}
                                {inv.person?.contactSuppressed && (
                                  <span className="rounded bg-danger/15 px-1.5 py-0.5 text-[10px] font-medium text-danger">
                                    DNC
                                  </span>
                                )}
                                {(warningsByPersonId[inv.folkPersonLinkId]
                                  ?.length ?? 0) > 0 && (
                                  <WarningCountPills
                                    warnings={
                                      warningsByPersonId[inv.folkPersonLinkId]!
                                    }
                                  />
                                )}
                                {inv.inviteDraft &&
                                  ["draft", "awaiting_approval", "approved"].includes(
                                    inv.inviteDraft.status,
                                  ) && (
                                    <Link
                                      href="/approvals"
                                      title="View draft in Message Approvals"
                                      className="rounded border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent hover:bg-accent/20"
                                    >
                                      {inv.inviteDraft.status === "approved"
                                        ? "Draft approved"
                                        : "Draft queued"}
                                    </Link>
                                  )}
                                {inv.waitlistStatus === "waitlisted" &&
                                  ws.capacity.availableGuestPlaces > 0 && (
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      onClick={() =>
                                        patchInvitee(inv.id, {
                                          waitlistAction: "offer_place",
                                        })
                                      }
                                      className="rounded bg-warning px-2 py-0.5 text-[10px] font-semibold text-black"
                                    >
                                      Offer Place
                                    </button>
                                  )}
                                {inv.waitlistStatus === "offered_place" &&
                                  ws.capacity.availableGuestPlaces > 0 && (
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      onClick={() =>
                                        patchInvitee(inv.id, {
                                          waitlistAction: "confirm_replacement",
                                        })
                                      }
                                      className="rounded bg-success px-2 py-0.5 text-[10px] font-semibold text-black"
                                    >
                                      Confirm
                                    </button>
                                  )}
                              </div>

                              {(inv.person?.companyName ||
                                inv.person?.jobTitle) && (
                                <p className="text-[11px] text-foreground/80 mt-0.5 truncate max-w-[360px]">
                                  {[
                                    inv.person.companyName,
                                    inv.person.jobTitle,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              )}

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted mt-0.5">
                                {inv.person?.email ? (
                                  <span
                                    className={`truncate max-w-[260px] ${
                                      inv.emailBounced
                                        ? "line-through text-danger/80"
                                        : ""
                                    }`}
                                  >
                                    {inv.person.email}
                                  </span>
                                ) : (
                                  <span>
                                    No email in Folk ·{" "}
                                    <button
                                      type="button"
                                      onClick={() => openRelinkPicker(inv)}
                                      className="text-accent hover:underline"
                                    >
                                      Fix Folk link
                                    </button>
                                  </span>
                                )}
                                {inv.emailBounced && (
                                  <span className="rounded-full border border-danger/40 bg-danger/10 px-1.5 py-0.5 text-[10px] font-medium text-danger">
                                    Email bounced
                                  </span>
                                )}
                                {inv.person?.linkedinUrl && (() => {
                                  const linkedIn = normalizeLinkedinUrl(
                                    inv.person.linkedinUrl,
                                  );
                                  return linkedIn.href ? (
                                    <a
                                      href={linkedIn.href}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-accent hover:underline"
                                    >
                                      LinkedIn
                                    </a>
                                  ) : linkedIn.isInvalid ? (
                                    <span
                                      title={`Invalid LinkedIn URL: ${linkedIn.raw ?? ""}`}
                                      className="text-warning text-[10px]"
                                    >
                                      Invalid LinkedIn
                                    </span>
                                  ) : null;
                                })()}
                              </div>

                              {inv.responseStatus === "interested_next_time" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedInvId(isExpanded ? null : inv.id)
                                  }
                                  className="mt-1 inline-flex items-center rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[10px] text-warning hover:bg-warning/15 max-w-[360px] truncate"
                                >
                                  {Array.isArray(inv.carryForwardLocales)
                                    ? inv.carryForwardLocales.length > 0
                                      ? inv.carryForwardLocales.join(" + ")
                                      : "No cities"
                                    : ws.event.locale}
                                  {inv.carryForwardReason
                                    ? ` · ${inv.carryForwardReason}`
                                    : ""}
                                </button>
                              )}
                            </td>

                            <td className="px-3 py-3 align-top">
                              <input
                                type="text"
                                aria-label="Invitee note"
                                disabled={rowBusy}
                                value={notes.specialRequests}
                                onChange={(e) =>
                                  setNoteEdits((prev) => ({
                                    ...prev,
                                    [inv.id]: {
                                      ...notes,
                                      specialRequests: e.target.value,
                                    },
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.currentTarget.blur();
                                  }
                                }}
                                onBlur={() => {
                                  if (
                                    notes.specialRequests.trim() !==
                                    (inv.specialRequests ?? "").trim()
                                  ) {
                                    void patchInvitee(inv.id, {
                                      specialRequests: notes.specialRequests,
                                    });
                                  }
                                }}
                                placeholder="Add note..."
                                className={`w-full rounded border px-2 py-1 text-xs transition-colors focus:outline-none focus:border-accent ${
                                  notes.specialRequests.trim()
                                    ? "border-border bg-surface-elevated text-foreground"
                                    : "border-transparent bg-transparent text-muted hover:border-border/60 focus:border-border focus:bg-surface-elevated"
                                }`}
                              />
                            </td>

                            <td className="px-3 py-3 align-top">
                              <select
                                aria-label="Invite status"
                                disabled={rowBusy || !!inv.pendingReply}
                                value={inv.responseStatus}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  if (nextVal === "interested_next_time") {
                                    patchInvitee(inv.id, {
                                      responseStatus: nextVal,
                                      carryForwardLocales:
                                        inv.carryForwardLocales &&
                                        inv.carryForwardLocales.length > 0
                                          ? inv.carryForwardLocales
                                          : [ws.event.locale],
                                    });
                                  } else {
                                    patchInvitee(inv.id, {
                                      responseStatus: nextVal,
                                    });
                                  }
                                }}
                                className={`w-full rounded-lg border bg-surface-elevated px-2.5 py-1.5 text-xs font-medium ${responseSelectTone(inv.responseStatus)}`}
                              >
                                {(
                                  Object.entries(RESPONSE_LABELS) as Array<
                                    [
                                      SerializedInvitee["responseStatus"],
                                      string,
                                    ]
                                  >
                                ).map(([val, lbl]) => (
                                  <option key={val} value={val}>
                                    {lbl}
                                  </option>
                                ))}
                              </select>
                              {isRowSaving ? (
                                <p className="mt-1 text-[10px] text-muted">
                                  Saving…
                                </p>
                              ) : isRowSaved ? (
                                <p className="mt-1 text-[10px] font-medium text-success">
                                  Saved ✓
                                </p>
                              ) : null}
                            </td>

                            {showAttendanceColumn && (
                              <td className="px-3 py-3 align-top">
                                <select
                                  aria-label="Attendance outcome"
                                  disabled={rowBusy}
                                  value={inv.attendanceOutcome}
                                  onChange={(e) =>
                                    patchInvitee(inv.id, {
                                      attendanceOutcome: e.target.value,
                                    })
                                  }
                                  className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-foreground"
                                >
                                  {(
                                    Object.entries(ATTENDANCE_LABELS) as Array<
                                      [
                                        SerializedInvitee["attendanceOutcome"],
                                        string,
                                      ]
                                    >
                                  ).map(([val, lbl]) => (
                                    <option key={val} value={val}>
                                      {lbl}
                                    </option>
                                  ))}
                                </select>
                              </td>
                            )}

                            <td className="px-3 py-3 align-top">
                              <select
                                aria-label="Chase status"
                                disabled={rowBusy || !!inv.pendingReply}
                                value={inv.chaseStatus}
                                onChange={(e) =>
                                  patchInvitee(inv.id, {
                                    chaseStatus: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-foreground"
                              >
                                {Object.entries(CHASE_LABELS).map(
                                  ([val, lbl]) => (
                                    <option key={val} value={val}>
                                      {lbl}
                                    </option>
                                  ),
                                )}
                              </select>
                              {(() => {
                                const chaseSchedule =
                                  evaluateBreakfastChaseSchedule(
                                    {
                                      responseStatus: inv.responseStatus,
                                      replyPending: !!inv.pendingReply,
                                      chaseStatus: inv.chaseStatus,
                                      invitedAt: inv.invitedAt,
                                      lastChasedAt: inv.lastChasedAt,
                                      updatedAt: inv.lastActivityAt,
                                      eventDate: ws.event.eventDate,
                                      eventStatus: ws.event.status,
                                      contactSuppressed:
                                        inv.person?.contactSuppressed,
                                      inviteChannel: inv.inviteChannel,
                                      emailBounced: inv.emailBounced,
                                    },
                                    new Date(referenceNowIso),
                                  );

                                return (
                                  <div className="mt-1 space-y-0.5 text-[10px]">
                                    {inv.invitedAt ? (
                                      <p className="text-muted">
                                        Invited{" "}
                                        {new Date(
                                          inv.invitedAt,
                                        ).toLocaleDateString("en-GB", {
                                          day: "numeric",
                                          month: "short",
                                        })}
                                        {inv.inviteChannel
                                          ? ` (${formatBreakfastChannelLabel(
                                              inv.inviteChannel,
                                            )})`
                                          : ""}
                                        {inv.lastChasedAt
                                          ? ` · Chased ${new Date(
                                              inv.lastChasedAt,
                                            ).toLocaleDateString("en-GB", {
                                              day: "numeric",
                                              month: "short",
                                            })}`
                                          : ""}
                                      </p>
                                    ) : inv.lastActivityAt ? (
                                      <p className="text-muted">
                                        Updated{" "}
                                        {new Date(
                                          inv.lastActivityAt,
                                        ).toLocaleDateString("en-GB", {
                                          day: "numeric",
                                          month: "short",
                                        })}
                                      </p>
                                    ) : null}

                                    {inv.pendingReply ? (
                                      <a className="text-accent underline" href="#replies">Chase paused · review reply</a>
                                    ) : chaseSchedule.blockedReason === "email_bounced" ? (
                                      <p className="text-danger font-medium">
                                        {chaseSchedule.nextChaseLabel}
                                      </p>
                                    ) : chaseSchedule.chaseComplete ? (
                                      <p className="text-muted">
                                        All 3 chases sent
                                      </p>
                                    ) : chaseSchedule.eligible &&
                                      chaseSchedule.nextChaseDueAt ? (
                                      <p
                                        className={
                                          chaseSchedule.dueBucket === "overdue"
                                            ? "text-danger font-medium"
                                            : chaseSchedule.dueBucket ===
                                                "due_this_week"
                                              ? "text-warning font-medium"
                                              : "text-muted"
                                        }
                                      >
                                        {chaseSchedule.nextChaseLabel} due{" "}
                                        {new Date(
                                          chaseSchedule.nextChaseDueAt,
                                        ).toLocaleDateString("en-GB", {
                                          day: "numeric",
                                          month: "short",
                                        })}
                                        {chaseSchedule.recommendedChannel &&
                                        chaseSchedule.recommendedChannel !==
                                          "email"
                                          ? ` · via ${formatBreakfastChannelLabel(
                                              chaseSchedule.recommendedChannel,
                                            )}`
                                          : ""}
                                      </p>
                                    ) : null}
                                  </div>
                                );
                              })()}
                            </td>

                            <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                              <div className="relative inline-flex items-center gap-1 justify-end">
                                {!showAttendanceColumn &&
                                  !inv.person?.contactSuppressed && (
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      title="Draft invite"
                                      aria-label="Draft invite"
                                      onClick={() => draftApprovalMessage(inv)}
                                      className="inline-flex items-center justify-center rounded-lg border border-border bg-surface-elevated p-1.5 text-accent hover:border-accent/60"
                                    >
                                      <MailPlus className="h-3.5 w-3.5" />
                                    </button>
                                  )}

                                <button
                                  type="button"
                                  aria-label="Row actions"
                                  onClick={() =>
                                    setOpenMenuInvId(isMenuOpen ? null : inv.id)
                                  }
                                  className="inline-flex items-center justify-center rounded-lg border border-border bg-surface-elevated p-1.5 text-muted hover:text-foreground"
                                >
                                  <MoreHorizontal className="h-3.5 w-3.5" />
                                </button>

                                {isMenuOpen && (
                                  <>
                                    <div
                                      className="fixed inset-0 z-20"
                                      onClick={() => setOpenMenuInvId(null)}
                                    />
                                    <div className="relative xl:absolute xl:right-0 xl:top-8 z-30 w-48 rounded-xl border border-border bg-surface-elevated p-1.5 shadow-xl text-left text-xs space-y-0.5">
                                      {!inv.person?.contactSuppressed && (
                                        <button
                                          type="button"
                                          disabled={rowBusy}
                                          onClick={() => {
                                            setOpenMenuInvId(null);
                                            draftApprovalMessage(inv);
                                          }}
                                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-surface"
                                        >
                                          <MailPlus className="h-3.5 w-3.5 text-accent" />
                                          Draft invite
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() => {
                                          setOpenMenuInvId(null);
                                          setExpandedInvId(inv.id);
                                          if (
                                            inv.responseStatus !==
                                            "interested_next_time"
                                          ) {
                                            void patchInvitee(inv.id, {
                                              responseStatus:
                                                "interested_next_time",
                                              carryForwardLocales:
                                                inv.carryForwardLocales &&
                                                inv.carryForwardLocales.length >
                                                  0
                                                  ? inv.carryForwardLocales
                                                  : [ws.event.locale],
                                            });
                                          }
                                        }}
                                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-surface"
                                      >
                                        <CalendarDays className="h-3.5 w-3.5 text-warning" />
                                        Carry forward
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenMenuInvId(null);
                                          setExpandedInvId(inv.id);
                                        }}
                                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-surface"
                                      >
                                        <Pencil className="h-3.5 w-3.5 text-muted" />
                                        {inv.dietaryNotes ||
                                        inv.specialRequests ||
                                        inv.earlyDepartureNote
                                          ? "Edit note"
                                          : "Add note"}
                                      </button>
                                      <Link
                                        href={`/contacts/${inv.folkPersonLinkId}`}
                                        onClick={() => setOpenMenuInvId(null)}
                                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-surface"
                                      >
                                        <History className="h-3.5 w-3.5 text-accent" />
                                        View full history
                                      </Link>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() => {
                                          setOpenMenuInvId(null);
                                          void patchInvitee(inv.id, {
                                            syncFromFolk: true,
                                          });
                                        }}
                                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-surface"
                                      >
                                        <RefreshCw className="h-3.5 w-3.5 text-accent" />
                                        Refresh from Folk
                                      </button>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() => {
                                          setOpenMenuInvId(null);
                                          void openRelinkPicker(inv);
                                        }}
                                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-foreground hover:bg-surface"
                                      >
                                        <Link2 className="h-3.5 w-3.5 text-accent" />
                                        Change Folk link
                                      </button>
                                      <div className="my-1 border-t border-border" />
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() => {
                                          setOpenMenuInvId(null);
                                          void patchInvitee(inv.id, {
                                            contactSuppressed:
                                              !inv.person?.contactSuppressed,
                                          });
                                        }}
                                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-danger hover:bg-danger/10"
                                      >
                                        {inv.person?.contactSuppressed
                                          ? "Remove Do Not Contact"
                                          : "Mark Do Not Contact"}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={rowBusy}
                                        onClick={() => {
                                          setOpenMenuInvId(null);
                                          void removeInvitee(inv);
                                        }}
                                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-danger hover:bg-danger/10"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                        Remove from event
                                      </button>
                                    </div>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-surface-elevated/40">
                              <td
                                colSpan={tableColSpan}
                                className="px-4 py-4 space-y-4"
                              >
                                <div className="space-y-2">
                                  {(warningsByPersonId[inv.folkPersonLinkId]
                                    ?.length ?? 0) > 0 && (
                                    <RelationshipWarningsBanner
                                      warnings={
                                        warningsByPersonId[
                                          inv.folkPersonLinkId
                                        ]!
                                      }
                                      folkPersonLinkId={inv.folkPersonLinkId}
                                      compact={true}
                                      showHistoryLink={true}
                                      historyHref={`/contacts/${inv.folkPersonLinkId}`}
                                    />
                                  )}
                                  {inv.person && (
                                    <div className="flex items-center justify-end">
                                      <Link
                                        href={`/contacts/${inv.folkPersonLinkId}`}
                                        className="text-xs font-medium text-accent hover:underline"
                                      >
                                        View relationship history →
                                      </Link>
                                    </div>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-4 text-xs">
                                  {!showAttendanceColumn && (
                                    <div className="flex items-center gap-2">
                                      <span className="text-muted">
                                        Attendance:
                                      </span>
                                      <select
                                        aria-label="Attendance outcome"
                                        disabled={rowBusy}
                                        value={inv.attendanceOutcome}
                                        onChange={(e) =>
                                          patchInvitee(inv.id, {
                                            attendanceOutcome: e.target.value,
                                          })
                                        }
                                        className="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs text-foreground"
                                      >
                                        {(
                                          Object.entries(
                                            ATTENDANCE_LABELS,
                                          ) as Array<
                                            [
                                              SerializedInvitee["attendanceOutcome"],
                                              string,
                                            ]
                                          >
                                        ).map(([val, lbl]) => (
                                          <option key={val} value={val}>
                                            {lbl}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2">
                                    <label
                                      htmlFor={`invited-at-${inv.id}`}
                                      className="text-muted"
                                    >
                                      Invite sent:
                                    </label>
                                    <input
                                      id={`invited-at-${inv.id}`}
                                      type="date"
                                      disabled={rowBusy}
                                      value={
                                        inv.invitedAt
                                          ? inv.invitedAt.slice(0, 10)
                                          : ""
                                      }
                                      onChange={(e) =>
                                        void patchInvitee(inv.id, {
                                          invitedAt: e.target.value
                                            ? `${e.target.value}T09:00:00.000Z`
                                            : null,
                                        })
                                      }
                                      className="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs text-foreground"
                                    />
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <label
                                      htmlFor={`invite-channel-${inv.id}`}
                                      className="text-muted"
                                    >
                                      Channel:
                                    </label>
                                    <select
                                      id={`invite-channel-${inv.id}`}
                                      disabled={rowBusy}
                                      value={inv.inviteChannel ?? "email"}
                                      onChange={(e) =>
                                        void patchInvitee(inv.id, {
                                          inviteChannel: e.target.value,
                                        })
                                      }
                                      className="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs text-foreground"
                                    >
                                      {BREAKFAST_INVITE_CHANNELS.map((ch) => (
                                        <option key={ch} value={ch}>
                                          {formatBreakfastChannelLabel(ch)}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() =>
                                      void patchInvitee(inv.id, {
                                        recordBouncedAttempt: true,
                                      })
                                    }
                                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                      inv.emailBounced
                                        ? "border-danger/40 bg-danger/10 text-danger"
                                        : "border-border bg-surface text-muted hover:border-danger/40 hover:text-danger"
                                    }`}
                                  >
                                    {inv.emailBounced
                                      ? "Email bounced (logged)"
                                      : "Log email bounce"}
                                  </button>
                                  {inv.lastChasedAt && (
                                    <span className="text-muted">
                                      Last chased:{" "}
                                      {new Date(
                                        inv.lastChasedAt,
                                      ).toLocaleDateString("en-GB", {
                                        day: "numeric",
                                        month: "short",
                                      })}
                                    </span>
                                  )}
                                </div>

                                {/* Part (a): Carry-forward (only if status = interested_next_time) */}
                                {inv.responseStatus ===
                                  "interested_next_time" && (
                                  <div className="rounded-lg border border-warning/30 bg-warning/5 p-3.5 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <p className="text-xs font-semibold text-foreground">
                                        Carry-forward
                                      </p>
                                      <span className="text-[11px] text-muted">
                                        Auto-saves changes
                                      </span>
                                    </div>

                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                      <div className="space-y-1">
                                        <label className="text-[11px] text-muted block">
                                          Reason (optional)
                                        </label>
                                        <input
                                          type="text"
                                          value={carry.reason}
                                          onChange={(e) =>
                                            setCarryEdits((prev) => ({
                                              ...prev,
                                              [inv.id]: {
                                                ...carry,
                                                reason: e.target.value,
                                              },
                                            }))
                                          }
                                          onBlur={() => {
                                            const trimmed = carry.reason.trim();
                                            const saved = (
                                              inv.carryForwardReason ?? ""
                                            ).trim();
                                            if (trimmed !== saved) {
                                              void patchInvitee(inv.id, {
                                                carryForwardReason:
                                                  trimmed || null,
                                              });
                                            }
                                          }}
                                          placeholder="e.g. no travel budget, away that week"
                                          className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
                                        />
                                      </div>

                                      <div className="space-y-1">
                                        <label className="text-[11px] text-muted block">
                                          Target Cities
                                        </label>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          {standardCities.map((city) => {
                                            const checked = carry.locales.some(
                                              (l) =>
                                                l.trim().toLowerCase() ===
                                                city.trim().toLowerCase(),
                                            );
                                            return (
                                              <button
                                                key={city}
                                                type="button"
                                                disabled={rowBusy}
                                                onClick={() => {
                                                  const nextLocales = checked
                                                    ? carry.locales.filter(
                                                        (l) =>
                                                          l
                                                            .trim()
                                                            .toLowerCase() !==
                                                          city
                                                            .trim()
                                                            .toLowerCase(),
                                                      )
                                                    : [...carry.locales, city];
                                                  const safeLocales = nextLocales;
                                                  setCarryEdits((prev) => ({
                                                    ...prev,
                                                    [inv.id]: {
                                                      ...carry,
                                                      locales: safeLocales,
                                                    },
                                                  }));
                                                  void patchInvitee(inv.id, {
                                                    carryForwardLocales:
                                                      safeLocales,
                                                  });
                                                }}
                                                className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                                                  checked
                                                    ? "border-accent bg-accent/20 text-accent font-medium"
                                                    : "border-border bg-surface text-muted hover:text-foreground"
                                                }`}
                                              >
                                                {city}
                                              </button>
                                            );
                                          })}
                                          <div className="inline-flex items-center gap-1">
                                            <input
                                              type="text"
                                              value={carry.customCity}
                                              onChange={(e) =>
                                                setCarryEdits((prev) => ({
                                                  ...prev,
                                                  [inv.id]: {
                                                    ...carry,
                                                    customCity: e.target.value,
                                                  },
                                                }))
                                              }
                                              placeholder="Other city..."
                                              className="w-24 rounded-lg border border-border bg-surface px-2 py-1 text-[11px]"
                                            />
                                            <button
                                              type="button"
                                              disabled={rowBusy}
                                              onClick={() => {
                                                const extra =
                                                  carry.customCity.trim();
                                                if (!extra) return;
                                                const exists =
                                                  carry.locales.some(
                                                    (l) =>
                                                      l.trim().toLowerCase() ===
                                                      extra.toLowerCase(),
                                                  );
                                                const nextLocales = exists
                                                  ? carry.locales
                                                  : [...carry.locales, extra];
                                                setCarryEdits((prev) => ({
                                                  ...prev,
                                                  [inv.id]: {
                                                    ...carry,
                                                    locales: nextLocales,
                                                    customCity: "",
                                                  },
                                                }));
                                                if (!exists) {
                                                  void patchInvitee(inv.id, {
                                                    carryForwardLocales:
                                                      nextLocales,
                                                  });
                                                }
                                              }}
                                              className="rounded-lg border border-border px-2 py-1 text-[11px] text-muted hover:text-foreground"
                                            >
                                              Add
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Part (b): Single Note box + optional Event-day details collapsed */}
                                <div className="space-y-2.5">
                                  <div className="flex items-center justify-between">
                                    <label className="text-[11px] font-medium text-foreground">
                                      Note
                                    </label>
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      onClick={() => patchInvitee(inv.id, notes)}
                                      className="rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-accent/50"
                                    >
                                      Save Note
                                    </button>
                                  </div>
                                  <textarea
                                    rows={2}
                                    value={notes.specialRequests}
                                    onChange={(e) =>
                                      setNoteEdits((prev) => ({
                                        ...prev,
                                        [inv.id]: {
                                          ...notes,
                                          specialRequests: e.target.value,
                                        },
                                      }))
                                    }
                                    onBlur={() => {
                                      if (
                                        notes.specialRequests !==
                                        (inv.specialRequests ?? "")
                                      ) {
                                        void patchInvitee(inv.id, notes);
                                      }
                                    }}
                                    placeholder="Add a note for this invitee (event-only)..."
                                    className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
                                  />

                                  <details className="text-xs">
                                    <summary className="cursor-pointer text-[11px] text-muted hover:text-foreground select-none">
                                      Event-day details
                                      {inv.dietaryNotes ||
                                      inv.earlyDepartureNote
                                        ? " (set)"
                                        : " (optional)"}
                                    </summary>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-2">
                                      <div className="space-y-1">
                                        <label className="text-[11px] text-muted block">
                                          Dietary Requirements
                                        </label>
                                        <input
                                          type="text"
                                          value={notes.dietaryNotes}
                                          onChange={(e) =>
                                            setNoteEdits((prev) => ({
                                              ...prev,
                                              [inv.id]: {
                                                ...notes,
                                                dietaryNotes: e.target.value,
                                              },
                                            }))
                                          }
                                          placeholder="e.g. Vegetarian"
                                          className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
                                        />
                                      </div>
                                      <div className="space-y-1">
                                        <label className="text-[11px] text-muted block">
                                          Timing / Early Departure
                                        </label>
                                        <input
                                          type="text"
                                          value={notes.earlyDepartureNote}
                                          onChange={(e) =>
                                            setNoteEdits((prev) => ({
                                              ...prev,
                                              [inv.id]: {
                                                ...notes,
                                                earlyDepartureNote:
                                                  e.target.value,
                                              },
                                            }))
                                          }
                                          placeholder="e.g. Leaves 9:15am"
                                          className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
                                        />
                                      </div>
                                    </div>
                                  </details>
                                </div>

                                {relinkingInvId === inv.id && (
                                  <div className="rounded-lg border border-accent/40 bg-surface p-3.5 space-y-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <p className="text-xs font-semibold text-foreground">
                                        Pick the Right Folk CRM Record for{" "}
                                        {inv.person?.fullName}
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() => setRelinkingInvId(null)}
                                        className="text-muted hover:text-foreground"
                                      >
                                        <X className="h-3.5 w-3.5" />
                                      </button>
                                    </div>

                                    <div className="flex gap-2">
                                      <input
                                        type="text"
                                        value={relinkQuery}
                                        onChange={(e) =>
                                          setRelinkQuery(e.target.value)
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault();
                                            void searchRelinkFolk(relinkQuery);
                                          }
                                        }}
                                        placeholder="Search Folk by name, email, or company..."
                                        className="flex-1 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs text-foreground"
                                      />
                                      <button
                                        type="button"
                                        disabled={relinkLoading}
                                        onClick={() =>
                                          searchRelinkFolk(relinkQuery)
                                        }
                                        className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                                      >
                                        <Search className="h-3 w-3" />
                                        {relinkLoading
                                          ? "Searching..."
                                          : "Search"}
                                      </button>
                                    </div>

                                    {relinkLoading ? (
                                      <p className="text-xs text-muted">
                                        Searching Folk CRM...
                                      </p>
                                    ) : relinkResults.length === 0 ? (
                                      <p className="text-xs text-muted">
                                        No Folk contacts matched &ldquo;
                                        {relinkQuery}&rdquo;. Try searching by
                                        surname or company name.
                                      </p>
                                    ) : (
                                      <div className="max-h-56 overflow-y-auto divide-y divide-border rounded-lg border border-border">
                                        {relinkResults.map((person) => (
                                          <div
                                            key={person.folkPersonId}
                                            className="flex items-center justify-between gap-3 px-3 py-2 text-xs bg-surface-elevated/40"
                                          >
                                            <div className="min-w-0">
                                              <p className="font-medium text-foreground truncate">
                                                {person.fullName}
                                                {person.companyName
                                                  ? ` — ${person.companyName}`
                                                  : ""}
                                              </p>
                                              <p className="text-[11px] text-muted truncate">
                                                {[
                                                  person.jobTitle,
                                                  person.email,
                                                ]
                                                  .filter(Boolean)
                                                  .join(" · ") ||
                                                  person.folkPersonId}
                                              </p>
                                            </div>
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={() =>
                                                applyRelinkFolk(inv, person)
                                              }
                                              className="shrink-0 rounded-md border border-accent/40 bg-accent/15 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent/25"
                                            >
                                              Use This Folk Record
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )}

                                <div className="border-t border-border pt-2.5 text-[11px] text-muted space-y-1.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    {inv.history.length > 0 ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setHistoryOpenById((prev) => ({
                                            ...prev,
                                            [inv.id]: !isHistoryOpen,
                                          }))
                                        }
                                        className="inline-flex items-center gap-1 text-foreground font-medium hover:text-accent"
                                      >
                                        <History className="h-3 w-3" />
                                        {isHistoryOpen
                                          ? `Hide history (${inv.history.length})`
                                          : `Show history (${inv.history.length})`}
                                      </button>
                                    ) : (
                                      <span className="text-[11px] text-muted">
                                        No status changes recorded on this event yet.
                                      </span>
                                    )}
                                    <Link
                                      href={`/contacts/${inv.folkPersonLinkId}`}
                                      className="inline-flex items-center gap-1 text-accent hover:underline font-medium"
                                    >
                                      Full history across all breakfasts →
                                    </Link>
                                  </div>

                                  {inv.history.length > 0 && isHistoryOpen && (
                                    <ul className="space-y-1 pl-1">
                                      {inv.history.map((h) => {
                                        const parts: string[] = [];
                                        if (
                                          h.newResponseStatus &&
                                          h.newResponseStatus !==
                                            h.previousResponseStatus
                                        ) {
                                          const fromLbl = h.previousResponseStatus
                                            ? (RESPONSE_LABELS[
                                                h.previousResponseStatus as SerializedInvitee["responseStatus"]
                                              ] ?? h.previousResponseStatus)
                                            : null;
                                          const toLbl =
                                            RESPONSE_LABELS[
                                              h.newResponseStatus as SerializedInvitee["responseStatus"]
                                            ] ?? h.newResponseStatus;
                                          parts.push(
                                            fromLbl
                                              ? `Invite: ${fromLbl} → ${toLbl}`
                                              : `Invite: ${toLbl}`,
                                          );
                                        }
                                        if (
                                          h.newAttendanceOutcome &&
                                          h.newAttendanceOutcome !==
                                            h.previousAttendanceOutcome &&
                                          (h.previousAttendanceOutcome !== null ||
                                            h.newAttendanceOutcome !==
                                              "pending")
                                        ) {
                                          const fromLbl =
                                            h.previousAttendanceOutcome
                                              ? (ATTENDANCE_LABELS[
                                                  h.previousAttendanceOutcome as SerializedInvitee["attendanceOutcome"]
                                                ] ??
                                                h.previousAttendanceOutcome)
                                              : null;
                                          const toLbl =
                                            ATTENDANCE_LABELS[
                                              h.newAttendanceOutcome as SerializedInvitee["attendanceOutcome"]
                                            ] ?? h.newAttendanceOutcome;
                                          parts.push(
                                            fromLbl
                                              ? `Attendance: ${fromLbl} → ${toLbl}`
                                              : `Attendance: ${toLbl}`,
                                          );
                                        }
                                        if (
                                          h.newWaitlistStatus &&
                                          h.newWaitlistStatus !==
                                            h.previousWaitlistStatus &&
                                          (h.previousWaitlistStatus !== null ||
                                            h.newWaitlistStatus !== "none")
                                        ) {
                                          parts.push(
                                            h.previousWaitlistStatus
                                              ? `Waitlist: ${h.previousWaitlistStatus} → ${h.newWaitlistStatus}`
                                              : `Waitlist: ${h.newWaitlistStatus}`,
                                          );
                                        }
                                        if (h.note) {
                                          parts.push(h.note);
                                        }
                                        if (parts.length === 0) {
                                          parts.push("Updated invitee");
                                        }
                                        return (
                                          <li key={h.id}>
                                            <span className="text-muted">
                                              {new Date(
                                                h.createdAt,
                                              ).toLocaleDateString(
                                                "en-GB",
                                              )}
                                            </span>{" "}
                                            — {parts.join(" · ")}
                                          </li>
                                        );
                                      })}
                                    </ul>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
        </div>
        );
      })()}

      {/* TAB 2: Booking & Payments */}
      {activeTab === "logistics" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            patchEvent(
              {
                venueName,
                venueAddress,
                bookingStatus,
                bookingReference,
                venueContact,
                bookingDocsUrl,
                logisticsOwnerUserId: logisticsOwnerUserId || null,
                depositAmountPence: gbpStringToPence(depositGbp),
                depositDueDate: depositDueDate
                  ? new Date(depositDueDate).toISOString()
                  : null,
                depositInvoiceRef,
                depositPaid,
                balanceAmountPence: gbpStringToPence(balanceGbp),
                balanceDueDate: balanceDueDate
                  ? new Date(balanceDueDate).toISOString()
                  : null,
                balanceInvoiceRef,
                balancePaid,
              },
              "Saved venue booking and payment obligations.",
            );
          }}
          className="space-y-6"
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <h2 className="text-sm font-semibold">Venue &amp; Booking</h2>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="text-muted block mb-1">Venue Name</label>
                  <input
                    type="text"
                    value={venueName}
                    onChange={(e) => setVenueName(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-muted block mb-1">Venue Address</label>
                  <input
                    type="text"
                    value={venueAddress}
                    onChange={(e) => setVenueAddress(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-muted block mb-1">
                      Booking Status
                    </label>
                    <select
                      value={bookingStatus}
                      onChange={(e) => setBookingStatus(e.target.value)}
                      className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm"
                    >
                      <option value="unconfirmed">unconfirmed</option>
                      <option value="provisional_hold">provisional hold</option>
                      <option value="confirmed">confirmed</option>
                      <option value="cancelled">cancelled</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-muted block mb-1">
                      Booking Reference
                    </label>
                    <input
                      type="text"
                      value={bookingReference}
                      onChange={(e) => setBookingReference(e.target.value)}
                      className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-muted block mb-1">Venue Contact</label>
                  <input
                    type="text"
                    value={venueContact}
                    onChange={(e) => setVenueContact(e.target.value)}
                    placeholder="Events manager name / email / phone"
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-muted block mb-1">
                    Confirmation / Contract Docs URL
                  </label>
                  <input
                    type="url"
                    value={bookingDocsUrl}
                    onChange={(e) => setBookingDocsUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-muted block mb-1">
                    Founder Responsible for Logistics
                  </label>
                  <select
                    value={logisticsOwnerUserId}
                    onChange={(e) => setLogisticsOwnerUserId(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm"
                  >
                    <option value="">Unassigned</option>
                    {ws.founders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-accent" />
                  Payment Obligations (Tracking Only)
                </h2>
                <span className="text-[11px] text-muted">
                  No payments executed here
                </span>
              </div>

              <div className="rounded-lg border border-border bg-surface-elevated p-3.5 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-foreground">Deposit</p>
                  {isPaymentOverdue(depositDueDate || null, depositPaid) && (
                    <span className="rounded-full border border-danger/40 bg-danger/15 px-2 py-0.5 text-[10px] font-semibold text-danger">
                      Overdue
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-muted block mb-1">Amount (£)</label>
                    <input
                      type="text"
                      value={depositGbp}
                      onChange={(e) => setDepositGbp(e.target.value)}
                      placeholder="0.00"
                      className="w-full rounded border border-border bg-background px-2.5 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-muted block mb-1">Due Date</label>
                    <input
                      type="date"
                      value={depositDueDate}
                      onChange={(e) => setDepositDueDate(e.target.value)}
                      className="w-full rounded border border-border bg-background px-2.5 py-1.5 text-sm"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <input
                    type="text"
                    value={depositInvoiceRef}
                    onChange={(e) => setDepositInvoiceRef(e.target.value)}
                    placeholder="Invoice / receipt ref"
                    className="flex-1 rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                  />
                  <label className="inline-flex items-center gap-1.5 font-medium">
                    <input
                      type="checkbox"
                      checked={depositPaid}
                      onChange={(e) => setDepositPaid(e.target.checked)}
                    />
                    Paid
                  </label>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-surface-elevated p-3.5 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-foreground">Remaining Balance</p>
                  {isPaymentOverdue(balanceDueDate || null, balancePaid) && (
                    <span className="rounded-full border border-danger/40 bg-danger/15 px-2 py-0.5 text-[10px] font-semibold text-danger">
                      Overdue
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-muted block mb-1">Amount (£)</label>
                    <input
                      type="text"
                      value={balanceGbp}
                      onChange={(e) => setBalanceGbp(e.target.value)}
                      placeholder="0.00"
                      className="w-full rounded border border-border bg-background px-2.5 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-muted block mb-1">Due Date</label>
                    <input
                      type="date"
                      value={balanceDueDate}
                      onChange={(e) => setBalanceDueDate(e.target.value)}
                      className="w-full rounded border border-border bg-background px-2.5 py-1.5 text-sm"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <input
                    type="text"
                    value={balanceInvoiceRef}
                    onChange={(e) => setBalanceInvoiceRef(e.target.value)}
                    placeholder="Invoice / receipt ref"
                    className="flex-1 rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                  />
                  <label className="inline-flex items-center gap-1.5 font-medium">
                    <input
                      type="checkbox"
                      checked={balancePaid}
                      onChange={(e) => setBalancePaid(e.target.checked)}
                    />
                    Paid
                  </label>
                </div>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-accent px-5 py-2 text-xs font-semibold text-accent-foreground"
          >
            Save Booking &amp; Payments
          </button>
        </form>
      )}

      {/* TAB 3: Preread & Post-Event */}
      {activeTab === "preread" && (
        <div className="space-y-6">
          <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-accent" />
                <h2 className="text-sm font-semibold">
                  Claude Preread Workflow
                </h2>
              </div>
              <button
                type="button"
                onClick={copyPrereadContext}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium hover:border-accent/50"
              >
                {copiedPreread ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-success" /> Copied
                    Markdown for Claude
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-accent" /> Copy Claude
                    Preread Context
                  </>
                )}
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-muted block mb-1">
                  Finished Preread Link (Google Doc / Notion / Claude)
                </label>
                <input
                  type="url"
                  value={prereadUrl}
                  onChange={(e) => setPrereadUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-muted block mb-1">
                  Host Priorities / Room Context Notes for Claude
                </label>
                <textarea
                  rows={3}
                  value={prereadNotes}
                  onChange={(e) => setPrereadNotes(e.target.value)}
                  placeholder="Key themes, introductions to facilitate, hosting goals..."
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  patchEvent(
                    { prereadUrl, prereadNotes },
                    "Saved preread link and context notes.",
                  )
                }
                className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground"
              >
                Save Preread Details
              </button>
            </div>
          </div>

          {/* Post-Event Attendee Follow-Up Tracker */}
          {(() => {
            const attendees = ws.invitations.filter(
              (i) => i.attendanceOutcome === "attended",
            );
            const followedUpCount = attendees.filter((a) =>
              ["sent", "replied"].includes(
                a.postEventFollowUp?.status ?? "not_started",
              ),
            ).length;
            const repliedCount = attendees.filter(
              (a) => a.postEventFollowUp?.status === "replied",
            ).length;
            const FOLLOW_LABELS: Record<
              "not_started" | "drafted" | "approved" | "sent" | "replied",
              { label: string; style: string }
            > = {
              not_started: {
                label: "Not started",
                style: "border-border bg-surface-elevated text-muted",
              },
              drafted: {
                label: "Draft in Approvals",
                style: "border-warning/30 bg-warning/10 text-warning",
              },
              approved: {
                label: "Approved (ready)",
                style: "border-accent/40 bg-accent/15 text-accent",
              },
              sent: {
                label: "Sent",
                style: "border-success/30 bg-success/10 text-success",
              },
              replied: {
                label: "Replied / Referred",
                style: "border-success/40 bg-success/20 text-success font-medium",
              },
            };

            return (
              <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold">
                      Post-Event Attendee Follow-Up &amp; Recommendation Ask
                    </h2>
                    <p className="text-[11px] text-muted mt-0.5">
                      {attendees.length === 0
                        ? "Mark attendees as Attended on the Invitees tab after the breakfast to track post-event thank-you & referral emails."
                        : `${followedUpCount} of ${attendees.length} attendees followed up · ${repliedCount} replied · ${ws.referrals.length} referral(s) captured`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href="/approvals"
                      className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs hover:border-accent/50"
                    >
                      Open Message Approvals →
                    </Link>
                    <button
                      type="button"
                      disabled={busy || attendees.length === 0}
                      onClick={queueAllPostEventDrafts}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                    >
                      <MailPlus className="h-3.5 w-3.5" />
                      Queue Thank-You &amp; Referral Drafts
                    </button>
                  </div>
                </div>

                {attendees.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-left text-xs border-collapse min-w-[640px]">
                      <thead>
                        <tr className="border-b border-border bg-surface-elevated/60 text-[11px] text-muted">
                          <th className="py-2 px-3 font-medium">Attendee</th>
                          <th className="py-2 px-3 font-medium">Company</th>
                          <th className="py-2 px-3 font-medium">Follow-Up Status</th>
                          <th className="py-2 px-3 font-medium">Referrals</th>
                          <th className="py-2 px-3 font-medium text-right">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {attendees.map((att) => {
                          const st =
                            att.postEventFollowUp?.status ?? "not_started";
                          const badge = FOLLOW_LABELS[st];
                          const refs = att.postEventFollowUp?.referralCount ?? 0;
                          return (
                            <tr key={att.id}>
                              <td className="py-2.5 px-3">
                                <span className="font-medium text-foreground block">
                                  {att.person?.fullName ?? "Attendee"}
                                </span>
                                <span className="text-[11px] text-muted">
                                  {att.person?.email ?? "No email in Folk"}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-muted">
                                {att.person?.companyName ?? "—"}
                              </td>
                              <td className="py-2.5 px-3">
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[11px] ${badge.style}`}
                                >
                                  {badge.label}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 tabular-nums text-muted">
                                {refs}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  {st !== "sent" && st !== "replied" && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        markPostEventFollowUpStatus(
                                          att.folkPersonLinkId,
                                          "sent",
                                        )
                                      }
                                      className="rounded border border-border px-2 py-1 text-[11px] hover:border-accent/50"
                                    >
                                      Mark Sent
                                    </button>
                                  )}
                                  {st !== "replied" && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        markPostEventFollowUpStatus(
                                          att.folkPersonLinkId,
                                          "replied",
                                        )
                                      }
                                      className="rounded border border-success/40 px-2 py-1 text-[11px] text-success hover:bg-success/10"
                                    >
                                      Mark Replied
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <details className="rounded-xl border border-border bg-surface p-5">
              <summary className="cursor-pointer list-none flex items-center justify-between text-sm font-semibold">
                <span>Event-Level Feedback ({ws.feedback.length})</span>
                <span className="text-xs font-normal text-muted">
                  Show / add
                </span>
              </summary>

              <div className="space-y-4 mt-4">
                <p className="text-[11px] text-muted">
                  Feedback on format, venue, and attendee mix stays here (never
                  mixed into personal Folk records).
                </p>

                <form onSubmit={submitFeedback} className="space-y-2.5 text-xs">
                  <select
                    value={fbCategory}
                    onChange={(e) =>
                      setFbCategory(
                        e.target.value as
                          | "event"
                          | "format"
                          | "venue"
                          | "attendee_mix"
                          | "content",
                      )
                    }
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs"
                  >
                    <option value="event">Overall Event</option>
                    <option value="format">Format</option>
                    <option value="venue">Venue</option>
                    <option value="attendee_mix">Attendee Mix</option>
                    <option value="content">Content / Discussion</option>
                  </select>
                  <textarea
                    rows={2}
                    required
                    value={fbSummary}
                    onChange={(e) => setFbSummary(e.target.value)}
                    placeholder="Record feedback..."
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground"
                  >
                    Add Feedback
                  </button>
                </form>

                <ul className="space-y-2 text-xs">
                  {ws.feedback.map((fb) => (
                    <li
                      key={fb.id}
                      className="rounded-lg border border-border bg-surface-elevated p-2.5"
                    >
                      <span className="font-mono text-accent">
                        [{fb.category}]
                      </span>{" "}
                      {fb.summary}
                    </li>
                  ))}
                </ul>
              </div>
            </details>

            <details className="rounded-xl border border-border bg-surface p-5">
              <summary className="cursor-pointer list-none flex items-center justify-between text-sm font-semibold">
                <span>
                  Attendee Recommendations &amp; Referrals ({ws.referrals.length})
                </span>
                <span className="text-xs font-normal text-muted">
                  Show / add
                </span>
              </summary>

              <div className="space-y-4 mt-4">
                <p className="text-[11px] text-muted">
                  Track suggested CMOs to research and invite to future
                  breakfasts.
                </p>

                <form onSubmit={submitReferral} className="space-y-2.5 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={refName}
                      onChange={(e) => setRefName(e.target.value)}
                      placeholder="Recommended name *"
                      className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={refCompany}
                      onChange={(e) => setRefCompany(e.target.value)}
                      placeholder="Company"
                      className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={refRole}
                      onChange={(e) => setRefRole(e.target.value)}
                      placeholder="Role / Title"
                      className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                    />
                    <input
                      type="email"
                      value={refEmail}
                      onChange={(e) => setRefEmail(e.target.value)}
                      placeholder="Email (optional)"
                      className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                    />
                  </div>
                  <select
                    value={refByPersonId}
                    onChange={(e) => setRefByPersonId(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                  >
                    <option value="">Recommended by (optional)</option>
                    {ws.invitations.map((inv) => (
                      <option key={inv.id} value={inv.folkPersonLinkId}>
                        {inv.person?.fullName ?? inv.folkPersonLinkId}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={refNotes}
                    onChange={(e) => setRefNotes(e.target.value)}
                    placeholder="Context note"
                    className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground"
                  >
                    Capture Referral
                  </button>
                </form>

                <ul className="space-y-2 text-xs">
                  {ws.referrals.map((r) => (
                    <li
                      key={r.id}
                      className="rounded-lg border border-border bg-surface-elevated p-2.5 flex items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-medium text-foreground">
                          {r.referredName}
                          {r.referredCompany ? ` · ${r.referredCompany}` : ""}
                        </p>
                        <p className="text-muted">
                          {[r.referredRole, r.referredEmail, r.notes]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <select
                        value={r.status}
                        onChange={async (e) => {
                          setBanner(null);
                          try {
                            const res = await fetch(
                              `/api/breakfasts/${ws.event.id}/referrals`,
                              {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  referralId: r.id,
                                  status: e.target.value,
                                }),
                              },
                            );
                            const data = await res.json();
                            if (!res.ok) {
                              setBanner({
                                kind: "error",
                                text:
                                  data.error ??
                                  "Failed to update referral status",
                              });
                              return;
                            }
                            await refreshWorkspace();
                          } catch {
                            setBanner({
                              kind: "error",
                              text: "Network error updating referral status",
                            });
                          }
                        }}
                        className="rounded border border-border bg-background px-2 py-1 text-[11px]"
                      >
                        <option value="new">new</option>
                        <option value="researching">researching</option>
                        <option value="added_to_folk">added to Folk</option>
                        <option value="invited">invited</option>
                        <option value="dismissed">dismissed</option>
                      </select>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          </div>
        </div>
      )}

      {/* Modal: Search & Add from Folk CRM */}
      {showFolkModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-border bg-surface p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                Add Invitee from Folk CRM
              </h2>
              <button
                type="button"
                onClick={() => setShowFolkModal(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                searchFolk(folkQuery);
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-muted absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={folkQuery}
                  onChange={(e) => setFolkQuery(e.target.value)}
                  placeholder="Search Folk by name, email, role, or company..."
                  className="w-full rounded-lg border border-border bg-surface-elevated pl-9 pr-3 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={searchingFolk}
                className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground"
              >
                {searchingFolk ? "Searching..." : "Search"}
              </button>
            </form>

            {!folkConfigured ? (
              <p className="text-xs text-warning">
                FOLK_API_KEY is not configured.
              </p>
            ) : (
              <div className="overflow-y-auto space-y-2 flex-1 pr-1">
                {folkPeople.length === 0 ? (
                  <p className="text-xs text-muted py-4 text-center">
                    {searchingFolk
                      ? "Loading Folk contacts..."
                      : "No matching Folk contacts found."}
                  </p>
                ) : (
                  folkPeople.map((p) => {
                    const alreadyLinked = ws.invitations.some(
                      (i) => i.person?.folkPersonId === p.folkPersonId,
                    );
                    return (
                      <div
                        key={p.folkPersonId}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-elevated p-3 text-xs"
                      >
                        <div>
                          <p className="font-medium text-foreground">
                            {p.fullName}
                          </p>
                          <p className="text-muted">
                            {[p.jobTitle, p.companyName, p.email]
                              .filter(Boolean)
                              .join(" · ") || p.folkPersonId}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busy || alreadyLinked}
                          onClick={() => addFromFolk(p)}
                          className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                        >
                          {alreadyLinked ? "On list" : "Add"}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Manual Carry-Forward */}
      {showCarryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-border bg-surface p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold">
                  Manual Carry-Forward ({ws.event.locale})
                </h2>
                <p className="text-xs text-muted">
                  Earlier invitees from {ws.event.locale} breakfasts.
                  Event-specific notes are never copied.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCarryModal(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto space-y-2 flex-1 pr-1">
              {ws.manualCarryForwardOptions.length === 0 ? (
                <p className="text-xs text-muted py-4 text-center">
                  No eligible prior {ws.event.locale} contacts available to
                  carry forward.
                </p>
              ) : (
                ws.manualCarryForwardOptions.map((opt) => {
                  const alreadyAdded = existingPersonLinkIds.has(
                    opt.folkPersonLinkId,
                  );
                  return (
                    <div
                      key={opt.folkPersonLinkId}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-elevated p-3 text-xs"
                    >
                      <div>
                        <p className="font-medium text-foreground">
                          {opt.fullName}
                        </p>
                        <p className="text-muted">
                          {[opt.jobTitle, opt.companyName].filter(Boolean).join(" · ")}{" "}
                          — from {opt.sourceEventTitle} (
                          {opt.sourceResponseStatus} /{" "}
                          {opt.sourceAttendanceOutcome})
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy || alreadyAdded}
                        onClick={() => addManualCarryForward(opt)}
                        className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                      >
                        {alreadyAdded ? "Added" : "Add Provisional"}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Edit Breakfast Details */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                Edit Breakfast Details
              </h2>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await patchEvent(
                  {
                    title: editTitle,
                    locale: editLocale,
                    eventDate: new Date(editEventDate).toISOString(),
                    venueName: editVenueName.trim() || null,
                    totalCapacity: Number(editTotalCapacity),
                  },
                  "Updated breakfast details.",
                );
                setVenueName(editVenueName);
                setShowEditModal(false);
              }}
              className="space-y-4 text-xs"
            >
              <div>
                <label className="text-muted block mb-1">Event Title</label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted block mb-1">Locale</label>
                  <input
                    type="text"
                    required
                    value={editLocale}
                    onChange={(e) => setEditLocale(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                  />
                </div>
                <div>
                  <label className="text-muted block mb-1">
                    Total Room Capacity (incl. hosts)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    required
                    value={editTotalCapacity}
                    onChange={(e) =>
                      setEditTotalCapacity(Number(e.target.value))
                    }
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-muted block mb-1">
                    Date &amp; Start Time
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={editEventDate}
                    onChange={(e) => setEditEventDate(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                  />
                </div>
                <div>
                  <label className="text-muted block mb-1">Venue Name</label>
                  <input
                    type="text"
                    value={editVenueName}
                    onChange={(e) => setEditVenueName(e.target.value)}
                    placeholder="e.g. The Ned"
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="rounded-lg border border-border px-4 py-2 text-xs text-muted hover:text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                >
                  {busy ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
