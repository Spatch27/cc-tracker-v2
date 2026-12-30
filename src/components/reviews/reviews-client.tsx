"use client";
import { WeeklyReply } from "@/components/weekly/weekly-reply";
import { BriefResponseItem } from "@/components/reviews/brief-response-item";
import type { SerializedBriefResponse } from "@/lib/public-briefs";
import type { WeeklyBriefingPayload } from "@/lib/weekly-briefing";
import { meFirst, founderLabel, SyncDetails } from "@/components/founder-controls";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FounderOption } from "@/lib/founders";
import type {
  SerializedSyncRun as SharedSerializedSyncRun,
  SyncHealthSummary,
} from "@/lib/folk/sync-status";
import { normalizeExternalUrl, normalizeLinkedinUrl } from "@/lib/urls";
import {
  matchesProposalOwnerFilter,
  type ProposalContext,
} from "@/lib/governance/review-context";
import {
  getDefaultLogBuyingSignal,
  getProposalDiffRows,
  getSnapshotDisplayFields,
  hasRealFolkRecordId,
  isCreatePersonProposalRecord,
  isLikelySameBrandCompanyMove,
} from "@/lib/governance/review-diff";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  ExternalLink,
  Link2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react";

interface ExistingFolkPersonOption {
  folkPersonId: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  folkCompanyId: string | null;
  companyName: string | null;
  linkedinUrl: string | null;
}

interface DuplicateFolkMatchOption extends ExistingFolkPersonOption {
  matchReason: "email" | "fullName";
}

interface ExistingFolkCompanyOption {
  folkCompanyId: string;
  name: string;
  domain: string | null;
  industries: string[];
}

export interface SerializedProposal {
  id: string;
  targetSystem: "folk" | "tracker";
  entityType: "person" | "company" | "gold_account" | "breakfast_event";
  entityId: string;
  folkRecordId: string | null;
  proposedByAgentId: string | null;
  proposedByUserId: string | null;
  summary: string;
  proposedChangesJson: Record<string, unknown>;
  baseSnapshotJson: Record<string, unknown>;
  payloadHash: string;
  sourceUrl: string | null;
  sourceNote: string | null;
  factType: "verified" | "interpretation" | "unknown";
  evidenceDate: string | null;
  observedAt: string;
  status:
    | "pending_review"
    | "approved"
    | "rejected"
    | "conflict"
    | "applied"
    | "failed";
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  appliedAt: string | null;
  applyError: string | null;
  createdAt: string;
  updatedAt: string;
}

export type SerializedSyncRun = SharedSerializedSyncRun;

interface RecheckState {
  liveRecord: Record<string, unknown> | null;
  notFoundInFolk?: boolean;
  conflicts: Array<{
    field: string;
    baseValue: unknown;
    liveFolkValue: unknown;
    proposedValue: unknown;
  }>;
  note?: string;
}

interface StructuredEditForm {
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  jobTitle: string;
  linkedinUrl: string;
  description: string;
  companyName: string;
  companyUrl: string;
  companyIndustries: string;
}

const EMPTY_STRUCTURED_FORM: StructuredEditForm = {
  firstName: "",
  lastName: "",
  fullName: "",
  email: "",
  jobTitle: "",
  linkedinUrl: "",
  description: "",
  companyName: "",
  companyUrl: "",
  companyIndustries: "",
};

type FilterTab = "pending_review" | "conflict" | "approved" | "history";

const FIELD_LABELS: Record<string, string> = {
  fullName: "Full Name",
  firstName: "First Name",
  lastName: "Last Name",
  email: "Email",
  emails: "Email",
  jobTitle: "Job Title",
  linkedinUrl: "LinkedIn URL",
  urls: "URLs",
  description: "Notes / Description",
  name: "Company Name",
  domain: "Company Website",
  industries: "Industries",
  responseStatus: "Invite Status",
  chaseStatus: "Chase Status",
  carryForwardReason: "Carry-Forward Reason",
  carryForwardLocales: "Carry-Forward Cities",
  venueName: "Venue Name",
  venueAddress: "Venue Address",
  bookingStatus: "Booking Status",
  bookingReference: "Booking Reference",
  venueContact: "Venue Contact",
  bookingDocsUrl: "Booking Docs URL",
  depositAmountPence: "Deposit",
  depositDueDate: "Deposit Due Date",
  depositInvoiceRef: "Deposit Invoice Ref",
  depositPaid: "Deposit Paid",
  balanceAmountPence: "Balance",
  balanceDueDate: "Balance Due Date",
  balanceInvoiceRef: "Balance Invoice Ref",
  balancePaid: "Balance Paid",
  prereadUrl: "Preread URL",
  prereadNotes: "Preread Notes",
  totalCapacity: "Room Capacity",
  eventDate: "Event Date",
  title: "Event Title",
  locale: "City / Locale",
  status: "Status",
  marketingTeamSize: "Marketing Team Size",
  fitNotes: "Fit Notes",
  legacySetupNotes: "Legacy Setup Notes",
  folkCompanyLinkId: "Folk Company Record",
  companyName: "Company",
  roleCategory: "Gold List Role",
};

const GOLD_ROLE_LABELS: Record<string, string> = {
  cmo: "CMO",
  vp_marketing: "VP Marketing",
  marketing_director: "Marketing Director",
  marketing_ops: "Marketing Ops",
  other: "Other",
};

const RESPONSE_STATUS_LABELS: Record<string, string> = {
  provisional: "Not invited yet",
  no_response: "Invited (no reply)",
  accepted: "Accepted",
  maybe: "Maybe",
  interested_next_time: "Interested – next time",
  declined: "Declined",
};

const CHASE_STATUS_LABELS: Record<string, string> = {
  none: "Not chased",
  invited: "Invite sent",
  chased_1: "Chased (1st)",
  chased_2: "Chased (2nd)",
  final_chase: "Final chase",
};

function formatFieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

function toSafeWebUrl(raw: string): string | null {
  return normalizeExternalUrl(raw).href;
}

function renderFriendlyValue(field: string, val: unknown): ReactNode {
  if (typeof val === "string") {
    const href = toSafeWebUrl(val);
    if (href) {
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-accent hover:underline inline-flex items-center gap-1 break-all"
        >
          <span>{val.trim()}</span>
          <ExternalLink className="h-3 w-3 shrink-0" />
        </a>
      );
    }
    return formatFriendlyValue(field, val);
  }
  if (Array.isArray(val)) {
    const items = val
      .map((item) => (typeof item === "string" ? item.trim() : JSON.stringify(item)))
      .filter(Boolean);
    if (items.length === 0) return "—";
    if (items.some((item) => toSafeWebUrl(item) !== null)) {
      return (
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
          {items.map((item, idx) => {
            const href = toSafeWebUrl(item);
            return href ? (
              <a
                key={`${item}-${idx}`}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent hover:underline inline-flex items-center gap-1 break-all"
              >
                <span>{item}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <span key={`${item}-${idx}`}>{item}</span>
            );
          })}
        </span>
      );
    }
    return items.join(", ");
  }
  return formatFriendlyValue(field, val);
}

function formatFriendlyValue(field: string, val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (field === "responseStatus" && typeof val === "string") {
    return RESPONSE_STATUS_LABELS[val] ?? val;
  }
  if (field === "chaseStatus" && typeof val === "string") {
    return CHASE_STATUS_LABELS[val] ?? val;
  }
  if (field === "roleCategory" && typeof val === "string") {
    return GOLD_ROLE_LABELS[val] ?? val;
  }
  if (field.endsWith("AmountPence") && typeof val === "number") {
    return `£${(val / 100).toFixed(2)}`;
  }
  if (typeof val === "boolean") {
    return val ? "Yes" : "No";
  }
  if (Array.isArray(val)) {
    const items = val
      .map((item) => (typeof item === "string" ? item.trim() : JSON.stringify(item)))
      .filter(Boolean);
    return items.length > 0 ? items.join(", ") : "—";
  }
  if (typeof val === "string") return val.trim() || "—";
  return JSON.stringify(val);
}

function isDataIssueProposal(p: SerializedProposal): boolean {
  return (
    "warningOrGap" in p.proposedChangesJson ||
    p.proposedChangesJson._operation === "data_warning"
  );
}

function isBrokenFolkLinkProposal(p: SerializedProposal): boolean {
  return p.proposedChangesJson._operation === "broken_folk_link";
}

function isCreatePersonProposal(p: SerializedProposal): boolean {
  return isCreatePersonProposalRecord(p);
}

function isBreakfastStatusChangeProposal(p: SerializedProposal): boolean {
  return (
    p.targetSystem === "tracker" &&
    p.proposedChangesJson._operation === "update_breakfast_invitation_status"
  );
}

function isCompanyMoveProposal(p: SerializedProposal): boolean {
  return (
    p.targetSystem === "tracker" &&
    p.proposedChangesJson._operation === "person_company_move"
  );
}

function isNewGoldListContactProposal(p: SerializedProposal): boolean {
  return (
    p.targetSystem === "tracker" &&
    p.proposedChangesJson._operation === "new_gold_list_contact"
  );
}

function isFolkDriftProposal(p: SerializedProposal): boolean {
  return (
    p.status === "conflict" &&
    p.targetSystem === "tracker" &&
    !isBreakfastStatusChangeProposal(p) &&
    !isBrokenFolkLinkProposal(p) &&
    !isDataIssueProposal(p) &&
    !isCompanyMoveProposal(p) &&
    !isNewGoldListContactProposal(p)
  );
}

function getProposalCategoryMeta(p: SerializedProposal): {
  label: string;
  className: string;
} {
  if (isBrokenFolkLinkProposal(p)) {
    return {
      label: "Broken Folk Link",
      className: "border-danger/40 bg-danger/10 text-danger",
    };
  }
  if (isCompanyMoveProposal(p)) {
    return {
      label: "Company Move",
      className: "border-warning/40 bg-warning/10 text-warning",
    };
  }
  if (isNewGoldListContactProposal(p)) {
    return {
      label: "New Gold List Contact",
      className: "border-accent/40 bg-accent/10 text-accent",
    };
  }
  if (isDataIssueProposal(p)) {
    return {
      label: "Data Issue",
      className: "border-warning/40 bg-warning/10 text-warning",
    };
  }
  if (isFolkDriftProposal(p)) {
    return {
      label: "Folk Drift",
      className: "border-danger/40 bg-danger/10 text-danger",
    };
  }
  if (isBreakfastStatusChangeProposal(p)) {
    return {
      label: "Breakfast Status",
      className: "border-accent/40 bg-accent/10 text-accent",
    };
  }
  if (isCreatePersonProposal(p)) {
    return {
      label: "New Folk Contact",
      className: "border-accent/40 bg-accent/10 text-accent",
    };
  }
  if (p.targetSystem === "folk") {
    return {
      label: "Folk Update",
      className: "border-accent/40 bg-accent/10 text-accent",
    };
  }
  return {
    label: "Tracker Update",
    className: "border-border bg-surface-elevated text-muted",
  };
}

