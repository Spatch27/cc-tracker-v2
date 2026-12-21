"use client";
import { MoreTools } from "@/components/founder-controls";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Ban,
  Building2,
  CalendarDays,
  Check,
  Clock3,
  Edit3,
  ExternalLink,
  Layers,
  MailPlus,
  MessageSquarePlus,
  PauseCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { CompanyContextPanel } from "@/components/relationships/company-context-panel";
import {
  RelationshipWarningsBanner,
  WarningCountPills,
} from "@/components/relationships/warnings-banner";
import type { FounderOption } from "@/lib/founders";
import type { CompanyRelationshipContext } from "@/lib/relationships/company-profile";
import type { RelationshipWarning } from "@/lib/relationships/warnings";
import { normalizeExternalUrl, normalizeLinkedinUrl } from "@/lib/urls";
import {
  formatAttendanceLabel,
  formatResponseStatusLabel,
} from "@/lib/contacts/format";
import {
  computeSuggestedNextMoves,
  formatGoldRoleLabel,
  formatGoldSignalTypeLabel,
  GOLD_DIMENSION_META,
  GOLD_ROLE_LABELS,
  GOLD_SIGNAL_TYPE_LABELS,
  isAccountOnHold,
  MAX_GOLD_ACCOUNTS_PER_FOUNDER,
  type AccountFitSummary,
  type GoldDimension,
  type SuggestedNextMove,
} from "@/lib/gold-lists/rules";

export interface SerializedGoldWorkspace {
  account: {
    id: string;
    ownerUserId: string;
    status: "active" | "archived";
    marketingTeamSize: number | null;
    legacySetupNotes: string | null;
    fitNotes: string | null;
    holdUntil: string | null;
    holdReason: string | null;
    legacyScoreMetadataJson: Record<string, unknown> | null;
    lastInteractionsSyncAt: string | null;
    lastInteractionsSyncNote: string | null;
    fit: AccountFitSummary;
  };
  company: {
    id: string;
    folkCompanyId: string;
    name: string;
    domain: string | null;
  } | null;
  founders: FounderOption[];
  ownerCounts: Record<string, number>;
  contacts: Array<{
    id: string;
    folkPersonLinkId: string | null;
    roleCategory:
      | "cmo"
      | "vp_marketing"
      | "marketing_director"
      | "marketing_ops"
      | "other";
    isPrimaryDecisionMaker: boolean;
    coverageStatus: "mapped" | "gap" | "former";
    notes: string | null;
    person: {
      id: string;
      folkPersonId: string;
      fullName: string;
      email: string | null;
      jobTitle: string | null;
      linkedinUrl: string | null;
      contactSuppressed?: boolean;
      suppressionReason?: string | null;
    } | null;
  }>;
  intelligence: Array<{
    id: string;
    dimension: "team" | "process" | "data" | "tech";
    summary: string;
    factType: "verified" | "interpretation" | "unknown";
    evidenceDate: string | null;
    observedAt: string;
    sourceUrl: string | null;
    sourceNote: string | null;
    supersededAt?: string | null;
    supersededReason?: string | null;
    supersededBySignalId?: string | null;
  }>;
  signals: Array<{
    id: string;
    signalType:
      | "leadership_change"
      | "funding"
      | "consolidation"
      | "integration"
      | "acquisition"
      | "other";
    title: string;
    details: string | null;
    factType: "verified" | "interpretation" | "unknown";
    signalDate: string | null;
    observedAt: string;
    sourceUrl: string | null;
    sourceNote: string | null;
    supersededAt?: string | null;
    supersededReason?: string | null;
    supersededBySignalId?: string | null;
  }>;
  activities: Array<{
    id: string;
    folkPersonLinkId: string | null;
    channel: string;
    direction: string;
    ownerUserId: string | null;
    ownerName: string | null;
    personName: string | null;
    conversationKey: string | null;
    subject: string | null;
    bodyPreview: string | null;
    sourceSystem: string;
    folkInteractionId: string | null;
    executionStatus: string;
    visibilityRestricted: boolean;
    occurredAt: string;
  }>;
  actions: Array<{
    id: string;
    folkPersonLinkId: string | null;
    personName: string | null;
    ownerUserId: string;
    ownerName: string;
    title: string;
    notes: string | null;
    dueDate: string;
    status: "open" | "needs_review" | "completed" | "cancelled";
    flaggedByReplyActivityId: string | null;
    snoozeHistoryJson: Array<{
      previousDueDate: string;
      newDueDate: string;
      snoozedAt: string;
      reason?: string;
    }>;
  }>;
  relatedBreakfasts: Array<{
    invitationId: string;
    eventId: string;
    folkPersonLinkId?: string;
    eventTitle: string;
    locale: string;
    eventDate: string | null;
    personName: string;
    responseStatus: string;
    attendanceOutcome: string;
  }>;
  upcomingBreakfasts?: Array<{
    id: string;
    title: string;
    locale: string;
    eventDate: string;
    status: string;
  }>;
}

interface FolkPersonOption {
  folkPersonId: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  linkedinUrl: string | null;
}

type GoldContactRow = SerializedGoldWorkspace["contacts"][number];

const FACT_BADGE_STYLES: Record<string, string> = {
  verified: "border-success/30 bg-success/10 text-success",
  interpretation: "border-warning/30 bg-warning/10 text-warning",
  unknown: "border-border bg-surface text-muted",
};

const FACT_LABELS: Record<string, string> = {
  verified: "Verified",
  interpretation: "Interpretation",
  unknown: "Unknown",
};

const CHANNEL_LABELS: Record<string, string> = {
  linkedin: "LinkedIn",
  postcard: "Postcard",
  email: "Email",
  call: "Call",
  meeting: "Meeting",
  other: "Note",
};

const DIRECTION_LABELS: Record<string, string> = {
  outbound: "Outbound",
  inbound: "Inbound reply",
  note: "Note",
};

  // External links are normalized via shared utility in `@/lib/urls`.

function getMoveBadgeClass(priority: SuggestedNextMove["priority"]): string {
  switch (priority) {
    case "high":
      return "border-warning/40 bg-warning/15 text-warning";
    case "medium":
      return "border-accent/40 bg-accent/15 text-accent";
    default:
      return "border-border bg-surface text-muted";
  }
}

