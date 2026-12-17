"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Ban,
  ChevronDown,
  ChevronRight,
  Info,
  RotateCcw,
  X,
} from "lucide-react";
import type { RelationshipWarning } from "@/lib/relationships/warnings";

function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getLevelMeta(level: RelationshipWarning["level"]) {
  switch (level) {
    case "block":
      return {
        label: "Blocked",
        containerClass: "border-danger/40 bg-danger/10",
        badgeClass: "border-danger/40 bg-danger/15 text-danger",
        textClass: "text-danger",
        Icon: Ban,
      };
    case "review":
      return {
        label: "Review",
        containerClass: "border-warning/40 bg-warning/10",
        badgeClass: "border-warning/40 bg-warning/15 text-warning",
        textClass: "text-warning",
        Icon: AlertTriangle,
      };
    case "info":
      return {
        label: "Context",
        containerClass: "border-border bg-surface-elevated",
        badgeClass: "border-accent/30 bg-accent/10 text-accent",
        textClass: "text-accent",
        Icon: Info,
      };
  }
}

export function WarningCountPills({
  warnings,
}: {
  warnings: readonly RelationshipWarning[];
}) {
  if (!warnings.length) return null;
  const blocks = warnings.filter((w) => w.level === "block").length;
  const reviews = warnings.filter((w) => w.level === "review").length;
  const infos = warnings.filter((w) => w.level === "info").length;

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {blocks > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">
          <Ban className="h-3 w-3" />
          {blocks} blocked
        </span>
      )}
      {reviews > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning">
          <AlertTriangle className="h-3 w-3" />
          {reviews} review
        </span>
      )}
      {infos > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
          <Info className="h-3 w-3" />
          {infos} context
        </span>
      )}
    </span>
  );
}

export function RelationshipWarningsBanner({
  warnings,
  folkPersonLinkId,
  compact = false,
  showHistoryLink = false,
  historyHref = null,
  defaultShowInfo,
}: {
  warnings: readonly RelationshipWarning[];
  folkPersonLinkId?: string | null;
  compact?: boolean;
  showHistoryLink?: boolean;
  historyHref?: string | null;
  defaultShowInfo?: boolean;
}) {
  const [dismissedKeys, setDismissedKeys] = useState<string[]>([]);
  const [lastDismissed, setLastDismissed] =
    useState<RelationshipWarning | null>(null);
  const [showInfo, setShowInfo] = useState<boolean>(
    defaultShowInfo ?? !compact,
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const scopeKey = folkPersonLinkId ? `contact:${folkPersonLinkId}` : null;
  const visible = warnings.filter(
    (w) => !dismissedKeys.includes(`${w.code}:${w.fingerprint}`),
  );

  const primaryWarnings = visible.filter((w) => w.level !== "info");
  const infoWarnings = visible.filter((w) => w.level === "info");

  async function handleDismiss(w: RelationshipWarning) {
    const key = `${w.code}:${w.fingerprint}`;
    setDismissedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setLastDismissed(w);
    if (!scopeKey) return;
    setBusyKey(key);
    try {
      await fetch("/api/warnings/acknowledge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scopeKey,
          warningCode: w.code,
          fingerprint: w.fingerprint,
        }),
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUndoDismiss() {
    if (!lastDismissed) return;
    const target = lastDismissed;
    const key = `${target.code}:${target.fingerprint}`;
    setDismissedKeys((prev) => prev.filter((k) => k !== key));
    setLastDismissed(null);
    if (!scopeKey) return;
    await fetch("/api/warnings/acknowledge", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scopeKey,
        warningCode: target.code,
        fingerprint: target.fingerprint,
      }),
    });
  }

  if (visible.length === 0 && !lastDismissed) {
    return null;
  }

  const renderItem = (w: RelationshipWarning) => {
    const meta = getLevelMeta(w.level);
    const Icon = meta.Icon;
    const key = `${w.code}:${w.fingerprint}`;
    const whenFormatted = formatShortDate(w.when);

    return (
      <div
        key={key}
        className={`rounded-lg border px-3.5 py-2.5 text-xs space-y-1 ${meta.containerClass}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium shrink-0 ${meta.badgeClass}`}
            >
              <Icon className="h-3 w-3" />
              {meta.label}
            </span>
            <span className="font-medium text-foreground">{w.summary}</span>
          </div>
          {w.dismissible && scopeKey && (
            <button
              type="button"
              disabled={busyKey === key}
              onClick={() => handleDismiss(w)}
              title="Dismiss for your view"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-surface hover:text-foreground shrink-0"
            >
              <X className="h-3 w-3" />
              Dismiss
            </button>
          )}
        </div>

        <p className="text-muted leading-relaxed">{w.why}</p>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted pt-0.5">
          {w.who && <span>Who: {w.who}</span>}
          {whenFormatted && <span>When: {whenFormatted}</span>}
          {w.evidenceUrl && (
            <Link
              href={w.evidenceUrl}
              className="text-accent hover:underline font-medium"
            >
              View evidence →
            </Link>
          )}
          {showHistoryLink &&
            historyHref &&
            w.evidenceUrl !== historyHref && (
              <Link
                href={historyHref}
                className="text-accent hover:underline font-medium"
              >
                View relationship history →
              </Link>
            )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-2">
      {primaryWarnings.map(renderItem)}

      {infoWarnings.length > 0 && (
        <div className="space-y-2">
          {compact ? (
            <button
              type="button"
              onClick={() => setShowInfo((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-xs text-muted hover:text-foreground"
            >
              {showInfo ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <Info className="h-3.5 w-3.5 text-accent" />
              <span>
                {infoWarnings.length} relationship context{" "}
                {infoWarnings.length === 1 ? "note" : "notes"}
              </span>
            </button>
          ) : null}
          {showInfo && (
            <div className="space-y-2">{infoWarnings.map(renderItem)}</div>
          )}
        </div>
      )}

      {lastDismissed && (
        <div className="flex items-center justify-between rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs text-muted">
          <span>Dismissed: {lastDismissed.summary}</span>
          <button
            type="button"
            onClick={handleUndoDismiss}
            className="inline-flex items-center gap-1 text-accent hover:underline font-medium"
          >
            <RotateCcw className="h-3 w-3" />
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