function getHistoryStatusMeta(status: SerializedProposal["status"]): {
  label: string;
  className: string;
} {
  if (status === "applied") {
    return {
      label: "Applied",
      className: "border-success/40 bg-success/10 text-success",
    };
  }
  if (status === "rejected") {
    return {
      label: "Dismissed",
      className: "border-border bg-surface-elevated text-muted",
    };
  }
  return {
    label: status === "failed" ? "Failed" : status,
    className: "border-danger/40 bg-danger/10 text-danger",
  };
}

function extractLiveUrls(record: Record<string, unknown> | null | undefined): string[] {
  if (!record || !Array.isArray(record.urls)) return [];
  return record.urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0);
}

function extractStructuredFormFromRecord(
  p: SerializedProposal,
  sourceRecord: Record<string, unknown> | null | undefined,
  mode: "proposal" | "fix_in_folk",
): { form: StructuredEditForm; liveUrls: string[] } {
  const merged =
    mode === "fix_in_folk"
      ? { ...(p.baseSnapshotJson ?? {}), ...(sourceRecord ?? {}) }
      : { ...(p.baseSnapshotJson ?? {}), ...(p.proposedChangesJson ?? {}) };

  const emails = Array.isArray(merged.emails)
    ? merged.emails.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    : [];
  const urls = Array.isArray(merged.urls)
    ? merged.urls.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    : [];
  const industries = Array.isArray(merged.industries)
    ? merged.industries.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    : [];

  const linkedinFromUrls =
    urls.find((u) => u.toLowerCase().includes("linkedin.com")) ?? "";
  const websiteFromUrls =
    urls.find((u) => !u.toLowerCase().includes("linkedin.com")) ?? "";

  const form: StructuredEditForm = {
    firstName: typeof merged.firstName === "string" ? merged.firstName : "",
    lastName: typeof merged.lastName === "string" ? merged.lastName : "",
    fullName: typeof merged.fullName === "string" ? merged.fullName : "",
    email:
      emails[0] ??
      (typeof merged.email === "string" ? merged.email : ""),
    jobTitle: typeof merged.jobTitle === "string" ? merged.jobTitle : "",
    linkedinUrl:
      linkedinFromUrls ||
      (typeof merged.linkedinUrl === "string" ? merged.linkedinUrl : ""),
    description:
      typeof merged.description === "string" ? merged.description : "",
    companyName:
      typeof merged.name === "string"
        ? merged.name
        : typeof merged.companyName === "string"
          ? merged.companyName
          : "",
    companyUrl:
      websiteFromUrls ||
      (typeof merged.domain === "string" && merged.domain.trim()
        ? merged.domain.trim()
        : ""),
    companyIndustries: industries.join(", "),
  };

  return {
    form,
    liveUrls: extractLiveUrls(sourceRecord ?? merged),
  };
}

function getEntityLabelFallback(
  entityType: SerializedProposal["entityType"],
): ProposalContext["entityLabel"] {
  switch (entityType) {
    case "person":
      return "Contact";
    case "company":
      return "Company";
    case "breakfast_event":
      return "Breakfast";
    case "gold_account":
      return "Gold Account";
  }
}

