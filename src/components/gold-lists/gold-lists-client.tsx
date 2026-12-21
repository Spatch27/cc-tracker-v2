"use client";
import { MoreTools, meFirst, founderLabel, SyncDetails } from "@/components/founder-controls";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  Crown,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  Users,
  X,
} from "lucide-react";
import type { FounderOption } from "@/lib/founders";
import type {
  SerializedSyncRun,
  SyncHealthSummary,
} from "@/lib/folk/sync-status";
import {
  computeAccountMomentumCue,
  computeSignalStrengthScore,
  formatGoldRoleLabel,
  formatGoldSignalTypeLabel,
  GOLD_DIMENSION_META,
  isAccountOnHold,
  MAX_GOLD_ACCOUNTS_PER_FOUNDER,
  type AccountFitSummary,
  type GoldDimension,
} from "@/lib/gold-lists/rules";

export interface GoldListItem {
  id: string;
  ownerUserId: string;
  ownerName: string;
  status: "active" | "archived";
  companyName: string;
  companyDomain: string | null;
  folkCompanyId: string | null;
  marketingTeamSize: number | null;
  legacySetupNotes: string | null;
  holdUntil?: string | null;
  holdReason?: string | null;
  fit: AccountFitSummary;
  mappedContactsCount: number;
  coverageGapsCount: number;
  formerContactsCount?: number;
  primaryContact?: {
    personLinkId: string;
    fullName: string;
    roleCategory: string;
    email: string | null;
    contactSuppressed: boolean;
  } | null;
  dimensionsCovered?: GoldDimension[];
  latestSignal: {
    id: string;
    signalType: string;
    title: string;
    factType?: string;
    signalDate: string | null;
  } | null;
  openActionsCount: number;
  needsReviewActionsCount?: number;
  overdueActionsCount?: number;
  upcomingBreakfastCount?: number;
  upcomingBreakfastLabel?: string | null;
  lastActivityAt: string | null;
  unverifiedContactActivity: {
    personId: string;
    fullName: string;
    occurredAt: string;
  } | null;
  lastVerifiedAt?: string | null;
}

export type SerializedBulkSyncRun = SerializedSyncRun;

interface FolkCompanyOption {
  folkCompanyId: string;
  name: string;
  domain: string | null;
  industries: string[];
}

type SignalContactFilter =
  | "all"
  | "has_gaps"
  | "no_contacts"
  | "has_signals"
  | "contact_activity"
  | "no_outreach"
  | "open_actions";

type SortMode =
  | "needs_attention"
  | "recent"
  | "name_asc"
  | "actions_desc"
  | "activity_desc"
  | "activity_asc";

function getCueBadgeClass(
  tone: "danger" | "warning" | "accent" | "success" | "muted",
): string {
  switch (tone) {
    case "danger":
      return "border-danger/40 bg-danger/10 text-danger";
    case "warning":
      return "border-warning/40 bg-warning/10 text-warning";
    case "accent":
      return "border-accent/40 bg-accent/10 text-accent";
    case "success":
      return "border-success/40 bg-success/10 text-success";
    default:
      return "border-border bg-surface-elevated text-muted";
  }
}

function LastTouch({ account }: { account: GoldListItem }) {
  const activity = account.unverifiedContactActivity;
  const date = (iso: string) => new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London",
  });
  return (
    <div className="space-y-1 text-xs">
      {account.lastActivityAt && (
        <div className="font-medium text-foreground">
          Verified · {date(account.lastActivityAt)}
        </div>
      )}
      {activity ? (
        <div className="text-[11px] leading-4">
          <div className="font-medium text-amber-700 dark:text-amber-400">
            Contact activity · {date(activity.occurredAt)}
          </div>
          <div className="text-muted">Company unverified</div>
          <Link
            href={`/contacts/${activity.personId}`}
            onClick={(event) => event.stopPropagation()}
            className="relative z-10 block text-accent hover:underline focus-visible:underline"
          >
            View history · {activity.fullName} →
          </Link>
        </div>
      ) : !account.lastActivityAt ? (
        <span className="text-muted">No recorded activity</span>
      ) : null}
    </div>
  );
}

