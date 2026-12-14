"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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

export interface SerializedSyncRun {
  id: string;
  source: string;
  scope: string;
  status: "running" | "succeeded" | "partial" | "failed";
  recordsRead: number;
  visibilityGapNote: string | null;
  errorSummary: string | null;
  startedAt: string;
  finishedAt: string | null;
}

interface RecheckState {
  liveRecord: Record<string, unknown> | null;
  conflicts: Array<{
    field: string;
    baseValue: unknown;
    liveFolkValue: unknown;
    proposedValue: unknown;
  }>;
  note?: string;
}

type FilterTab = "pending_review" | "conflict" | "approved" | "history";

function formatValue(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "string") return val || "—";
  return JSON.stringify(val);
}

export function ReviewsClient({
  initialProposals,
  initialLastReconcileRun,
  dbReady,
  folkConfigured,
}: {
  initialProposals: SerializedProposal[];
  initialLastReconcileRun: SerializedSyncRun | null;
  dbReady: boolean;
  folkConfigured: boolean;
}) {
  const router = useRouter();
  const [proposals, setProposals] = useState<SerializedProposal[]>(initialProposals);
  const [lastRun, setLastRun] = useState<SerializedSyncRun | null>(
    initialLastReconcileRun,
  );
  const [tab, setTab] = useState<FilterTab>("pending_review");
  const [searchQuery, setSearchQuery] = useState("");
  const [targetFilter, setTargetFilter] = useState<"all" | "folk" | "tracker">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recheckById, setRecheckById] = useState<Record<string, RecheckState>>({});
  const [duplicateMatchesById, setDuplicateMatchesById] = useState<
    Record<string, DuplicateFolkMatchOption[]>
  >({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSummary, setEditSummary] = useState("");
  const [editChangesText, setEditChangesText] = useState("");
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // Pick existing Folk record state
  const [linkingProposalId, setLinkingProposalId] = useState<string | null>(null);
  const [folkSearchQuery, setFolkSearchQuery] = useState("");
  const [folkSearchLoading, setFolkSearchLoading] = useState(false);
  const [folkSearchResults, setFolkSearchResults] = useState<
    ExistingFolkPersonOption[]
  >([]);

  // Create new Folk person / proposal modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newFullName, setNewFullName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newJobTitle, setNewJobTitle] = useState("");
  const [newLinkedin, setNewLinkedin] = useState("");
  const [newSourceNote, setNewSourceNote] = useState("");
  const [creating, setCreating] = useState(false);

  const counts = {
    pending_review: proposals.filter((p) => p.status === "pending_review").length,
    conflict: proposals.filter((p) => p.status === "conflict").length,
    approved: proposals.filter((p) => p.status === "approved").length,
    history: proposals.filter((p) =>
      ["applied", "rejected", "failed"].includes(p.status),
    ).length,
  };

  const qLower = searchQuery.trim().toLowerCase();
  const visibleProposals = proposals.filter((p) => {
    const matchesTab =
      tab === "history"
        ? ["applied", "rejected", "failed"].includes(p.status)
        : p.status === tab;
    if (!matchesTab) return false;
    if (targetFilter !== "all" && p.targetSystem !== targetFilter) return false;
    if (!qLower) return true;
    const hay = [
      p.summary,
      p.entityType,
      p.entityId,
      p.folkRecordId,
      p.sourceNote,
      JSON.stringify(p.proposedChangesJson),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(qLower);
  });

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
      const listRes = await fetch("/api/proposals");
      if (listRes.ok) {
        const listData = await listRes.json();
        setProposals(listData.proposals ?? []);
      }
      setNotice(
        `Folk check finished (${data.summary.status}): ${data.summary.recordsChecked} linked record(s) checked, ${data.summary.conflictsCreated} new conflict(s) flagged.`,
      );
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

  async function handleRecheck(proposalId: string) {
    setError(null);
    setBusyId(proposalId);
    try {
      const res = await fetch(`/api/proposals/${proposalId}/recheck`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to fetch live Folk record");
        return;
      }
      setRecheckById((prev) => ({
        ...prev,
        [proposalId]: {
          liveRecord: data.liveRecord,
          conflicts: data.conflicts ?? [],
          note: data.note,
        },
      }));
      if (Array.isArray(data.duplicateMatches)) {
        setDuplicateMatchesById((prev) => ({
          ...prev,
          [proposalId]: data.duplicateMatches,
        }));
      }
    } catch {
      setError("Network error checking live Folk record");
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
      | "accept_live_folk_to_tracker",
    extra?: {
      resolvedChangesJson?: Record<string, unknown>;
      refreshedBaseSnapshotJson?: Record<string, unknown>;
      allowDuplicateCreate?: boolean;
    },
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
          setError(
            data.proposal?.applyError ||
              "Live values changed since this proposal was prepared — moved to Data Conflicts for review.",
          );
          setTab("conflict");
        } else {
          setError(data.error ?? "Failed to process proposal action");
        }
        return;
      }
      if (data.createdFolkId) {
        setNotice(
          `Created Folk record (${data.createdFolkId}) and synced link to Tracker.`,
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
        setNotice(`Proposal updated (${data.proposal?.status ?? decision}).`);
      }
      router.refresh();
    } catch {
      setError("Network error updating proposal");
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(proposal: SerializedProposal) {
    setLinkingProposalId(null);
    setEditingId(proposal.id);
    setEditSummary(proposal.summary);
    setEditChangesText(JSON.stringify(proposal.proposedChangesJson, null, 2));
  }

  async function searchExistingFolk(queryText: string) {
    setError(null);
    setFolkSearchLoading(true);
    try {
      const res = await fetch(
        `/api/folk/people?q=${encodeURIComponent(queryText.trim())}`,
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to search Folk contacts");
        return;
      }
      setFolkSearchResults(data.people ?? []);
    } catch {
      setError("Network error searching Folk contacts");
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
    setLinkingProposalId(proposal.id);
    const rawName =
      typeof proposal.proposedChangesJson.fullName === "string"
        ? proposal.proposedChangesJson.fullName.trim()
        : "";
    const tokens = rawName.split(/\s+/).filter(Boolean);
    const defaultQuery =
      tokens.length >= 2 ? tokens[tokens.length - 1] : rawName;
    setFolkSearchQuery(defaultQuery);
    setFolkSearchResults([]);
    await searchExistingFolk(defaultQuery);
  }

  async function handleLinkExistingFolk(
    proposal: SerializedProposal,
    person: ExistingFolkPersonOption,
  ) {
    setError(null);
    setNotice(null);
    setBusyId(proposal.id);
    try {
      const res = await fetch(`/api/proposals/${proposal.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "link_existing_folk_person",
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
        `Linked to existing Folk contact ${person.fullName} (and added to target breakfast if attached).`,
      );
      router.refresh();
    } catch {
      setError("Network error linking existing Folk contact");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveEdit(proposalId: string) {
    setError(null);
    setBusyId(proposalId);
    try {
      const parsedChanges = JSON.parse(editChangesText) as Record<string, unknown>;
      const res = await fetch(`/api/proposals/${proposalId}`, {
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
      setNotice("Proposal updated; approval status reset to pending_review if changed.");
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
            onClick={handleRunReconcile}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${reconciling ? "animate-spin" : ""}`}
            />
            {reconciling ? "Checking Folk..." : "Run Folk Sync Check"}
          </button>
        </div>
      </div>

      {/* Last reconciliation freshness bar — never claim "in sync" on partial/failed */}
      <div
        className={`rounded-xl border p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
          !lastRun
            ? "border-border bg-surface text-muted"
            : lastRun.status === "succeeded"
              ? "border-success/30 bg-success/10 text-foreground"
              : "border-warning/40 bg-warning/10 text-warning"
        }`}
      >
        <div className="space-y-0.5">
          <p className="font-medium flex items-center gap-1.5">
            {lastRun?.status === "succeeded" ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-success" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5" />
            )}
            <span>
              Folk Reconciliation:{" "}
              {lastRun ? lastRun.status.toUpperCase() : "NOT RUN YET"}
            </span>
          </p>
          {lastRun ? (
            <p className="text-muted">
              Checked {lastRun.recordsRead} linked record(s) at{" "}
              {new Date(lastRun.finishedAt ?? lastRun.startedAt).toLocaleString(
                "en-GB",
              )}
              {lastRun.visibilityGapNote ? ` · ${lastRun.visibilityGapNote}` : ""}
              {lastRun.errorSummary ? ` · Errors: ${lastRun.errorSummary}` : ""}
            </p>
          ) : (
            <p className="text-muted">
              Click <strong>Run Folk Sync Check</strong> to compare linked people
              and companies against live Folk CRM records.
            </p>
          )}
        </div>
      </div>

      {/* Collapsible Folk Safety Rules summary */}
      <details className="rounded-xl border border-border bg-surface p-4 text-xs">
        <summary className="cursor-pointer select-none font-medium text-foreground flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-accent shrink-0" />
          <span>Folk Safety Rules — When &amp; how the tracker can change Folk</span>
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
                <strong>Founder allowlist &amp; SHA-256 lock:</strong> agents cannot approve proposals, and edits invalidate prior approvals.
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

      <div className="flex flex-wrap gap-2">
        {(
          [
            ["pending_review", "Pending Proposals"],
            ["conflict", "Data Conflicts"],
            ["approved", "Approved (Ready to Apply)"],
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

      <div className="flex flex-col sm:flex-row gap-2 text-xs">
        <div className="relative flex-1">
          <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search proposals by name, company, field, or summary..."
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
          <option value="all">All Targets</option>
          <option value="folk">Folk Updates &amp; New Contacts</option>
          <option value="tracker">Tracker Updates &amp; Conflicts</option>
        </select>
      </div>

      {visibleProposals.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center text-sm text-muted">
          No items in this queue right now.
        </div>
      ) : (
        <div className="space-y-4">
          {visibleProposals.map((p) => {
            const recheck = recheckById[p.id];
            const duplicateMatches = duplicateMatchesById[p.id] ?? [];
            const isEditing = editingId === p.id;
            const displayFields = Array.from(
              new Set([
                ...Object.keys(p.baseSnapshotJson ?? {}),
                ...Object.keys(p.proposedChangesJson ?? {}),
              ]),
            ).filter((k) => !k.startsWith("_"));

            const isCreatePerson =
              p.targetSystem === "folk" &&
              p.entityType === "person" &&
              !p.folkRecordId &&
              (p.entityId.startsWith("new:") ||
                p.proposedChangesJson._operation === "create_person");
            const isBreakfastStatusChange =
              p.targetSystem === "tracker" &&
              p.proposedChangesJson._operation === "update_breakfast_invitation_status";

            return (
              <div
                key={p.id}
                className="rounded-xl border border-border bg-surface p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-mono border ${
                          p.status === "conflict"
                            ? "border-danger/40 bg-danger/10 text-danger"
                            : p.status === "pending_review"
                              ? "border-warning/40 bg-warning/10 text-warning"
                              : p.status === "approved"
                                ? "border-accent/40 bg-accent/15 text-accent"
                                : p.status === "applied"
                                  ? "border-success/40 bg-success/10 text-success"
                                  : "border-border bg-surface-elevated text-muted"
                        }`}
                      >
                        {p.status}
                      </span>
                      <span className="rounded-md border border-border bg-surface-elevated px-2 py-0.5 text-[11px] font-mono text-muted">
                        {p.targetSystem} · {p.entityType}
                      </span>
                      {isCreatePerson && (
                        <span className="rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                          New Folk Contact
                        </span>
                      )}
                      {isBreakfastStatusChange && (
                        <span className="rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                          Breakfast Status Change
                        </span>
                      )}
                      <span className="rounded-md border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-muted">
                        {p.factType}
                      </span>
                    </div>

                    <h2 className="text-base font-semibold text-foreground">
                      {p.summary}
                    </h2>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                      {p.evidenceDate && (
                        <span>
                          Evidence:{" "}
                          {new Date(p.evidenceDate).toLocaleDateString("en-GB")}
                        </span>
                      )}
                      <details className="text-[11px]">
                        <summary className="cursor-pointer hover:text-foreground select-none">
                          Technical details
                        </summary>
                        <span className="ml-2 font-mono">
                          Record: {p.folkRecordId ?? p.entityId} · Hash:{" "}
                          {p.payloadHash.slice(0, 12)}
                        </span>
                      </details>
                    </div>
                  </div>

                  {p.sourceUrl && (
                    <a
                      href={p.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-accent hover:underline shrink-0"
                    >
                      Source <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                {p.sourceNote && (
                  <p className="text-xs text-muted bg-surface-elevated rounded-lg px-3 py-2 border border-border">
                    {p.sourceNote}
                  </p>
                )}

                {p.applyError && (
                  <div className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-xs text-danger flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>{p.applyError}</span>
                  </div>
                )}

                {isEditing ? (
                  <div className="space-y-3 rounded-lg border border-border bg-surface-elevated p-4">
                    <div className="space-y-1">
                      <label className="text-xs text-muted block">Summary</label>
                      <input
                        type="text"
                        value={editSummary}
                        onChange={(e) => setEditSummary(e.target.value)}
                        className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                      />
                    </div>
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
                    <div className="flex flex-wrap gap-2">
                      {p.status === "conflict" && p.targetSystem === "folk" ? (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={async () => {
                            try {
                              const resolved = JSON.parse(editChangesText) as Record<
                                string,
                                unknown
                              >;
                              const refreshedBase =
                                recheck?.liveRecord ?? p.baseSnapshotJson;
                              await handleDecision(p, "resolve_conflict_apply", {
                                resolvedChangesJson: resolved,
                                refreshedBaseSnapshotJson: refreshedBase,
                              });
                              setEditingId(null);
                            } catch {
                              setError("Resolved values JSON is invalid");
                            }
                          }}
                          className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground"
                        >
                          Resolve &amp; Apply to Folk
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => handleSaveEdit(p.id)}
                          className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground"
                        >
                          Save Proposal Edits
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
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-elevated text-muted border-b border-border">
                        <tr>
                          <th className="px-3 py-2 font-medium">Field</th>
                          <th className="px-3 py-2 font-medium">
                            {p.targetSystem === "tracker"
                              ? "Tracker Current"
                              : "Base Snapshot"}
                          </th>
                          <th className="px-3 py-2 font-medium">
                            {p.targetSystem === "tracker" && !isBreakfastStatusChange
                              ? "Live Folk Value"
                              : "Proposed Change"}
                          </th>
                          {recheck?.liveRecord && (
                            <th className="px-3 py-2 font-medium text-accent">
                              Live Folk Now
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {displayFields.map((field) => {
                          const liveConflict = recheck?.conflicts.find(
                            (c) => c.field === field,
                          );
                          return (
                            <tr key={field}>
                              <td className="px-3 py-2 font-mono text-foreground">
                                {field}
                              </td>
                              <td className="px-3 py-2 text-muted break-all">
                                {formatValue(p.baseSnapshotJson?.[field])}
                              </td>
                              <td className="px-3 py-2 text-foreground font-medium break-all">
                                {formatValue(p.proposedChangesJson?.[field])}
                              </td>
                              {recheck?.liveRecord && (
                                <td
                                  className={`px-3 py-2 break-all ${
                                    liveConflict
                                      ? "text-danger font-medium"
                                      : "text-success"
                                  }`}
                                >
                                  {formatValue(recheck.liveRecord[field])}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {recheck?.note && (
                  <p className="text-xs text-muted">{recheck.note}</p>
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

                {["pending_review", "conflict", "approved"].includes(p.status) && (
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
                      placeholder="Optional review note..."
                      className="flex-1 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs text-foreground"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      {p.targetSystem === "folk" &&
                        (p.folkRecordId || (isCreatePerson && folkConfigured)) && (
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

                      {!isEditing && (
                        <button
                          type="button"
                          onClick={() => startEdit(p)}
                          className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs text-muted hover:text-foreground"
                        >
                          <Edit3 className="h-3 w-3" />
                          {p.status === "conflict" ? "Resolve Fields" : "Edit"}
                        </button>
                      )}

                      {p.status === "pending_review" && (
                        <>
                          {!isCreatePerson && !isBreakfastStatusChange && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => handleDecision(p, "approve")}
                              className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-accent/15 px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent/25"
                            >
                              <Check className="h-3 w-3" />
                              Approve
                            </button>
                          )}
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
                        </>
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
                        (isBreakfastStatusChange ? (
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
                            Accept Live Folk → Update Tracker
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
                            : "Keep Tracker Value"
                          : "Reject"}
                      </button>
                    </div>
                  </div>
                )}

                {linkingProposalId === p.id && (
                  <div className="rounded-lg border border-accent/40 bg-surface-elevated p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-foreground">
                        Link to an Existing Folk Record (adds them to the breakfast
                        without creating a duplicate in Folk)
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
                            void searchExistingFolk(folkSearchQuery);
                          }
                        }}
                        placeholder="Search Folk by name, email, or company..."
                        className="flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground"
                      />
                      <button
                        type="button"
                        disabled={folkSearchLoading}
                        onClick={() => searchExistingFolk(folkSearchQuery)}
                        className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                      >
                        <Search className="h-3 w-3" />
                        {folkSearchLoading ? "Searching..." : "Search Folk"}
                      </button>
                    </div>

                    {folkSearchLoading ? (
                      <p className="text-xs text-muted">
                        Searching all Folk CRM records (this can take a few
                        seconds)...
                      </p>
                    ) : folkSearchResults.length === 0 ? (
                      <p className="text-xs text-muted">
                        No Folk contacts matched &ldquo;{folkSearchQuery}&rdquo;. Try a
                        shorter name, company, or click{" "}
                        <strong>Approve &amp; Add to Folk</strong> above.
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
                              onClick={() => handleLinkExistingFolk(p, person)}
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