export function ReviewsClient({
  breakfastReplies,
  briefResponses = [],
  initialProposals,
  initialContextById = {},
  initialLastReconcileRun,
  initialSyncHealth = null,
  founders = [],
  currentFounderUserId = null,
  initialOwnerFilter = "all",
  dbReady,
  folkConfigured,
}: {
  breakfastReplies?: WeeklyBriefingPayload["breakfastReplies"] | null;
  briefResponses?: SerializedBriefResponse[];
  initialProposals: SerializedProposal[];
  initialContextById?: Record<string, ProposalContext>;
  initialLastReconcileRun: SerializedSyncRun | null;
  initialSyncHealth?: SyncHealthSummary | null;
  founders?: FounderOption[];
  currentFounderUserId?: string | null;
  initialOwnerFilter?: string;
  dbReady: boolean;
  folkConfigured: boolean;
}) {
  const router = useRouter();
  const [proposals, setProposals] = useState<SerializedProposal[]>(initialProposals);
  const [contextById, setContextById] =
    useState<Record<string, ProposalContext>>(initialContextById);
  const [lastRun, setLastRun] = useState<SerializedSyncRun | null>(
    initialLastReconcileRun,
  );
  const [syncHealth, setSyncHealth] = useState<SyncHealthSummary | null>(
    initialSyncHealth,
  );
  const [ownerFilter, setOwnerFilter] = useState<string>(initialOwnerFilter);
  const [tab, setTab] = useState<FilterTab>("pending_review");

  function selectOwnerFilter(nextOwner: string) {
    setOwnerFilter(nextOwner);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("owner", nextOwner);
      window.history.replaceState(null, "", url.pathname + url.search);
    }
  }
  const [searchQuery, setSearchQuery] = useState("");
  const [targetFilter, setTargetFilter] = useState<"all" | "folk" | "tracker">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [bulkAcceptProgress, setBulkAcceptProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recheckById, setRecheckById] = useState<Record<string, RecheckState>>({});
  const [duplicateMatchesById, setDuplicateMatchesById] = useState<
    Record<string, DuplicateFolkMatchOption[]>
  >({});

  // Structured / JSON edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState<"proposal" | "fix_in_folk">("proposal");
  const [editSummary, setEditSummary] = useState("");
  const [editChangesText, setEditChangesText] = useState("");
  const [editForm, setEditForm] = useState<StructuredEditForm>(EMPTY_STRUCTURED_FORM);
  const [editInitialForm, setEditInitialForm] =
    useState<StructuredEditForm>(EMPTY_STRUCTURED_FORM);
  const [editLiveUrls, setEditLiveUrls] = useState<string[]>([]);
  const [showRawJsonEditor, setShowRawJsonEditor] = useState(false);

  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [goldRoleById, setGoldRoleById] = useState<Record<string, string>>({});
  const [logSignalById, setLogSignalById] = useState<Record<string, boolean>>(
    {},
  );

  // Pick existing / replacement Folk record state
  const [linkingProposalId, setLinkingProposalId] = useState<string | null>(null);
  const [linkingMode, setLinkingMode] = useState<
    "create_duplicate" | "broken_person" | "broken_company"
  >("create_duplicate");
  const [folkSearchQuery, setFolkSearchQuery] = useState("");
  const [folkSearchLoading, setFolkSearchLoading] = useState(false);
  const [folkSearchResults, setFolkSearchResults] = useState<
    ExistingFolkPersonOption[]
  >([]);
  const [folkCompanyResults, setFolkCompanyResults] = useState<
    ExistingFolkCompanyOption[]
  >([]);

  // Create new Folk person / proposal modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newFullName, setNewFullName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newJobTitle, setNewJobTitle] = useState("");
  const [newLinkedin, setNewLinkedin] = useState("");
  const [newSourceNote, setNewSourceNote] = useState("");
  const [creating, setCreating] = useState(false);

  const ownerScopedProposals = proposals.filter((p) =>
    isBreakfastStatusChangeProposal(p) || matchesProposalOwnerFilter(contextById[p.id]?.ownerUserIds, ownerFilter),
  );

  const counts = {
    pending_review: ownerScopedProposals.filter(
      (p) => p.status === "pending_review",
    ).length,
    conflict: ownerScopedProposals.filter((p) => p.status === "conflict").length,
    approved: ownerScopedProposals.filter((p) => p.status === "approved").length,
    history: ownerScopedProposals.filter((p) =>
      ["applied", "rejected", "failed"].includes(p.status),
    ).length,
  };

  const qLower = searchQuery.trim().toLowerCase();
  const visibleProposals = ownerScopedProposals.filter((p) => {
    const matchesTab =
      tab === "history"
        ? ["applied", "rejected", "failed"].includes(p.status)
        : p.status === tab;
    if (!matchesTab) return false;
    if (targetFilter !== "all" && p.targetSystem !== targetFilter) return false;
    if (!qLower) return true;
    const ctx = contextById[p.id];
    const hay = [
      p.summary,
      p.entityType,
      p.entityId,
      p.folkRecordId,
      p.sourceNote,
      ...(ctx?.relatedContactNames ?? []),
      ...(ctx?.links.map((l) => l.label) ?? []),
      JSON.stringify(p.proposedChangesJson),
      JSON.stringify(p.baseSnapshotJson),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(qLower);
  });

  const visibleFolkDrift = visibleProposals.filter(isFolkDriftProposal);

  function updateProposalInList(updated: SerializedProposal) {
    setProposals((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }

  async function handleRunReconcile() {
    setError(null);
    setNotice(null);
    setReconciling(true);
    try {
      const res = await fetch("/api/folk/reconcile", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Folk reconciliation failed");
        return;
      }
      setLastRun(data.run);
      setSyncHealth((prev) => ({
        lastAutoRun: prev?.lastAutoRun ?? null,
        lastManualRun: data.run,
        lastUnknownTriggerRun: prev?.lastUnknownTriggerRun ?? null,
        lastSuccessfulRun:
          data.run?.status === "succeeded"
            ? data.run
            : prev?.lastSuccessfulRun ?? null,
        lastAnyRun: data.run,
        isOverdue: data.run?.status === "succeeded" ? false : prev?.isOverdue ?? true,
        isAutoOverdue: prev?.isAutoOverdue ?? true,
        hasIncompleteRun:
          data.run?.status === "incomplete" ||
          (data.run?.accountsRemaining ?? 0) > 0,
        accountsRemaining: data.run?.accountsRemaining ?? 0,
      }));
      const listRes = await fetch("/api/proposals");
      if (listRes.ok) {
        const listData = await listRes.json();
        setProposals(listData.proposals ?? []);
        if (listData.contextById) {
          setContextById(listData.contextById);
        }
      }
      const noticeParts = [
        `Folk check finished (${data.summary.status}): ${data.summary.recordsChecked} linked record(s) checked`,
        `${data.summary.conflictsCreated} new conflict(s) flagged`,
      ];
      if ((data.summary.companyMovesCreated ?? 0) > 0) {
        noticeParts.push(
          `${data.summary.companyMovesCreated} company move(s)`,
        );
      }
      if ((data.summary.newGoldContactsCreated ?? 0) > 0) {
        noticeParts.push(
          `${data.summary.newGoldContactsCreated} new Gold List contact(s)`,
        );
      }
      if ((data.summary.autoFilledRecords ?? 0) > 0) {
        noticeParts.push(
          `${data.summary.autoFilledRecords} record(s) auto-filled from Folk`,
        );
      }
      if ((data.summary.autoResolvedConflicts ?? 0) > 0) {
        noticeParts.push(
          `${data.summary.autoResolvedConflicts} blank-field conflict(s) auto-cleared`,
        );
      }
      setNotice(`${noticeParts.join(", ")}.`);
      if (data.summary.conflictsCreated > 0) {
        setTab("conflict");
      }
      router.refresh();
    } catch {
      setError("Network error running Folk reconciliation");
    } finally {
      setReconciling(false);
    }
  }

  async function handleRecheck(
    proposalId: string,
  ): Promise<RecheckState | null> {
    setError(null);
    setBusyId(proposalId);
    try {
      const res = await fetch(`/api/proposals/${proposalId}/recheck`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to fetch live Folk record");
        return null;
      }
      const nextState: RecheckState = {
        liveRecord: data.liveRecord,
        notFoundInFolk: Boolean(data.notFoundInFolk),
        conflicts: data.conflicts ?? [],
        note: data.note,
      };
      setRecheckById((prev) => ({
        ...prev,
        [proposalId]: nextState,
      }));
      if (Array.isArray(data.duplicateMatches)) {
        setDuplicateMatchesById((prev) => ({
          ...prev,
          [proposalId]: data.duplicateMatches,
        }));
      }
      return nextState;
    } catch {
      setError("Network error checking live Folk record");
      return null;
    } finally {
      setBusyId(null);
    }
  }

  async function handleDecision(
    proposal: SerializedProposal,
    decision:
      | "approve"
      | "reject"
      | "approve_and_apply"
      | "apply"
      | "resolve_conflict_apply"
      | "accept_live_folk_to_tracker"
      | "fix_in_folk"
      | "mark_resolved"
      | "unlink_broken_folk_link"
      | "apply_company_move"
      | "add_gold_list_contact",
    extra?: {
      resolvedChangesJson?: Record<string, unknown>;
      refreshedBaseSnapshotJson?: Record<string, unknown>;
      allowDuplicateCreate?: boolean;
      folkPatch?: Record<string, unknown>;
      logBuyingSignal?: boolean;
      roleCategory?: string;
    },
  ): Promise<boolean> {
    setError(null);
    setNotice(null);
    setBusyId(proposal.id);
    try {
      const res = await fetch(`/api/proposals/${proposal.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          expectedPayloadHash: proposal.payloadHash,
          reviewNote: reviewNotes[proposal.id] || null,
          ...extra,
        }),
      });
      const data = await res.json();
      if (data.proposal) {
        updateProposalInList(data.proposal);
      }
      if (Array.isArray(data.duplicateMatches)) {
        setDuplicateMatchesById((prev) => ({
          ...prev,
          [proposal.id]: data.duplicateMatches,
        }));
      }
      if (!res.ok) {
        if (data.outcome === "conflict") {
          if (Array.isArray(data.conflicts)) {
            const synthesizedLive: Record<string, unknown> = {};
            for (const c of data.conflicts as Array<{
              field?: string;
              liveFolkValue?: unknown;
            }>) {
              if (typeof c.field === "string") {
                synthesizedLive[c.field] = c.liveFolkValue ?? null;
              }
            }
            const liveRec =
              data.liveRecord &&
              typeof data.liveRecord === "object" &&
              !Array.isArray(data.liveRecord)
                ? (data.liveRecord as Record<string, unknown>)
                : synthesizedLive;
            setRecheckById((prev) => ({
              ...prev,
              [proposal.id]: {
                liveRecord: liveRec,
                conflicts: data.conflicts,
                notFoundInFolk: false,
              },
            }));
          }
          setError(
            data.proposal?.applyError ||
              "Live values changed since this proposal was prepared — moved to Data Conflicts for review.",
          );
          setTab("conflict");
        } else {
          setError(data.error ?? "Failed to process proposal action");
        }
        return false;
      }
      if(data.proposal?.status==="applied" && data.proposal.applyError){
        setNotice(data.proposal.applyError);
      } else if (data.createdFolkId) {
        setNotice(
          `Created Folk record (${data.createdFolkId}) and synced link to Tracker.`,
        );
      } else if (decision === "fix_in_folk") {
        setNotice("Updated contact in Folk CRM and synced to Tracker.");
      } else if (decision === "mark_resolved") {
        setNotice("Marked data issue as resolved.");
      } else if (decision === "unlink_broken_folk_link") {
        setNotice("Broken Folk link ignored and marked unlinked.");
      } else if (decision === "apply_company_move") {
        const eff = data.trackerEffect as
          | {
              movedToCompany?: string;
              markedFormerCount?: number;
              signalsLogged?: number;
            }
          | undefined;
        setNotice(
          `Updated company to ${eff?.movedToCompany ?? "new company"}${eff?.markedFormerCount ? `, marked Former on ${eff.markedFormerCount} Gold List account(s)` : ""}${eff?.signalsLogged ? `, logged ${eff.signalsLogged} Leadership Change signal(s)` : ""}.`,
        );
      } else if (decision === "add_gold_list_contact") {
        const eff = data.trackerEffect as
          | { fullName?: string; companyName?: string; signalLogged?: boolean }
          | undefined;
        setNotice(
          `Added ${eff?.fullName ?? "contact"} to ${eff?.companyName ?? "Gold List"}${eff?.signalLogged ? " and logged a Leadership Change signal" : ""}.`,
        );
      } else if (decision === "accept_live_folk_to_tracker") {
        setNotice("Updated Tracker with live Folk values.");
      } else if (decision === "reject") {
        setNotice(
          isFolkDriftProposal(proposal)
            ? "Kept existing Tracker value and dismissed conflict."
            : isBreakfastStatusChangeProposal(proposal) && proposal.status === "conflict"
              ? "Kept current breakfast invite status."
              : "Item dismissed.",
        );
      } else if (data.trackerEffect?.carryForward) {
        const cf = data.trackerEffect.carryForward as {
          carriedEvents?: Array<{ title: string }>;
          queuedLocales?: string[];
          removedEvents?: Array<{ title: string }>;
          removedQueuedLocales?: string[];
        };
        const carried = cf.carriedEvents?.map((e) => e.title) ?? [];
        const queued = cf.queuedLocales ?? [];
        const removed = cf.removedEvents?.map((e) => e.title) ?? [];
        const removedQueued = cf.removedQueuedLocales ?? [];
        const parts: string[] = ["Invitee status updated."];
        if (carried.length > 0) parts.push(`Carried forward to: ${carried.join(", ")}.`);
        if (queued.length > 0) parts.push(`Queued for next event in: ${queued.join(", ")}.`);
        if (removed.length > 0) parts.push(`Removed provisional carry-forward from: ${removed.join(", ")}.`);
        if (removedQueued.length > 0) parts.push(`Cleared queued carry-forward for: ${removedQueued.join(", ")}.`);
        setNotice(parts.join(" "));
      } else {
        setNotice("Done.");
      }
      router.refresh();
      return true;
    } catch {
      setError("Network error updating proposal");
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function handleAcceptAllLiveFolk() {
    if (visibleFolkDrift.length === 0) return;
    setError(null);
    setNotice(null);
    let appliedCount = 0;
    const total = visibleFolkDrift.length;

    for (let i = 0; i < total; i += 1) {
      const target = visibleFolkDrift[i];
      setBulkAcceptProgress(`Applying ${i + 1}/${total}...`);
      setBusyId(target.id);
      try {
        const res = await fetch(`/api/proposals/${target.id}/review`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            decision: "accept_live_folk_to_tracker",
            expectedPayloadHash: target.payloadHash,
            reviewNote: reviewNotes[target.id] || null,
          }),
        });
        const data = await res.json();
        if (data.proposal) {
          updateProposalInList(data.proposal);
        }
        if (!res.ok) {
          setError(
            data.error ??
              `Stopped after ${appliedCount} of ${total}: failed on ${target.summary}`,
          );
          break;
        }
        appliedCount += 1;
      } catch {
        setError(`Network error after applying ${appliedCount} of ${total}.`);
        break;
      }
    }

    setBusyId(null);
    setBulkAcceptProgress(null);
    if (appliedCount > 0) {
      setNotice(
        `Updated Tracker from live Folk for ${appliedCount} of ${total} conflict(s).`,
      );
      router.refresh();
    }
  }

  async function startEdit(
    proposal: SerializedProposal,
    mode: "proposal" | "fix_in_folk" = "proposal",
  ) {
    setLinkingProposalId(null);
    setError(null);

    let liveRec = recheckById[proposal.id]?.liveRecord ?? null;
    if (
      (mode === "fix_in_folk" ||
        (mode === "proposal" &&
          proposal.status === "conflict" &&
          proposal.targetSystem === "folk")) &&
      proposal.folkRecordId &&
      !recheckById[proposal.id]
    ) {
      const checked = await handleRecheck(proposal.id);
      if (checked?.notFoundInFolk && mode === "fix_in_folk") {
        return;
      }
      liveRec = checked?.liveRecord ?? null;
    }

    const { form, liveUrls } = extractStructuredFormFromRecord(
      proposal,
      liveRec,
      mode,
    );
    setEditMode(mode);
    setEditingId(proposal.id);
    setEditSummary(proposal.summary);
    setEditChangesText(JSON.stringify(proposal.proposedChangesJson, null, 2));
    setEditForm(form);
    setEditInitialForm(form);
    setEditLiveUrls(liveUrls);
    setShowRawJsonEditor(proposal.targetSystem !== "folk" && mode === "proposal");
  }

  function buildFolkChangesFromForm(
    p: SerializedProposal,
    mode: "proposal" | "fix_in_folk",
  ): Record<string, unknown> {
    if (mode === "fix_in_folk") {
      const patch: Record<string, unknown> = {};
      if (p.entityType === "person") {
        if (editForm.firstName.trim() !== editInitialForm.firstName.trim()) {
          patch.firstName = editForm.firstName.trim() || null;
        }
        if (editForm.lastName.trim() !== editInitialForm.lastName.trim()) {
          patch.lastName = editForm.lastName.trim() || null;
        }
        if (editForm.email.trim() !== editInitialForm.email.trim()) {
          patch.emails = editForm.email.trim() ? [editForm.email.trim()] : [];
        }
        if (editForm.jobTitle.trim() !== editInitialForm.jobTitle.trim()) {
          patch.jobTitle = editForm.jobTitle.trim() || null;
        }
        if (editForm.linkedinUrl.trim() !== editInitialForm.linkedinUrl.trim()) {
          const nonLinkedin = editLiveUrls.filter(
            (u) => !u.toLowerCase().includes("linkedin.com"),
          );
          patch.urls = editForm.linkedinUrl.trim()
            ? [editForm.linkedinUrl.trim(), ...nonLinkedin]
            : nonLinkedin;
        }
        if (editForm.description.trim() !== editInitialForm.description.trim()) {
          patch.description = editForm.description.trim() || null;
        }
      } else if (p.entityType === "company") {
        if (editForm.companyName.trim() !== editInitialForm.companyName.trim()) {
          patch.name = editForm.companyName.trim();
        }
        if (editForm.companyUrl.trim() !== editInitialForm.companyUrl.trim()) {
          const linkedinOnly = editLiveUrls.filter((u) =>
            u.toLowerCase().includes("linkedin.com"),
          );
          const rawUrl = editForm.companyUrl.trim();
          const normalizedUrl =
            rawUrl && !/^https?:\/\//i.test(rawUrl) ? `https://${rawUrl}` : rawUrl;
          patch.urls = normalizedUrl
            ? [normalizedUrl, ...linkedinOnly]
            : linkedinOnly;
        }
        if (
          editForm.companyIndustries.trim() !==
          editInitialForm.companyIndustries.trim()
        ) {
          patch.industries = editForm.companyIndustries
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        }
        if (editForm.description.trim() !== editInitialForm.description.trim()) {
          patch.description = editForm.description.trim() || null;
        }
      }
      return patch;
    }

    // Proposal edit / conflict resolution (preserve internal _ keys)
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p.proposedChangesJson ?? {})) {
      if (k.startsWith("_")) {
        next[k] = v;
      }
    }

    if (p.entityType === "person") {
      if (isCreatePersonProposal(p)) {
        if (editForm.fullName.trim()) next.fullName = editForm.fullName.trim();
        if (editForm.firstName.trim()) next.firstName = editForm.firstName.trim();
        if (editForm.lastName.trim()) next.lastName = editForm.lastName.trim();
        if (Array.isArray(p.proposedChangesJson.companies)) {
          next.companies = p.proposedChangesJson.companies;
        }
        if (Array.isArray(p.proposedChangesJson.groups)) {
          next.groups = p.proposedChangesJson.groups;
        }
      } else {
        if (
          editForm.firstName.trim() !== editInitialForm.firstName.trim() ||
          "firstName" in p.proposedChangesJson
        ) {
          next.firstName = editForm.firstName.trim() || null;
        }
        if (
          editForm.lastName.trim() !== editInitialForm.lastName.trim() ||
          "lastName" in p.proposedChangesJson
        ) {
          next.lastName = editForm.lastName.trim() || null;
        }
      }

      if (
        editForm.email.trim() !== editInitialForm.email.trim() ||
        "emails" in p.proposedChangesJson
      ) {
        next.emails = editForm.email.trim() ? [editForm.email.trim()] : [];
      }
      if (
        editForm.jobTitle.trim() !== editInitialForm.jobTitle.trim() ||
        "jobTitle" in p.proposedChangesJson
      ) {
        next.jobTitle = editForm.jobTitle.trim() || null;
      }
      if (
        editForm.linkedinUrl.trim() !== editInitialForm.linkedinUrl.trim() ||
        "urls" in p.proposedChangesJson
      ) {
        const nonLinkedin = editLiveUrls.filter(
          (u) => !u.toLowerCase().includes("linkedin.com"),
        );
        next.urls = editForm.linkedinUrl.trim()
          ? [editForm.linkedinUrl.trim(), ...nonLinkedin]
          : nonLinkedin;
      }
      if (
        editForm.description.trim() !== editInitialForm.description.trim() ||
        "description" in p.proposedChangesJson
      ) {
        next.description = editForm.description.trim() || null;
      }
    } else if (p.entityType === "company") {
      if (
        editForm.companyName.trim() &&
        (editForm.companyName.trim() !== editInitialForm.companyName.trim() ||
          "name" in p.proposedChangesJson)
      ) {
        next.name = editForm.companyName.trim();
      }
      if (
        editForm.companyUrl.trim() !== editInitialForm.companyUrl.trim() ||
        "urls" in p.proposedChangesJson
      ) {
        const linkedinOnly = editLiveUrls.filter((u) =>
          u.toLowerCase().includes("linkedin.com"),
        );
        const rawUrl = editForm.companyUrl.trim();
        const normalizedUrl =
          rawUrl && !/^https?:\/\//i.test(rawUrl) ? `https://${rawUrl}` : rawUrl;
        next.urls = normalizedUrl
          ? [normalizedUrl, ...linkedinOnly]
          : linkedinOnly;
      }
      if (
        editForm.companyIndustries.trim() !==
          editInitialForm.companyIndustries.trim() ||
        "industries" in p.proposedChangesJson
      ) {
        next.industries = editForm.companyIndustries
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      }
      if (
        editForm.description.trim() !== editInitialForm.description.trim() ||
        "description" in p.proposedChangesJson
      ) {
        next.description = editForm.description.trim() || null;
      }
    }

    return next;
  }

  async function searchExistingFolk(
    queryText: string,
    mode: "create_duplicate" | "broken_person" | "broken_company" = linkingMode,
  ) {
    setError(null);
    setFolkSearchLoading(true);
    try {
      if (mode === "broken_company") {
        const res = await fetch(
          `/api/folk/companies?q=${encodeURIComponent(queryText.trim())}`,
        );
        const data = await res.json();
        if (!res.ok) {
          setError(data.error ?? "Failed to search Folk companies");
          return;
        }
        setFolkCompanyResults(data.companies ?? []);
      } else {
        const res = await fetch(
          `/api/folk/people?q=${encodeURIComponent(queryText.trim())}`,
        );
        const data = await res.json();
        if (!res.ok) {
          setError(data.error ?? "Failed to search Folk contacts");
          return;
        }
        setFolkSearchResults(data.people ?? []);
      }
    } catch {
      setError("Network error searching Folk CRM");
    } finally {
      setFolkSearchLoading(false);
    }
  }

  async function openLinkExistingPicker(proposal: SerializedProposal) {
    if (linkingProposalId === proposal.id) {
      setLinkingProposalId(null);
      return;
    }
    setEditingId(null);
    const broken = isBrokenFolkLinkProposal(proposal);
    const nextMode: "create_duplicate" | "broken_person" | "broken_company" = broken
      ? proposal.entityType === "company"
        ? "broken_company"
        : "broken_person"
      : "create_duplicate";

    setLinkingProposalId(proposal.id);
    setLinkingMode(nextMode);

    let defaultQuery = "";
    if (nextMode === "broken_company") {
      defaultQuery =
        typeof proposal.baseSnapshotJson.name === "string"
          ? proposal.baseSnapshotJson.name.trim()
          : "";
    } else {
      const rawName =
        typeof proposal.proposedChangesJson.fullName === "string"
          ? proposal.proposedChangesJson.fullName.trim()
          : typeof proposal.baseSnapshotJson.fullName === "string"
            ? proposal.baseSnapshotJson.fullName.trim()
            : "";
      const tokens = rawName.split(/\s+/).filter(Boolean);
      defaultQuery = tokens.length >= 2 ? tokens[tokens.length - 1] : rawName;
    }

    setFolkSearchQuery(defaultQuery);
    setFolkSearchResults([]);
    setFolkCompanyResults([]);
    await searchExistingFolk(defaultQuery, nextMode);
  }

  async function handleLinkExistingFolk(
    proposal: SerializedProposal,
    person: ExistingFolkPersonOption,
    decision: "link_existing_folk_person" | "relink_broken_folk_link" = "link_existing_folk_person",
  ) {
    setError(null);
    setNotice(null);
    setBusyId(proposal.id);
    try {
      const res = await fetch(`/api/proposals/${proposal.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          expectedPayloadHash: proposal.payloadHash,
          reviewNote: reviewNotes[proposal.id] || null,
          existingFolkPerson: person,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to link existing Folk record");
        return;
      }
      if (data.proposal) {
        updateProposalInList(data.proposal);
      }
      setLinkingProposalId(null);
      setDuplicateMatchesById((prev) => {
        if (!(proposal.id in prev)) return prev;
        const next = { ...prev };
        delete next[proposal.id];
        return next;
      });
      setNotice(
        decision === "relink_broken_folk_link"
          ? `Relinked broken record to Folk contact ${person.fullName}.`
          : `Linked to existing Folk contact ${person.fullName} (and added to target breakfast if attached).`,
      );
      router.refresh();
    } catch {
      setError("Network error linking existing Folk contact");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRelinkBrokenCompany(
    proposal: SerializedProposal,
    company: ExistingFolkCompanyOption,
  ) {
    setError(null);
    setNotice(null);
    setBusyId(proposal.id);
    try {
      const res = await fetch(`/api/proposals/${proposal.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "relink_broken_folk_link",
          expectedPayloadHash: proposal.payloadHash,
          reviewNote: reviewNotes[proposal.id] || null,
          existingFolkCompany: {
            folkCompanyId: company.folkCompanyId,
            name: company.name,
            domain: company.domain,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to relink Folk company");
        return;
      }
      if (data.proposal) {
        updateProposalInList(data.proposal);
      }
      setLinkingProposalId(null);
      setNotice(`Relinked broken company to ${company.name} in Folk.`);
      router.refresh();
    } catch {
      setError("Network error relinking Folk company");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveEdit(proposal: SerializedProposal) {
    setError(null);
    setBusyId(proposal.id);
    try {
      const parsedChanges = showRawJsonEditor
        ? (JSON.parse(editChangesText) as Record<string, unknown>)
        : buildFolkChangesFromForm(proposal, editMode);

      if (editMode === "fix_in_folk") {
        if (Object.keys(parsedChanges).length === 0) {
          setError("Change at least one field before saving to Folk.");
          setBusyId(null);
          return;
        }
        const ok = await handleDecision(proposal, "fix_in_folk", {
          folkPatch: parsedChanges,
        });
        if (ok) {
          setEditingId(null);
        }
        return;
      }

      const res = await fetch(`/api/proposals/${proposal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: editSummary,
          proposedChangesJson: parsedChanges,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to update proposal");
        return;
      }
      updateProposalInList(data.proposal);
      setEditingId(null);
      setNotice("Saved changes.");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof SyntaxError
          ? "Proposed changes JSON is invalid"
          : "Network error saving proposal edit",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateMissingContact(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const proposedChangesJson: Record<string, unknown> = {
        _operation: "create_person",
        fullName: newFullName.trim(),
        ...(newJobTitle.trim() ? { jobTitle: newJobTitle.trim() } : {}),
        ...(newEmail.trim() ? { emails: [newEmail.trim()] } : {}),
        ...(newLinkedin.trim() ? { urls: [newLinkedin.trim()] } : {}),
      };
      const res = await fetch("/api/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetSystem: "folk",
          entityType: "person",
          entityId: `new:${crypto.randomUUID()}`,
          folkRecordId: null,
          summary: `Create Folk person: ${newFullName.trim()}`,
          proposedChangesJson,
          baseSnapshotJson: {},
          sourceNote:
            newSourceNote.trim() || "Flagged in Review Queue for Folk creation",
          factType: "verified",
          evidenceDate: new Date().toISOString(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create proposal");
        return;
      }
      setProposals((prev) => [data.proposal, ...prev]);
      setShowNewModal(false);
      setNewFullName("");
      setNewEmail("");
      setNewJobTitle("");
      setNewLinkedin("");
      setNewSourceNote("");
      setTab("pending_review");
      setNotice("Added missing contact to Review Queue awaiting founder approval.");
      router.refresh();
    } catch {
      setError("Network error submitting proposal");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-accent" />
            <h1 className="text-2xl font-semibold tracking-tight">
              Review Queue &amp; Folk Conflicts
            </h1>
          </div>
          <p className="text-sm text-muted mt-1">
            Approve or edit proposed Folk updates, resolve side-by-side sync
            conflicts, and review contacts not yet linked in Folk.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/warm-list/reconcile"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-foreground hover:border-accent"
          >
            Warm List Reconciliation →
          </Link>
          <button
            type="button"
            disabled={!dbReady}
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-foreground hover:border-accent disabled:opacity-40"
          >
            <UserPlus className="h-3.5 w-3.5 text-accent" />
            Flag Missing Contact
          </button>
          <button
            type="button"
            disabled={!dbReady || !folkConfigured || reconciling}
            title="Compare all linked people and companies against Folk, auto-fill blanks, and flag mismatches, job moves, or new Gold List contacts (auto-runs daily at 07:00 UK)"
            onClick={handleRunReconcile}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${reconciling ? "animate-spin" : ""}`}
            />
            {reconciling ? "Checking Folk..." : "Check Folk for Changes"}
          </button>
        </div>
      </div>

      {breakfastReplies === null ? (
        <p role="alert">Could not load breakfast replies. Check This Week → Risks before chasing.</p>
      ) : breakfastReplies?.length ? (
        <section id="breakfast-replies" className="space-y-3">
          <h2 className="font-semibold">Breakfast replies to review · {breakfastReplies.length}</h2>
          <p className="text-sm text-muted">
            Shared by both founders. Chases stay paused until you review each reply.
            If there’s a matching proposal below, use Approve &amp; Apply there or review the reply here.
          </p>
          {breakfastReplies.map(reply => (
            <WeeklyReply key={reply.invitationId + ":" + reply.version} reply={reply}
              onReviewed={async message => { setNotice(message); router.refresh(); }} />
          ))}
        </section>
      ) : null}

      {(() => {
        const newBriefResponses = briefResponses.filter(
          (r) => r.reviewStatus === "new",
        );
        if (newBriefResponses.length === 0) return null;
        return (
          <section id="brief-responses" className="space-y-3">
            <h2 className="font-semibold">
              Brief responses to review · {newBriefResponses.length}
            </h2>
            <p className="text-sm text-muted">
              Reactions, open answers, and messages sent from live prospect
              briefs. Review each one before following up directly.
            </p>
            {newBriefResponses.map((item) => (
              <BriefResponseItem
                key={item.id}
                item={item}
                onUpdated={(message) => {
                  setNotice(message);
                  router.refresh();
                }}
              />
            ))}
          </section>
        );
      })()}

      <SyncDetails health={syncHealth} latest={lastRun}>
      <div
        className={`rounded-xl border p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
          !lastRun
            ? "border-border bg-surface text-muted"
            : lastRun.status === "succeeded" && !syncHealth?.isOverdue
              ? "border-success/30 bg-success/10 text-foreground"
              : "border-warning/40 bg-warning/10 text-warning"
        }`}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium flex items-center gap-1.5">
              {lastRun?.status === "succeeded" && !syncHealth?.isOverdue ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-success" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              <span>
                Folk Reconciliation:{" "}
                {lastRun ? lastRun.status.toUpperCase() : "NOT RUN YET"}
              </span>
            </p>
            {syncHealth?.isOverdue && (
              <span className="rounded-full border border-warning/40 bg-warning/15 px-2 py-0.5 text-[10px] font-medium text-warning">
                Overdue (&gt;26h since last complete run)
              </span>
            )}
          </div>
          {lastRun ? (
            <p className="text-muted">
              Latest (
              {lastRun.triggerMode === "automatic"
                ? "automatic"
                : lastRun.triggerMode === "manual"
                  ? "manual"
                  : "historical · trigger unknown"}
              ): checked{" "}
              {lastRun.recordsRead} linked record(s) at{" "}
              {new Date(lastRun.finishedAt ?? lastRun.startedAt).toLocaleString(
                "en-GB",
              )}
              {lastRun.visibilityGapNote ? ` · ${lastRun.visibilityGapNote}` : ""}
              {lastRun.errorSummary ? ` · Errors: ${lastRun.errorSummary}` : ""}
            </p>
          ) : (
            <p className="text-muted">
              Click <strong>Check Folk for Changes</strong> to compare linked
              people and companies against live Folk CRM records.
            </p>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-muted">
            <span>
              Last automatic (07:00 UK):{" "}
              {syncHealth?.lastAutoRun ? (
                <strong className="text-foreground">
                  {syncHealth.lastAutoRun.status.toUpperCase()} ·{" "}
                  {new Date(
                    syncHealth.lastAutoRun.finishedAt ??
                      syncHealth.lastAutoRun.startedAt,
                  ).toLocaleString("en-GB")}
                </strong>
              ) : (
                <span className="text-warning">none recorded yet</span>
              )}
            </span>
            <span>
              Last manual:{" "}
              {syncHealth?.lastManualRun ? (
                <strong className="text-foreground">
                  {syncHealth.lastManualRun.status.toUpperCase()} ·{" "}
                  {new Date(
                    syncHealth.lastManualRun.finishedAt ??
                      syncHealth.lastManualRun.startedAt,
                  ).toLocaleString("en-GB")}
                </strong>
              ) : (
                "none yet"
              )}
            </span>
          </div>
        </div>
        <span className="text-[11px] text-muted shrink-0">
          Schedule: 07:00 UK
        </span>
      </div>

      </SyncDetails>

      {/* Collapsible Folk Safety Rules summary */}
      <details className="rounded-xl border border-border bg-surface p-4 text-xs">
        <summary className="cursor-pointer select-none font-medium text-foreground flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-accent shrink-0" />
          <span>How changes to Folk are approved</span>
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 text-muted leading-relaxed">
          <div className="space-y-1.5">
            <p className="font-semibold text-foreground">Only 2 places can write to Folk (zero deletes ever)</p>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Review Queue approvals:</strong> creating a new person or updating allowlisted person/company fields (only after a founder clicks Approve &amp; Apply).
              </li>
              <li>
                <strong>Gold List opt-in logging:</strong> appending an interaction note when a founder explicitly ticks <em>Also log to Folk</em>.
              </li>
              <li>
                <strong>Never writes to Folk:</strong> Breakfasts edits/imports, Do Not Contact flags, Sync Checks, and AI agents (agents can only queue proposals here).
              </li>
            </ul>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold text-foreground">Automated safety guards</p>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Only founders can approve changes.</strong> Editing a proposal requires fresh approval.
              </li>
              <li>
                <strong>Pre-create duplicate guard:</strong> new-contact proposals check Folk by email &amp; full name right before creating so duplicates move to Data Conflicts.
              </li>
              <li>
                <strong>Pre-update drift check &amp; daily reconciliation:</strong> field updates abort on live Folk changes; daily 07:00 UK reconciliation flags external Folk edits.
              </li>
            </ul>
          </div>
        </div>
      </details>

      {error && (
        <div className="rounded-xl border border-danger/40 bg-danger/10 p-3.5 text-xs text-danger">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-success/40 bg-success/10 p-3.5 text-xs text-success">
          {notice}
        </div>
      )}

      {founders.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {meFirst(founders, currentFounderUserId).map((f) => {
            const activeCount = proposals.filter(
              (p) =>
                ["pending_review", "conflict", "approved"].includes(p.status) &&
                matchesProposalOwnerFilter(contextById[p.id]?.ownerUserIds, f.id),
            ).length;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => selectOwnerFilter(f.id)}
                className={`rounded-lg border px-3 py-1 font-medium transition-colors ${
                  ownerFilter === f.id
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-surface text-muted hover:text-foreground"
                }`}
              >
                {founderLabel(f, currentFounderUserId)} (
                {activeCount})
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => selectOwnerFilter("all")}
            className={`rounded-lg border px-3 py-1 font-medium transition-colors ${
              ownerFilter === "all"
                ? "border-accent bg-accent/15 text-accent"
                : "border-border bg-surface text-muted hover:text-foreground"
            }`}
          >
            Both (
            {
              proposals.filter((p) =>
                ["pending_review", "conflict", "approved"].includes(p.status),
              ).length
            }
            )
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["pending_review", "Pending Review"],
              ["conflict", "Data Conflicts"],
              ...(counts.approved > 0 || tab === "approved"
                ? ([["approved", "Approved · Apply now"]] as Array<
                    [FilterTab, string]
                  >)
                : []),
              ["history", "History"],
            ] as Array<[FilterTab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors ${
                tab === key
                  ? "border-accent bg-accent/15 text-accent"
                  : "border-border bg-surface text-muted hover:text-foreground"
              }`}
            >
              {label} ({counts[key]})
            </button>
          ))}
        </div>

        {tab === "conflict" && visibleFolkDrift.length >= 2 && (
          <button
            type="button"
            disabled={bulkAcceptProgress !== null || busyId !== null}
            onClick={handleAcceptAllLiveFolk}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {bulkAcceptProgress ??
              `Accept All Live Folk Changes (${visibleFolkDrift.length})`}
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2 text-xs">
        <div className="relative flex-1">
          <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, company, field, or note..."
            className="w-full rounded-lg border border-border bg-surface-elevated pl-8 pr-3 py-1.5"
          />
        </div>
        <select
          aria-label="Filter by target system"
          value={targetFilter}
          onChange={(e) =>
            setTargetFilter(e.target.value as "all" | "folk" | "tracker")
          }
          className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
        >
          <option value="all">All Categories</option>
          <option value="folk">Folk Updates &amp; New Contacts</option>
          <option value="tracker">Data Issues, Drift &amp; Breakfast Status</option>
        </select>
      </div>

      {visibleProposals.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center text-sm text-muted">
          No items match this view. Check the other tabs or change the filters.
        </div>
      ) : (
        <div className="space-y-4">
          {visibleProposals.map((p) => {
            const recheck = recheckById[p.id];
            const duplicateMatches = duplicateMatchesById[p.id] ?? [];
            const isEditing = editingId === p.id;
            const isDataIssue = isDataIssueProposal(p);
            const isBrokenLink = isBrokenFolkLinkProposal(p);
            const isCreatePerson = isCreatePersonProposal(p);
            const isBreakfastStatusChange = isBreakfastStatusChangeProposal(p);
            const isCompanyMove = isCompanyMoveProposal(p);
            const isNewGoldContact = isNewGoldListContactProposal(p);
            const isFolkDrift = isFolkDriftProposal(p);
            const affectedGoldAccounts = Array.isArray(
              p.proposedChangesJson._affectedGoldAccounts,
            )
              ? (p.proposedChangesJson._affectedGoldAccounts as Array<{
                  goldAccountId: string;
                  companyName: string;
                }>)
              : [];
            const selectedGoldRole =
              goldRoleById[p.id] ??
              (typeof p.proposedChangesJson.roleCategory === "string"
                ? p.proposedChangesJson.roleCategory
                : typeof p.proposedChangesJson._inferredRoleCategory === "string"
                  ? p.proposedChangesJson._inferredRoleCategory
                  : "other");
            const defaultLogSignal = getDefaultLogBuyingSignal(p);
            const logSignalChecked = logSignalById[p.id] ?? defaultLogSignal;
            const isLikelySameBrandMove =
              isCompanyMove &&
              isLikelySameBrandCompanyMove(
                typeof p.baseSnapshotJson?.companyName === "string"
                  ? p.baseSnapshotJson.companyName
                  : null,
                typeof p.proposedChangesJson?.companyName === "string"
                  ? p.proposedChangesJson.companyName
                  : null,
              );
            const categoryMeta = getProposalCategoryMeta(p);
            const historyMeta = getHistoryStatusMeta(p.status);
            const context = contextById[p.id];
            const entityLabel =
              context?.entityLabel ?? getEntityLabelFallback(p.entityType);
            const contactNames = context?.relatedContactNames ?? [];
            const contextLinks = context?.links ?? [];
            const canAct = ["pending_review", "conflict", "approved"].includes(
              p.status,
            );

            const { rows: diffRows, unchangedFieldCount } =
              getProposalDiffRows(p);
            const snapshotFields = getSnapshotDisplayFields(p.baseSnapshotJson);

            const warningSourceMeta = [
              typeof p.proposedChangesJson.sourceTab === "string"
                ? p.proposedChangesJson.sourceTab
                : null,
              typeof p.proposedChangesJson.companyName === "string"
                ? p.proposedChangesJson.companyName
                : null,
            ].filter(Boolean);

            const warningText =
              typeof p.proposedChangesJson.warningOrGap === "string"
                ? p.proposedChangesJson.warningOrGap
                : null;

            const livePersonCompany =
              recheck?.liveRecord &&
              Array.isArray(recheck.liveRecord.companies) &&
              recheck.liveRecord.companies[0] &&
              typeof recheck.liveRecord.companies[0] === "object"
                ? (recheck.liveRecord.companies[0] as { name?: string }).name ??
                  null
                : null;

            return (
              <div
                key={p.id}
                className="rounded-xl border border-border bg-surface p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${categoryMeta.className}`}
                      >
                        {categoryMeta.label}
                      </span>
                      <span className="rounded-full px-2 py-0.5 text-[11px] font-medium border border-border bg-surface-elevated text-muted">
                        {entityLabel}
                      </span>
                      {tab === "history" && (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${historyMeta.className}`}
                        >
                          {historyMeta.label}
                        </span>
                      )}
                      {warningSourceMeta.length > 0 && (
                        <span className="text-[11px] text-muted">
                          {warningSourceMeta.join(" · ")}
                        </span>
                      )}
                    </div>

                    <h2 className="text-base font-semibold text-foreground">
                      {p.summary}
                    </h2>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                      {p.evidenceDate && (
                        <span>
                          Flagged:{" "}
                          {new Date(p.evidenceDate).toLocaleDateString("en-GB")}
                        </span>
                      )}
                      <details className="text-[11px]">
                        <summary className="cursor-pointer hover:text-foreground select-none">
                          Technical details
                        </summary>
                        <span className="ml-2 font-mono">
                          Status: {p.status} · {p.targetSystem}/{p.entityType} (
                          {p.factType}) · Record: {p.folkRecordId ?? p.entityId}{" "}
                          · Hash: {p.payloadHash.slice(0, 12)}
                        </span>
                      </details>
                    </div>

                    {(contactNames.length > 0 || contextLinks.length > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                        {contactNames.length > 0 && (
                          <span className="text-muted mr-1">
                            {p.entityType === "company" ? "Contacts:" : "Contact:"}{" "}
                            <span className="text-foreground font-medium">
                              {contactNames.slice(0, 4).join(", ")}
                              {contactNames.length > 4
                                ? ` +${contactNames.length - 4} more`
                                : ""}
                            </span>
                          </span>
                        )}
                        {contextLinks.map((link) => (
                          <Link
                            key={link.href}
                            href={link.href}
                            className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 py-0.5 text-accent hover:border-accent hover:underline"
                          >
                            {link.label}
                            <span aria-hidden="true">→</span>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>

                  {p.sourceUrl && (() => {
                    const sourceLink = normalizeExternalUrl(p.sourceUrl);
                    return sourceLink.href ? (
                      <a
                        href={sourceLink.href}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-accent hover:underline shrink-0"
                      >
                        Source <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : sourceLink.isInvalid ? (
                      <span
                        title={`Invalid source URL: ${sourceLink.raw ?? ""}`}
                        className="text-xs text-warning shrink-0"
                      >
                        Invalid Source URL
                      </span>
                    ) : null;
                  })()}
                </div>

                {(p.sourceNote || warningText) && (
                  <p className="text-xs text-foreground/90 bg-surface-elevated rounded-lg px-3 py-2 border border-border">
                    {warningText && !p.sourceNote?.includes(warningText)
                      ? warningText
                      : p.sourceNote ?? warningText}
                  </p>
                )}

                {p.applyError && (
                  <div className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-xs text-danger flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>{p.applyError}</span>
                  </div>
                )}

                {isEditing ? (
                  <div className="space-y-3 rounded-lg border border-accent/40 bg-surface-elevated p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-foreground">
                        {editMode === "fix_in_folk"
                          ? `Update ${p.entityType === "company" ? "Company" : "Contact"} Directly in Folk CRM`
                          : p.status === "conflict"
                            ? "Resolve Values Before Applying"
                            : "Edit Proposed Changes"}
                      </p>
                      {(p.targetSystem === "folk" || editMode === "fix_in_folk") && (
                        <button
                          type="button"
                          onClick={() => setShowRawJsonEditor((prev) => !prev)}
                          className="text-[11px] text-muted hover:text-foreground underline"
                        >
                          {showRawJsonEditor ? "Use Simple Form" : "Advanced: Edit raw JSON"}
                        </button>
                      )}
                    </div>

                    {editMode === "proposal" && (
                      <div className="space-y-1">
                        <label className="text-xs text-muted block">Summary</label>
                        <input
                          type="text"
                          value={editSummary}
                          onChange={(e) => setEditSummary(e.target.value)}
                          className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                        />
                      </div>
                    )}

                    {showRawJsonEditor ? (
                      <div className="space-y-1">
                        <label className="text-xs text-muted block">
                          {p.status === "conflict"
                            ? "Resolved Values (JSON)"
                            : "Proposed Changes (JSON)"}
                        </label>
                        <textarea
                          rows={5}
                          value={editChangesText}
                          onChange={(e) => setEditChangesText(e.target.value)}
                          className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs font-mono text-foreground"
                        />
                      </div>
                    ) : p.entityType === "company" ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-xs text-muted block">Company Name</label>
                          <input
                            type="text"
                            value={editForm.companyName}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                companyName: e.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs text-muted block">Website URL</label>
                          <input
                            type="text"
                            value={editForm.companyUrl}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                companyUrl: e.target.value,
                              }))
                            }
                            placeholder="https://example.com"
                            className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                          />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <label className="text-xs text-muted block">
                            Industries (comma-separated)
                          </label>
                          <input
                            type="text"
                            value={editForm.companyIndustries}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                companyIndustries: e.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                          />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <label className="text-xs text-muted block">
                            Notes / Description
                          </label>
                          <textarea
                            rows={2}
                            value={editForm.description}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                description: e.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {isCreatePerson && editMode === "proposal" ? (
                          <div className="space-y-1 sm:col-span-2">
                            <label className="text-xs text-muted block">Full Name</label>
                            <input
                              type="text"
                              value={editForm.fullName}
                              onChange={(e) =>
                                setEditForm((prev) => ({
                                  ...prev,
                                  fullName: e.target.value,
                                }))
                              }
                              className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                            />
                          </div>
                        ) : (
                          <>
                            <div className="space-y-1">
                              <label className="text-xs text-muted block">First Name</label>
                              <input
                                type="text"
                                value={editForm.firstName}
                                onChange={(e) =>
                                  setEditForm((prev) => ({
                                    ...prev,
                                    firstName: e.target.value,
                                  }))
                                }
                                className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs text-muted block">Last Name</label>
                              <input
                                type="text"
                                value={editForm.lastName}
                                onChange={(e) =>
                                  setEditForm((prev) => ({
                                    ...prev,
                                    lastName: e.target.value,
                                  }))
                                }
                                className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                              />
                            </div>
                          </>
                        )}
                        <div className="space-y-1">
                          <label className="text-xs text-muted block">Email</label>
                          <input
                            type="email"
                            value={editForm.email}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                email: e.target.value,
                              }))
                            }
                            placeholder="name@company.com"
                            className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs text-muted block">Job Title</label>
                          <input
                            type="text"
                            value={editForm.jobTitle}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                jobTitle: e.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                          />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <label className="text-xs text-muted block">LinkedIn URL</label>
                          <input
                            type="url"
                            value={editForm.linkedinUrl}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                linkedinUrl: e.target.value,
                              }))
                            }
                            placeholder="https://www.linkedin.com/in/..."
                            className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                          />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <label className="text-xs text-muted block">
                            Notes / Description
                          </label>
                          <textarea
                            rows={2}
                            value={editForm.description}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                description: e.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {editMode === "fix_in_folk" ? (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => handleSaveEdit(p)}
                          className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                        >
                          Save Update to Folk
                        </button>
                      ) : p.status === "conflict" && p.targetSystem === "folk" ? (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={async () => {
                            try {
                              const resolved = showRawJsonEditor
                                ? (JSON.parse(editChangesText) as Record<
                                    string,
                                    unknown
                                  >)
                                : buildFolkChangesFromForm(p, "proposal");
                              const refreshedBase =
                                recheck?.liveRecord ?? p.baseSnapshotJson;
                              const ok = await handleDecision(
                                p,
                                "resolve_conflict_apply",
                                {
                                  resolvedChangesJson: resolved,
                                  refreshedBaseSnapshotJson: refreshedBase,
                                },
                              );
                              if (ok) setEditingId(null);
                            } catch {
                              setError("Resolved values are invalid");
                            }
                          }}
                          className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                        >
                          Resolve &amp; Apply to Folk
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => handleSaveEdit(p)}
                          className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                        >
                          Save Changes
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-border px-3 py-1.5 text-xs text-muted hover:text-foreground"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : isDataIssue ? (
                  recheck?.liveRecord ? (
                    <div className="rounded-lg border border-border bg-surface-elevated p-3 text-xs space-y-1.5">
                      <p className="font-medium text-accent">
                        Current Live Folk Profile
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-muted">
                        <div>
                          Email:{" "}
                          <span className="text-foreground">
                            {formatFriendlyValue(
                              "emails",
                              recheck.liveRecord.emails,
                            )}
                          </span>
                        </div>
                        <div>
                          Job Title:{" "}
                          <span className="text-foreground">
                            {formatFriendlyValue(
                              "jobTitle",
                              recheck.liveRecord.jobTitle,
                            )}
                          </span>
                        </div>
                        {livePersonCompany && (
                          <div>
                            Company:{" "}
                            <span className="text-foreground">
                              {livePersonCompany}
                            </span>
                          </div>
                        )}
                        <div>
                          URLs:{" "}
                          <span className="text-foreground break-all">
                            {renderFriendlyValue("urls", recheck.liveRecord.urls)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : null
                ) : isBrokenLink ? (
                  <div className="rounded-lg border border-border bg-surface-elevated p-3 text-xs space-y-1.5">
                    <p className="font-medium text-foreground">
                      Stored Tracker Details (Folk link missing — HTTP 404)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-muted">
                      {snapshotFields.map((field) => (
                        <div key={field} className="break-all">
                          {formatFieldLabel(field)}:{" "}
                          <span className="text-foreground">
                            {renderFriendlyValue(
                              field,
                              p.baseSnapshotJson?.[field],
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : isNewGoldContact ? (
                  <div className="rounded-lg border border-border bg-surface-elevated p-3.5 text-xs space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-muted">
                      <div>
                        Name:{" "}
                        <span className="text-foreground font-medium">
                          {formatFriendlyValue(
                            "fullName",
                            p.proposedChangesJson.fullName,
                          )}
                        </span>
                      </div>
                      <div>
                        Company:{" "}
                        <span className="text-foreground font-medium">
                          {formatFriendlyValue(
                            "companyName",
                            p.proposedChangesJson._companyName,
                          )}
                        </span>
                      </div>
                      <div>
                        Job Title:{" "}
                        <span className="text-foreground">
                          {formatFriendlyValue(
                            "jobTitle",
                            p.proposedChangesJson.jobTitle,
                          )}
                        </span>
                      </div>
                      <div>
                        Email:{" "}
                        <span className="text-foreground">
                          {formatFriendlyValue(
                            "email",
                            p.proposedChangesJson.email,
                          )}
                        </span>
                      </div>
                      {typeof p.proposedChangesJson.linkedinUrl === "string" &&
                        p.proposedChangesJson.linkedinUrl && (() => {
                          const linkedIn = normalizeLinkedinUrl(
                            p.proposedChangesJson.linkedinUrl,
                          );
                          return (
                            <div className="sm:col-span-2 break-all">
                              LinkedIn:{" "}
                              {linkedIn.href ? (
                                <a
                                  href={linkedIn.href}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-accent hover:underline"
                                >
                                  {p.proposedChangesJson.linkedinUrl}
                                </a>
                              ) : (
                                <span className="text-warning">
                                  {p.proposedChangesJson.linkedinUrl} (invalid URL)
                                </span>
                              )}
                            </div>
                          );
                        })()}
                    </div>

                    {canAct && (
                      <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-border">
                        <label className="inline-flex items-center gap-2 text-muted">
                          <span>Gold List Role:</span>
                          <select
                            value={selectedGoldRole}
                            onChange={(e) =>
                              setGoldRoleById((prev) => ({
                                ...prev,
                                [p.id]: e.target.value,
                              }))
                            }
                            className="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs text-foreground"
                          >
                            {Object.entries(GOLD_ROLE_LABELS).map(
                              ([val, lbl]) => (
                                <option key={val} value={val}>
                                  {lbl}
                                </option>
                              ),
                            )}
                          </select>
                        </label>
                        <label className="inline-flex items-center gap-2 text-foreground cursor-pointer">
                          <input
                            type="checkbox"
                            checked={logSignalChecked}
                            onChange={(e) =>
                              setLogSignalById((prev) => ({
                                ...prev,
                                [p.id]: e.target.checked,
                              }))
                            }
                            className="rounded border-border"
                          />
                          <span>
                            Log Leadership Change buying signal (only tick if
                            newly hired/promoted)
                          </span>
                        </label>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-surface-elevated text-muted border-b border-border">
                          <tr>
                            <th className="px-3 py-2 font-medium">Field</th>
                            <th className="px-3 py-2 font-medium">
                              {isFolkDrift || isCompanyMove
                                ? "In Tracker"
                                : isBreakfastStatusChange
                                  ? "Current Status"
                                  : "Before"}
                            </th>
                            <th className="px-3 py-2 font-medium">
                              {isFolkDrift || isCompanyMove
                                ? "In Folk (Live)"
                                : "Proposed"}
                            </th>
                            {recheck?.liveRecord && (
                              <th className="px-3 py-2 font-medium text-accent">
                                Live Folk Now
                              </th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {diffRows.map((row) => {
                            const liveConflict = recheck?.conflicts.find(
                              (c) => c.field === row.field,
                            );
                            return (
                              <tr key={row.field}>
                                <td className="px-3 py-2 font-medium text-foreground">
                                  {formatFieldLabel(row.field)}
                                </td>
                                <td className="px-3 py-2 text-muted break-all">
                                  {renderFriendlyValue(
                                    row.field,
                                    row.beforeValue,
                                  )}
                                </td>
                                <td className="px-3 py-2 text-foreground font-medium break-all">
                                  {!row.hasProposedValue ? (
                                    <span className="text-muted italic font-normal">
                                      Unchanged
                                    </span>
                                  ) : row.isClearingValue ? (
                                    <span className="inline-flex items-center rounded bg-danger/15 px-1.5 py-0.5 text-[11px] font-medium text-danger">
                                      {isFolkDrift || isCompanyMove
                                        ? "Blank in Folk"
                                        : "Will clear value"}
                                    </span>
                                  ) : (
                                    renderFriendlyValue(
                                      row.field,
                                      row.proposedValue,
                                    )
                                  )}
                                </td>
                                {recheck?.liveRecord && (
                                  <td
                                    className={`px-3 py-2 break-all ${
                                      liveConflict
                                        ? "text-danger font-medium"
                                        : "text-success"
                                    }`}
                                  >
                                    {renderFriendlyValue(
                                      row.field,
                                      recheck.liveRecord[row.field],
                                    )}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {unchangedFieldCount > 0 &&
                      !isFolkDrift &&
                      !isCompanyMove && (
                        <p className="text-[11px] text-muted">
                          Other fields on this record are unchanged and will not
                          be modified.
                        </p>
                      )}

                    {isCompanyMove && affectedGoldAccounts.length > 0 && canAct && (
                      <div className="rounded-lg border border-warning/30 bg-warning/5 px-3.5 py-2.5 text-xs space-y-2">
                        {isLikelySameBrandMove && (
                          <p className="text-warning font-medium">
                            Possible Folk duplicate or subsidiary company (e.g.
                            Hiscox UK vs Hiscox) — double-check before marking
                            Former or logging a departure signal.
                          </p>
                        )}
                        <p className="text-foreground">
                          Applying this move will mark them{" "}
                          <strong>Former</strong> on{" "}
                          <span className="font-semibold">
                            {affectedGoldAccounts
                              .map((ga) => ga.companyName)
                              .join(", ")}
                          </span>
                          .
                        </p>
                        <label className="inline-flex items-center gap-2 text-foreground cursor-pointer">
                          <input
                            type="checkbox"
                            checked={logSignalChecked}
                            onChange={(e) =>
                              setLogSignalById((prev) => ({
                                ...prev,
                                [p.id]: e.target.checked,
                              }))
                            }
                            className="rounded border-border"
                          />
                          <span>
                            Log Leadership Change buying signal on Gold List
                            account
                          </span>
                        </label>
                      </div>
                    )}
                  </>
                )}

                {recheck?.note && (
                  <p
                    className={`text-xs ${
                      recheck.notFoundInFolk ? "text-danger font-medium" : "text-muted"
                    }`}
                  >
                    {recheck.note}
                  </p>
                )}

                {duplicateMatches.length > 0 && (
                  <div className="rounded-lg border border-warning/40 bg-warning/10 p-3.5 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-warning">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>
                        Possible existing Folk contact{duplicateMatches.length > 1 ? "s" : ""} found — link one to avoid creating a duplicate
                      </span>
                    </div>
                    <div className="divide-y divide-border rounded-lg border border-border bg-surface">
                      {duplicateMatches.map((match) => (
                        <div
                          key={match.folkPersonId}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-foreground">
                                {match.fullName}
                                {match.companyName ? ` — ${match.companyName}` : ""}
                              </span>
                              <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-mono text-warning">
                                matched by {match.matchReason}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted truncate">
                              {[match.jobTitle, match.email].filter(Boolean).join(" · ") ||
                                match.folkPersonId}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => handleLinkExistingFolk(p, match)}
                            className="shrink-0 rounded-md border border-accent/40 bg-accent/15 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent/25"
                          >
                            Link This Contact
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {canAct && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                    <input
                      type="text"
                      value={reviewNotes[p.id] ?? ""}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({
                          ...prev,
                          [p.id]: e.target.value,
                        }))
                      }
                      placeholder="Optional note (only if helpful)..."
                      className="flex-1 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs text-foreground"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      {isDataIssue ? (
                        <>
                          {p.folkRecordId && folkConfigured && !isEditing && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => startEdit(p, "fix_in_folk")}
                              className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                            >
                              <Edit3 className="h-3 w-3" />
                              Fix in Folk…
                            </button>
                          )}
                          {p.folkRecordId && folkConfigured && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => handleRecheck(p.id)}
                              className="rounded-lg border border-border px-3 py-1.5 text-xs text-muted hover:text-foreground"
                            >
                              Check Live Folk
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => handleDecision(p, "mark_resolved")}
                            className="inline-flex items-center gap-1 rounded-lg border border-success/40 bg-success/10 px-3 py-1.5 text-xs font-medium text-success hover:bg-success/20"
                          >
                            <Check className="h-3 w-3" />
                            Mark Resolved
                          </button>
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => handleDecision(p, "reject")}
                            className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs text-danger hover:bg-danger/20"
                          >
                            Dismiss
                          </button>
                        </>
                      ) : isBrokenLink ? (
                        <>
                          {folkConfigured && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => openLinkExistingPicker(p)}
                              className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                            >
                              <Link2 className="h-3 w-3" />
                              Pick Replacement Folk Record
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() =>
                              handleDecision(p, "unlink_broken_folk_link")
                            }
                            className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs text-danger hover:bg-danger/20"
                          >
                            Ignore &amp; Unlink
                          </button>
                        </>
                      ) : (
                        <>
                          {p.targetSystem === "folk" &&
                            (hasRealFolkRecordId(p.folkRecordId) ||
                              (isCreatePerson && folkConfigured)) && (
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => handleRecheck(p.id)}
                                className="rounded-lg border border-border px-3 py-1.5 text-xs text-muted hover:text-foreground"
                              >
                                Check Live Folk
                              </button>
                            )}

                          {isCreatePerson && folkConfigured && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => openLinkExistingPicker(p)}
                              className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent/20"
                            >
                              <Link2 className="h-3 w-3" />
                              Pick Existing Folk Record
                            </button>
                          )}

                          {!isEditing &&
                            !isFolkDrift &&
                            !isCompanyMove &&
                            !isNewGoldContact && (
                            <button
                              type="button"
                              onClick={() => startEdit(p, "proposal")}
                              className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs text-muted hover:text-foreground"
                            >
                              <Edit3 className="h-3 w-3" />
                              {p.status === "conflict" ? "Resolve Fields" : "Edit"}
                            </button>
                          )}

                          {p.status === "pending_review" && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => handleDecision(p, "approve_and_apply")}
                              className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                            >
                              {isCreatePerson
                                ? "Approve & Add to Folk"
                                : p.targetSystem === "folk"
                                  ? "Approve & Apply to Folk"
                                  : "Approve & Apply"}
                            </button>
                          )}

                          {p.status === "conflict" &&
                            p.targetSystem === "folk" &&
                            isCreatePerson && (
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() =>
                                  handleDecision(p, "resolve_conflict_apply", {
                                    resolvedChangesJson: p.proposedChangesJson,
                                    refreshedBaseSnapshotJson: p.baseSnapshotJson,
                                    allowDuplicateCreate: true,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                              >
                                Create New in Folk Anyway
                              </button>
                            )}

                          {p.status === "conflict" &&
                            p.targetSystem === "folk" &&
                            !isCreatePerson &&
                            !recheck?.notFoundInFolk &&
                            !(recheck && recheck.conflicts.length > 0) && (
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() =>
                                  handleDecision(p, "resolve_conflict_apply", {
                                    resolvedChangesJson: p.proposedChangesJson,
                                    refreshedBaseSnapshotJson:
                                      recheck?.liveRecord ?? p.baseSnapshotJson,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                              >
                                {recheck ? "Apply to Folk" : "Retry Apply to Folk"}
                              </button>
                            )}

                          {p.status === "conflict" &&
                            p.targetSystem === "folk" &&
                            !isCreatePerson &&
                            recheck?.liveRecord &&
                            recheck.conflicts.length > 0 &&
                            (() => {
                              const isDescConflict =
                                recheck.conflicts.length === 1 &&
                                recheck.conflicts[0]?.field === "description";
                              const liveDesc =
                                typeof recheck.liveRecord.description === "string"
                                  ? recheck.liveRecord.description.trim()
                                  : "";
                              const proposedDesc =
                                typeof p.proposedChangesJson.description === "string"
                                  ? p.proposedChangesJson.description.trim()
                                  : "";
                              const canAppendDesc =
                                isDescConflict && Boolean(liveDesc) && Boolean(proposedDesc);

                              return (
                                <>
                                  {canAppendDesc && (
                                    <button
                                      type="button"
                                      disabled={busyId === p.id}
                                      onClick={() =>
                                        handleDecision(p, "resolve_conflict_apply", {
                                          resolvedChangesJson: {
                                            ...p.proposedChangesJson,
                                            description: `${liveDesc}\n\n${proposedDesc}`,
                                          },
                                          refreshedBaseSnapshotJson:
                                            recheck.liveRecord!,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                                    >
                                      Append to Folk Notes
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busyId === p.id}
                                    onClick={() =>
                                      handleDecision(p, "resolve_conflict_apply", {
                                        resolvedChangesJson: p.proposedChangesJson,
                                        refreshedBaseSnapshotJson: recheck.liveRecord!,
                                      })
                                    }
                                    className={
                                      canAppendDesc
                                        ? "inline-flex items-center gap-1 rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs font-medium text-warning hover:bg-warning/20"
                                        : "inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                                    }
                                  >
                                    Overwrite Folk with Proposed
                                  </button>
                                </>
                              );
                            })()}

                          {p.status === "approved" && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => handleDecision(p, "apply")}
                              className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                            >
                              {isCreatePerson ? "Add to Folk Now" : "Apply Now"}
                            </button>
                          )}

                          {p.status === "conflict" &&
                            p.targetSystem === "tracker" &&
                            (isCompanyMove ? (
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() =>
                                  handleDecision(p, "apply_company_move", {
                                    logBuyingSignal: logSignalChecked,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                              >
                                {affectedGoldAccounts.length > 0
                                  ? "Apply Move & Mark Former"
                                  : "Update Company"}
                              </button>
                            ) : isNewGoldContact ? (
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() =>
                                  handleDecision(p, "add_gold_list_contact", {
                                    roleCategory: selectedGoldRole,
                                    logBuyingSignal: logSignalChecked,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                              >
                                Add to Gold List
                              </button>
                            ) : isBreakfastStatusChange ? (
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() =>
                                  handleDecision(p, "resolve_conflict_apply", {
                                    resolvedChangesJson: p.proposedChangesJson,
                                    refreshedBaseSnapshotJson: p.baseSnapshotJson,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                              >
                                Apply Anyway
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() =>
                                  handleDecision(p, "accept_live_folk_to_tracker")
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90"
                              >
                                Use Folk Value
                              </button>
                            ))}

                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => handleDecision(p, "reject")}
                            className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs text-danger hover:bg-danger/20"
                          >
                            {p.status === "conflict" && p.targetSystem === "tracker"
                              ? isBreakfastStatusChange
                                ? "Keep Current Status"
                                : isNewGoldContact
                                  ? "Dismiss"
                                  : isCompanyMove
                                    ? "Keep Current"
                                    : "Keep Tracker Value"
                              : "Reject"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {linkingProposalId === p.id && (
                  <div className="rounded-lg border border-accent/40 bg-surface-elevated p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-foreground">
                        {linkingMode === "broken_company"
                          ? "Pick Replacement Folk Company"
                          : linkingMode === "broken_person"
                            ? "Pick Replacement Folk Contact (re-links all breakfasts & Gold List references)"
                            : "Link to an Existing Folk Record (adds them without creating a duplicate)"}
                      </p>
                      <button
                        type="button"
                        onClick={() => setLinkingProposalId(null)}
                        className="text-muted hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={folkSearchQuery}
                        onChange={(e) => setFolkSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void searchExistingFolk(folkSearchQuery, linkingMode);
                          }
                        }}
                        placeholder={
                          linkingMode === "broken_company"
                            ? "Search Folk companies by name or domain..."
                            : "Search Folk by name, email, or company..."
                        }
                        className="flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                      />
                      <button
                        type="button"
                        disabled={folkSearchLoading}
                        onClick={() => searchExistingFolk(folkSearchQuery, linkingMode)}
                        className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                      >
                        <Search className="h-3 w-3" />
                        {folkSearchLoading ? "Searching..." : "Search Folk"}
                      </button>
                    </div>

                    {folkSearchLoading ? (
                      <p className="text-xs text-muted">
                        Searching Folk CRM records...
                      </p>
                    ) : linkingMode === "broken_company" ? (
                      folkCompanyResults.length === 0 ? (
                        <p className="text-xs text-muted">
                          No Folk companies matched &ldquo;{folkSearchQuery}&rdquo;.
                        </p>
                      ) : (
                        <div className="max-h-56 overflow-y-auto divide-y divide-border rounded-lg border border-border bg-surface">
                          {folkCompanyResults.map((company) => (
                            <div
                              key={company.folkCompanyId}
                              className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-foreground truncate">
                                  {company.name}
                                </p>
                                <p className="text-[11px] text-muted truncate">
                                  {[company.domain, company.industries.join(", ")]
                                    .filter(Boolean)
                                    .join(" · ") || company.folkCompanyId}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => handleRelinkBrokenCompany(p, company)}
                                className="shrink-0 rounded-md border border-accent/40 bg-accent/15 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent/25"
                              >
                                Link This Company
                              </button>
                            </div>
                          ))}
                        </div>
                      )
                    ) : folkSearchResults.length === 0 ? (
                      <p className="text-xs text-muted">
                        No Folk contacts matched &ldquo;{folkSearchQuery}&rdquo;. Try a
                        shorter name or company.
                      </p>
                    ) : (
                      <div className="max-h-56 overflow-y-auto divide-y divide-border rounded-lg border border-border bg-surface">
                        {folkSearchResults.map((person) => (
                          <div
                            key={person.folkPersonId}
                            className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-foreground truncate">
                                {person.fullName}
                                {person.companyName
                                  ? ` — ${person.companyName}`
                                  : ""}
                              </p>
                              <p className="text-[11px] text-muted truncate">
                                {[person.jobTitle, person.email]
                                  .filter(Boolean)
                                  .join(" · ") || person.folkPersonId}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() =>
                                handleLinkExistingFolk(
                                  p,
                                  person,
                                  linkingMode === "broken_person"
                                    ? "relink_broken_folk_link"
                                    : "link_existing_folk_person",
                                )
                              }
                              className="shrink-0 rounded-md border border-accent/40 bg-accent/15 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent/25"
                            >
                              Link This Contact
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {p.reviewNote && (
                  <p className="text-xs text-muted">
                    Review note: <span className="text-foreground">{p.reviewNote}</span>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                Flag Contact Not in Folk (Requires Approval)
              </h2>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-muted">
              Adds a pending proposal in the Review Queue. Nothing is created in
              Folk until a founder clicks Approve &amp; Add to Folk.
            </p>
            <form onSubmit={handleCreateMissingContact} className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs text-muted block">Full Name *</label>
                <input
                  type="text"
                  required
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs text-foreground"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-muted block">Email</label>
                <input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs text-foreground"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-muted block">Job Title</label>
                <input
                  type="text"
                  value={newJobTitle}
                  onChange={(e) => setNewJobTitle(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs text-foreground"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-muted block">LinkedIn URL</label>
                <input
                  type="url"
                  value={newLinkedin}
                  onChange={(e) => setNewLinkedin(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs text-foreground"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-muted block">Source / Note</label>
                <input
                  type="text"
                  value={newSourceNote}
                  onChange={(e) => setNewSourceNote(e.target.value)}
                  placeholder="e.g. From Bristol breakfast invite sheet"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs text-foreground"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="rounded-lg border border-border px-4 py-2 text-xs text-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || !newFullName.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creating ? "Queueing..." : "Queue for Review"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
