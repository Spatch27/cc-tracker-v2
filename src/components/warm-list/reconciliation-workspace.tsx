"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Search,
  Sparkles,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type { FounderOption } from "@/lib/founders";
import { normalizeExternalUrl } from "@/lib/urls";
import type {
  WarmReconciliationCandidate,
  WarmReconciliationClassification,
} from "@/lib/warm-list/matching";
import type {
  WarmFolkReconciliationReport,
  WarmReconciliationItemReport,
} from "@/lib/warm-list/reconcile-folk";
import { WARM_TEMPERATURE_LABELS } from "@/lib/warm-list/rules";

interface ManualFolkHit {
  folkPersonId: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  companyName: string | null;
  linkedinUrl: string | null;
}

type FilterBucket =
  | "actionable"
  | "high_confidence"
  | "multiple_candidates"
  | "possible"
  | "needs_investigation"
  | "no_match"
  | "kept_unlinked"
  | "confirmed"
  | "all";

const CLASSIFICATION_STYLES: Record<
  WarmReconciliationClassification,
  { label: string; className: string }
> = {
  high_confidence: {
    label: "High Confidence",
    className: "border-success/40 bg-success/10 text-success",
  },
  confirmed: {
    label: "Confirmed",
    className: "border-success/30 bg-success/10 text-success",
  },
  multiple_candidates: {
    label: "Multiple Candidates",
    className: "border-accent/40 bg-accent/10 text-accent",
  },
  possible: {
    label: "Possible Match",
    className: "border-warning/40 bg-warning/10 text-warning",
  },
  needs_investigation: {
    label: "Needs Investigation",
    className: "border-danger/40 bg-danger/10 text-danger",
  },
  no_match: {
    label: "No Match Found",
    className: "border-border bg-surface-elevated text-muted",
  },
  search_incomplete: {
    label: "Scan Incomplete",
    className: "border-warning/40 bg-warning/10 text-warning",
  },
};