export function GoldListsClient({
  initialAccounts,
  founders,
  initialOwnerCounts,
  currentFounderUserId,
  initialOwnerFilter = "all_active",
  initialLastBulkSync = null,
  initialSyncHealth = null,
  dbReady,
  nowIso,
}: {
  initialAccounts: GoldListItem[];
  founders: FounderOption[];
  initialOwnerCounts: Record<string, number>;
  currentFounderUserId: string | null;
  initialOwnerFilter?: string;
  initialLastBulkSync?: SerializedBulkSyncRun | null;
  initialSyncHealth?: SyncHealthSummary | null;
  dbReady: boolean;
  nowIso?: string;
}) {
  const router = useRouter();
  const [fallbackNowIso] = useState(() => new Date().toISOString());
  const referenceNow = new Date(nowIso ?? fallbackNowIso);
  // router.refresh() returns new server props after sync and account creation.
  const accounts = initialAccounts;
  const ownerCounts = initialOwnerCounts;
  const [ownerFilter, setOwnerFilter] = useState<string>(initialOwnerFilter);

  function selectOwnerFilter(nextOwner: string) {
    setOwnerFilter(nextOwner);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("owner", nextOwner);
      window.history.replaceState(null, "", url.pathname + url.search);
    }
  }
  const [searchQuery, setSearchQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState<SignalContactFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("name_asc");
  const [hideOnHold, setHideOnHold] = useState(false);
  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
  const [showAdd, setShowAdd] = useState(false);
  const [bulkSyncing, setBulkSyncing] = useState(false);
  const [bulkSyncProgress, setBulkSyncProgress] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [lastBulkSync, setLastBulkSync] = useState<SerializedBulkSyncRun | null>(
    initialLastBulkSync,
  );
  const [syncHealth, setSyncHealth] = useState<SyncHealthSummary | null>(
    initialSyncHealth,
  );

  const [companyQuery, setCompanyQuery] = useState("");
  const [folkCompanies, setFolkCompanies] = useState<FolkCompanyOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [folkConfigured, setFolkConfigured] = useState(true);
  const [selectedCompany, setSelectedCompany] =
    useState<FolkCompanyOption | null>(null);
  const [selectedOwnerId, setSelectedOwnerId] = useState<string>(
    currentFounderUserId ?? founders[0]?.id ?? "",
  );
  const [teamSize, setTeamSize] = useState("");
  const [legacyNotes, setLegacyNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSyncAllFolk() {
    setBulkSyncing(true);
    setError(null);
    setSyncNotice(null);
    setBulkSyncProgress("Starting sync...");

    let totalProcessed = 0;
    let totalSucceeded = 0;
    let totalFailed = 0;
    let totalRead = 0;
    let totalInserted = 0;
    let totalUpdated = 0;
    let totalFlagged = 0;
    let totalErrors = 0;
    let totalOverall: number | null = null;

    try {
      for (let round = 0; round < 10; round += 1) {
        const res = await fetch("/api/gold-lists/sync-folk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            batchSize: 20,
            staleAfterMinutes: 5,
            maxPagesPerContact: 2,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error ?? "Failed to sync Folk interactions");
          break;
        }

        const processed = Number(data.accountsProcessed ?? 0);
        const succeeded = Number(
          data.accountsSucceeded ??
            Math.max(0, processed - Number(data.accountsFailed ?? 0)),
        );
        const failed = Number(data.accountsFailed ?? 0);
        const remaining = Number(data.remainingCount ?? 0);
        const unattempted = Number(data.accountsUnattempted ?? remaining);
        if (totalOverall === null) {
          totalOverall = Number(data.totalEligible ?? processed + unattempted);
        }
        totalProcessed += processed;
        totalSucceeded += succeeded;
        totalFailed += failed;
        totalRead += Number(data.recordsRead ?? 0);
        totalInserted += Number(data.insertedCount ?? 0);
        totalUpdated += Number(data.updatedCount ?? 0);
        totalFlagged += Number(data.actionsFlaggedForReview ?? 0);
        totalErrors += Number(data.errorCount ?? 0);

        setBulkSyncProgress(
          `Syncing Folk activity... ${Math.min(totalProcessed, totalOverall)} / ${totalOverall}`,
        );

        if (unattempted === 0 || processed === 0) {
          const completedIso = new Date().toISOString();
          const finalStatus =
            (totalErrors > 0 || totalFailed > 0) && totalSucceeded === 0
              ? "failed"
              : totalErrors > 0 || totalFailed > 0
                ? "partial"
                : unattempted > 0
                  ? "incomplete"
                  : "succeeded";
          const manualRun: SerializedBulkSyncRun = {
            status: finalStatus,
            triggerMode: "manual",
            recordsRead: totalRead,
            accountsRemaining: remaining,
            startedAt: completedIso,
            finishedAt: completedIso,
            visibilityGapNote: `${totalSucceeded} synced${totalFailed > 0 ? `, ${totalFailed} failed` : ""}, ${totalInserted} new${totalUpdated > 0 ? `, ${totalUpdated} refreshed` : ""}`,
            errorSummary:
              totalErrors > 0 ? `${totalErrors} contact error(s)` : null,
          };
          setLastBulkSync(manualRun);
          setSyncHealth((prev) => ({
            lastAutoRun: prev?.lastAutoRun ?? null,
            lastManualRun: manualRun,
            lastUnknownTriggerRun: prev?.lastUnknownTriggerRun ?? null,
            lastSuccessfulRun:
              finalStatus === "succeeded"
                ? manualRun
                : prev?.lastSuccessfulRun ?? null,
            lastAnyRun: manualRun,
            isOverdue: finalStatus === "succeeded" ? false : prev?.isOverdue ?? true,
            isAutoOverdue: prev?.isAutoOverdue ?? true,
            hasIncompleteRun:
              finalStatus === "incomplete" || remaining > 0,
            accountsRemaining: remaining,
          }));
          const remainingContacts = data.trackerContactsSync?.remainingCount ?? 0;
          setSyncNotice(
            `Synced ${totalSucceeded} of ${totalProcessed} active Gold account(s): ${totalInserted} new interaction(s)${
              totalUpdated > 0 ? `, ${totalUpdated} refreshed` : ""
            }${
              totalFlagged > 0
                ? `, ${totalFlagged} follow-up action(s) flagged for reply review`
                : ""
            }${
              totalFailed > 0 || totalErrors > 0
                ? ` (${totalFailed} failed account(s), ${totalErrors} error(s))`
                : ""
            }.${remainingContacts > 0 ? ` A separate sync still has ${remainingContacts} Breakfast or Warm contacts to check.` : ""}`,
          );
          router.refresh();
          break;
        }
      }
    } catch {
      setError("Network error during bulk Folk interaction sync");
    } finally {
      setBulkSyncing(false);
      setBulkSyncProgress(null);
    }
  }

  async function searchFolkCompanies(q: string) {
    setSearching(true);
    try {
      const res = await fetch(`/api/folk/companies?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      setFolkConfigured(data.folkConfigured !== false);
      setFolkCompanies(data.companies ?? []);
    } catch {
      setError("Failed to search Folk companies");
    } finally {
      setSearching(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCompany) return;
    setError(null);
    setSaving(true);
    try {
      const res = await fetch("/api/gold-lists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folkCompanyId: selectedCompany.folkCompanyId,
          companyName: selectedCompany.name,
          domain: selectedCompany.domain,
          ownerUserId: selectedOwnerId,
          marketingTeamSize: teamSize.trim() ? Number(teamSize) : null,
          legacySetupNotes: legacyNotes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to add Gold account");
        return;
      }

      setShowAdd(false);
      setSelectedCompany(null);
      setTeamSize("");
      setLegacyNotes("");
      router.refresh();
    } catch {
      setError("Network error adding Gold account");
    } finally {
      setSaving(false);
    }
  }

  const ownerScoped = accounts.filter((a) => {
    if (ownerFilter === "all_active") return a.status === "active";
    if (ownerFilter === "archived") return a.status === "archived";
    return a.status === "active" && a.ownerUserId === ownerFilter;
  });

  const qLower = searchQuery.trim().toLowerCase();
  const filtered = ownerScoped
    .filter((a) => {
      if (
        hideOnHold &&
        isAccountOnHold(a.holdUntil ? new Date(a.holdUntil) : null, referenceNow)
      ) {
        return false;
      }
      if (quickFilter === "has_gaps" && a.coverageGapsCount === 0) return false;
      if (quickFilter === "no_contacts" && a.mappedContactsCount > 0) return false;
      if (quickFilter === "has_signals" && !a.latestSignal) return false;
      if (quickFilter === "contact_activity" && !a.unverifiedContactActivity) return false;
      if (quickFilter === "no_outreach" && a.lastActivityAt !== null) return false;
      if (quickFilter === "open_actions" && a.openActionsCount === 0) return false;

      if (!qLower) return true;
      const hay = [
        a.companyName,
        a.companyDomain,
        a.ownerName,
        a.primaryContact?.fullName,
        a.latestSignal?.title,
        a.legacySetupNotes,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(qLower);
    })
    .map((acc) => {
      const latestSignalDate = acc.latestSignal?.signalDate
        ? new Date(acc.latestSignal.signalDate)
        : null;
      const triggerScore = computeSignalStrengthScore(
        acc.latestSignal
          ? {
              signalType: acc.latestSignal.signalType,
              title: acc.latestSignal.title,
              factType: acc.latestSignal.factType,
              signalDate: latestSignalDate,
            }
          : null,
        referenceNow,
      );
      return {
        acc,
        triggerScore,
        latestSignalMs: latestSignalDate ? latestSignalDate.getTime() : 0,
        cue: computeAccountMomentumCue(
          {
            mappedContactsCount: acc.mappedContactsCount,
            formerContactsCount: acc.formerContactsCount ?? 0,
            needsReviewActionsCount: acc.needsReviewActionsCount ?? 0,
            overdueActionsCount: acc.overdueActionsCount ?? 0,
            latestSignal: acc.latestSignal
              ? {
                  signalType: acc.latestSignal.signalType,
                  signalDate: latestSignalDate,
                }
              : null,
            lastActivityAt: acc.lastActivityAt
              ? new Date(acc.lastActivityAt)
              : null,
            upcomingBreakfastLabel: acc.upcomingBreakfastLabel ?? null,
            dimensionsCoveredCount: acc.dimensionsCovered?.length ?? 0,
            holdUntil: acc.holdUntil ? new Date(acc.holdUntil) : null,
            holdReason: acc.holdReason ?? null,
            lastVerifiedAt: acc.lastVerifiedAt
              ? new Date(acc.lastVerifiedAt)
              : null,
          },
          referenceNow,
        ),
      };
    })
    .sort((x, y) => {
      const a = x.acc;
      const b = y.acc;
      if (sortMode === "needs_attention") {
        return (
          y.cue.priorityScore - x.cue.priorityScore ||
          y.triggerScore - x.triggerScore ||
          y.latestSignalMs - x.latestSignalMs ||
          a.companyName.localeCompare(b.companyName)
        );
      }
      if (sortMode === "name_asc") {
        return a.companyName.localeCompare(b.companyName);
      }
      if (sortMode === "actions_desc") {
        return (
          b.openActionsCount - a.openActionsCount ||
          a.companyName.localeCompare(b.companyName)
        );
      }
      if (sortMode === "activity_desc") {
        const at = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
        const bt = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
        return bt - at || a.companyName.localeCompare(b.companyName);
      }
      if (sortMode === "activity_asc") {
        const at = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
        const bt = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
        return at - bt || a.companyName.localeCompare(b.companyName);
      }
      return 0;
    });

  const selectedOwnerCount = ownerCounts[selectedOwnerId] ?? 0;
  const selectedOwnerAtCap =
    selectedOwnerCount >= MAX_GOLD_ACCOUNTS_PER_FOUNDER;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Crown className="h-5 w-5 text-accent" />
            <h1 className="text-2xl font-semibold tracking-tight">Gold Lists</h1>
          </div>
          <p className="text-sm text-muted mt-1">
            Account intelligence, decision-maker mapping, and cross-founder
            outreach (strictly capped at 50 active companies per founder).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!dbReady || bulkSyncing}
            title="Pull recent emails, calls, and meetings from Folk across all active Gold accounts (auto-runs daily at 07:30, 08:00 and 08:30 UK)"
            onClick={handleSyncAllFolk}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-foreground hover:border-accent disabled:opacity-40"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-accent ${bulkSyncing ? "animate-spin" : ""}`}
            />
            {bulkSyncProgress ?? "Sync Folk Activity"}
          </button>
          <MoreTools>
            <Link
              href="/gold-lists/import"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-foreground hover:border-accent"
            >
              <Upload className="h-3.5 w-3.5 text-accent" />
              Import from Excel
            </Link>
          </MoreTools>
          <button
            type="button"
            disabled={!dbReady}
            onClick={() => {
              setShowAdd(true);
              setError(null);
              searchFolkCompanies("");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
            Add Gold Account
          </button>
        </div>
      </div>

      {syncNotice && (
        <div className="rounded-xl border border-success/40 bg-success/10 p-3.5 text-xs text-success flex items-center justify-between gap-2">
          <span>{syncNotice}</span>
          <button type="button" onClick={() => setSyncNotice(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && !showAdd && (
        <div className="rounded-xl border border-danger/40 bg-danger/10 p-3.5 text-xs text-danger flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!dbReady && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-xs text-warning">
          Database tables need an update for Phase 3. Go to{" "}
          <Link href="/admin" className="underline font-semibold">
            Administration
          </Link>{" "}
          and click <strong>Re-check / Update Database Tables</strong>.
        </div>
      )}

      {/* Founder Cap Gauges & Filter Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {meFirst(founders, currentFounderUserId).map((f) => {
          const count = ownerCounts[f.id] ?? 0;
          const atCap = count >= MAX_GOLD_ACCOUNTS_PER_FOUNDER;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => selectOwnerFilter(f.id)}
              className={`rounded-xl border p-4 text-left transition-colors ${
                ownerFilter === f.id
                  ? "border-accent bg-surface-elevated"
                  : "border-border bg-surface hover:border-accent/40"
              }`}
            >
              <div className="flex items-center justify-between text-xs text-muted">
                <span>{founderLabel(f, currentFounderUserId)}</span>
                {atCap && (
                  <span className="rounded bg-warning/15 text-warning px-1.5 py-0.5 text-[10px] font-medium">
                    At Cap
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-xl font-semibold">
                {count} / {MAX_GOLD_ACCOUNTS_PER_FOUNDER}
              </p>
            </button>
          );
        })}

        <div className="rounded-xl border border-border bg-surface p-4 flex flex-col justify-between">
          <span className="text-xs text-muted">Quick Views</span>
          <div className="flex flex-wrap gap-2 mt-2">
            <button
              type="button"
              onClick={() => selectOwnerFilter("all_active")}
              className={`rounded-lg border px-2.5 py-1 text-xs ${
                ownerFilter === "all_active"
                  ? "border-accent bg-accent/15 text-accent font-medium"
                  : "border-border bg-surface-elevated text-muted"
              }`}
            >
              Both · active (
              {accounts.filter((a) => a.status === "active").length})
            </button>
            <button
              type="button"
              onClick={() => selectOwnerFilter("archived")}
              className={`rounded-lg border px-2.5 py-1 text-xs ${
                ownerFilter === "archived"
                  ? "border-accent bg-accent/15 text-accent font-medium"
                  : "border-border bg-surface-elevated text-muted"
              }`}
            >
              Archived (
              {accounts.filter((a) => a.status === "archived").length})
            </button>
          </div>
        </div>
      </div>

      <SyncDetails health={syncHealth} latest={lastBulkSync}>
      <div
        className={`rounded-xl border px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
          syncHealth?.hasIncompleteRun ||
          syncHealth?.isOverdue ||
          lastBulkSync?.status === "partial" ||
          lastBulkSync?.status === "failed"
            ? "border-warning/40 bg-warning/10"
            : "border-border bg-surface"
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
          <span>
            <strong className="text-foreground">
              {
                accounts.filter(
                  (a) => a.status === "active" && a.lastActivityAt !== null,
                ).length
              }
            </strong>{" "}
            of{" "}
            <strong className="text-foreground">
              {accounts.filter((a) => a.status === "active").length}
            </strong>{" "}
            active accounts have verified outreach
          </span>
          <span>Contact activity without a verified company link is shown separately.</span>
          <span className="text-border">·</span>
          <span>
            Auto sync (07:30 / 08:00 / 08:30 UK):{" "}
            {syncHealth?.lastAutoRun ? (
              <strong
                className={
                  syncHealth.lastAutoRun.status === "succeeded"
                    ? "text-success"
                    : "text-warning"
                }
              >
                {syncHealth.lastAutoRun.status.toUpperCase()} at{" "}
                {new Date(
                  syncHealth.lastAutoRun.finishedAt ??
                    syncHealth.lastAutoRun.startedAt,
                ).toLocaleString("en-GB")}
                {(syncHealth.lastAutoRun.accountsRemaining ?? 0) > 0
                  ? ` (${syncHealth.lastAutoRun.accountsRemaining} remaining)`
                  : ""}
              </strong>
            ) : (
              <span className="text-warning font-medium">
                no automatic run recorded yet
              </span>
            )}
          </span>
          <span className="text-border">·</span>
          <span>
            Manual sync:{" "}
            {syncHealth?.lastManualRun ? (
              <strong
                className={
                  syncHealth.lastManualRun.status === "succeeded"
                    ? "text-foreground"
                    : "text-warning"
                }
              >
                {syncHealth.lastManualRun.status.toUpperCase()} at{" "}
                {new Date(
                  syncHealth.lastManualRun.finishedAt ??
                    syncHealth.lastManualRun.startedAt,
                ).toLocaleString("en-GB")}{" "}
                ({syncHealth.lastManualRun.recordsRead} checked)
                {(syncHealth.lastManualRun.accountsRemaining ?? 0) > 0
                  ? ` (${syncHealth.lastManualRun.accountsRemaining} remaining)`
                  : ""}
              </strong>
            ) : syncHealth?.lastUnknownTriggerRun ? (
              <span className="text-muted">
                historical run (trigger unknown) ·{" "}
                {syncHealth.lastUnknownTriggerRun.status.toUpperCase()} at{" "}
                {new Date(
                  syncHealth.lastUnknownTriggerRun.finishedAt ??
                    syncHealth.lastUnknownTriggerRun.startedAt,
                ).toLocaleString("en-GB")}
              </span>
            ) : lastBulkSync && lastBulkSync.triggerMode === "manual" ? (
              <strong className="text-foreground">
                {new Date(
                  lastBulkSync.finishedAt ?? lastBulkSync.startedAt,
                ).toLocaleString("en-GB")}{" "}
                ({lastBulkSync.recordsRead} checked)
              </strong>
            ) : (
              "not run yet"
            )}
          </span>
          {syncHealth?.isOverdue && (
            <span className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/15 px-2 py-0.5 text-[10px] font-medium text-warning">
              <AlertTriangle className="h-3 w-3" />
              Sync overdue (&gt;26h since last complete sync)
            </span>
          )}
        </div>
        <span className="text-[11px] text-muted">
          <Link href="/reviews" className="text-accent hover:underline">
            Record checks
          </Link>{" "}
          at 07:00 UK
        </span>
      </div>

      </SyncDetails>

      {/* Search, Quick Filters, Sort & View Mode */}
      <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search company, contact, domain, owner, signal, or notes..."
              className="w-full rounded-lg border border-border bg-surface-elevated pl-8 pr-3 py-1.5 text-xs"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Sort Gold accounts"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-xs"
            >
              <option value="name_asc">Company A–Z</option>
              <option value="needs_attention">Needs Attention First</option>
              <option value="recent">Recently Updated</option>
              <option value="actions_desc">Most Open Actions</option>
              <option value="activity_desc">Most Recent Outreach</option>
              <option value="activity_asc">Least Recent Verified First</option>
            </select>

            <div className="inline-flex rounded-lg border border-border bg-surface-elevated p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("table")}
                title="Table view"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ${
                  viewMode === "table"
                    ? "bg-surface text-foreground font-medium"
                    : "text-muted hover:text-foreground"
                }`}
              >
                <List className="h-3.5 w-3.5" />
                Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                title="Card view"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ${
                  viewMode === "cards"
                    ? "bg-surface text-foreground font-medium"
                    : "text-muted hover:text-foreground"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Cards
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", "All"],
                ["no_contacts", "Needs Contacts"],
                ["has_gaps", "Has Coverage Gaps"],
                ["has_signals", "Has Signals"],
                ["no_outreach", "No Verified Outreach"],
                ["contact_activity", "Company Unverified"],
                ["open_actions", "Has Open Actions"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setQuickFilter(key)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                  quickFilter === key
                    ? "border-accent bg-accent/15 text-accent font-medium"
                    : "border-border bg-surface-elevated text-muted hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-muted cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideOnHold}
                onChange={(e) => setHideOnHold(e.target.checked)}
                className="rounded border-border"
              />
              <span>Hide on hold</span>
            </label>
            <span className="text-[11px] text-muted">
              Showing {filtered.length} of {ownerScoped.length}
            </span>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center space-y-2">
          <p className="text-sm font-medium">
            {ownerScoped.length === 0
              ? "No Gold accounts in this view yet"
              : "No Gold accounts match your current search or filter"}
          </p>
          <p className="text-xs text-muted">
            {ownerScoped.length === 0
              ? "Choose Add Gold Account or More → Import from Excel."
              : "Clear your search or switch filter pills to see all accounts."}
          </p>
        </div>
      ) : viewMode === "table" ? (
        <div className="rounded-xl border border-border bg-surface overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[820px]">
            <thead>
              <tr className="border-b border-border bg-surface-elevated/60 text-[11px] text-muted">
                <th className="py-2.5 px-4 font-medium">Company &amp; Fit</th>
                <th className="py-2.5 px-3 font-medium">Owner</th>
                <th className="py-2.5 px-3 font-medium">Key Contact</th>
                <th className="py-2.5 px-3 font-medium">Picture</th>
                <th className="py-2.5 px-3 font-medium">Next Move &amp; Signal</th>
                <th className="py-2.5 px-4 font-medium text-right">
                  Last Touch
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map(({ acc, cue }) => {
                const coveredSet = new Set(acc.dimensionsCovered ?? []);
                return (
                  <tr
                    key={acc.id}
                    onClick={() => router.push(`/gold-lists/${acc.id}`)}
                    className="hover:bg-surface-elevated/50 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4">
                      <Link
                        href={`/gold-lists/${acc.id}`}
                        className="font-semibold text-foreground hover:text-accent block"
                      >
                        {acc.companyName}
                      </Link>
                      <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                        <span className="text-[11px] text-muted">
                          {acc.companyDomain ?? "No domain"}
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.2 border text-[10px] whitespace-nowrap ${
                            acc.fit.meetsTeamSizeCriteria
                              ? "border-success/30 bg-success/10 text-success"
                              : "border-border bg-surface-elevated text-muted"
                          }`}
                        >
                          {acc.fit.summaryLabel}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-foreground whitespace-nowrap">
                      {acc.ownerName}
                    </td>
                    <td className="py-3 px-3">
                      {acc.primaryContact ? (
                        <div>
                          <span className="font-medium text-foreground block">
                            {acc.primaryContact.fullName}
                          </span>
                          <span className="text-[11px] text-muted">
                            {formatGoldRoleLabel(acc.primaryContact.roleCategory)}
                            {acc.mappedContactsCount > 1
                              ? ` +${acc.mappedContactsCount - 1}`
                              : ""}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[11px] font-medium text-warning">
                          {(acc.formerContactsCount ?? 0) > 0
                            ? "Former only"
                            : "Needs contact"}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div
                        className="flex items-center gap-1"
                        title="Marketing function coverage: Team, Process, Data, Tech"
                      >
                        {(["team", "process", "data", "tech"] as const).map(
                          (dim) => {
                            const filled = coveredSet.has(dim);
                            return (
                              <span
                                key={dim}
                                className={`inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-semibold border ${
                                  filled
                                    ? "border-success/40 bg-success/15 text-success"
                                    : "border-border bg-surface-elevated text-muted"
                                }`}
                              >
                                {GOLD_DIMENSION_META[dim].short}
                              </span>
                            );
                          },
                        )}
                      </div>
                      {acc.coverageGapsCount > 0 && (
                        <span className="text-[10px] text-warning block mt-0.5">
                          {acc.coverageGapsCount} gap
                          {acc.coverageGapsCount === 1 ? "" : "s"}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 max-w-[260px] space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          title={acc.holdReason ?? undefined}
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${getCueBadgeClass(
                            cue.tone,
                          )}`}
                        >
                          {cue.label === "No outreach" && acc.unverifiedContactActivity ? "Check contact history" : cue.label}
                        </span>
                        {acc.upcomingBreakfastLabel &&
                          !cue.label.startsWith("Breakfast:") && (
                            <span className="rounded-full border border-border bg-surface-elevated px-2 py-0.5 text-[10px] text-muted">
                              Breakfast: {acc.upcomingBreakfastLabel}
                            </span>
                          )}
                      </div>
                      {acc.latestSignal && (
                        <span className="truncate block text-[11px] text-muted">
                          <span className="text-accent">
                            {formatGoldSignalTypeLabel(
                              acc.latestSignal.signalType,
                            )}
                            :
                          </span>{" "}
                          {acc.latestSignal.title}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <LastTouch account={acc} />
                      {acc.openActionsCount > 0 && (
                        <span className="text-[10px] text-accent font-medium">
                          {acc.openActionsCount} open action
                          {acc.openActionsCount === 1 ? "" : "s"}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map(({ acc, cue }) => {
            const coveredSet = new Set(acc.dimensionsCovered ?? []);
            return (
              <article
                key={acc.id}
                className="relative rounded-xl border border-border bg-surface p-5 hover:border-accent/60 transition-colors space-y-3 block"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-accent" />
                      <h2 className="text-base font-semibold text-foreground">
                        <Link
                          href={`/gold-lists/${acc.id}`}
                          className="after:absolute after:inset-0 after:rounded-xl"
                        >
                          {acc.companyName}
                        </Link>
                      </h2>
                    </div>
                    <p className="text-xs text-muted mt-0.5">
                      Owner:{" "}
                      <strong className="text-foreground">{acc.ownerName}</strong>
                      {acc.companyDomain ? ` · ${acc.companyDomain}` : ""}
                    </p>
                  </div>
                  <span
                    title={acc.holdReason ?? undefined}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${getCueBadgeClass(
                      cue.tone,
                    )}`}
                  >
                    {cue.label === "No outreach" && acc.unverifiedContactActivity ? "Check contact history" : cue.label}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-foreground inline-flex items-center gap-1">
                    <Users className="h-3 w-3 text-muted" />
                    {acc.primaryContact
                      ? `${acc.primaryContact.fullName} (${formatGoldRoleLabel(
                          acc.primaryContact.roleCategory,
                        )})`
                      : (acc.formerContactsCount ?? 0) > 0
                        ? "Former only"
                        : "Needs contact"}
                  </span>
                  <div className="flex items-center gap-1">
                    {(["team", "process", "data", "tech"] as const).map(
                      (dim) => (
                        <span
                          key={dim}
                          className={`inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-semibold border ${
                            coveredSet.has(dim)
                              ? "border-success/40 bg-success/15 text-success"
                              : "border-border bg-surface-elevated text-muted"
                          }`}
                        >
                          {GOLD_DIMENSION_META[dim].short}
                        </span>
                      ),
                    )}
                  </div>
                </div>

                {acc.latestSignal && (
                  <div className="rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-accent shrink-0" />
                    <span className="truncate">
                      <span className="text-accent font-medium">
                        {formatGoldSignalTypeLabel(
                          acc.latestSignal.signalType,
                        )}
                        :
                      </span>{" "}
                      {acc.latestSignal.title}
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between text-xs text-muted">
                  <span>{acc.openActionsCount} open next action(s)</span>
                  <div className="text-right">
                    <LastTouch account={acc} />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal: Add Gold Account from Folk CRM */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-border bg-surface p-6 space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                Add Gold-List Company from Folk CRM
              </h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                {error}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                searchFolkCompanies(companyQuery);
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-muted absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={companyQuery}
                  onChange={(e) => setCompanyQuery(e.target.value)}
                  placeholder="Search Folk companies by name, domain, or industry..."
                  className="w-full rounded-lg border border-border bg-surface-elevated pl-9 pr-3 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground"
              >
                {searching ? "Searching..." : "Search"}
              </button>
            </form>

            {!folkConfigured ? (
              <p className="text-xs text-warning">
                FOLK_API_KEY is not configured.
              </p>
            ) : (
              <div className="overflow-y-auto space-y-1.5 max-h-48 pr-1">
                {folkCompanies.map((c) => {
                  const isSelected =
                    selectedCompany?.folkCompanyId === c.folkCompanyId;
                  const alreadyAdded = accounts.some(
                    (a) => a.folkCompanyId === c.folkCompanyId,
                  );
                  return (
                    <button
                      key={c.folkCompanyId}
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() => setSelectedCompany(c)}
                      className={`w-full text-left flex items-center justify-between gap-3 rounded-lg border p-2.5 text-xs transition-colors ${
                        isSelected
                          ? "border-accent bg-accent/15"
                          : "border-border bg-surface-elevated hover:border-accent/40"
                      } disabled:opacity-40`}
                    >
                      <div>
                        <p className="font-medium text-foreground">{c.name}</p>
                        <p className="text-muted">
                          {[c.domain, c.industries.join(", ")]
                            .filter(Boolean)
                            .join(" · ") || c.folkCompanyId}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-muted">
                        {alreadyAdded
                          ? "Already added"
                          : isSelected
                            ? "Selected"
                            : "Select"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <form
              onSubmit={handleCreate}
              className="space-y-3 border-t border-border pt-3 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-muted block mb-1">
                    Account Owner (50-company cap)
                  </label>
                  <select
                    value={selectedOwnerId}
                    onChange={(e) => setSelectedOwnerId(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs"
                  >
                    {founders.map((f) => {
                      const count = ownerCounts[f.id] ?? 0;
                      return (
                        <option key={f.id} value={f.id}>
                          {f.name} ({count} / {MAX_GOLD_ACCOUNTS_PER_FOUNDER})
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="text-muted block mb-1">
                    Marketing Team Size (ICP &gt; 10)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={teamSize}
                    onChange={(e) => setTeamSize(e.target.value)}
                    placeholder="e.g. 18"
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="text-muted block mb-1">
                  Legacy Technology / Setup Notes
                </label>
                <input
                  type="text"
                  value={legacyNotes}
                  onChange={(e) => setLegacyNotes(e.target.value)}
                  placeholder="e.g. Disconnected CRM/CMS stack"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs"
                />
              </div>

              {selectedOwnerAtCap && (
                <div className="rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-warning flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    Selected founder is already at 50 / 50 active companies.
                    Choose the other founder or archive an existing account.
                  </span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="rounded-lg border border-border px-4 py-2 text-xs text-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !selectedCompany || selectedOwnerAtCap}
                  className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                >
                  {saving ? "Adding..." : "Add to Gold List"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
