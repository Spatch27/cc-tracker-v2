"use client";
import { MoreTools, meFirst, founderLabel, FocusNotice } from "@/components/founder-controls";

import { ResearchHistoryPanel } from "@/components/prospects/research-history";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Ban,
  CalendarClock,
  Check,
  Edit3,
  ExternalLink,
  Flame,
  History,
  PauseCircle,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  RelationshipWarningsBanner,
  WarningCountPills,
} from "@/components/relationships/warnings-banner";
import type { FounderOption } from "@/lib/founders";
import type { RelationshipWarning } from "@/lib/relationships/warnings";
import { normalizeLinkedinUrl } from "@/lib/urls";
import type {
  WarmLinkAuditReport,
  WarmMatchCandidate,
  WarmMatchStatus,
} from "@/lib/warm-list/matching";
import type { SerializedWarmListItem } from "@/lib/warm-list/queries";
import {
  matchesWarmOwner,
  WARM_RELATIONSHIP_LABELS,
  WARM_STATUS_LABELS,
  WARM_TEMPERATURE_LABELS,
  type WarmRelationshipType,
  type WarmStatus,
  type WarmTemperature,
} from "@/lib/warm-list/rules";

interface ContactSearchHit {
  id: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  companyName: string | null;
}

interface PreviewRow {
  rowIndex: number;
  rowNumber: number;
  fullName: string;
  companyOrRole: string | null;
  ownerLabel: string;
  relationshipType: WarmRelationshipType;
  temperature: WarmTemperature;
  status: WarmStatus;
  nextFollowUpDate: string | null;
  nextAction: string | null;
  notes: string | null;
  matchStatus: WarmMatchStatus;
  matchReason: string;
  matchedFolkPersonLinkId: string | null;
  candidates: WarmMatchCandidate[];
  alreadyExists: boolean;
  requiresResolution?: boolean;
  resolutionReason?: string | null;
  existingCandidates?: Array<{
    id: string;
    fullName: string;
    companyOrRole: string | null;
    folkPersonLinkId: string | null;
  }>;
}

interface ImportPreviewResponse {
  summary: {
    total: number;
    active: number;
    parked: number;
    withFollowUpDate: number;
    sharedOwner: number;
    matchedFolkCount: number;
    confirmedCount?: number;
    suggestedCount?: number;
    ambiguousCount?: number;
    unmatchedCount?: number;
    existingCount: number;
    resolutionRequiredCount?: number;
  };
  rows: PreviewRow[];
}

function getTempBadgeClass(temp: WarmTemperature): string {
  switch (temp) {
    case "hot":
      return "border-danger/40 bg-danger/10 text-danger";
    case "warm":
      return "border-warning/40 bg-warning/10 text-warning";
    case "cold":
      return "border-border bg-surface-elevated text-muted";
  }
}