export function WarmReconciliationWorkspace({
  initialReport,
  founders,
  dbReady,
  folkConfigured,
}: {
  initialReport: WarmFolkReconciliationReport | null;
  founders: FounderOption[];
  dbReady: boolean;
  folkConfigured: boolean;
}) {
  const [report, setReport] = useState<WarmFolkReconciliationReport | null>(
    initialReport,
  );
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  const [bucketFilter, setBucketFilter] = useState<FilterBucket>("actionable");
  const [ownerFilter, setOwnerFilter] = useState<string>("all");
  const [includeParked, setIncludeParked] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showDuplicates, setShowDuplicates] = useState(false);

  // Selected candidate folkPersonId per warmItemId (defaults to first candidate)
  const [pickedFolkByWarmId, setPickedFolkByWarmId] = useState<
    Record<string, string>
  >({});

  // Batch confirmation state for high-confidence matches
  const [batchSelectedIds, setBatchSelectedIds] = useState<
    Record<string, boolean>
  >({});
  const [showBatchPreview, setShowBatchPreview] = useState(false);
  const [batchSubmitting, setBatchSubmitting] = useState(false);

  // Manual Folk search state per warmItemId
  const [manualSearchOpenId, setManualSearchOpenId] = useState<string | null>(
    null,
  );
  const [manualQuery, setManualQuery] = useState("");
  const [manualHits, setManualHits] = useState<ManualFolkHit[]>([]);
  const [manualSearching, setManualSearching] = useState(false);

  // Propose new Folk contact modal/drawer per warmItemId
  const [proposeRow, setProposeRow] =
    useState<WarmReconciliationItemReport | null>(null);
  const [proposeName, setProposeName] = useState("");
  const [proposeCompany, setProposeCompany] = useState("");
  const [proposeJobTitle, setProposeJobTitle] = useState("");
  const [proposeEmail, setProposeEmail] = useState("");
  const [proposeLinkedin, setProposeLinkedin] = useState("");
  const [proposeNote, setProposeNote] = useState("");
  const [proposeSubmitting, setProposeSubmitting] = useState(false);

  async function runScan(forceRefresh = false) {
    setScanning(true);
    setBanner(null);
    try {
      const res = await fetch("/api/warm-list/reconcile/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceRefresh }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to scan Folk CRM directory",
        });
        return;
      }
      setReport(data.report);
      setBatchSelectedIds({});
      setBanner({
        kind: "info",
        text: `Scanned ${data.report.totalFolkPeopleScanned} Folk contact(s) across ${data.report.pagesFetched} page(s)${data.report.cacheHit ? " (cached)" : ""}.`,
      });
    } finally {
      setScanning(false);
    }
  }

  function getSelectedCandidate(
    item: WarmReconciliationItemReport,
  ): WarmReconciliationCandidate | null {
    const pickedId = pickedFolkByWarmId[item.warmItemId];
    if (pickedId) {
      return (
        item.candidates.find((c) => c.folkPersonId === pickedId) ??
        item.candidates[0] ??
        null
      );
    }
    return item.candidates[0] ?? null;
  }

  async function confirmSingleMatch(
    warmItemId: string,
    folkPersonId: string,
    allowRelink = false,
  ) {
    setBusyId(warmItemId);
    setBanner(null);
    try {
      const res = await fetch("/api/warm-list/reconcile/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matches: [{ warmItemId, folkPersonId, allowRelink }],
          isBatch: false,
          searchComplete: Boolean(report?.searchComplete),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to confirm Folk match",
        });
        return;
      }
      setManualSearchOpenId(null);
      setBanner({
        kind: data.confirmedCount > 0 ? "info" : "error",
        text:
          data.confirmedCount > 0
            ? "Confirmed Folk link saved in tracker (Folk CRM unchanged)."
            : data.results?.[0]?.reason ?? "Match was skipped",
      });
      await runScan(false);
    } finally {
      setBusyId(null);
    }
  }

  async function runDecision(
    warmItemId: string,
    action:
      | "dismiss_candidate"
      | "restore_dismissed"
      | "keep_unlinked"
      | "clear_keep_unlinked",
    folkPersonId?: string,
  ) {
    setBusyId(warmItemId);
    setBanner(null);
    try {
      const res = await fetch("/api/warm-list/reconcile/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ warmItemId, action, folkPersonId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to save decision",
        });
        return;
      }
      await runScan(false);
    } finally {
      setBusyId(null);
    }
  }

  async function handleManualFolkSearch(q: string) {
    setManualQuery(q);
    if (q.trim().length < 2) {
      setManualHits([]);
      return;
    }
    setManualSearching(true);
    try {
      const res = await fetch(
        `/api/folk/people?q=${encodeURIComponent(q.trim())}`,
      );
      if (res.ok) {
        const data = await res.json();
        setManualHits(data.people ?? []);
      }
    } finally {
      setManualSearching(false);
    }
  }

  function openProposeModal(item: WarmReconciliationItemReport) {
    setProposeRow(item);
    setProposeName(item.fullName);
    setProposeCompany(item.companyOrRole ?? "");
    setProposeJobTitle("");
    setProposeEmail("");
    setProposeLinkedin("");
    setProposeNote("");
  }

  async function handleSubmitProposeFolk(e: React.FormEvent) {
    e.preventDefault();
    if (!proposeRow || !proposeName.trim()) return;
    setProposeSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch("/api/warm-list/reconcile/propose-folk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          warmItemId: proposeRow.warmItemId,
          fullName: proposeName.trim(),
          companyName: proposeCompany.trim() || null,
          jobTitle: proposeJobTitle.trim() || null,
          email: proposeEmail.trim() || null,
          linkedinUrl: proposeLinkedin.trim() || null,
          note: proposeNote.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Failed to submit Folk creation proposal",
        });
        return;
      }
      setProposeRow(null);
      setBanner({
        kind: "info",
        text: `Submitted "${proposeName.trim()}" to the Review Queue for founder approval before creating in Folk.`,
      });
    } finally {
      setProposeSubmitting(false);
    }
  }

  const allItems = report?.items ?? [];
  const filteredItems = allItems.filter((item) => {
    if (!includeParked && item.status === "parked") {
      return false;
    }
    if (ownerFilter === "shared") {
      if (!item.sharedWithBothFounders) return false;
    } else if (ownerFilter !== "all") {
      if (item.ownerUserId !== ownerFilter && !item.sharedWithBothFounders) {
        return false;
      }
    }

    if (bucketFilter === "kept_unlinked") {
      if (!item.reconciliationKeepUnlinked || item.folkPersonLinkId) return false;
    } else if (bucketFilter === "actionable") {
      if (item.reconciliationKeepUnlinked) return false;
      if (
        item.classification !== "high_confidence" &&
        item.classification !== "multiple_candidates" &&
        item.classification !== "possible" &&
        item.classification !== "needs_investigation"
      ) {
        return false;
      }
    } else if (bucketFilter === "no_match") {
      if (item.reconciliationKeepUnlinked) return false;
      if (
        item.classification !== "no_match" &&
        item.classification !== "search_incomplete"
      ) {
        return false;
      }
    } else if (bucketFilter !== "all") {
      if (item.classification !== bucketFilter) return false;
      if (
        bucketFilter !== "confirmed" &&
        bucketFilter !== "needs_investigation" &&
        item.reconciliationKeepUnlinked
      ) {
        return false;
      }
    }

    if (searchQuery.trim()) {
      const tokens = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const hay = [
        item.fullName,
        item.companyOrRole,
        item.reason,
        ...item.candidates.map((c) => `${c.fullName} ${c.companyName ?? ""} ${c.email ?? ""}`),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) return false;
    }
    return true;
  });

  const batchAllowed = Boolean(report?.searchComplete);
  const visibleHighConfidence = batchAllowed
    ? filteredItems.filter(
        (item) =>
          item.classification === "high_confidence" &&
          !item.reconciliationKeepUnlinked &&
          !item.folkPersonLinkId &&
          Boolean(getSelectedCandidate(item)),
      )
    : [];
  const selectedBatchRows = visibleHighConfidence.filter(
    (item) => batchSelectedIds[item.warmItemId],
  );

  async function executeBatchConfirm() {
    if (!report?.searchComplete || selectedBatchRows.length === 0) return;
    setBatchSubmitting(true);
    setBanner(null);
    try {
      const matches = selectedBatchRows
        .map((item) => {
          const cand = getSelectedCandidate(item);
          return cand
            ? { warmItemId: item.warmItemId, folkPersonId: cand.folkPersonId }
            : null;
        })
        .filter((m): m is { warmItemId: string; folkPersonId: string } => Boolean(m));

      const res = await fetch("/api/warm-list/reconcile/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matches,
          isBatch: true,
          searchComplete: report.searchComplete,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner({
          kind: "error",
          text: data.error ?? "Batch confirmation failed",
        });
        return;
      }
      setShowBatchPreview(false);
      setBatchSelectedIds({});
      setBanner({
        kind: "info",
        text: `Batch confirmed ${data.confirmedCount} Folk match(es) (${data.skippedCount} skipped).`,
      });
      await runScan(false);
    } finally {
      setBatchSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted mb-1">
            <Link
              href="/warm-list"
              className="inline-flex items-center gap-1 hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Warm List
            </Link>
            <span>·</span>
            <Link href="/reviews" className="hover:text-foreground">
              Review Queue
            </Link>
          </div>
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-accent" />
            <h1 className="text-2xl font-semibold tracking-tight">
              Warm List Folk Reconciliation
            </h1>
          </div>
          <p className="text-sm text-muted mt-1">
            Read-only matching across the full accessible Folk CRM directory.
            No Folk or tracker links are changed without your explicit confirmation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!dbReady || scanning}
            onClick={() => void runScan(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`}
            />
            {scanning
              ? "Scanning Folk Directory..."
              : report
                ? "Refresh Full Folk Scan"
                : "Scan Full Folk Directory"}
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between gap-2 ${
            banner.kind === "error"
              ? "border-danger/40 bg-danger/10 text-danger"
              : "border-success/40 bg-success/10 text-success"
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-current opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!folkConfigured && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-warning">
          <code>FOLK_API_KEY</code> is not configured in this environment, so live
          Folk directory scanning is unavailable (only locally cached Folk
          contacts are checked).
        </div>
      )}

      {report && (
        <>
          {/* Scan completeness + summary */}
          <div className="rounded-xl border border-border bg-surface p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {report.searchComplete ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-success/40 bg-success/10 px-2.5 py-0.5 text-[11px] font-medium text-success">
                    <CheckCircle2 className="h-3 w-3" />
                    Full Folk directory scanned ({report.totalFolkPeopleScanned} contacts across {report.pagesFetched} pages)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-2.5 py-0.5 text-[11px] font-medium text-warning">
                    <AlertTriangle className="h-3 w-3" />
                    Partial scan ({report.totalFolkPeopleScanned} contacts checked across {report.pagesFetched} pages)
                  </span>
                )}
                {report.error && (
                  <span className="text-danger">{report.error}</span>
                )}
              </div>

              {(report.duplicateFolkPeople.length > 0 ||
                report.duplicateFolkCompanies.length > 0) && (
                <button
                  type="button"
                  onClick={() => setShowDuplicates((v) => !v)}
                  className="text-[11px] text-warning hover:underline"
                >
                  {showDuplicates ? "Hide" : "Show"} Folk Duplicates (
                  {report.duplicateFolkPeople.length} people ·{" "}
                  {report.duplicateFolkCompanies.length} companies)
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-1">
              <div className="rounded-lg border border-border bg-surface-elevated p-2.5">
                <div className="text-[10px] text-muted">High Confidence</div>
                <div className="text-lg font-semibold text-success">
                  {report.summary.highConfidenceCount}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-surface-elevated p-2.5">
                <div className="text-[10px] text-muted">Multiple Candidates</div>
                <div className="text-lg font-semibold text-accent">
                  {report.summary.multipleCandidatesCount}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-surface-elevated p-2.5">
                <div className="text-[10px] text-muted">Possible Matches</div>
                <div className="text-lg font-semibold text-warning">
                  {report.summary.possibleCount}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-surface-elevated p-2.5">
                <div className="text-[10px] text-muted">Needs Review</div>
                <div className="text-lg font-semibold text-danger">
                  {report.summary.needsInvestigationCount}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-surface-elevated p-2.5">
                <div className="text-[10px] text-muted">No Match</div>
                <div className="text-lg font-semibold text-foreground">
                  {report.summary.noMatchCount +
                    report.summary.searchIncompleteCount}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-surface-elevated p-2.5">
                <div className="text-[10px] text-muted">Linked Total</div>
                <div className="text-lg font-semibold text-foreground">
                  {report.summary.linkedCount} / {report.summary.totalWarmItems}
                </div>
              </div>
            </div>

            {showDuplicates && (
              <div className="border-t border-border pt-3 space-y-2 text-[11px]">
                {report.duplicateFolkPeople.length > 0 && (
                  <div>
                    <div className="font-semibold text-warning mb-1">
                      Duplicate Folk Contact Names Touching Warm List (
                      {report.duplicateFolkPeople.length})
                    </div>
                    <ul className="space-y-1">
                      {report.duplicateFolkPeople.map((cluster) => (
                        <li
                          key={cluster.normalizedName}
                          className="rounded border border-border bg-surface-elevated px-2.5 py-1.5"
                        >
                          <strong>{cluster.displayName}:</strong>{" "}
                          {cluster.people
                            .map(
                              (p) =>
                                `${p.companyName ?? "no company"}${p.email ? ` (${p.email})` : ""}`,
                            )
                            .join(" · ")}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {report.duplicateFolkCompanies.length > 0 && (
                  <div>
                    <div className="font-semibold text-muted mb-1">
                      Duplicate / Variant Folk Companies Detected (
                      {report.duplicateFolkCompanies.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {report.duplicateFolkCompanies.slice(0, 20).map((c) => (
                        <span
                          key={c.companyKey}
                          className="rounded border border-border bg-surface-elevated px-2 py-0.5 text-muted"
                        >
                          {c.names.join(" / ")} ({c.folkCompanyIds.length})
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Filter & Batch Bar */}
          <div className="rounded-xl border border-border bg-surface p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["actionable", "Needs Action"],
                    ["high_confidence", "High Confidence"],
                    ["multiple_candidates", "Multiple"],
                    ["possible", "Possible"],
                    ["needs_investigation", "Investigate"],
                    ["no_match", "No Match"],
                    ["kept_unlinked", "Kept Unlinked"],
                    ["confirmed", "Confirmed"],
                    ["all", "All"],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setBucketFilter(val)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                      bucketFilter === val
                        ? "border-accent/60 bg-accent/10 text-accent"
                        : "border-border bg-surface-elevated text-muted hover:text-foreground"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by founder"
                  value={ownerFilter}
                  onChange={(e) => setOwnerFilter(e.target.value)}
                  className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All owners</option>
                  {founders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                  <option value="shared">Tim &amp; Ben (Shared)</option>
                </select>

                <label className="inline-flex items-center gap-1.5 text-muted">
                  <input
                    type="checkbox"
                    checked={includeParked}
                    onChange={(e) => setIncludeParked(e.target.checked)}
                  />
                  Include Parked
                </label>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="relative flex-1">
                <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Warm List name, company, Folk candidate, email..."
                  className="w-full rounded-lg border border-border bg-surface-elevated pl-8 pr-3 py-1.5 text-xs text-foreground"
                />
              </div>

              {report && !report.searchComplete && (
                <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-[11px] text-warning">
                  Batch confirmation is disabled because the Folk scan is
                  incomplete. Refresh for a complete scan or review and confirm
                  contacts individually.
                </div>
              )}

              {visibleHighConfidence.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const allChecked = visibleHighConfidence.every(
                        (i) => batchSelectedIds[i.warmItemId],
                      );
                      if (allChecked) {
                        setBatchSelectedIds({});
                      } else {
                        const next: Record<string, boolean> = {};
                        for (const item of visibleHighConfidence) {
                          next[item.warmItemId] = true;
                        }
                        setBatchSelectedIds(next);
                      }
                    }}
                    className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-[11px] font-medium hover:border-accent"
                  >
                    {visibleHighConfidence.every(
                      (i) => batchSelectedIds[i.warmItemId],
                    )
                      ? "Clear High-Confidence Selection"
                      : `Select High Confidence (${visibleHighConfidence.length})`}
                  </button>
                  {selectedBatchRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowBatchPreview(true)}
                      className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-[11px] font-semibold text-accent-foreground"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Preview &amp; Confirm ({selectedBatchRows.length})
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Results List */}
          {filteredItems.length === 0 ? (
            <div className="rounded-xl border border-border bg-surface p-8 text-center text-xs text-muted">
              No Warm List contacts match this filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredItems.map((item) => {
                const badge = CLASSIFICATION_STYLES[item.classification];
                const selectedCandidate = getSelectedCandidate(item);
                const isBusy = busyId === item.warmItemId;
                const isHighConfidence =
                  batchAllowed &&
                  item.classification === "high_confidence" &&
                  !item.reconciliationKeepUnlinked &&
                  !item.folkPersonLinkId;

                return (
                  <div
                    key={item.warmItemId}
                    className="rounded-xl border border-border bg-surface p-4 space-y-3 text-xs"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        {isHighConfidence && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${item.fullName} for batch confirm`}
                            checked={Boolean(batchSelectedIds[item.warmItemId])}
                            onChange={(e) =>
                              setBatchSelectedIds((prev) => ({
                                ...prev,
                                [item.warmItemId]: e.target.checked,
                              }))
                            }
                            className="mt-1"
                          />
                        )}
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {item.fullName}
                            </span>
                            {item.companyOrRole && (
                              <span className="text-muted">
                                · {item.companyOrRole}
                              </span>
                            )}
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            {item.reconciliationKeepUnlinked && (
                              <span className="rounded-full border border-border bg-surface-elevated px-2 py-0.5 text-[10px] text-muted">
                                Kept unlinked
                              </span>
                            )}
                            <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted">
                              {item.ownerName} ·{" "}
                              {WARM_TEMPERATURE_LABELS[item.temperature]} ·{" "}
                              {item.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted">{item.reason}</p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {selectedCandidate &&
                          item.classification !== "confirmed" && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void confirmSingleMatch(
                                  item.warmItemId,
                                  selectedCandidate.folkPersonId,
                                  Boolean(item.folkPersonLinkId),
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-foreground disabled:opacity-40"
                            >
                              <Check className="h-3 w-3" />
                              Confirm Match
                            </button>
                          )}

                        <button
                          type="button"
                          onClick={() => {
                            if (manualSearchOpenId === item.warmItemId) {
                              setManualSearchOpenId(null);
                            } else {
                              setManualSearchOpenId(item.warmItemId);
                              void handleManualFolkSearch(item.fullName);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-[11px] hover:border-accent"
                        >
                          <Search className="h-3 w-3" />
                          Search Folk
                        </button>

                        {!item.folkPersonLinkId &&
                          !item.reconciliationKeepUnlinked && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runDecision(
                                  item.warmItemId,
                                  "keep_unlinked",
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted hover:text-foreground"
                            >
                              <Ban className="h-3 w-3" />
                              Keep Unlinked
                            </button>
                          )}

                        {item.reconciliationKeepUnlinked && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void runDecision(
                                item.warmItemId,
                                "clear_keep_unlinked",
                              )
                            }
                            className="rounded-lg border border-border px-2.5 py-1 text-[11px] text-accent"
                          >
                            Re-enable Matching
                          </button>
                        )}

                        {!item.folkPersonLinkId && (
                          <button
                            type="button"
                            onClick={() => openProposeModal(item)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted hover:text-foreground"
                          >
                            <UserPlus className="h-3 w-3" />
                            Propose New in Folk
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Candidates list */}
                    {item.candidates.length > 0 && (
                      <div className="space-y-2 pt-1">
                        {item.candidates.map((cand) => {
                          const isPicked =
                            selectedCandidate?.folkPersonId ===
                            cand.folkPersonId;
                          const liNorm = normalizeExternalUrl(cand.linkedinUrl);

                          return (
                            <div
                              key={cand.folkPersonId}
                              className={`rounded-lg border p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2 ${
                                isPicked
                                  ? "border-accent/50 bg-surface-elevated"
                                  : "border-border bg-surface-elevated/50"
                              }`}
                            >
                              <div className="flex items-start gap-2.5">
                                {item.candidates.length > 1 && (
                                  <input
                                    type="radio"
                                    name={`cand-${item.warmItemId}`}
                                    checked={isPicked}
                                    onChange={() =>
                                      setPickedFolkByWarmId((prev) => ({
                                        ...prev,
                                        [item.warmItemId]: cand.folkPersonId,
                                      }))
                                    }
                                    className="mt-1"
                                  />
                                )}
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-foreground">
                                      {cand.fullName}
                                    </span>
                                    {cand.companyName && (
                                      <span className="text-muted">
                                        @ {cand.companyName}
                                      </span>
                                    )}
                                    {cand.jobTitle && (
                                      <span className="text-muted">
                                        · {cand.jobTitle}
                                      </span>
                                    )}
                                    <a
                                      href={cand.folkProfileUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
                                    >
                                      Folk Profile
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
                                    <span>
                                      Email: {cand.email ?? "none recorded"}
                                    </span>
                                    {liNorm.href ? (
                                      <a
                                        href={liNorm.href}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-accent hover:underline"
                                      >
                                        LinkedIn ↗
                                      </a>
                                    ) : (
                                      <span>LinkedIn: none</span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                    <span className="rounded border border-success/30 bg-success/10 px-1.5 py-0.5 text-success">
                                      Tier {cand.matchTier}:{" "}
                                      {cand.matchEvidence}
                                    </span>
                                    {cand.trackerMemberships.goldAccounts.map(
                                      (g) => (
                                        <span
                                          key={g.id}
                                          className="rounded border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-accent"
                                        >
                                          Gold List: {g.companyName}
                                        </span>
                                      ),
                                    )}
                                    {cand.trackerMemberships.breakfasts.map(
                                      (b) => (
                                        <span
                                          key={`${b.eventId}-${b.title}`}
                                          className="rounded border border-border bg-surface px-1.5 py-0.5 text-foreground"
                                        >
                                          Breakfast: {b.title} ({b.responseStatus})
                                        </span>
                                      ),
                                    )}
                                  </div>

                                  {cand.conflicts.length > 0 && (
                                    <p className="text-[11px] text-warning">
                                      Conflict / Note:{" "}
                                      {cand.conflicts.join(" · ")}
                                    </p>
                                  )}
                                </div>
                              </div>

                              {!item.folkPersonLinkId && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void runDecision(
                                      item.warmItemId,
                                      "dismiss_candidate",
                                      cand.folkPersonId,
                                    )
                                  }
                                  className="text-[11px] text-muted hover:text-danger shrink-0"
                                >
                                  Dismiss suggestion
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {item.dismissedCount > 0 && !item.folkPersonLinkId && (
                      <div className="text-[11px] text-muted flex items-center gap-2">
                        <span>
                          {item.dismissedCount} dismissed Folk suggestion(s) hidden.
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void runDecision(
                              item.warmItemId,
                              "restore_dismissed",
                            )
                          }
                          className="text-accent hover:underline"
                        >
                          Restore dismissed
                        </button>
                      </div>
                    )}

                    {/* Manual Folk search panel */}
                    {manualSearchOpenId === item.warmItemId && (
                      <div className="rounded-lg border border-accent/40 bg-surface-elevated p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-foreground">
                            Search Folk CRM manually for {item.fullName}
                          </span>
                          <button
                            type="button"
                            onClick={() => setManualSearchOpenId(null)}
                            className="text-muted hover:text-foreground"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={manualQuery}
                            onChange={(e) =>
                              void handleManualFolkSearch(e.target.value)
                            }
                            placeholder="Search by name, email, or company..."
                            className="flex-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        {manualSearching ? (
                          <p className="text-[11px] text-muted">
                            Searching Folk CRM...
                          </p>
                        ) : manualHits.length === 0 ? (
                          <p className="text-[11px] text-muted">
                            No Folk contacts found matching &ldquo;{manualQuery}
                            &rdquo;.
                          </p>
                        ) : (
                          <div className="max-h-48 overflow-y-auto divide-y divide-border rounded border border-border bg-surface">
                            {manualHits.map((hit) => (
                              <div
                                key={hit.folkPersonId}
                                className="px-3 py-2 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-foreground">
                                    {hit.fullName}
                                    {hit.companyName
                                      ? ` · ${hit.companyName}`
                                      : ""}
                                  </div>
                                  <div className="text-[11px] text-muted truncate">
                                    {hit.jobTitle ? `${hit.jobTitle} · ` : ""}
                                    {hit.email ?? "no email"}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void confirmSingleMatch(
                                      item.warmItemId,
                                      hit.folkPersonId,
                                      Boolean(item.folkPersonLinkId),
                                    )
                                  }
                                  className="rounded bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-foreground shrink-0"
                                >
                                  Link Contact
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Batch Confirm Preview Modal */}
      {showBatchPreview && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-border bg-surface p-5 space-y-4 text-xs max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-accent" />
                Confirm Selected High-Confidence Folk Matches (
                {selectedBatchRows.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowBatchPreview(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-muted">
              Only links explicitly selected below will be saved in your tracker.
              No Folk CRM records are modified or created.
            </p>
            <div className="max-h-72 overflow-y-auto rounded-lg border border-border divide-y divide-border">
              {selectedBatchRows.map((item) => {
                const cand = getSelectedCandidate(item);
                if (!cand) return null;
                return (
                  <div
                    key={item.warmItemId}
                    className="p-2.5 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-medium text-foreground">
                        {item.fullName}{" "}
                        {item.companyOrRole ? `(${item.companyOrRole})` : ""}
                      </div>
                      <div className="text-[11px] text-success">
                        → {cand.fullName}
                        {cand.companyName ? ` @ ${cand.companyName}` : ""}
                        {cand.email ? ` · ${cand.email}` : ""}
                      </div>
                    </div>
                    <span className="text-[10px] text-muted shrink-0">
                      Tier {cand.matchTier}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBatchPreview(false)}
                className="rounded-lg border border-border px-3.5 py-1.5 text-muted hover:text-foreground"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={batchSubmitting}
                onClick={() => void executeBatchConfirm()}
                className="rounded-lg bg-accent px-4 py-1.5 font-semibold text-accent-foreground disabled:opacity-40"
              >
                {batchSubmitting
                  ? "Confirming..."
                  : `Confirm ${selectedBatchRows.length} Match(es)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Propose New Folk Contact Modal */}
      {proposeRow && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-surface p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">
                Propose New Folk Contact
              </h2>
              <button
                type="button"
                onClick={() => setProposeRow(null)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-muted">
              Submits a proposal to the Review Queue so a founder can approve
              creating this contact in Folk CRM.
            </p>
            <form onSubmit={handleSubmitProposeFolk} className="space-y-3">
              <div>
                <label className="text-[11px] text-muted block mb-1">
                  Full name
                </label>
                <input
                  type="text"
                  required
                  value={proposeName}
                  onChange={(e) => setProposeName(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Company
                  </label>
                  <input
                    type="text"
                    value={proposeCompany}
                    onChange={(e) => setProposeCompany(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Job title
                  </label>
                  <input
                    type="text"
                    value={proposeJobTitle}
                    onChange={(e) => setProposeJobTitle(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={proposeEmail}
                    onChange={(e) => setProposeEmail(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-muted block mb-1">
                    LinkedIn URL
                  </label>
                  <input
                    type="text"
                    value={proposeLinkedin}
                    onChange={(e) => setProposeLinkedin(e.target.value)}
                    placeholder="https://www.linkedin.com/in/..."
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                  />
                </div>
              </div>
              <div>
                <label className="text-[11px] text-muted block mb-1">
                  Note for Folk profile (optional)
                </label>
                <textarea
                  rows={2}
                  value={proposeNote}
                  onChange={(e) => setProposeNote(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-1.5"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setProposeRow(null)}
                  className="rounded-lg border border-border px-3.5 py-1.5 text-muted hover:text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={proposeSubmitting}
                  className="rounded-lg bg-accent px-4 py-1.5 font-semibold text-accent-foreground disabled:opacity-40"
                >
                  {proposeSubmitting ? "Submitting..." : "Send to Review Queue"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