export function GoldAccountWorkspaceClient({
  initialWorkspace,
  currentFounderUserId,
  nowIso,
  companyRelationship = null,
  accountWarnings = [],
  warningsByPersonId = {},
}: {
  initialWorkspace: SerializedGoldWorkspace;
  currentFounderUserId: string | null;
  nowIso?: string;
  companyRelationship?: CompanyRelationshipContext | null;
  accountWarnings?: RelationshipWarning[];
  warningsByPersonId?: Record<string, RelationshipWarning[]>;
}) {
  const router = useRouter();
  const [fallbackNowIso] = useState(() => new Date().toISOString());
  const referenceNow = new Date(nowIso ?? fallbackNowIso);

  const [ws, setWs] = useState<SerializedGoldWorkspace>(initialWorkspace);
  const [activeTab, setActiveTab] = useState<"picture" | "activity">(
    "picture",
  );
  const [timelineFilter, setTimelineFilter] = useState<
    "all" | "outreach" | "breakfasts" | "signals"
  >("all");
  const [banner, setBanner] = useState<{
    kind: "info" | "warning" | "error";
    text: string;
    linkHref?: string;
    linkLabel?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Collapsible fit editor
  const [editingFit, setEditingFit] = useState(false);
  const [teamSize, setTeamSize] = useState(
    ws.account.marketingTeamSize !== null
      ? String(ws.account.marketingTeamSize)
      : "",
  );
  const [legacyNotes, setLegacyNotes] = useState(
    ws.account.legacySetupNotes ?? "",
  );
  const [fitNotes, setFitNotes] = useState(ws.account.fitNotes ?? "");

  // Hold editor
  const [editingHold, setEditingHold] = useState(false);
  const [holdUntilInput, setHoldUntilInput] = useState(
    ws.account.holdUntil ? ws.account.holdUntil.slice(0, 10) : "",
  );
  const [holdReasonInput, setHoldReasonInput] = useState(
    ws.account.holdReason ?? "",
  );

  // Supersede signal state
  const [supersedingSignalId, setSupersedingSignalId] = useState<string | null>(
    null,
  );
  const [supersedeReasonInput, setSupersedeReasonInput] = useState("");

  // Inline contact editor
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [editContactRole, setEditContactRole] = useState<
    GoldContactRow["roleCategory"]
  >("cmo");
  const [editContactPrimary, setEditContactPrimary] = useState(false);
  const [editContactCoverage, setEditContactCoverage] =
    useState<GoldContactRow["coverageStatus"]>("mapped");
  const [editContactNotes, setEditContactNotes] = useState("");

  // Collapsible log activity & action forms
  const [showLogForm, setShowLogForm] = useState(false);
  const [showLogAdvanced, setShowLogAdvanced] = useState(false);
  const [actChannel, setActChannel] = useState<
    "linkedin" | "postcard" | "call" | "meeting" | "email" | "other"
  >("linkedin");
  const [actDirection, setActDirection] = useState<
    "outbound" | "inbound" | "note"
  >("outbound");
  const [actPersonId, setActPersonId] = useState("");
  const [actOwnerId, setActOwnerId] = useState(
    currentFounderUserId ?? ws.account.ownerUserId,
  );
  const [actConvKey, setActConvKey] = useState("");
  const [actSubject, setActSubject] = useState("");
  const [actBody, setActBody] = useState("");
  const [actOccurredAt, setActOccurredAt] = useState("");
  const [alsoLogToFolk, setAlsoLogToFolk] = useState(false);

  const [showActionForm, setShowActionForm] = useState(false);
  const [actionTitle, setActionTitle] = useState("");
  const [actionOwnerId, setActionOwnerId] = useState(
    currentFounderUserId ?? ws.account.ownerUserId,
  );
  const [actionPersonId, setActionPersonId] = useState("");
  const [actionDueDate, setActionDueDate] = useState("");
  const [snoozeTargetId, setSnoozeTargetId] = useState<string | null>(null);
  const [snoozeDate, setSnoozeDate] = useState("");
  const [snoozeReason, setSnoozeReason] = useState("");

  // Contacts & Gaps modals / inline
  const [showFolkModal, setShowFolkModal] = useState(false);
  const [folkQuery, setFolkQuery] = useState("");
  const [folkPeople, setFolkPeople] = useState<FolkPersonOption[]>([]);
  const [searchingFolk, setSearchingFolk] = useState(false);
  const [contactRole, setContactRole] = useState<
    GoldContactRow["roleCategory"]
  >("cmo");
  const [isPrimaryDm, setIsPrimaryDm] = useState(true);

  const [showGapForm, setShowGapForm] = useState(false);
  const [gapRole, setGapRole] =
    useState<GoldContactRow["roleCategory"]>("marketing_ops");
  const [gapNotes, setGapNotes] = useState("");

  // Per-quadrant Intelligence composer
  const [addingIntelDim, setAddingIntelDim] = useState<GoldDimension | null>(
    null,
  );
  const [intelSummary, setIntelSummary] = useState("");
  const [intelFactType, setIntelFactType] = useState<
    "verified" | "interpretation" | "unknown"
  >("verified");
  const [intelEvidenceDate, setIntelEvidenceDate] = useState("");
  const [intelSourceUrl, setIntelSourceUrl] = useState("");

  // Collapsible Signals composer
  const [showSignalForm, setShowSignalForm] = useState(false);
  const [sigType, setSigType] = useState<
    SerializedGoldWorkspace["signals"][number]["signalType"]
  >("leadership_change");
  const [sigTitle, setSigTitle] = useState("");
  const [sigDetails, setSigDetails] = useState("");
  const [sigFactType, setSigFactType] = useState<
    "verified" | "interpretation" | "unknown"
  >("verified");
  const [sigDate, setSigDate] = useState("");
  const [sigSourceUrl, setSigSourceUrl] = useState("");

  // Draft Message modal
  const [draftModalContact, setDraftModalContact] =
    useState<GoldContactRow | null>(null);
  const [draftChannel, setDraftChannel] = useState<"email" | "linkedin">(
    "email",
  );
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");

  // Invite to Breakfast modal
  const [breakfastModalContact, setBreakfastModalContact] =
    useState<GoldContactRow | null>(null);
  const [selectedBreakfastId, setSelectedBreakfastId] = useState("");

  // Split contacts cleanly into Active, Gaps, and Former
  const activeContacts = ws.contacts.filter(
    (c) => c.coverageStatus === "mapped",
  );
  const gapContacts = ws.contacts.filter((c) => c.coverageStatus === "gap");
  const formerContacts = ws.contacts.filter(
    (c) => c.coverageStatus === "former",
  );

  const upcomingBreakfasts = ws.upcomingBreakfasts ?? [];
  const upcomingIds = new Set(upcomingBreakfasts.map((b) => b.id));
  const hasUpcomingBreakfastInvite = ws.relatedBreakfasts.some((rb) =>
    upcomingIds.has(rb.eventId),
  );
  const coveredDimensions = Array.from(
    new Set(ws.intelligence.map((i) => i.dimension)),
  );
  const activeSignals = ws.signals.filter((s) => !s.supersededAt);
  const supersededSignals = ws.signals.filter((s) => Boolean(s.supersededAt));
  const accountOnHold = isAccountOnHold(
    ws.account.holdUntil ? new Date(ws.account.holdUntil) : null,
    referenceNow,
  );

  const suggestedMoves = computeSuggestedNextMoves(
    {
      contacts: ws.contacts.map((c) => ({
        id: c.id,
        folkPersonLinkId: c.folkPersonLinkId,
        roleCategory: c.roleCategory,
        isPrimaryDecisionMaker: c.isPrimaryDecisionMaker,
        coverageStatus: c.coverageStatus,
        fullName: c.person?.fullName ?? null,
        email: c.person?.email ?? null,
        contactSuppressed: c.person?.contactSuppressed,
      })),
      signals: activeSignals.map((s) => ({
        signalType: s.signalType,
        title: s.title,
        signalDate: s.signalDate ? new Date(s.signalDate) : null,
        observedAt: new Date(s.observedAt),
      })),
      activities: ws.activities.map((a) => ({
        direction: a.direction,
        occurredAt: new Date(a.occurredAt),
        channel: a.channel,
        sourceSystem: a.sourceSystem,
      })),
      actions: ws.actions.map((a) => ({
        id: a.id,
        title: a.title,
        status: a.status,
        dueDate: new Date(a.dueDate),
      })),
      coveredDimensions,
      marketingTeamSize: ws.account.marketingTeamSize,
      hasUpcomingBreakfastInvite,
      hasAvailableUpcomingBreakfasts: upcomingBreakfasts.length > 0,
      holdUntil: ws.account.holdUntil ? new Date(ws.account.holdUntil) : null,
      holdReason: ws.account.holdReason,
    },
    referenceNow,
  );

  const startOfTodayUtc = new Date(referenceNow);
  startOfTodayUtc.setUTCHours(0, 0, 0, 0);

  const openActions = ws.actions.filter(
    (a) => a.status === "open" || a.status === "needs_review",
  );
  const closedActions = ws.actions.filter(
    (a) => a.status === "completed" || a.status === "cancelled",
  );

  // Build unified chronological timeline
  type UnifiedTimelineEntry =
    | {
        kind: "outreach";
        id: string;
        sortMs: number;
        activity: SerializedGoldWorkspace["activities"][number];
      }
    | {
        kind: "breakfast";
        id: string;
        sortMs: number;
        breakfast: SerializedGoldWorkspace["relatedBreakfasts"][number];
      }
    | {
        kind: "signal";
        id: string;
        sortMs: number;
        signal: SerializedGoldWorkspace["signals"][number];
      };

  const unifiedTimeline: UnifiedTimelineEntry[] = [
    ...ws.activities.map((activity) => ({
      kind: "outreach" as const,
      id: `act_${activity.id}`,
      sortMs: new Date(activity.occurredAt).getTime(),
      activity,
    })),
    ...ws.relatedBreakfasts.map((breakfast) => ({
      kind: "breakfast" as const,
      id: `brk_${breakfast.invitationId}`,
      sortMs: breakfast.eventDate
        ? new Date(breakfast.eventDate).getTime()
        : 0,
      breakfast,
    })),
    ...activeSignals.map((signal) => ({
      kind: "signal" as const,
      id: `sig_${signal.id}`,
      sortMs: new Date(signal.signalDate ?? signal.observedAt).getTime(),
      signal,
    })),
  ]
    .filter((entry) => {
      if (timelineFilter === "all") return true;
      return entry.kind === timelineFilter;
    })
    .sort((a, b) => b.sortMs - a.sortMs);

  async function refreshWorkspace() {
    const res = await fetch(`/api/gold-lists/${ws.account.id}`);
    if (res.ok) {
      setWs(await res.json());
    }
    router.refresh();
  }

  async function patchAccount(payload: Record<string, unknown>, msg?: string) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/gold-lists/${ws.account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: data.error ?? "Update failed" });
        return false;
      }
      setWs(data);
      if (msg) setBanner({ kind: "info", text: msg });
      router.refresh();
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function syncFolkInteractions() {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/gold-lists/${ws.account.id}/sync-folk`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: "error", text: data.error ?? "Folk sync failed" });
        return;
      }
      setBanner({
        kind: data.errors?.length ? "warning" : "info",
        text: data.syncNote,
        ...(Number(data.conflictsCreated ?? 0) > 0
          ? {
              linkHref: "/reviews",
              linkLabel: "Open Review Queue →",
            }
          : {}),
      });
      await refreshWorkspace();
    } finally {
      setBusy(false);
    }
  }

  async function updateGoldContact(
    contactId: string,
    payload: {
      roleCategory?: GoldContactRow["roleCategory"];
      isPrimaryDecisionMaker?: boolean;
      coverageStatus?: GoldContactRow["coverageStatus"];
      notes?: string | null;
    },
    successMsg: string,
  ) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/gold-lists/${ws.account.id}/contacts`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to update contact",
        });
        return;
      }
      setEditingContactId(null);
      setBanner({ kind: "info", text: successMsg });
      await refreshWorkspace();
    } finally {
      setBusy(false);
    }
  }

  async function logActivity(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/gold-lists/${ws.account.id}/activities`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folkPersonLinkId: actPersonId || null,
          channel: actChannel,
          direction: actDirection,
          ownerUserId: actOwnerId || null,
          conversationKey: actConvKey.trim() || null,
          subject: actSubject.trim() || null,
          bodyPreview: actBody.trim() || null,
          occurredAt: actOccurredAt
            ? new Date(actOccurredAt).toISOString()
            : null,
          alsoLogToFolk,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to log activity",
        });
        return;
      }
      if (data.folkSyncWarning) {
        setBanner({ kind: "warning", text: data.folkSyncWarning });
      } else if (data.flaggedActionIds?.length > 0) {
        setBanner({
          kind: "warning",
          text: `Inbound reply logged and flagged ${data.flaggedActionIds.length} open follow-up action(s) for review.`,
        });
      } else {
        setBanner({
          kind: "info",
          text: "Activity logged (logging records history only — it does not send any message).",
        });
      }
      setActSubject("");
      setActBody("");
      setActConvKey("");
      setShowLogForm(false);
      await refreshWorkspace();
    } finally {
      setBusy(false);
    }
  }

  async function createAction(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goldAccountId: ws.account.id,
          folkPersonLinkId: actionPersonId || null,
          ownerUserId: actionOwnerId,
          title: actionTitle,
          dueDate: new Date(actionDueDate).toISOString(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to create follow-up action",
        });
        return;
      }
      setActionTitle("");
      setShowActionForm(false);
      await refreshWorkspace();
    } catch {
      setBanner({
        kind: "error",
        text: "Network error creating follow-up action",
      });
    } finally {
      setBusy(false);
    }
  }

  async function updateAction(id: string, payload: Record<string, unknown>) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/actions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to update follow-up action",
        });
        return;
      }
      setSnoozeTargetId(null);
      setSnoozeReason("");
      await refreshWorkspace();
    } catch {
      setBanner({
        kind: "error",
        text: "Network error updating follow-up action",
      });
    } finally {
      setBusy(false);
    }
  }

  async function searchFolkPeople(q: string) {
    setSearchingFolk(true);
    try {
      const res = await fetch(`/api/folk/people?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to search Folk contacts",
        });
        return;
      }
      setFolkPeople(data.people ?? []);
    } catch {
      setBanner({
        kind: "error",
        text: "Network error searching Folk contacts",
      });
    } finally {
      setSearchingFolk(false);
    }
  }

  async function linkFolkContact(p: FolkPersonOption) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/gold-lists/${ws.account.id}/contacts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "folk",
          folkPersonId: p.folkPersonId,
          fullName: p.fullName,
          email: p.email,
          jobTitle: p.jobTitle,
          linkedinUrl: p.linkedinUrl,
          roleCategory: contactRole,
          isPrimaryDecisionMaker: isPrimaryDm,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? `Failed to map ${p.fullName}`,
        });
        return;
      }
      setBanner({
        kind: "info",
        text: `Mapped ${p.fullName} (${formatGoldRoleLabel(contactRole)}).`,
      });
      setShowFolkModal(false);
      await refreshWorkspace();
    } catch {
      setBanner({
        kind: "error",
        text: "Network error mapping Folk contact",
      });
    } finally {
      setBusy(false);
    }
  }

  function openDraftMessageForContact(c: GoldContactRow, isMoveIntro = false) {
    if (!c.person) return;
    const firstName = c.person.fullName.split(/\s+/)[0] || "there";
    const companyName = ws.company?.name ?? "your team";
    setDraftModalContact(c);
    setDraftChannel(c.person.email ? "email" : "linkedin");
    setDraftSubject(
      isMoveIntro
        ? `Congrats on the new role at ${companyName}`
        : `Quick hello from Committed Citizens`,
    );
    setDraftBody(
      isMoveIntro
        ? `Hi ${firstName},\n\nCongratulations on stepping into the role at ${companyName}. We work with B2C/retail marketing leaders on connecting brand strategy with team, process, data, and tech — would love to compare notes over coffee or a CMO Breakfast soon.`
        : `Hi ${firstName},\n\nHope things are going well at ${companyName}. Would love to share notes on what we're hearing from other marketing leaders at the moment.`,
    );
  }

  async function submitDraftMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!draftModalContact?.person) return;
    const recipientAddress =
      draftChannel === "email"
        ? draftModalContact.person.email ?? ""
        : draftModalContact.person.linkedinUrl ??
          draftModalContact.person.email ??
          draftModalContact.person.fullName;

    if (draftChannel === "email" && !draftModalContact.person.email) {
      setBanner({
        kind: "error",
        text: `${draftModalContact.person.fullName} has no email recorded — switch channel to LinkedIn or add their email in Folk first.`,
      });
      return;
    }

    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goldAccountId: ws.account.id,
          folkPersonLinkId: draftModalContact.person.id,
          senderUserId: currentFounderUserId ?? ws.account.ownerUserId,
          recipientName: draftModalContact.person.fullName,
          recipientAddress,
          channel: draftChannel,
          subject: draftChannel === "email" ? draftSubject.trim() || null : null,
          body: draftBody.trim(),
          initialStatus: "awaiting_approval",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to create message draft",
        });
        return;
      }
      setDraftModalContact(null);
      setBanner({
        kind: "info",
        text: `Draft queued in Message Approvals for ${draftModalContact.person.fullName}.`,
        linkHref: "/approvals",
        linkLabel: "Open Message Approvals →",
      });
    } finally {
      setBusy(false);
    }
  }

  function openInviteBreakfastForContact(c: GoldContactRow) {
    if (!c.folkPersonLinkId) return;
    const alreadyEventIds = new Set(
      ws.relatedBreakfasts
        .filter((rb) => rb.folkPersonLinkId === c.folkPersonLinkId)
        .map((rb) => rb.eventId),
    );
    const available = upcomingBreakfasts.filter(
      (b) => !alreadyEventIds.has(b.id),
    );
    setBreakfastModalContact(c);
    setSelectedBreakfastId(available[0]?.id ?? upcomingBreakfasts[0]?.id ?? "");
  }

  async function submitInviteToBreakfast(e: React.FormEvent) {
    e.preventDefault();
    if (!breakfastModalContact?.folkPersonLinkId || !selectedBreakfastId) {
      return;
    }
    const targetEvent = upcomingBreakfasts.find(
      (b) => b.id === selectedBreakfastId,
    );
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/breakfasts/${selectedBreakfastId}/invitees`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "existing_link",
            folkPersonLinkId: breakfastModalContact.folkPersonLinkId,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to add contact to breakfast",
        });
        return;
      }
      const contactName =
        breakfastModalContact.person?.fullName ?? "Contact";
      setBreakfastModalContact(null);
      setBanner({
        kind: "info",
        text: `Added ${contactName} to ${targetEvent?.title ?? "breakfast"} as Not invited yet.`,
        linkHref: `/breakfasts/${selectedBreakfastId}`,
        linkLabel: "Open Breakfast →",
      });
      await refreshWorkspace();
    } finally {
      setBusy(false);
    }
  }

  function handleRunSuggestedMove(move: SuggestedNextMove) {
    if (move.actionKind === "review_reply" || move.actionKind === "overdue_action") {
      setActiveTab("activity");
      return;
    }
    if (move.actionKind === "map_contact") {
      setShowFolkModal(true);
      void searchFolkPeople(ws.company?.name ?? "");
      return;
    }
    if (move.actionKind === "draft_message") {
      const target =
        activeContacts.find(
          (c) => c.folkPersonLinkId === move.targetPersonLinkId,
        ) ?? activeContacts[0];
      if (target) {
        openDraftMessageForContact(target, move.id === "new_leader");
      }
      return;
    }
    if (move.actionKind === "invite_breakfast") {
      const target =
        activeContacts.find(
          (c) => c.folkPersonLinkId === move.targetPersonLinkId,
        ) ?? activeContacts[0];
      if (target) {
        openInviteBreakfastForContact(target);
      }
      return;
    }
    if (move.actionKind === "log_activity") {
      setActiveTab("activity");
      setShowLogForm(true);
      if (move.targetPersonLinkId) {
        setActPersonId(move.targetPersonLinkId);
      }
      return;
    }
    if (move.actionKind === "add_intel") {
      setActiveTab("picture");
      if (move.missingDimensions && move.missingDimensions.length > 0) {
        setAddingIntelDim(move.missingDimensions[0]);
      } else {
        setEditingFit(true);
      }
    }
  }

  const slotRoles: Array<GoldContactRow["roleCategory"]> = [
    "cmo",
    "vp_marketing",
    "marketing_director",
    "marketing_ops",
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1">
          <Link
            href="/gold-lists"
            className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Gold Lists
          </Link>
          <div className="flex items-center gap-2.5 flex-wrap">
            <Building2 className="h-5 w-5 text-accent" />
            <h1 className="text-2xl font-semibold tracking-tight">
              {ws.company?.name ?? "Gold Account"}
            </h1>
            {ws.company?.domain && (() => {
              const domainUrl = normalizeExternalUrl(ws.company.domain);
              return domainUrl.href ? (
                <a
                  href={domainUrl.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                >
                  {ws.company.domain}
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <span className="text-xs text-warning">
                  {ws.company.domain} (invalid domain)
                </span>
              );
            })()}
            {ws.account.status === "archived" && (
              <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] text-muted">
                Archived
              </span>
            )}
          </div>
          <p className="text-xs text-muted">
            {ws.account.lastInteractionsSyncAt
              ? `Folk synced ${new Date(
                  ws.account.lastInteractionsSyncAt,
                ).toLocaleString("en-GB")}`
              : "Folk interactions not synced yet"}
            {ws.account.lastInteractionsSyncNote
              ? ` · ${ws.account.lastInteractionsSyncNote}`
              : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Account owner"
            disabled={busy}
            value={ws.account.ownerUserId}
            onChange={(e) =>
              patchAccount(
                { ownerUserId: e.target.value },
                "Updated Gold-list account owner.",
              )
            }
            className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
          >
            {ws.founders.map((f) => (
              <option key={f.id} value={f.id}>
                Owner: {f.name} ({ws.ownerCounts[f.id] ?? 0}/
                {MAX_GOLD_ACCOUNTS_PER_FOUNDER})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={busy}
            title="Pull latest company details (domain, name), mapped contact updates, and emails/calls/meetings from Folk"
            onClick={syncFolkInteractions}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 font-medium hover:border-accent/60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-accent ${busy ? "animate-spin" : ""}`}
            />
            Refresh from Folk
          </button>

          <MoreTools>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                patchAccount({
                  status:
                    ws.account.status === "active" ? "archived" : "active",
                })
              }
              className="rounded-lg border border-border px-3 py-1.5 text-muted hover:text-foreground"
            >
              {ws.account.status === "active" ? "Archive" : "Restore"}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const name = ws.company?.name ?? "this Gold account";
                if (
                  !window.confirm(
                    `Permanently delete ${name} from Gold Lists? Your Folk CRM company and contacts will not be affected.`,
                  )
                ) {
                  return;
                }
                setBusy(true);
                try {
                  const res = await fetch(`/api/gold-lists/${ws.account.id}`, {
                    method: "DELETE",
                  });
                  if (!res.ok) {
                    const data = await res.json();
                    setBanner({
                      kind: "error",
                      text: data.error ?? "Failed to delete Gold account",
                    });
                    return;
                  }
                  router.push("/gold-lists");
                  router.refresh();
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-danger/40 bg-danger/10 px-3 py-1.5 text-danger hover:bg-danger/20"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </MoreTools>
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
          <div className="flex flex-wrap items-center gap-2">
            <span>{banner.text}</span>
            {banner.linkHref && banner.linkLabel && (
              <Link
                href={banner.linkHref}
                className="font-semibold underline hover:opacity-80"
              >
                {banner.linkLabel}
              </Link>
            )}
          </div>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Compact Account Brief & Collapsible Fit Strip */}
      <section className="rounded-xl border border-border bg-surface px-4 py-3 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] border ${
                ws.account.fit.meetsTeamSizeCriteria
                  ? "border-success/30 bg-success/10 text-success"
                  : "border-border bg-surface-elevated text-muted"
              }`}
            >
              {ws.account.fit.summaryLabel}
            </span>
            <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] text-muted">
              Team, process, data and technology · {coveredDimensions.length} of 4 covered
            </span>
            <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] text-muted">
              {activeContacts.length} active
              {gapContacts.length > 0 ? ` · ${gapContacts.length} gap` : ""}
              {formerContacts.length > 0
                ? ` · ${formerContacts.length} former`
                : ""}
            </span>
            {ws.account.legacySetupNotes && (
              <span className="text-muted truncate max-w-md">
                Setup:{" "}
                <span className="text-foreground">
                  {ws.account.legacySetupNotes}
                </span>
              </span>
            )}
            {ws.account.fitNotes && (
              <span className="text-muted truncate max-w-md">
                Fit note:{" "}
                <span className="text-foreground">{ws.account.fitNotes}</span>
              </span>
            )}
            {accountOnHold && ws.account.holdUntil && (
              <span className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-2.5 py-0.5 text-[11px] font-medium text-warning">
                <PauseCircle className="h-3 w-3" />
                On hold until{" "}
                {new Date(ws.account.holdUntil).toLocaleDateString("en-GB", {
                  timeZone: "UTC",
                })}
                {ws.account.holdReason ? ` · ${ws.account.holdReason}` : ""}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {accountOnHold && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const ok = await patchAccount(
                    { holdUntil: null, holdReason: null },
                    "Cleared account hold.",
                  );
                  if (ok) {
                    setHoldUntilInput("");
                    setHoldReasonInput("");
                    setEditingHold(false);
                  }
                }}
                className="rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-1 text-[11px] font-medium text-warning hover:bg-warning/20"
              >
                Clear Hold
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setHoldUntilInput(
                  ws.account.holdUntil ? ws.account.holdUntil.slice(0, 10) : "",
                );
                setHoldReasonInput(ws.account.holdReason ?? "");
                setEditingHold((prev) => !prev);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-accent/50"
            >
              <PauseCircle className="h-3 w-3 text-accent" />
              {editingHold ? "Close Hold" : accountOnHold ? "Edit Hold" : "Set Hold"}
            </button>
            <button
              type="button"
              onClick={() => setEditingFit((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-accent/50"
            >
              <Edit3 className="h-3 w-3 text-accent" />
              {editingFit ? "Close Fit Editor" : "Edit Fit"}
            </button>
          </div>
        </div>

        {editingHold && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!holdUntilInput.trim()) {
                setBanner({
                  kind: "error",
                  text: "Choose a hold-until date or click Clear Hold.",
                });
                return;
              }
              const ok = await patchAccount(
                {
                  holdUntil: new Date(holdUntilInput).toISOString(),
                  holdReason: holdReasonInput.trim() || null,
                },
                "Saved account hold.",
              );
              if (ok) setEditingHold(false);
            }}
            className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-border"
          >
            <input
              type="date"
              value={holdUntilInput}
              onChange={(e) => setHoldUntilInput(e.target.value)}
              className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
            />
            <input
              type="text"
              value={holdReasonInput}
              onChange={(e) => setHoldReasonInput(e.target.value)}
              placeholder="Hold reason (e.g. Revisit in Jan after budget freeze)"
              className="md:col-span-2 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-accent px-3 py-1.5 font-semibold text-accent-foreground"
            >
              Save Hold
            </button>
          </form>
        )}

        {editingFit && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await patchAccount(
                {
                  marketingTeamSize: teamSize.trim() ? Number(teamSize) : null,
                  legacySetupNotes: legacyNotes,
                  fitNotes,
                },
                "Saved account fit indicators.",
              );
              if (ok) setEditingFit(false);
            }}
            className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-border"
          >
            <input
              type="number"
              min={0}
              value={teamSize}
              onChange={(e) => setTeamSize(e.target.value)}
              placeholder="Marketing team size (target over 10)"
              className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
            />
            <input
              type="text"
              value={legacyNotes}
              onChange={(e) => setLegacyNotes(e.target.value)}
              placeholder="Legacy technology / setup notes"
              className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
            />
            <input
              type="text"
              value={fitNotes}
              onChange={(e) => setFitNotes(e.target.value)}
              placeholder="Additional fit notes"
              className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-accent px-3 py-1.5 font-semibold text-accent-foreground"
            >
              Save Fit
            </button>
          </form>
        )}

        {ws.account.legacyScoreMetadataJson &&
          Object.keys(ws.account.legacyScoreMetadataJson).length > 0 && (
            <details className="pt-1 text-[11px] text-muted">
              <summary className="cursor-pointer select-none hover:text-foreground">
                Legacy spreadsheet archive
              </summary>
              <div className="mt-2 flex flex-wrap gap-2">
                {Object.entries(ws.account.legacyScoreMetadataJson).map(
                  ([key, val]) => (
                    <span
                      key={key}
                      className="rounded border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-muted"
                    >
                      <strong className="text-foreground">{key}:</strong>{" "}
                      {typeof val === "string" || typeof val === "number"
                        ? String(val)
                        : JSON.stringify(val)}
                    </span>
                  ),
                )}
              </div>
            </details>
          )}
      </section>

      {/* Suggested Next Moves Strip */}
      {suggestedMoves.length > 0 && (
        <section className="rounded-xl border border-accent/30 bg-accent/5 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-accent flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              Suggested Next Moves
            </h2>
            <span className="text-[11px] text-muted">
              Based on leadership, signals, outreach recency &amp; coverage of team, process, data and technology
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {suggestedMoves.map((move) => (
              <div
                key={move.id}
                className="rounded-lg border border-border bg-surface p-3 flex flex-col justify-between gap-2.5 text-xs"
              >
                <div className="space-y-1">
                  <span
                    className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-medium ${getMoveBadgeClass(
                      move.priority,
                    )}`}
                  >
                    {move.badge}
                  </span>
                  <p className="font-semibold text-foreground leading-snug">
                    {move.title}
                  </p>
                  <p className="text-[11px] text-muted leading-snug">
                    {move.reason}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRunSuggestedMove(move)}
                  className="self-start rounded-lg bg-accent/15 border border-accent/40 px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-accent/25"
                >
                  {move.actionLabel} →
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Cross-Founder & Cross-List Warnings at Point of Action */}
      {accountWarnings.length > 0 && (
        <section className="space-y-2">
          <RelationshipWarningsBanner
            warnings={accountWarnings}
            compact={true}
            showHistoryLink={true}
          />
        </section>
      )}

      {/* 2 Focused Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("picture")}
          className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
            activeTab === "picture"
              ? "bg-surface-elevated text-foreground border border-border"
              : "text-muted hover:text-foreground"
          }`}
        >
          Account Picture ({activeContacts.length} contacts ·{" "}
          {coveredDimensions.length}/4 areas covered · {ws.signals.length} signals)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("activity")}
          className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
            activeTab === "activity"
              ? "bg-surface-elevated text-foreground border border-border"
              : "text-muted hover:text-foreground"
          }`}
        >
          Activity &amp; Actions ({ws.activities.length + ws.relatedBreakfasts.length}{" "}
          touches · {openActions.length} open actions)
        </button>
      </div>

      {/* TAB 1: ACCOUNT PICTURE */}
      {activeTab === "picture" && (
        <div className="space-y-6">
          {/* Row 1: Leadership & Buying Signals */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Marketing Function Leadership */}
            <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  Marketing Leadership ({activeContacts.length})
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setShowFolkModal(true);
                    void searchFolkPeople(ws.company?.name ?? "");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Map from Folk
                </button>
              </div>

              {/* 4-slot Role Coverage Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                {slotRoles.map((role) => {
                  const hasActive = activeContacts.some(
                    (c) => c.roleCategory === role,
                  );
                  const hasGap = gapContacts.some(
                    (c) => c.roleCategory === role,
                  );
                  return (
                    <div
                      key={role}
                      className={`rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-1 ${
                        hasActive
                          ? "border-success/35 bg-success/10 text-success"
                          : hasGap
                            ? "border-warning/35 bg-warning/10 text-warning"
                            : "border-border bg-surface-elevated text-muted"
                      }`}
                    >
                      <span className="truncate font-medium">
                        {formatGoldRoleLabel(role)}
                      </span>
                      <span>
                        {hasActive ? "✓" : hasGap ? "Gap" : "—"}
                      </span>
                    </div>
                  );
                })}
              </div>

              {activeContacts.length === 0 ? (
                <p className="text-xs text-muted">
                  No active decision-makers mapped yet. Map contacts from Folk so
                  Gmail/LinkedIn interactions and breakfast invites tie here.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {activeContacts.map((c) => {
                    const isEditingThis = editingContactId === c.id;
                    const linkedIn = normalizeLinkedinUrl(c.person?.linkedinUrl);
                    const isDnc = Boolean(c.person?.contactSuppressed);

                    return (
                      <li
                        key={c.id}
                        className="rounded-lg border border-border bg-surface-elevated p-3 text-xs space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {c.person ? (
                                <Link
                                  href={`/contacts/${c.person.id}`}
                                  className="font-semibold text-foreground hover:text-accent hover:underline"
                                >
                                  {c.person.fullName}
                                </Link>
                              ) : (
                                <span className="font-semibold text-foreground">
                                  Unknown
                                </span>
                              )}
                              <select
                                aria-label={`Role for ${c.person?.fullName ?? "contact"}`}
                                disabled={busy}
                                value={c.roleCategory}
                                onChange={(e) => {
                                  const nextRole = e.target
                                    .value as GoldContactRow["roleCategory"];
                                  if (isEditingThis) {
                                    setEditContactRole(nextRole);
                                  }
                                  void updateGoldContact(
                                    c.id,
                                    { roleCategory: nextRole },
                                    `Updated ${c.person?.fullName ?? "contact"} role to ${formatGoldRoleLabel(nextRole)}.`,
                                  );
                                }}
                                className="rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent cursor-pointer hover:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                              >
                                {Object.entries(GOLD_ROLE_LABELS).map(
                                  ([val, lbl]) => (
                                    <option
                                      key={val}
                                      value={val}
                                      className="bg-surface text-foreground"
                                    >
                                      {lbl}
                                    </option>
                                  ),
                                )}
                              </select>
                              {c.isPrimaryDecisionMaker && (
                                <span className="rounded-full border border-success/35 bg-success/10 px-2 py-0.5 text-[10px] font-medium text-success">
                                  Primary
                                </span>
                              )}
                              {isDnc && (
                                <span
                                  title={
                                    c.person?.suppressionReason ??
                                    "Marked Do Not Contact"
                                  }
                                  className="inline-flex items-center gap-1 rounded-full border border-danger/40 bg-danger/15 px-2 py-0.5 text-[10px] font-medium text-danger"
                                >
                                  <Ban className="h-2.5 w-2.5" />
                                  Do Not Contact
                                </span>
                              )}
                              {c.person &&
                                (warningsByPersonId[c.person.id]?.length ?? 0) >
                                  0 && (
                                  <WarningCountPills
                                    warnings={warningsByPersonId[c.person.id]!}
                                  />
                                )}
                            </div>
                            <p className="text-muted truncate">
                              {[c.person?.jobTitle, c.person?.email]
                                .filter(Boolean)
                                .join(" · ") || "No title or email"}
                            </p>
                            {c.person && (
                              <Link
                                href={`/contacts/${c.person.id}`}
                                className="inline-block text-[11px] text-accent hover:underline"
                              >
                                View relationship history →
                              </Link>
                            )}
                            {c.notes && !isEditingThis && (
                              <p className="text-foreground/90 pt-0.5">
                                {c.notes}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {linkedIn.href ? (
                              <a
                                href={linkedIn.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open LinkedIn"
                                className="rounded p-1 text-muted hover:text-accent"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            ) : linkedIn.isInvalid ? (
                              <span
                                title={`Invalid LinkedIn URL in CRM: ${linkedIn.raw ?? ""}`}
                                className="rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-[10px] text-warning"
                              >
                                Invalid URL
                              </span>
                            ) : null}
                            {!isDnc && c.person && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  title="Queue message draft"
                                  onClick={() => openDraftMessageForContact(c)}
                                  className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-foreground hover:border-accent/60"
                                >
                                  <MailPlus className="h-3 w-3 text-accent" />
                                  Draft
                                </button>
                                {upcomingBreakfasts.length > 0 && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    title="Invite to an upcoming breakfast"
                                    onClick={() =>
                                      openInviteBreakfastForContact(c)
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-foreground hover:border-accent/60"
                                  >
                                    <CalendarDays className="h-3 w-3 text-accent" />
                                    Breakfast
                                  </button>
                                )}
                              </>
                            )}
                            <button
                              type="button"
                              title="Edit role, status, or notes"
                              onClick={() => {
                                if (isEditingThis) {
                                  setEditingContactId(null);
                                  return;
                                }
                                setEditingContactId(c.id);
                                setEditContactRole(c.roleCategory);
                                setEditContactPrimary(c.isPrimaryDecisionMaker);
                                setEditContactCoverage(c.coverageStatus);
                                setEditContactNotes(c.notes ?? "");
                              }}
                              className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-foreground hover:border-accent/60"
                            >
                              <Edit3 className="h-3 w-3 text-muted" />
                              {isEditingThis ? "Close" : "Edit"}
                            </button>
                            <button
                              type="button"
                              title="Remove contact from Gold account"
                              onClick={async () => {
                                setBanner(null);
                                const res = await fetch(
                                  `/api/gold-lists/${ws.account.id}/contacts?contactId=${c.id}`,
                                  { method: "DELETE" },
                                );
                                if (!res.ok) {
                                  const data = await res.json().catch(() => ({}));
                                  setBanner({
                                    kind: "error",
                                    text:
                                      data.error ??
                                      "Failed to remove mapped contact",
                                  });
                                  return;
                                }
                                await refreshWorkspace();
                              }}
                              className="rounded p-1 text-muted hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {isEditingThis && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void updateGoldContact(
                                c.id,
                                {
                                  roleCategory: editContactRole,
                                  isPrimaryDecisionMaker: editContactPrimary,
                                  coverageStatus: editContactCoverage,
                                  notes: editContactNotes,
                                },
                                `Updated ${c.person?.fullName ?? "contact"}.`,
                              );
                            }}
                            className="space-y-2 border-t border-border pt-2.5"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <select
                                value={editContactRole}
                                onChange={(e) =>
                                  setEditContactRole(
                                    e.target.value as GoldContactRow["roleCategory"],
                                  )
                                }
                                className="rounded border border-border bg-surface px-2 py-1"
                              >
                                {Object.entries(GOLD_ROLE_LABELS).map(
                                  ([val, lbl]) => (
                                    <option key={val} value={val}>
                                      {lbl}
                                    </option>
                                  ),
                                )}
                              </select>
                              <select
                                value={editContactCoverage}
                                onChange={(e) =>
                                  setEditContactCoverage(
                                    e.target.value as GoldContactRow["coverageStatus"],
                                  )
                                }
                                className="rounded border border-border bg-surface px-2 py-1"
                              >
                                <option value="mapped">Active (Mapped)</option>
                                <option value="former">Former (Left role)</option>
                              </select>
                              <label className="inline-flex items-center gap-1.5 px-1">
                                <input
                                  type="checkbox"
                                  disabled={editContactCoverage !== "mapped"}
                                  checked={
                                    editContactCoverage === "mapped" &&
                                    editContactPrimary
                                  }
                                  onChange={(e) =>
                                    setEditContactPrimary(e.target.checked)
                                  }
                                />
                                Primary DM
                              </label>
                            </div>
                            <input
                              type="text"
                              value={editContactNotes}
                              onChange={(e) =>
                                setEditContactNotes(e.target.value)
                              }
                              placeholder="Notes about this contact's remit or relationship..."
                              className="w-full rounded border border-border bg-surface px-2 py-1"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingContactId(null)}
                                className="rounded border border-border px-2.5 py-1 text-muted hover:text-foreground"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={busy}
                                className="rounded bg-accent px-3 py-1 font-semibold text-accent-foreground"
                              >
                                Save
                              </button>
                            </div>
                          </form>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Coverage Gaps */}
              <div className="border-t border-border pt-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-foreground">
                    Coverage Gaps ({gapContacts.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowGapForm((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                  >
                    <Plus className="h-3 w-3" />
                    {showGapForm ? "Cancel" : "Record Gap"}
                  </button>
                </div>

                {showGapForm && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setBanner(null);
                      const res = await fetch(
                        `/api/gold-lists/${ws.account.id}/contacts`,
                        {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            mode: "gap",
                            roleCategory: gapRole,
                            notes: gapNotes || null,
                          }),
                        },
                      );
                      if (!res.ok) {
                        const data = await res.json().catch(() => ({}));
                        setBanner({
                          kind: "error",
                          text: data.error ?? "Failed to record coverage gap",
                        });
                        return;
                      }
                      setGapNotes("");
                      setShowGapForm(false);
                      await refreshWorkspace();
                    }}
                    className="flex flex-wrap gap-2"
                  >
                    <select
                      value={gapRole}
                      onChange={(e) =>
                        setGapRole(
                          e.target.value as GoldContactRow["roleCategory"],
                        )
                      }
                      className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                    >
                      {Object.entries(GOLD_ROLE_LABELS).map(([val, lbl]) => (
                        <option key={val} value={val}>
                          {lbl} gap
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={gapNotes}
                      onChange={(e) => setGapNotes(e.target.value)}
                      placeholder="Who/what is missing..."
                      className="flex-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-accent px-3 py-1.5 font-semibold text-accent-foreground"
                    >
                      Save Gap
                    </button>
                  </form>
                )}

                {gapContacts.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs flex items-center justify-between gap-2"
                  >
                    <span>
                      <strong className="text-warning">
                        Gap · {formatGoldRoleLabel(g.roleCategory)}:
                      </strong>{" "}
                      {g.notes ?? "Needs identification"}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(
                          `/api/gold-lists/${ws.account.id}/contacts?contactId=${g.id}`,
                          { method: "DELETE" },
                        );
                        await refreshWorkspace();
                      }}
                      className="text-muted hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Former Contacts (collapsed cleanly so historical moves remain visible) */}
              {formerContacts.length > 0 && (
                <details className="border-t border-border pt-3 text-xs">
                  <summary className="cursor-pointer select-none font-semibold text-muted hover:text-foreground">
                    Former Contacts ({formerContacts.length})
                  </summary>
                  <ul className="mt-2.5 space-y-2">
                    {formerContacts.map((c) => (
                      <li
                        key={c.id}
                        className="rounded-lg border border-border bg-surface-elevated px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {c.person ? (
                              <Link
                                href={`/contacts/${c.person.id}`}
                                className="font-medium text-foreground hover:text-accent hover:underline"
                              >
                                {c.person.fullName}
                              </Link>
                            ) : (
                              <span className="font-medium text-foreground">
                                Unknown
                              </span>
                            )}
                            <span className="rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] text-muted">
                              Former · {formatGoldRoleLabel(c.roleCategory)}
                            </span>
                          </div>
                          {c.person?.jobTitle && (
                            <p className="text-[11px] text-muted truncate">
                              {c.person.jobTitle}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            title="Restore to active decision-makers"
                            onClick={() =>
                              void updateGoldContact(
                                c.id,
                                { coverageStatus: "mapped" },
                                `Restored ${c.person?.fullName ?? "contact"} to Active.`,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-muted hover:text-foreground"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch(
                                `/api/gold-lists/${ws.account.id}/contacts?contactId=${c.id}`,
                                { method: "DELETE" },
                              );
                              await refreshWorkspace();
                            }}
                            className="text-muted hover:text-danger p-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>

            {/* Buying Signals */}
            <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-accent" />
                  Buying Signals ({activeSignals.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setShowSignalForm((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-xs font-medium text-foreground hover:border-accent/60"
                >
                  <Plus className="h-3.5 w-3.5 text-accent" />
                  {showSignalForm ? "Close" : "Add Signal"}
                </button>
              </div>

              {showSignalForm && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBusy(true);
                    try {
                      const res = await fetch(
                        `/api/gold-lists/${ws.account.id}/signals`,
                        {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            signalType: sigType,
                            title: sigTitle,
                            details: sigDetails || null,
                            factType: sigFactType,
                            signalDate: sigDate
                              ? new Date(sigDate).toISOString()
                              : null,
                            sourceUrl: sigSourceUrl || null,
                          }),
                        },
                      );
                      if (res.ok) {
                        setSigTitle("");
                        setSigDetails("");
                        setSigSourceUrl("");
                        setShowSignalForm(false);
                        await refreshWorkspace();
                      }
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="rounded-lg border border-border bg-surface-elevated p-3 space-y-2.5 text-xs"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={sigType}
                      onChange={(e) =>
                        setSigType(e.target.value as typeof sigType)
                      }
                      className="rounded border border-border bg-surface px-2 py-1.5"
                    >
                      {Object.entries(GOLD_SIGNAL_TYPE_LABELS).map(
                        ([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ),
                      )}
                    </select>
                    <select
                      value={sigFactType}
                      onChange={(e) =>
                        setSigFactType(e.target.value as typeof sigFactType)
                      }
                      className="rounded border border-border bg-surface px-2 py-1.5"
                    >
                      <option value="verified">Verified Fact</option>
                      <option value="interpretation">Interpretation</option>
                      <option value="unknown">Unverified</option>
                    </select>
                    <input
                      type="date"
                      value={sigDate}
                      onChange={(e) => setSigDate(e.target.value)}
                      className="rounded border border-border bg-surface px-2 py-1.5"
                    />
                    <input
                      type="url"
                      value={sigSourceUrl}
                      onChange={(e) => setSigSourceUrl(e.target.value)}
                      placeholder="Source URL (optional)"
                      className="rounded border border-border bg-surface px-2 py-1.5"
                    />
                  </div>
                  <input
                    type="text"
                    required
                    value={sigTitle}
                    onChange={(e) => setSigTitle(e.target.value)}
                    placeholder="Headline (e.g. Appointed new CMO from Acme)"
                    className="w-full rounded border border-border bg-surface px-2.5 py-1.5"
                  />
                  <textarea
                    rows={2}
                    value={sigDetails}
                    onChange={(e) => setSigDetails(e.target.value)}
                    placeholder="Supporting context..."
                    className="w-full rounded border border-border bg-surface px-2.5 py-1.5"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-accent px-3.5 py-1.5 font-semibold text-accent-foreground"
                  >
                    Save Buying Signal
                  </button>
                </form>
              )}

              {activeSignals.length === 0 ? (
                <p className="text-xs text-muted">
                  No active buying signals recorded yet. Leadership changes, brand
                  consolidations, or integrations appear here automatically from
                  Folk Sync or manual notes.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {activeSignals.map((s) => {
                    const sourceUrl = normalizeExternalUrl(s.sourceUrl);
                    const validUrl = sourceUrl.href;
                    return (
                      <div
                        key={s.id}
                        className="rounded-lg border border-border bg-surface-elevated p-3 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
                              {formatGoldSignalTypeLabel(s.signalType)}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] ${FACT_BADGE_STYLES[s.factType]}`}
                            >
                              {FACT_LABELS[s.factType] ?? s.factType}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-muted">
                              {new Date(
                                s.signalDate ?? s.observedAt,
                              ).toLocaleDateString("en-GB")}
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (supersedingSignalId === s.id) {
                                  setSupersedingSignalId(null);
                                  setSupersedeReasonInput("");
                                } else {
                                  setSupersedingSignalId(s.id);
                                  setSupersedeReasonInput("");
                                }
                              }}
                              className="text-[11px] text-muted hover:text-warning"
                            >
                              Supersede
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              title="Delete buying signal"
                              onClick={async () => {
                                setBusy(true);
                                setBanner(null);
                                try {
                                  const res = await fetch(
                                    `/api/gold-lists/${ws.account.id}/signals?signalId=${s.id}`,
                                    { method: "DELETE" },
                                  );
                                  if (!res.ok) {
                                    const data = await res
                                      .json()
                                      .catch(() => ({}));
                                    setBanner({
                                      kind: "error",
                                      text:
                                        data.error ??
                                        "Failed to delete buying signal",
                                    });
                                    return;
                                  }
                                  await refreshWorkspace();
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="text-muted hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <p className="font-semibold text-foreground">
                          {s.title}
                        </p>
                        {s.details && <p className="text-muted">{s.details}</p>}
                        {(validUrl || sourceUrl.isInvalid || s.sourceNote) && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                            {validUrl ? (
                              <a
                                href={validUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-accent hover:underline"
                              >
                                Source <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : sourceUrl.isInvalid ? (
                              <span className="text-warning">
                                Invalid source URL ({sourceUrl.raw})
                              </span>
                            ) : null}
                            {s.sourceNote && <span>{s.sourceNote}</span>}
                          </div>
                        )}
                        {supersedingSignalId === s.id && (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              if (!supersedeReasonInput.trim()) return;
                              setBusy(true);
                              setBanner(null);
                              try {
                                const res = await fetch(
                                  `/api/gold-lists/${ws.account.id}/signals`,
                                  {
                                    method: "PATCH",
                                    headers: {
                                      "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({
                                      signalId: s.id,
                                      reason: supersedeReasonInput.trim(),
                                    }),
                                  },
                                );
                                const data = await res.json();
                                if (!res.ok) {
                                  setBanner({
                                    kind: "error",
                                    text:
                                      data.error ??
                                      "Failed to supersede buying signal",
                                  });
                                  return;
                                }
                                setSupersedingSignalId(null);
                                setSupersedeReasonInput("");
                                setBanner({
                                  kind: "info",
                                  text: "Marked signal as superseded (audit trail preserved).",
                                });
                                await refreshWorkspace();
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="flex gap-2 pt-1.5 border-t border-border"
                          >
                            <input
                              type="text"
                              value={supersedeReasonInput}
                              onChange={(e) =>
                                setSupersedeReasonInput(e.target.value)
                              }
                              placeholder="Reason superseded (e.g. Person left role / outdated)"
                              required
                              className="flex-1 rounded border border-border bg-surface px-2 py-1 text-[11px]"
                            />
                            <button
                              type="submit"
                              disabled={busy}
                              className="rounded bg-warning/20 border border-warning/40 px-2.5 py-1 text-[11px] font-medium text-warning hover:bg-warning/30"
                            >
                              Mark Superseded
                            </button>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {supersededSignals.length > 0 && (
                <details className="pt-1 text-xs">
                  <summary className="cursor-pointer select-none text-[11px] text-muted hover:text-foreground">
                    Show {supersededSignals.length} superseded signal
                    {supersededSignals.length === 1 ? "" : "s"}
                  </summary>
                  <div className="mt-2 space-y-2">
                    {supersededSignals.map((s) => (
                      <div
                        key={s.id}
                        className="rounded-lg border border-border/60 bg-surface-elevated/50 p-2.5 text-[11px] text-muted space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium line-through">
                            {s.title}
                          </span>
                          <span>
                            {new Date(
                              s.supersededAt ?? s.observedAt,
                            ).toLocaleDateString("en-GB")}
                          </span>
                        </div>
                        {s.supersededReason && (
                          <p>Superseded: {s.supersededReason}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          </div>

          {/* Row 2: Interactive Team / Process / Data / Tech Board */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Layers className="h-4 w-4 text-accent" />
                Marketing Function Picture — Team / Process / Data / Tech
              </h2>
              <span className="text-xs text-muted">
                {coveredDimensions.length} of 4 pillars documented
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(["team", "process", "data", "tech"] as const).map((dim) => {
                const meta = GOLD_DIMENSION_META[dim];
                const items = ws.intelligence.filter(
                  (i) => i.dimension === dim,
                );
                const isAddingHere = addingIntelDim === dim;

                return (
                  <div
                    key={dim}
                    className="rounded-xl border border-border bg-surface p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              items.length > 0 ? "bg-success" : "bg-border"
                            }`}
                          />
                          <h3 className="text-sm font-semibold text-foreground">
                            {meta.label} ({items.length})
                          </h3>
                        </div>
                        <p className="text-[11px] text-muted mt-0.5">
                          {meta.prompt}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setAddingIntelDim(isAddingHere ? null : dim)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-accent/60 shrink-0"
                      >
                        <Plus className="h-3 w-3 text-accent" />
                        {isAddingHere ? "Close" : "Add"}
                      </button>
                    </div>

                    {isAddingHere && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setBusy(true);
                          try {
                            const res = await fetch(
                              `/api/gold-lists/${ws.account.id}/intelligence`,
                              {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  dimension: dim,
                                  summary: intelSummary,
                                  factType: intelFactType,
                                  evidenceDate: intelEvidenceDate
                                    ? new Date(intelEvidenceDate).toISOString()
                                    : null,
                                  sourceUrl: intelSourceUrl || null,
                                }),
                              },
                            );
                            if (res.ok) {
                              setIntelSummary("");
                              setIntelSourceUrl("");
                              setAddingIntelDim(null);
                              await refreshWorkspace();
                            }
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="rounded-lg border border-accent/30 bg-surface-elevated p-3 space-y-2 text-xs"
                      >
                        <textarea
                          rows={2}
                          required
                          value={intelSummary}
                          onChange={(e) => setIntelSummary(e.target.value)}
                          placeholder={meta.prompt}
                          className="w-full rounded border border-border bg-surface px-2.5 py-1.5"
                        />
                        <div className="grid grid-cols-3 gap-2">
                          <select
                            value={intelFactType}
                            onChange={(e) =>
                              setIntelFactType(
                                e.target.value as typeof intelFactType,
                              )
                            }
                            className="rounded border border-border bg-surface px-2 py-1"
                          >
                            <option value="verified">Verified</option>
                            <option value="interpretation">Interpretation</option>
                            <option value="unknown">Unknown / Gap</option>
                          </select>
                          <input
                            type="date"
                            value={intelEvidenceDate}
                            onChange={(e) =>
                              setIntelEvidenceDate(e.target.value)
                            }
                            className="rounded border border-border bg-surface px-2 py-1"
                          />
                          <input
                            type="url"
                            value={intelSourceUrl}
                            onChange={(e) => setIntelSourceUrl(e.target.value)}
                            placeholder="Source URL"
                            className="rounded border border-border bg-surface px-2 py-1"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={busy}
                          className="rounded-lg bg-accent px-3 py-1 font-semibold text-accent-foreground"
                        >
                          Save to {meta.label}
                        </button>
                      </form>
                    )}

                    {items.length === 0 ? (
                      <p className="text-xs text-muted italic">
                        Nothing logged under {meta.label} yet.
                      </p>
                    ) : (
                      <ul className="space-y-2 text-xs">
                        {items.map((item) => {
                          const sourceUrl = normalizeExternalUrl(item.sourceUrl);
                          const validUrl = sourceUrl.href;
                          return (
                            <li
                              key={item.id}
                              className="rounded-lg border border-border bg-surface-elevated p-3 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${FACT_BADGE_STYLES[item.factType]}`}
                                >
                                  {FACT_LABELS[item.factType] ?? item.factType}
                                </span>
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] text-muted">
                                    {new Date(
                                      item.evidenceDate ?? item.observedAt,
                                    ).toLocaleDateString("en-GB")}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    title="Delete entry"
                                    onClick={async () => {
                                      setBusy(true);
                                      setBanner(null);
                                      try {
                                        const res = await fetch(
                                          `/api/gold-lists/${ws.account.id}/intelligence?intelligenceId=${item.id}`,
                                          { method: "DELETE" },
                                        );
                                        if (!res.ok) {
                                          const data = await res
                                            .json()
                                            .catch(() => ({}));
                                          setBanner({
                                            kind: "error",
                                            text:
                                              data.error ??
                                              "Failed to delete intelligence entry",
                                          });
                                          return;
                                        }
                                        await refreshWorkspace();
                                      } finally {
                                        setBusy(false);
                                      }
                                    }}
                                    className="text-muted hover:text-danger"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                              <p className="text-foreground">{item.summary}</p>
                              {(validUrl || sourceUrl.isInvalid || item.sourceNote) && (
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                                  {validUrl ? (
                                    <a
                                      href={validUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-accent hover:underline"
                                    >
                                      Source <ExternalLink className="h-3 w-3" />
                                    </a>
                                  ) : sourceUrl.isInvalid ? (
                                    <span className="text-warning">
                                      Invalid source URL ({sourceUrl.raw})
                                    </span>
                                  ) : null}
                                  {item.sourceNote && (
                                    <span>{item.sourceNote}</span>
                                  )}
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {companyRelationship && (
            <CompanyContextPanel
              context={companyRelationship}
              title={`Other Colleagues & Warm Intro Routes — ${companyRelationship.company.name}`}
            />
          )}
        </div>
      )}

      {/* TAB 2: ACTIVITY & ACTIONS */}
      {activeTab === "activity" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <div className="rounded-xl border border-border bg-surface p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  Unified Account Timeline ({unifiedTimeline.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setShowLogForm((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  {showLogForm ? "Close Logger" : "Log Activity"}
                </button>
              </div>

              {showLogForm && (
                <form
                  onSubmit={logActivity}
                  className="rounded-lg border border-accent/30 bg-surface-elevated p-3.5 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          "linkedin",
                          "postcard",
                          "call",
                          "meeting",
                          "email",
                          "other",
                        ] as const
                      ).map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => setActChannel(ch)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                            actChannel === ch
                              ? "border-accent bg-accent/15 text-accent"
                              : "border-border bg-surface text-muted hover:text-foreground"
                          }`}
                        >
                          {CHANNEL_LABELS[ch]}
                        </button>
                      ))}
                    </div>
                    <span className="text-[11px] text-muted">
                      Logs history only — never sends a message
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={actDirection}
                      onChange={(e) =>
                        setActDirection(e.target.value as typeof actDirection)
                      }
                      className="rounded-lg border border-border bg-surface px-2.5 py-1.5"
                    >
                      <option value="outbound">Outbound</option>
                      <option value="inbound">Inbound Reply</option>
                      <option value="note">Note</option>
                    </select>
                    <select
                      value={actPersonId}
                      onChange={(e) => setActPersonId(e.target.value)}
                      className="rounded-lg border border-border bg-surface px-2.5 py-1.5"
                    >
                      <option value="">Account-level / no person</option>
                      {activeContacts.map(
                        (c) =>
                          c.person && (
                            <option key={c.id} value={c.person.id}>
                              {c.person.fullName} (
                              {formatGoldRoleLabel(c.roleCategory)})
                            </option>
                          ),
                      )}
                    </select>
                    <select
                      value={actOwnerId}
                      onChange={(e) => setActOwnerId(e.target.value)}
                      className="rounded-lg border border-border bg-surface px-2.5 py-1.5"
                    >
                      {ws.founders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <input
                    type="text"
                    value={actSubject}
                    onChange={(e) => setActSubject(e.target.value)}
                    placeholder="Summary (e.g. Sent postcard on marketing integration)"
                    className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5"
                  />

                  <textarea
                    rows={2}
                    value={actBody}
                    onChange={(e) => setActBody(e.target.value)}
                    placeholder="Notes or message snippet..."
                    className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-muted">
                        <input
                          type="checkbox"
                          checked={alsoLogToFolk}
                          onChange={(e) => setAlsoLogToFolk(e.target.checked)}
                        />
                        Also log to Folk
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowLogAdvanced((p) => !p)}
                        className="text-[11px] text-muted hover:text-foreground underline"
                      >
                        {showLogAdvanced ? "Hide date / thread" : "Date / thread"}
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-lg bg-accent px-4 py-1.5 font-semibold text-accent-foreground"
                    >
                      Save Activity
                    </button>
                  </div>

                  {showLogAdvanced && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-border">
                      <input
                        type="datetime-local"
                        value={actOccurredAt}
                        onChange={(e) => setActOccurredAt(e.target.value)}
                        className="rounded-lg border border-border bg-surface px-2.5 py-1.5"
                      />
                      <input
                        type="text"
                        value={actConvKey}
                        onChange={(e) => setActConvKey(e.target.value)}
                        placeholder="Conversation key (optional)"
                        className="rounded-lg border border-border bg-surface px-2.5 py-1.5"
                      />
                    </div>
                  )}
                </form>
              )}

              {/* Timeline filter pills */}
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    ["all", "All"],
                    ["outreach", `Outreach (${ws.activities.length})`],
                    ["breakfasts", `Breakfasts (${ws.relatedBreakfasts.length})`],
                    ["signals", `Signals (${ws.signals.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTimelineFilter(key)}
                    className={`rounded-full border px-3 py-1 text-[11px] transition-colors ${
                      timelineFilter === key
                        ? "border-accent bg-accent/15 text-accent font-medium"
                        : "border-border bg-surface-elevated text-muted hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {unifiedTimeline.length === 0 ? (
                <p className="text-xs text-muted">
                  No activity recorded yet. Click{" "}
                  <strong className="text-foreground">Refresh from Folk</strong>{" "}
                  above or log a touchpoint.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {unifiedTimeline.map((entry) => {
                    if (entry.kind === "outreach") {
                      const act = entry.activity;
                      return (
                        <li
                          key={entry.id}
                          className="rounded-lg border border-border bg-surface-elevated p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="rounded bg-accent/15 text-accent px-2 py-0.5 text-[10px] font-medium">
                                {CHANNEL_LABELS[act.channel] ?? act.channel}
                              </span>
                              <span className="rounded border border-border px-2 py-0.5 text-[10px] text-muted">
                                {DIRECTION_LABELS[act.direction] ?? act.direction}
                              </span>
                              {act.ownerName && (
                                <span className="font-medium text-foreground">
                                  {act.ownerName}
                                </span>
                              )}
                              {act.personName && (
                                <span className="text-muted">
                                  →{" "}
                                  {act.folkPersonLinkId ? (
                                    <Link
                                      href={`/contacts/${act.folkPersonLinkId}`}
                                      className="hover:text-accent hover:underline"
                                    >
                                      {act.personName}
                                    </Link>
                                  ) : (
                                    act.personName
                                  )}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-muted">
                              {new Date(act.occurredAt).toLocaleString("en-GB", {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          {act.subject && (
                            <p className="font-medium text-foreground">
                              {act.subject}
                            </p>
                          )}
                          {act.bodyPreview && (
                            <p className="text-muted whitespace-pre-line">
                              {act.bodyPreview}
                            </p>
                          )}
                          {act.visibilityRestricted && (
                            <p className="text-[11px] text-warning">
                              Privacy restricted in Folk
                            </p>
                          )}
                        </li>
                      );
                    }

                    if (entry.kind === "breakfast") {
                      const rb = entry.breakfast;
                      return (
                        <li
                          key={entry.id}
                          className="rounded-lg border border-border bg-surface-elevated p-3 text-xs flex items-center justify-between gap-2"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="inline-flex items-center gap-1 rounded bg-accent/15 text-accent px-2 py-0.5 text-[10px] font-medium">
                                <CalendarDays className="h-3 w-3" />
                                CMO Breakfast
                              </span>
                              <Link
                                href={`/breakfasts/${rb.eventId}`}
                                className="font-semibold text-foreground hover:text-accent hover:underline"
                              >
                                {rb.eventTitle} ({rb.locale})
                              </Link>
                            </div>
                            <p className="text-muted">
                              {rb.personName} ·{" "}
                              <span className="text-foreground">
                                {formatResponseStatusLabel(rb.responseStatus)}
                              </span>
                              {rb.attendanceOutcome !== "pending"
                                ? ` · ${formatAttendanceLabel(rb.attendanceOutcome)}`
                                : ""}
                            </p>
                          </div>
                          {rb.eventDate && (
                            <span className="text-[11px] text-muted shrink-0">
                              {new Date(rb.eventDate).toLocaleDateString(
                                "en-GB",
                              )}
                            </span>
                          )}
                        </li>
                      );
                    }

                    const sig = entry.signal;
                    return (
                      <li
                        key={entry.id}
                        className="rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 rounded bg-warning/15 text-warning px-2 py-0.5 text-[10px] font-medium">
                            <Sparkles className="h-3 w-3" />
                            {formatGoldSignalTypeLabel(sig.signalType)}
                          </span>
                          <span className="text-[11px] text-muted">
                            {new Date(
                              sig.signalDate ?? sig.observedAt,
                            ).toLocaleDateString("en-GB")}
                          </span>
                        </div>
                        <p className="font-medium text-foreground">
                          {sig.title}
                        </p>
                        {sig.details && (
                          <p className="text-muted">{sig.details}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* Right Column: Founder Next Actions */}
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-surface p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold flex items-center gap-1.5">
                  <Clock3 className="h-4 w-4 text-accent" />
                  Next Actions ({openActions.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setShowActionForm((p) => !p)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-accent/60"
                >
                  <Plus className="h-3 w-3 text-accent" />
                  {showActionForm ? "Close" : "Add Action"}
                </button>
              </div>

              {showActionForm && (
                <form
                  onSubmit={createAction}
                  className="space-y-2.5 rounded-lg border border-border bg-surface-elevated p-3"
                >
                  <input
                    type="text"
                    required
                    value={actionTitle}
                    onChange={(e) => setActionTitle(e.target.value)}
                    placeholder="e.g. Follow up on postcard"
                    className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={actionOwnerId}
                      onChange={(e) => setActionOwnerId(e.target.value)}
                      className="rounded-lg border border-border bg-surface px-2 py-1.5"
                    >
                      {ws.founders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="datetime-local"
                      required
                      value={actionDueDate}
                      onChange={(e) => setActionDueDate(e.target.value)}
                      className="rounded-lg border border-border bg-surface px-2 py-1.5"
                    />
                  </div>
                  <select
                    value={actionPersonId}
                    onChange={(e) => setActionPersonId(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface px-2 py-1.5"
                  >
                    <option value="">Account-level action</option>
                    {activeContacts.map(
                      (c) =>
                        c.person && (
                          <option key={c.id} value={c.person.id}>
                            {c.person.fullName}
                          </option>
                        ),
                    )}
                  </select>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full rounded-lg bg-accent px-3 py-1.5 font-semibold text-accent-foreground"
                  >
                    Save Next Action
                  </button>
                </form>
              )}

              {openActions.length === 0 ? (
                <p className="text-xs text-muted">No open actions.</p>
              ) : (
                <div className="space-y-2">
                  {openActions.map((act) => {
                    const isOverdue =
                      new Date(act.dueDate) < startOfTodayUtc;
                    return (
                      <div
                        key={act.id}
                        className="rounded-lg border border-border bg-surface-elevated p-3 text-xs space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-medium text-foreground">
                            {act.title}
                          </p>
                          <div className="flex flex-wrap gap-1 shrink-0">
                            {act.status === "needs_review" && (
                              <span className="rounded bg-warning/20 text-warning px-1.5 py-0.5 text-[10px] font-medium">
                                Reply arrived
                              </span>
                            )}
                            {isOverdue && (
                              <span className="rounded bg-danger/15 text-danger px-1.5 py-0.5 text-[10px] font-medium">
                                Overdue
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-muted">
                          {act.ownerName}
                          {act.personName ? ` · ${act.personName}` : ""} · Due{" "}
                          {new Date(act.dueDate).toLocaleDateString("en-GB")}
                        </p>
                        {act.snoozeHistoryJson.length > 0 && (
                          <p className="text-[10px] text-muted">
                            Snoozed {act.snoozeHistoryJson.length} time(s)
                          </p>
                        )}
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              updateAction(act.id, { action: "complete" })
                            }
                            className="inline-flex items-center gap-1 rounded border border-success/40 px-2 py-1 text-[11px] text-success"
                          >
                            <Check className="h-3 w-3" /> Complete
                          </button>
                          <button
                            type="button"
                            onClick={() => setSnoozeTargetId(act.id)}
                            className="rounded border border-border px-2 py-1 text-[11px] text-muted hover:text-foreground"
                          >
                            Snooze
                          </button>
                        </div>
                        {snoozeTargetId === act.id && (
                          <div className="space-y-1.5 border-t border-border pt-2">
                            <input
                              type="datetime-local"
                              value={snoozeDate}
                              onChange={(e) => setSnoozeDate(e.target.value)}
                              className="w-full rounded border border-border bg-background px-2 py-1 text-[11px]"
                            />
                            <input
                              type="text"
                              value={snoozeReason}
                              onChange={(e) => setSnoozeReason(e.target.value)}
                              placeholder="Reason (preserved in history)"
                              className="w-full rounded border border-border bg-background px-2 py-1 text-[11px]"
                            />
                            <button
                              type="button"
                              disabled={busy || !snoozeDate}
                              onClick={() =>
                                updateAction(act.id, {
                                  action: "snooze",
                                  newDueDate: new Date(
                                    snoozeDate,
                                  ).toISOString(),
                                  reason: snoozeReason,
                                })
                              }
                              className="rounded bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-foreground"
                            >
                              Confirm Snooze
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {closedActions.length > 0 && (
                <details className="pt-2 border-t border-border text-[11px]">
                  <summary className="cursor-pointer select-none text-muted hover:text-foreground">
                    Completed / past actions ({closedActions.length})
                  </summary>
                  <div className="mt-2 space-y-1.5">
                    {closedActions.map((act) => (
                      <div
                        key={act.id}
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5 flex items-center justify-between gap-2 text-muted"
                      >
                        <span className="text-foreground truncate">
                          {act.title}
                        </span>
                        <span className="shrink-0">
                          {new Date(act.dueDate).toLocaleDateString("en-GB")}
                        </span>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Map Decision-Maker from Folk */}
      {showFolkModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-border bg-surface p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                Map Marketing Decision-Maker from Folk
              </h2>
              <button
                type="button"
                onClick={() => setShowFolkModal(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={contactRole}
                onChange={(e) =>
                  setContactRole(
                    e.target.value as GoldContactRow["roleCategory"],
                  )
                }
                className="rounded-lg border border-border bg-surface-elevated px-2.5 py-2"
              >
                {Object.entries(GOLD_ROLE_LABELS).map(([val, lbl]) => (
                  <option key={val} value={val}>
                    {lbl}
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-2 px-2">
                <input
                  type="checkbox"
                  checked={isPrimaryDm}
                  onChange={(e) => setIsPrimaryDm(e.target.checked)}
                />
                Primary decision-maker
              </label>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void searchFolkPeople(folkQuery);
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-muted absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={folkQuery}
                  onChange={(e) => setFolkQuery(e.target.value)}
                  placeholder="Search Folk people..."
                  className="w-full rounded-lg border border-border bg-surface-elevated pl-9 pr-3 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={searchingFolk}
                className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground"
              >
                Search
              </button>
            </form>

            <div className="overflow-y-auto space-y-2 flex-1 pr-1">
              {folkPeople.map((p) => (
                <div
                  key={p.folkPersonId}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-elevated p-3 text-xs"
                >
                  <div>
                    <p className="font-medium text-foreground">{p.fullName}</p>
                    <p className="text-muted">
                      {[p.jobTitle, p.email].filter(Boolean).join(" · ") ||
                        p.folkPersonId}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => linkFolkContact(p)}
                    className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground"
                  >
                    Map
                  </button>
                </div>
              ))}
              {folkPeople.length === 0 && (
                <p className="text-xs text-muted text-center py-4">
                  {searchingFolk
                    ? "Searching Folk..."
                    : "No matching Folk contacts."}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Queue Draft Message (goes to Message Approvals) */}
      {draftModalContact?.person && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={submitDraftMessage}
            className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">
                Draft Message for {draftModalContact.person.fullName}
              </h2>
              <button
                type="button"
                onClick={() => setDraftModalContact(null)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-muted">
              Saves to <strong>Message Approvals</strong> for review — never
              sends automatically.
            </p>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDraftChannel("email")}
                className={`rounded-lg border px-3 py-1.5 font-medium ${
                  draftChannel === "email"
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-surface-elevated text-muted"
                }`}
              >
                Email
                {draftModalContact.person.email
                  ? ` (${draftModalContact.person.email})`
                  : " (missing)"}
              </button>
              <button
                type="button"
                onClick={() => setDraftChannel("linkedin")}
                className={`rounded-lg border px-3 py-1.5 font-medium ${
                  draftChannel === "linkedin"
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-surface-elevated text-muted"
                }`}
              >
                LinkedIn
              </button>
            </div>

            {draftChannel === "email" && (
              <div className="space-y-1">
                <label className="text-muted block">Subject</label>
                <input
                  type="text"
                  required
                  value={draftSubject}
                  onChange={(e) => setDraftSubject(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-foreground"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-muted block">Message Body</label>
              <textarea
                rows={6}
                required
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-foreground"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDraftModalContact(null)}
                className="rounded-lg border border-border px-4 py-2 text-muted hover:text-foreground"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-accent px-4 py-2 font-semibold text-accent-foreground"
              >
                Save to Message Approvals
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Invite to Upcoming CMO Breakfast */}
      {breakfastModalContact?.person && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={submitInviteToBreakfast}
            className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">
                Invite {breakfastModalContact.person.fullName} to Breakfast
              </h2>
              <button
                type="button"
                onClick={() => setBreakfastModalContact(null)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-muted">
              Adds them to the selected breakfast as{" "}
              <strong>Not invited yet</strong> so you can review or draft their
              invite there.
            </p>

            {upcomingBreakfasts.length === 0 ? (
              <p className="text-warning">
                No planning or inviting CMO Breakfasts exist yet.
              </p>
            ) : (
              <div className="space-y-1">
                <label className="text-muted block">Select Breakfast</label>
                <select
                  value={selectedBreakfastId}
                  onChange={(e) => setSelectedBreakfastId(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-foreground"
                >
                  {upcomingBreakfasts.map((b) => {
                    const alreadyInvited = ws.relatedBreakfasts.some(
                      (rb) =>
                        rb.eventId === b.id &&
                        rb.folkPersonLinkId ===
                          breakfastModalContact.folkPersonLinkId,
                    );
                    return (
                      <option
                        key={b.id}
                        value={b.id}
                        disabled={alreadyInvited}
                      >
                        {b.title} ({b.locale}) —{" "}
                        {new Date(b.eventDate).toLocaleDateString("en-GB")}
                        {alreadyInvited ? " [Already on list]" : ""}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBreakfastModalContact(null)}
                className="rounded-lg border border-border px-4 py-2 text-muted hover:text-foreground"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || !selectedBreakfastId}
                className="rounded-lg bg-accent px-4 py-2 font-semibold text-accent-foreground disabled:opacity-40"
              >
                Add to Breakfast List
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