function getDueBadge(item: SerializedWarmListItem): {
  label: string;
  className: string;
} {
  if (item.status === "parked") {
    return {
      label: "Parked",
      className: "border-border bg-surface-elevated text-muted",
    };
  }
  if (item.status === "converted") {
    return {
      label: "Converted",
      className: "border-success/40 bg-success/10 text-success",
    };
  }
  if (!item.nextFollowUpDate) {
    return {
      label: "No follow-up date",
      className: "border-border bg-surface-elevated text-muted",
    };
  }
  const formatted = new Date(item.nextFollowUpDate).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  if (item.dueBucket === "overdue") {
    return {
      label: `Overdue · ${formatted}`,
      className: "border-danger/40 bg-danger/10 text-danger",
    };
  }
  if (item.dueBucket === "due_this_week") {
    return {
      label: `Due this week · ${formatted}`,
      className: "border-warning/40 bg-warning/10 text-warning",
    };
  }
  return {
    label: `Due ${formatted}`,
    className: "border-border bg-surface-elevated text-foreground/80",
  };
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

function addDaysIsoDate(baseIso: string, days: number): string {
  const dt = new Date(baseIso);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function WarmListClient({
  initialItems,
  founders,
  currentFounderUserId,
  dbReady,
  nowIso,
  warningsByPersonId = {},
}: {
  initialItems: SerializedWarmListItem[];
  founders: FounderOption[];
  currentFounderUserId: string | null;
  dbReady: boolean;
  nowIso: string;
  warningsByPersonId?: Record<string, RelationshipWarning[]>;
}) {
  const router = useRouter();
  const focus = useSearchParams().get("focus");
  const [items, setItems] = useState<SerializedWarmListItem[]>(initialItems);
  const [ownerFilter, setOwnerFilter] = useState<string>(
    currentFounderUserId ?? "all",
  );
  const [statusFilter, setStatusFilter] = useState<
    "active" | "due" | "parked" | "converted" | "all"
  >("active");
  const [typeFilter, setTypeFilter] = useState<"all" | WarmRelationshipType>(
    "all",
  );
  const [tempFilter, setTempFilter] = useState<"all" | WarmTemperature>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  // Inline "Done" state
  const [doneItemId, setDoneItemId] = useState<string | null>(null);
  const [doneTouchpoint, setDoneTouchpoint] = useState("");
  const [doneNextDate, setDoneNextDate] = useState("");

  // Inline "Edit" state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedWarningItemIds, setExpandedWarningItemIds] = useState<string[]>([]);
  const [standaloneHistoryItem, setStandaloneHistoryItem] =
    useState<SerializedWarmListItem | null>(null);
  const [editFullName, setEditFullName] = useState("");
  const [editCompanyOrRole, setEditCompanyOrRole] = useState("");
  const [editOwnerValue, setEditOwnerValue] = useState<string>("both");
  const [editRelType, setEditRelType] = useState<WarmRelationshipType>("lead");
  const [editTemp, setEditTemp] = useState<WarmTemperature>("warm");
  const [editStatus, setEditStatus] = useState<WarmStatus>("active");
  const [editNextDate, setEditNextDate] = useState("");
  const [editNextAction, setEditNextAction] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editLastTouchpoint, setEditLastTouchpoint] = useState("");
  const [editAgentNote, setEditAgentNote] = useState("");
  const [editFolkPersonId, setEditFolkPersonId] = useState<string | null>(null);
  const [editFolkPersonLabel, setEditFolkPersonLabel] = useState<string>("");
  const [editContactQuery, setEditContactQuery] = useState("");
  const [editContactHits, setEditContactHits] = useState<ContactSearchHit[]>(
    [],
  );

  // Add modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [addFullName, setAddFullName] = useState("");
  const [addCompanyOrRole, setAddCompanyOrRole] = useState("");
  const [addOwnerValue, setAddOwnerValue] = useState<string>(
    currentFounderUserId ?? "both",
  );
  const [addRelType, setAddRelType] = useState<WarmRelationshipType>("lead");
  const [addTemp, setAddTemp] = useState<WarmTemperature>("warm");
  const [addNextDate, setAddNextDate] = useState("");
  const [addNextAction, setAddNextAction] = useState("");
  const [addNotes, setAddNotes] = useState("");
  const [addFolkPersonId, setAddFolkPersonId] = useState<string | null>(null);
  const [addContactHits, setAddContactHits] = useState<ContactSearchHit[]>([]);
  const [submittingAdd, setSubmittingAdd] = useState(false);

  // Import CSV modal state
  const [showImportModal, setShowImportModal] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [importPreview, setImportPreview] =
    useState<ImportPreviewResponse | null>(null);
  const [selectedImportLinks, setSelectedImportLinks] = useState<
    Record<string, string | null>
  >({});
  const [selectedImportResolutions, setSelectedImportResolutions] = useState<
    Record<string, string>
  >({});
  const [importBusy, setImportBusy] = useState(false);

  // Read-only link audit state
  const [auditReport, setAuditReport] = useState<WarmLinkAuditReport | null>(
    null,
  );
  const [auditLoading, setAuditLoading] = useState(false);

  async function refreshItems() {
    const res = await fetch("/api/warm-list");
    if (res.ok) {
      const data = await res.json();
      setItems(data.items ?? []);
    }
    router.refresh();
  }

  async function patchItem(
    id: string,
    payload: Record<string, unknown>,
    successMsg: string,
  ) {
    setBusyId(id);
    setBanner(null);
    try {
      const res = await fetch(`/api/warm-list/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to update warm contact",
        });
        return;
      }
      setDoneItemId(null);
      setEditingId(null);
      setBanner({ kind: "info", text: successMsg });
      await refreshItems();
    } finally {
      setBusyId(null);
    }
  }

  async function deleteItem(id: string, fullName: string) {
    if (!window.confirm(`Remove ${fullName} from the Warm List?`)) return;
    setBusyId(id);
    setBanner(null);
    try {
      const res = await fetch(`/api/warm-list/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to remove item",
        });
        return;
      }
      setEditingId(null);
      setBanner({ kind: "info", text: `Removed ${fullName} from Warm List.` });
      await refreshItems();
    } finally {
      setBusyId(null);
    }
  }

  async function searchTrackerContacts(
    q: string,
    setter: (hits: ContactSearchHit[]) => void,
  ) {
    if (q.trim().length < 2) {
      setter([]);
      return;
    }
    const res = await fetch(
      `/api/contacts?q=${encodeURIComponent(q.trim())}&limit=10`,
    );
    if (res.ok) {
      const data = await res.json();
      setter(data.contacts ?? []);
    }
  }

  async function runImportPreview(rawCsv: string) {
    if (!rawCsv.trim()) {
      setImportPreview(null);
      return;
    }
    setImportBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/warm-list/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvText: rawCsv,
          mode: "preview",
          overwriteExisting,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to parse CSV",
        });
        return;
      }
      setImportPreview(data);
      setSelectedImportLinks({});
      setSelectedImportResolutions({});
    } finally {
      setImportBusy(false);
    }
  }

  async function applyImport() {
    if (!csvText.trim()) return;
    setImportBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/warm-list/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvText,
          mode: "apply",
          overwriteExisting,
          selectedLinks: selectedImportLinks,
          selectedResolutions: selectedImportResolutions,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to import Warm List",
        });
        return;
      }
      setShowImportModal(false);
      setCsvText("");
      setImportPreview(null);
      setSelectedImportLinks({});
      setSelectedImportResolutions({});
      setBanner({
        kind: "info",
        text: `Imported Warm List: ${data.created} created, ${data.updated} updated, ${data.skipped} skipped${data.unresolvedSkipped ? ` (${data.unresolvedSkipped} awaiting conflict resolution)` : ""} (${data.matchedFolkCount} linked to Folk contacts).`,
      });
      await refreshItems();
    } finally {
      setImportBusy(false);
    }
  }

  async function runLinkAudit() {
    setAuditLoading(true);
    setBanner(null);
    try {
      const res = await fetch("/api/warm-list/audit");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to audit Warm List Folk links",
        });
        return;
      }
      setAuditReport(data.report ?? null);
    } finally {
      setAuditLoading(false);
    }
  }

  async function handleCreateItem(e: React.FormEvent) {
    e.preventDefault();
    if (!addFullName.trim()) return;
    setSubmittingAdd(true);
    setBanner(null);
    try {
      const shared = addOwnerValue === "both";
      const ownerId =
        addOwnerValue === "both" || addOwnerValue === "unassigned"
          ? null
          : addOwnerValue;
      const res = await fetch("/api/warm-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: addFullName.trim(),
          companyOrRole: addCompanyOrRole.trim() || null,
          ownerUserId: ownerId,
          sharedWithBothFounders: shared,
          relationshipType: addRelType,
          temperature: addTemp,
          nextFollowUpDate: addNextDate
            ? `${addNextDate}T09:00:00.000Z`
            : null,
          nextAction: addNextAction.trim() || null,
          notes: addNotes.trim() || null,
          folkPersonLinkId: addFolkPersonId ?? undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to add warm contact",
        });
        return;
      }
      setShowAddModal(false);
      setAddFullName("");
      setAddCompanyOrRole("");
      setAddNextDate("");
      setAddNextAction("");
      setAddNotes("");
      setAddFolkPersonId(null);
      setAddContactHits([]);
      setBanner({
        kind: "info",
        text: `Added ${addFullName.trim()} to Warm List.`,
      });
      await refreshItems();
    } finally {
      setSubmittingAdd(false);
    }
  }

  const ownerScoped = items.filter((item) => matchesWarmOwner(item, ownerFilter));

  const dueCountForOwner = ownerScoped.filter(
    (i) => i.dueBucket === "overdue" || i.dueBucket === "due_this_week",
  ).length;
  const activeCountForOwner = ownerScoped.filter(
    (i) => i.status === "active" || i.status === "waiting",
  ).length;
  const parkedCountForOwner = ownerScoped.filter(
    (i) => i.status === "parked",
  ).length;
  const convertedCountForOwner = ownerScoped.filter(
    (i) => i.status === "converted",
  ).length;

  const filteredItems = focus ? items.filter(item => item.id === focus) : ownerScoped.filter((item) => {
    if (statusFilter === "active") {
      if (item.status !== "active" && item.status !== "waiting") return false;
    } else if (statusFilter === "due") {
      if (item.dueBucket !== "overdue" && item.dueBucket !== "due_this_week") {
        return false;
      }
    } else if (statusFilter !== "all" && item.status !== statusFilter) {
      return false;
    }

    if (typeFilter !== "all" && item.relationshipType !== typeFilter) {
      return false;
    }
    if (tempFilter !== "all" && item.temperature !== tempFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const tokens = searchQuery
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      const hay = [
        item.fullName,
        item.companyOrRole,
        item.nextAction,
        item.lastTouchpointSummary,
        item.notes,
        item.agentBriefingNote,
        item.folkPerson?.companyName,
        item.folkPerson?.email,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Flame className="h-5 w-5 text-accent" />
            <h1 className="text-2xl font-semibold tracking-tight">Warm List</h1>
          </div>
          <p className="text-sm text-muted mt-1">
            Warm leads and partners with timed follow-up reminders. Due items
            appear in This Week. To link contacts, open More → Reconcile Folk Directory.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <MoreTools>
            <Link
              href="/warm-list/reconcile"
              className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent hover:bg-accent/20"
            >
              <Search className="h-3.5 w-3.5" />
              Reconcile Folk Directory
            </Link>
            <button
              type="button"
              disabled={!dbReady || auditLoading}
              onClick={() => {
                if (auditReport) {
                  setAuditReport(null);
                } else {
                  void runLinkAudit();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-foreground hover:border-accent disabled:opacity-40"
            >
              <ShieldAlert className="h-3.5 w-3.5 text-warning" />
              {auditLoading
                ? "Auditing..."
                : auditReport
                  ? "Hide Link Audit"
                  : "Audit Folk Links"}
            </button>
            <button
              type="button"
              disabled={!dbReady}
              onClick={() => {
                setShowImportModal(true);
                setBanner(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-foreground hover:border-accent disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5 text-accent" />
              Import CSV
            </button>
          </MoreTools>
          <button
            type="button"
            disabled={!dbReady}
            onClick={() => {
              setShowAddModal(true);
              setBanner(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Warm Contact
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-2 ${
            banner.kind === "error"
              ? "border-danger/40 bg-danger/10 text-danger"
              : "border-success/40 bg-success/10 text-success"
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {auditReport && (
        <div className="rounded-xl border border-warning/40 bg-surface p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-warning" />
                Read-only Folk Link Audit
              </h2>
              <p className="text-[11px] text-muted mt-0.5">
                {auditReport.linkedCount} linked · {auditReport.unlinkedCount}{" "}
                unlinked ·{" "}
                <strong className="text-warning">
                  {auditReport.suspiciousLinks.length} suspicious link(s)
                </strong>{" "}
                · {auditReport.duplicateGroups.length} duplicate group(s) ·{" "}
                {auditReport.unlinkedWithCandidates.length} unlinked with
                candidates. No records are changed automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAuditReport(null)}
              className="text-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {auditReport.suspiciousLinks.length === 0 &&
          auditReport.duplicateGroups.length === 0 &&
          auditReport.unlinkedWithCandidates.length === 0 ? (
            <p className="text-success">
              No suspicious Folk links or duplicate Warm List entries found.
            </p>
          ) : (
            <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
              {auditReport.suspiciousLinks.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="font-semibold text-warning text-[11px] uppercase tracking-wider">
                    Suspicious Existing Links ({auditReport.suspiciousLinks.length})
                  </h3>
                  <ul className="space-y-1.5">
                    {auditReport.suspiciousLinks.map((s) => (
                      <li
                        key={s.warmItemId}
                        className="rounded-lg border border-warning/30 bg-surface-elevated px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-medium text-foreground">
                            {s.fullName}
                          </span>
                          {s.companyOrRole && (
                            <span className="text-muted">
                              {" "}
                              ({s.companyOrRole})
                            </span>
                          )}
                          <span className="text-muted">
                            {" "}
                            → linked to{" "}
                            <strong className="text-foreground">
                              {s.linkedFullName}
                            </strong>
                            {s.linkedCompanyName
                              ? ` · ${s.linkedCompanyName}`
                              : ""}
                          </span>
                          <p className="text-[11px] text-warning">{s.detail}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {auditReport.duplicateGroups.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="font-semibold text-foreground text-[11px] uppercase tracking-wider">
                    Potential Duplicates ({auditReport.duplicateGroups.length})
                  </h3>
                  <ul className="space-y-1">
                    {auditReport.duplicateGroups.map((g) => (
                      <li
                        key={`${g.kind}-${g.key}`}
                        className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-[11px] text-muted"
                      >
                        {g.kind === "shared_folk_person"
                          ? "Multiple rows linked to same Folk contact: "
                          : "Duplicate Warm List name: "}
                        {g.items
                          .map((i) =>
                            i.companyOrRole
                              ? `${i.fullName} (${i.companyOrRole})`
                              : i.fullName,
                          )
                          .join(" · ")}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {auditReport.unlinkedWithCandidates.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="font-semibold text-accent text-[11px] uppercase tracking-wider">
                    Unlinked Contacts with Folk Matches (
                    {auditReport.unlinkedWithCandidates.length})
                  </h3>
                  <ul className="space-y-1">
                    {auditReport.unlinkedWithCandidates.slice(0, 20).map((u) => (
                      <li
                        key={u.warmItemId}
                        className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-[11px]"
                      >
                        <strong className="text-foreground">{u.fullName}</strong>
                        {u.companyOrRole ? ` (${u.companyOrRole})` : ""} —{" "}
                        <span className="text-muted">
                          {u.candidates
                            .map(
                              (c) =>
                                `${c.fullName}${c.companyName ? ` @ ${c.companyName}` : ""}`,
                            )
                            .join(" | ")}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Owner tabs + filters */}
      <div hidden={!!focus}>
        <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {meFirst(founders, currentFounderUserId).map((f) => {
                const count = items.filter((i) =>
                  matchesWarmOwner(i, f.id),
                ).length;
                const isSelected = ownerFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOwnerFilter(f.id)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      isSelected
                        ? "border-accent bg-accent/15 text-accent"
                        : "border-border bg-surface-elevated text-muted hover:text-foreground"
                    }`}
                  >
                    {founderLabel(f, currentFounderUserId)}{" "}
                    · {count}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setOwnerFilter("all")}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  ownerFilter === "all"
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-surface-elevated text-muted hover:text-foreground"
                }`}
              >
                Both ({items.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  ["active", `Active (${activeCountForOwner})`],
                  ["due", `Due / Overdue (${dueCountForOwner})`],
                  ["parked", `Parked (${parkedCountForOwner})`],
                  ["converted", `Converted (${convertedCountForOwner})`],
                  ["all", `All (${ownerScoped.length})`],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setStatusFilter(val)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                    statusFilter === val
                      ? "border-accent/60 bg-accent/10 text-accent"
                      : "border-border bg-surface-elevated text-muted hover:text-foreground"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, company, action, notes, or agent talking point..."
                className="w-full rounded-lg border border-border bg-surface-elevated pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-accent"
              />
            </div>
            <select
              aria-label="Filter by Lead or Partner"
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as "all" | WarmRelationshipType)
              }
              className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs"
            >
              <option value="all">Leads &amp; Partners</option>
              <option value="lead">Leads only</option>
              <option value="partner">Partners only</option>
            </select>
            <select
              aria-label="Filter by temperature"
              value={tempFilter}
              onChange={(e) =>
                setTempFilter(e.target.value as "all" | WarmTemperature)
              }
              className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs"
            >
              <option value="all">All temperatures</option>
              <option value="hot">Hot</option>
              <option value="warm">Warm</option>
              <option value="cold">Cold</option>
            </select>
          </div>
        </div>
      </div>
      {focus && <FocusNotice label="Warm List" href="/warm-list" />}
      {/* Items list */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center text-xs text-muted space-y-2">
          <p>
            {focus ? "This contact is unavailable. Check the original commitment." : "No warm contacts match these filters."}
            {!focus && items.length === 0
              ? " Select Add Warm Contact or More → Import CSV."
              : ""}
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {filteredItems.map((item) => {
            const dueBadge = getDueBadge(item);
            const isBusy = busyId === item.id;
            const isEditing = editingId === item.id;
            const isDoneOpen = doneItemId === item.id;

            const syncedDateMs = item.latestSyncedActivity
              ? new Date(item.latestSyncedActivity.occurredAt).getTime()
              : 0;
            const manualDateMs = item.lastContactedAt
              ? new Date(item.lastContactedAt).getTime()
              : 0;
            const showSyncedFirst =
              item.latestSyncedActivity && syncedDateMs >= manualDateMs;

            return (
              <li
                key={item.id}
                className="rounded-xl border border-border bg-surface p-4 text-xs space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      {item.folkPerson ? (
                        <Link
                          href={`/contacts/${item.folkPerson.id}`}
                          className="text-sm font-semibold text-foreground hover:text-accent hover:underline"
                        >
                          {item.fullName}
                        </Link>
                      ) : (
                        <span className="text-sm font-semibold text-foreground">
                          {item.fullName}
                        </span>
                      )}
                      {item.companyOrRole && (
                        <span className="text-muted">{item.companyOrRole}</span>
                      )}
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${getTempBadgeClass(
                          item.temperature,
                        )}`}
                      >
                        {WARM_TEMPERATURE_LABELS[item.temperature]}
                      </span>
                      <span className="rounded-full border border-border bg-surface-elevated px-2 py-0.5 text-[10px] text-muted">
                        {WARM_RELATIONSHIP_LABELS[item.relationshipType]}
                      </span>
                      <span className="rounded-full border border-border bg-surface-elevated px-2 py-0.5 text-[10px] text-foreground/80">
                        {item.ownerName}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${dueBadge.className}`}
                      >
                        {dueBadge.label}
                      </span>
                      {item.folkPerson?.contactSuppressed && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-[10px] font-medium text-danger">
                          <Ban className="h-2.5 w-2.5" />
                          Do Not Contact
                        </span>
                      )}
                      {item.folkPerson?.linkedinUrl && (() => {
                        const linkedIn = normalizeLinkedinUrl(item.folkPerson.linkedinUrl);
                        return linkedIn.href ? (
                          <a
                            href={linkedIn.href}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-[11px] text-accent hover:underline"
                          >
                            LinkedIn
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        ) : linkedIn.isInvalid ? (
                          <span
                            title={`Invalid LinkedIn URL: ${linkedIn.raw ?? ""}`}
                            className="text-[10px] text-warning"
                          >
                            Invalid LinkedIn URL
                          </span>
                        ) : null;
                      })()}
                      {item.folkPersonLinkId &&
                        (warningsByPersonId[item.folkPersonLinkId]?.length ??
                          0) > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedWarningItemIds((prev) =>
                                prev.includes(item.id)
                                  ? prev.filter((x) => x !== item.id)
                                  : [...prev, item.id],
                              )
                            }
                            title="Toggle cross-list & cross-founder warnings"
                            className="inline-flex items-center gap-1 hover:opacity-80"
                          >
                            <WarningCountPills
                              warnings={
                                warningsByPersonId[item.folkPersonLinkId]!
                              }
                            />
                          </button>
                        )}
                      {item.folkPersonLinkId ? (
                        <Link
                          href={`/contacts/${item.folkPersonLinkId}`}
                          className="text-[11px] text-accent hover:underline"
                        >
                          View relationship history →
                        </Link>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setStandaloneHistoryItem(item)}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-elevated px-2 py-0.5 text-[10px] text-muted hover:text-foreground"
                        >
                          <History className="h-2.5 w-2.5" />
                          History (unlinked)
                        </button>
                      )}
                    </div>

                    {item.folkPersonLinkId &&
                      (warningsByPersonId[item.folkPersonLinkId]?.length ?? 0) >
                        0 &&
                      (expandedWarningItemIds.includes(item.id) ||
                        warningsByPersonId[item.folkPersonLinkId]!.some(
                          (w) => w.level === "block" || w.level === "review",
                        )) && (
                        <RelationshipWarningsBanner
                          warnings={warningsByPersonId[item.folkPersonLinkId]!}
                          folkPersonLinkId={item.folkPersonLinkId}
                          compact={true}
                          showHistoryLink={true}
                          historyHref={`/contacts/${item.folkPersonLinkId}`}
                        />
                      )}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
                      {item.nextAction && (
                        <span>
                          <strong className="text-foreground">Next:</strong>{" "}
                          {item.nextAction}
                        </span>
                      )}
                      {showSyncedFirst && item.latestSyncedActivity ? (
                        <span>
                          <strong className="text-foreground">
                            Last contact (Folk):
                          </strong>{" "}
                          {new Date(
                            item.latestSyncedActivity.occurredAt,
                          ).toLocaleDateString("en-GB", {
                            day: "numeric",
                            month: "short",
                          })}{" "}
                          · {item.latestSyncedActivity.channel}{" "}
                          {item.latestSyncedActivity.direction}
                          {item.latestSyncedActivity.subject
                            ? ` — ${item.latestSyncedActivity.subject}`
                            : ""}
                        </span>
                      ) : item.lastTouchpointSummary ? (
                        <span>
                          <strong className="text-foreground">
                            Last touchpoint:
                          </strong>{" "}
                          {item.lastTouchpointSummary}
                          {item.lastContactedAt
                            ? ` (${new Date(
                                item.lastContactedAt,
                              ).toLocaleDateString("en-GB")})`
                            : ""}
                        </span>
                      ) : null}
                      {item.notes && (
                        <span>
                          <strong className="text-foreground">Notes:</strong>{" "}
                          {item.notes}
                        </span>
                      )}
                    </div>

                    {item.agentBriefingNote && (
                      <div className="rounded-lg border border-accent/30 bg-accent/5 px-3 py-2 text-[11px] text-foreground flex items-start gap-2">
                        <Sparkles className="h-3.5 w-3.5 text-accent shrink-0 mt-0.5" />
                        <div>
                          <span className="font-semibold text-accent">
                            Talking point:
                          </span>{" "}
                          {item.agentBriefingNote}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Quick triage actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {item.status !== "parked" && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (isDoneOpen) {
                              setDoneItemId(null);
                              return;
                            }
                            setDoneItemId(item.id);
                            setDoneTouchpoint("");
                            setDoneNextDate(addDaysIsoDate(nowIso, 14));
                          }}
                          className="inline-flex items-center gap-1 rounded border border-success/40 bg-success/10 px-2.5 py-1 text-[11px] font-medium text-success hover:bg-success/20 disabled:opacity-40"
                        >
                          <Check className="h-3 w-3" />
                          Done
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Push follow-up to next week"
                          onClick={() =>
                            void patchItem(
                              item.id,
                              { pushKind: "next_week" },
                              `Moved ${item.fullName} to next week.`,
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-border bg-surface-elevated px-2 py-1 text-[11px] text-foreground hover:border-accent/60 disabled:opacity-40"
                        >
                          <CalendarClock className="h-3 w-3 text-accent" />
                          +1 wk
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Push follow-up to next month"
                          onClick={() =>
                            void patchItem(
                              item.id,
                              { pushKind: "next_month" },
                              `Moved ${item.fullName} to next month.`,
                            )
                          }
                          className="rounded border border-border bg-surface-elevated px-2 py-1 text-[11px] text-muted hover:text-foreground disabled:opacity-40"
                        >
                          +1 mo
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        if (isEditing) {
                          setEditingId(null);
                          return;
                        }
                        setEditingId(item.id);
                        setEditFullName(item.fullName);
                        setEditCompanyOrRole(item.companyOrRole ?? "");
                        setEditOwnerValue(
                          item.sharedWithBothFounders
                            ? "both"
                            : item.ownerUserId ?? "unassigned",
                        );
                        setEditRelType(item.relationshipType);
                        setEditTemp(item.temperature);
                        setEditStatus(item.status);
                        setEditNextDate(toDateInputValue(item.nextFollowUpDate));
                        setEditNextAction(item.nextAction ?? "");
                        setEditNotes(item.notes ?? "");
                        setEditLastTouchpoint(item.lastTouchpointSummary ?? "");
                        setEditAgentNote(item.agentBriefingNote ?? "");
                        setEditFolkPersonId(item.folkPersonLinkId);
                        setEditFolkPersonLabel(item.folkPerson?.fullName ?? "");
                        setEditContactQuery("");
                        setEditContactHits([]);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-border bg-surface-elevated px-2 py-1 text-[11px] text-foreground hover:border-accent/60"
                    >
                      <Edit3 className="h-3 w-3 text-muted" />
                      {isEditing ? "Close" : "Edit"}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void patchItem(
                          item.id,
                          {
                            status:
                              item.status === "parked" ? "active" : "parked",
                          },
                          item.status === "parked"
                            ? `Reactivated ${item.fullName}.`
                            : `Parked ${item.fullName}.`,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-border bg-surface-elevated px-2 py-1 text-[11px] text-muted hover:text-foreground disabled:opacity-40"
                    >
                      <PauseCircle className="h-3 w-3" />
                      {item.status === "parked" ? "Unpark" : "Park"}
                    </button>
                  </div>
                </div>

                {/* Inline Done & schedule next follow-up */}
                {isDoneOpen && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void patchItem(
                        item.id,
                        {
                          markDone: true,
                          touchpointSummary: doneTouchpoint.trim() || null,
                          nextFollowUpDate: doneNextDate
                            ? `${doneNextDate}T09:00:00.000Z`
                            : null,
                        },
                        `Logged follow-up for ${item.fullName}.`,
                      );
                    }}
                    className="rounded-lg border border-success/30 bg-success/5 p-3 space-y-2"
                  >
                    <p className="font-medium text-foreground">
                      Log touchpoint &amp; set next reminder for {item.fullName}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={doneTouchpoint}
                        onChange={(e) => setDoneTouchpoint(e.target.value)}
                        placeholder="What did you send / say? (e.g. Sent Jan catch-up email)"
                        className="rounded border border-border bg-surface px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex items-center gap-2">
                        <label className="text-[11px] text-muted shrink-0">
                          Next reminder:
                        </label>
                        <input
                          type="date"
                          value={doneNextDate}
                          onChange={(e) => setDoneNextDate(e.target.value)}
                          className="rounded border border-border bg-surface px-2 py-1 text-xs flex-1"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setDoneItemId(null)}
                        className="rounded border border-border px-2.5 py-1 text-muted hover:text-foreground"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isBusy}
                        className="rounded bg-success px-3 py-1 font-semibold text-white hover:opacity-90"
                      >
                        Save Touchpoint
                      </button>
                    </div>
                  </form>
                )}

                {/* Inline Full Editor */}
                {isEditing && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const shared = editOwnerValue === "both";
                      const ownerId =
                        editOwnerValue === "both" ||
                        editOwnerValue === "unassigned"
                          ? null
                          : editOwnerValue;
                      void patchItem(
                        item.id,
                        {
                          fullName: editFullName,
                          companyOrRole: editCompanyOrRole || null,
                          ownerUserId: ownerId,
                          sharedWithBothFounders: shared,
                          relationshipType: editRelType,
                          temperature: editTemp,
                          status: editStatus,
                          nextFollowUpDate: editNextDate
                            ? `${editNextDate}T09:00:00.000Z`
                            : null,
                          nextAction: editNextAction || null,
                          lastTouchpointSummary: editLastTouchpoint || null,
                          notes: editNotes || null,
                          agentBriefingNote: editAgentNote || null,
                          folkPersonLinkId: editFolkPersonId,
                        },
                        `Saved changes for ${editFullName}.`,
                      );
                    }}
                    className="border-t border-border pt-3 space-y-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        required
                        value={editFullName}
                        onChange={(e) => setEditFullName(e.target.value)}
                        placeholder="Full name"
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                      />
                      <input
                        type="text"
                        value={editCompanyOrRole}
                        onChange={(e) => setEditCompanyOrRole(e.target.value)}
                        placeholder="Company / role"
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                      />
                      <select
                        value={editOwnerValue}
                        onChange={(e) => setEditOwnerValue(e.target.value)}
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                      >
                        {founders.map((f) => (
                          <option key={f.id} value={f.id}>
                            Owner: {f.name}
                          </option>
                        ))}
                        <option value="both">Owner: Tim &amp; Ben (Shared)</option>
                        <option value="unassigned">Unassigned</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <select
                        value={editRelType}
                        onChange={(e) =>
                          setEditRelType(e.target.value as WarmRelationshipType)
                        }
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                      >
                        {Object.entries(WARM_RELATIONSHIP_LABELS).map(
                          ([val, lbl]) => (
                            <option key={val} value={val}>
                              {lbl}
                            </option>
                          ),
                        )}
                      </select>
                      <select
                        value={editTemp}
                        onChange={(e) =>
                          setEditTemp(e.target.value as WarmTemperature)
                        }
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                      >
                        {Object.entries(WARM_TEMPERATURE_LABELS).map(
                          ([val, lbl]) => (
                            <option key={val} value={val}>
                              {lbl}
                            </option>
                          ),
                        )}
                      </select>
                      <select
                        value={editStatus}
                        onChange={(e) =>
                          setEditStatus(e.target.value as WarmStatus)
                        }
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                      >
                        {Object.entries(WARM_STATUS_LABELS).map(([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={editNextDate}
                        onChange={(e) => setEditNextDate(e.target.value)}
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={editNextAction}
                        onChange={(e) => setEditNextAction(e.target.value)}
                        placeholder="Next action (e.g. Call re: Jan catch-up)"
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                      />
                      <input
                        type="text"
                        value={editLastTouchpoint}
                        onChange={(e) => setEditLastTouchpoint(e.target.value)}
                        placeholder="Last touchpoint summary"
                        className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                      />
                    </div>

                    <input
                      type="text"
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      placeholder="Notes"
                      className="w-full rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={editAgentNote}
                      onChange={(e) => setEditAgentNote(e.target.value)}
                      placeholder="Agent talking point / timely hook"
                      className="w-full rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                    />

                    {/* Link / unlink Folk contact */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                        <span>
                          Linked Folk contact:{" "}
                          <strong className="text-foreground">
                            {editFolkPersonId
                              ? editFolkPersonLabel || "Linked"
                              : "None"}
                          </strong>
                        </span>
                        {editFolkPersonId && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditFolkPersonId(null);
                              setEditFolkPersonLabel("");
                            }}
                            className="text-danger hover:underline"
                          >
                            Unlink
                          </button>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={editContactQuery}
                          onChange={(e) => {
                            setEditContactQuery(e.target.value);
                            void searchTrackerContacts(
                              e.target.value,
                              setEditContactHits,
                            );
                          }}
                          placeholder="Search tracker contacts to link Folk profile..."
                          className="flex-1 rounded border border-border bg-surface-elevated px-2.5 py-1"
                        />
                      </div>
                      {editContactHits.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {editContactHits.map((hit) => (
                            <button
                              key={hit.id}
                              type="button"
                              onClick={() => {
                                setEditFolkPersonId(hit.id);
                                setEditFolkPersonLabel(hit.fullName);
                                setEditContactHits([]);
                                setEditContactQuery("");
                              }}
                              className="rounded border border-border bg-surface px-2 py-1 text-[11px] hover:border-accent"
                            >
                              {hit.fullName}
                              {hit.companyName ? ` (${hit.companyName})` : ""}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void deleteItem(item.id, item.fullName)}
                        className="inline-flex items-center gap-1 rounded border border-danger/40 px-2.5 py-1 text-danger hover:bg-danger/10"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded border border-border px-2.5 py-1 text-muted hover:text-foreground"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="rounded bg-accent px-3 py-1 font-semibold text-accent-foreground"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Add Warm Contact Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl border border-border bg-surface p-5 space-y-4 text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">
                Add Warm Contact
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateItem} className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted">
                  Search existing tracker contact (optional, auto-fills)
                </label>
                <input
                  type="text"
                  onChange={(e) =>
                    void searchTrackerContacts(
                      e.target.value,
                      setAddContactHits,
                    )
                  }
                  placeholder="Type a name to link from Folk/Contacts..."
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                />
                {addContactHits.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {addContactHits.map((hit) => (
                      <button
                        key={hit.id}
                        type="button"
                        onClick={() => {
                          setAddFolkPersonId(hit.id);
                          setAddFullName(hit.fullName);
                          setAddCompanyOrRole(
                            [hit.jobTitle, hit.companyName]
                              .filter(Boolean)
                              .join(" · "),
                          );
                          setAddContactHits([]);
                        }}
                        className="rounded border border-border bg-surface-elevated px-2 py-1 text-[11px] hover:border-accent"
                      >
                        {hit.fullName}
                        {hit.companyName ? ` · ${hit.companyName}` : ""}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={addFullName}
                    onChange={(e) => setAddFullName(e.target.value)}
                    placeholder="e.g. Pete Markey"
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Company / Role
                  </label>
                  <input
                    type="text"
                    value={addCompanyOrRole}
                    onChange={(e) => setAddCompanyOrRole(e.target.value)}
                    placeholder="e.g. Nottingham Uni"
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Owner
                  </label>
                  <select
                    value={addOwnerValue}
                    onChange={(e) => setAddOwnerValue(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                  >
                    {founders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                    <option value="both">Tim &amp; Ben</option>
                    <option value="unassigned">Unassigned</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Type
                  </label>
                  <select
                    value={addRelType}
                    onChange={(e) =>
                      setAddRelType(e.target.value as WarmRelationshipType)
                    }
                    className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                  >
                    <option value="lead">Lead</option>
                    <option value="partner">Partner</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Temperature
                  </label>
                  <select
                    value={addTemp}
                    onChange={(e) =>
                      setAddTemp(e.target.value as WarmTemperature)
                    }
                    className="w-full rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5"
                  >
                    <option value="hot">Hot</option>
                    <option value="warm">Warm</option>
                    <option value="cold">Cold</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Next follow-up date
                  </label>
                  <input
                    type="date"
                    value={addNextDate}
                    onChange={(e) => setAddNextDate(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Next action
                  </label>
                  <input
                    type="text"
                    value={addNextAction}
                    onChange={(e) => setAddNextAction(e.target.value)}
                    placeholder="e.g. Call Fri 8th Jan"
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] text-muted block mb-1">
                  Notes
                </label>
                <textarea
                  rows={2}
                  value={addNotes}
                  onChange={(e) => setAddNotes(e.target.value)}
                  placeholder="Context, warm intro details, etc."
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-border px-3.5 py-1.5 text-muted hover:text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingAdd}
                  className="rounded-lg bg-accent px-4 py-1.5 font-semibold text-accent-foreground disabled:opacity-40"
                >
                  {submittingAdd ? "Adding..." : "Add Contact"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import CSV Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-border bg-surface p-5 space-y-4 text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">
                Import Warm List CSV
              </h2>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-muted">
              Supports the Outreach Sheet Warm List format (
              <code>
                Name, Company / role, Owner, Lead / Partner, Temperature, Status,
                Follow-up, Notes
              </code>
              ). Automatically parses <code>PARK</code>, <code>Ben / Tim</code>,
              and dates like <code>Follow-up in JAN</code> or{" "}
              <code>call fri 8th jan</code>.
            </p>

            <div className="space-y-2">
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const text = await file.text();
                  setCsvText(text);
                  void runImportPreview(text);
                }}
                className="block w-full text-xs text-muted file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface-elevated file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-foreground"
              />
              <textarea
                rows={5}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="Or paste Warm List CSV contents here..."
                className="w-full rounded-lg border border-border bg-surface-elevated p-2.5 font-mono text-[11px]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-muted">
                  <input
                    type="checkbox"
                    checked={overwriteExisting}
                    onChange={(e) => setOverwriteExisting(e.target.checked)}
                  />
                  Update existing Warm List rows (preserves existing Folk links)
                </label>
                <button
                  type="button"
                  disabled={importBusy || !csvText.trim()}
                  onClick={() => void runImportPreview(csvText)}
                  className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5 font-medium hover:border-accent disabled:opacity-40"
                >
                  {importBusy ? "Parsing..." : "Preview Rows"}
                </button>
              </div>
            </div>

            {importPreview && (
              <div className="space-y-3 border-t border-border pt-3">
                <div className="flex flex-wrap gap-3 text-[11px]">
                  <span>
                    <strong>{importPreview.summary.total}</strong> rows
                  </span>
                  <span>
                    <strong className="text-success">
                      {importPreview.summary.active}
                    </strong>{" "}
                    active
                  </span>
                  <span>
                    <strong className="text-muted">
                      {importPreview.summary.parked}
                    </strong>{" "}
                    parked
                  </span>
                  <span>
                    <strong className="text-accent">
                      {importPreview.summary.withFollowUpDate}
                    </strong>{" "}
                    dated follow-ups
                  </span>
                  <span>
                    <strong className="text-success">
                      {importPreview.summary.confirmedCount ??
                        importPreview.summary.matchedFolkCount}
                    </strong>{" "}
                    confirmed
                  </span>
                  {(importPreview.summary.suggestedCount ?? 0) > 0 && (
                    <span className="text-accent">
                      <strong>{importPreview.summary.suggestedCount}</strong>{" "}
                      suggested
                    </span>
                  )}
                  {(importPreview.summary.ambiguousCount ?? 0) > 0 && (
                    <span className="text-warning">
                      <strong>{importPreview.summary.ambiguousCount}</strong>{" "}
                      ambiguous (needs pick)
                    </span>
                  )}
                  {importPreview.summary.existingCount > 0 && (
                    <span className="text-warning">
                      {importPreview.summary.existingCount} already on Warm List
                    </span>
                  )}
                  {(importPreview.summary.resolutionRequiredCount ?? 0) > 0 && (
                    <span className="text-danger">
                      <strong>
                        {importPreview.summary.resolutionRequiredCount}
                      </strong>{" "}
                      conflict / ambiguous (skipped unless resolved)
                    </span>
                  )}
                </div>

                <div className="max-h-56 overflow-y-auto rounded-lg border border-border">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-surface-elevated text-muted sticky top-0">
                      <tr>
                        <th className="p-2">Name &amp; Folk Match</th>
                        <th className="p-2">Owner</th>
                        <th className="p-2">Status</th>
                        <th className="p-2">Follow-up</th>
                        <th className="p-2">Next / Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {importPreview.rows.slice(0, 50).map((row) => {
                        const rowKey = String(row.rowIndex);
                        const hasOverride = Object.prototype.hasOwnProperty.call(
                          selectedImportLinks,
                          rowKey,
                        );
                        const currentSelection = hasOverride
                          ? selectedImportLinks[rowKey] ?? ""
                          : row.matchedFolkPersonLinkId ?? "";

                        return (
                          <tr key={row.rowNumber}>
                            <td className="p-2 font-medium text-foreground space-y-1">
                              <div>
                                {row.fullName}
                                {row.companyOrRole && (
                                  <span className="text-muted font-normal">
                                    {" "}
                                    · {row.companyOrRole}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 font-normal">
                                <span
                                  title={row.matchReason}
                                  className={`rounded-full border px-1.5 py-0.5 text-[10px] ${
                                    currentSelection
                                      ? "border-success/40 bg-success/10 text-success"
                                      : row.matchStatus === "suggested"
                                        ? "border-accent/40 bg-accent/10 text-accent"
                                        : row.matchStatus === "ambiguous"
                                          ? "border-warning/40 bg-warning/10 text-warning"
                                          : "border-border bg-surface-elevated text-muted"
                                  }`}
                                >
                                  {currentSelection
                                    ? "Confirmed"
                                    : row.matchStatus === "suggested"
                                      ? "Suggested"
                                      : row.matchStatus === "ambiguous"
                                        ? "Ambiguous"
                                        : "Unmatched"}
                                </span>
                                {row.candidates.length > 0 && (
                                  <select
                                    aria-label={`Folk match for ${row.fullName}`}
                                    value={currentSelection}
                                    onChange={(e) => {
                                      const val = e.target.value || null;
                                      setSelectedImportLinks((prev) => ({
                                        ...prev,
                                        [rowKey]: val,
                                      }));
                                    }}
                                    className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] text-foreground max-w-[200px]"
                                  >
                                    <option value="">Leave unlinked</option>
                                    {row.candidates.map((c) => (
                                      <option
                                        key={c.folkPersonLinkId}
                                        value={c.folkPersonLinkId}
                                      >
                                        {c.fullName}
                                        {c.companyName ? ` · ${c.companyName}` : ""}
                                        {c.email ? ` (${c.email})` : ""}
                                      </option>
                                    ))}
                                  </select>
                                )}
                                {row.requiresResolution && (
                                  <div className="w-full space-y-1 pt-0.5">
                                    <p className="text-[10px] text-danger">
                                      {row.resolutionReason ??
                                        "Manual resolution required"}
                                    </p>
                                    <select
                                      aria-label={`Resolution for ${row.fullName}`}
                                      value={
                                        selectedImportResolutions[rowKey] ??
                                        "skip"
                                      }
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setSelectedImportResolutions(
                                          (prev) => ({
                                            ...prev,
                                            [rowKey]: val,
                                          }),
                                        );
                                      }}
                                      className="rounded border border-danger/40 bg-surface-elevated px-1.5 py-0.5 text-[10px] text-foreground max-w-[230px]"
                                    >
                                      <option value="skip">
                                        Skip conflicting row (safest)
                                      </option>
                                      <option value="create_new">
                                        Create separate Warm List contact
                                      </option>
                                      {(row.existingCandidates ?? []).map(
                                        (cand) => (
                                          <option
                                            key={cand.id}
                                            value={`update:${cand.id}`}
                                          >
                                            Update existing: {cand.fullName}
                                            {cand.companyOrRole
                                              ? ` (${cand.companyOrRole})`
                                              : " (no company)"}
                                          </option>
                                        ),
                                      )}
                                    </select>
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className="p-2 text-muted">{row.ownerLabel}</td>
                            <td className="p-2 text-muted">{row.status}</td>
                            <td className="p-2 text-muted">
                              {row.nextFollowUpDate
                                ? new Date(
                                    row.nextFollowUpDate,
                                  ).toLocaleDateString("en-GB", {
                                    day: "numeric",
                                    month: "short",
                                    year: "numeric",
                                  })
                                : "—"}
                            </td>
                            <td className="p-2 text-muted truncate max-w-[180px]">
                              {[row.nextAction, row.notes]
                                .filter(Boolean)
                                .join(" · ") || "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="rounded-lg border border-border px-3.5 py-1.5 text-muted hover:text-foreground"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importBusy || !csvText.trim()}
                onClick={() => void applyImport()}
                className="rounded-lg bg-accent px-4 py-1.5 font-semibold text-accent-foreground disabled:opacity-40"
              >
                {importBusy ? "Importing..." : "Import Warm List"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Standalone History Modal for Unlinked Warm List Contacts */}
      {standaloneHistoryItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-xl rounded-xl border border-border bg-surface p-5 space-y-4 text-xs shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  {standaloneHistoryItem.fullName}
                </h2>
                {standaloneHistoryItem.companyOrRole && (
                  <p className="text-muted">
                    {standaloneHistoryItem.companyOrRole}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setStandaloneHistoryItem(null)}
                className="text-muted hover:text-foreground p-1"
                aria-label="Close standalone history"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 space-y-1.5 text-foreground">
              <div className="flex items-center gap-1.5 font-medium text-warning">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                Not linked to Folk CRM
              </div>
              <p className="text-muted leading-relaxed">
                Folk emails, calendar meetings, and cross-list warnings are
                unavailable until this contact is matched in Folk Reconciliation.
                Only tracker-recorded Warm List history is shown below.
              </p>
              <Link
                href="/warm-list/reconcile"
                className="inline-block text-accent hover:underline font-medium"
              >
                Open Folk Reconciliation →
              </Link>
            </div>

            <ResearchHistoryPanel prospectId={"warm:" + standaloneHistoryItem.id} />

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface-elevated p-3">
              <div>
                <span className="text-[11px] text-muted block">Owner</span>
                <span className="font-medium text-foreground">
                  {standaloneHistoryItem.ownerName}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-muted block">
                  Relationship &amp; Temperature
                </span>
                <span className="font-medium text-foreground">
                  {WARM_RELATIONSHIP_LABELS[standaloneHistoryItem.relationshipType]}{" "}
                  · {WARM_TEMPERATURE_LABELS[standaloneHistoryItem.temperature]} (
                  {WARM_STATUS_LABELS[standaloneHistoryItem.status]})
                </span>
              </div>
              <div>
                <span className="text-[11px] text-muted block">
                  Last contacted
                </span>
                <span className="font-medium text-foreground">
                  {standaloneHistoryItem.lastContactedAt
                    ? new Date(
                        standaloneHistoryItem.lastContactedAt,
                      ).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })
                    : "Not recorded"}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-muted block">
                  Next follow-up
                </span>
                <span className="font-medium text-foreground">
                  {standaloneHistoryItem.nextFollowUpDate
                    ? new Date(
                        standaloneHistoryItem.nextFollowUpDate,
                      ).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })
                    : "None scheduled"}
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              <div>
                <span className="text-[11px] font-medium text-muted block">
                  Next Planned Action
                </span>
                <p className="text-foreground">
                  {standaloneHistoryItem.nextAction || "No next action set."}
                </p>
              </div>
              <div>
                <span className="text-[11px] font-medium text-muted block">
                  Last Touchpoint Summary
                </span>
                <p className="text-foreground whitespace-pre-wrap">
                  {standaloneHistoryItem.lastTouchpointSummary ||
                    "No touchpoint summary recorded."}
                </p>
              </div>
              {standaloneHistoryItem.notes && (
                <div>
                  <span className="text-[11px] font-medium text-muted block">
                    Notes
                  </span>
                  <p className="text-foreground whitespace-pre-wrap">
                    {standaloneHistoryItem.notes}
                  </p>
                </div>
              )}
              {standaloneHistoryItem.agentBriefingNote && (
                <div>
                  <span className="text-[11px] font-medium text-muted block">
                    Agent Briefing / Talking Point
                  </span>
                  <p className="text-foreground whitespace-pre-wrap">
                    {standaloneHistoryItem.agentBriefingNote}
                  </p>
                </div>
              )}
              <div className="text-[11px] text-muted border-t border-border pt-2 flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Added:{" "}
                  {new Date(standaloneHistoryItem.createdAt).toLocaleDateString(
                    "en-GB",
                  )}
                </span>
                <span>
                  Updated:{" "}
                  {new Date(standaloneHistoryItem.updatedAt).toLocaleDateString(
                    "en-GB",
                  )}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
