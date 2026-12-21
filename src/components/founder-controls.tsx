"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import type {
  SerializedSyncRun,
  SyncHealthSummary,
} from "@/lib/folk/sync-status";

export function meFirst<T extends { id: string }>(
  people: readonly T[],
  me: string | null,
) {
  return [...people].sort((a, b) => Number(b.id === me) - Number(a.id === me));
}

export function founderLabel(
  person: { id: string; name: string },
  me: string | null,
) {
  return person.id === me ? "Me" : person.name.split(" ")[0];
}

export function MoreTools({ children }: { children: ReactNode }) {
  return (
    <details
      className="group text-xs"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary className="cursor-pointer rounded-lg border border-border px-3 py-2 hover:border-accent">
        More
      </summary>
      <div className="mt-2 flex flex-wrap gap-2 rounded-xl border border-border bg-surface p-2">
        {children}
      </div>
    </details>
  );
}

export function FocusNotice({ label, href }: { label: string; href: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-3 text-sm">
      <span>
        Opened from This Week. Changes here leave the weekly plan unchanged.
      </span>
      <Link href={href} className="text-accent underline">
        Show full {label}
      </Link>
    </div>
  );
}

export function syncNeedsAttention(
  health: SyncHealthSummary | null,
  latest: SerializedSyncRun | null,
) {
  return (
    !health ||
    health.isOverdue ||
    health.isAutoOverdue ||
    health.hasIncompleteRun ||
    health.accountsRemaining > 0 ||
    [latest, health.lastAutoRun, health.lastManualRun].some(
      (run) =>
        run &&
        (run.status !== "succeeded" ||
          !!run.errorSummary ||
          (run.accountsRemaining ?? 0) > 0),
    ) ||
    !health.lastAutoRun ||
    !latest
  );
}

export function SyncDetails({
  health,
  latest,
  children,
}: {
  health: SyncHealthSummary | null;
  latest: SerializedSyncRun | null;
  children: ReactNode;
}) {
  if (syncNeedsAttention(health, latest)) {
    return (
      <div className="space-y-1">
        <p className="text-xs font-medium text-warning">
          {health?.isAutoOverdue
            ? "Automatic Folk check overdue."
            : latest?.status === "running"
              ? "Checking Folk…"
              : "Check Folk coverage before relying on these records."}
        </p>
        {children}
      </div>
    );
  }
  return (
    <details className="text-xs text-muted">
      <summary className="cursor-pointer hover:text-foreground">
        Folk sync details
      </summary>
      {children}
    </details>
  );
}

export function commitmentLink(source: string, id: string | null) {
  if (!id) return null;
  const key = encodeURIComponent(id);
  switch (source) {
    case "gold":
      return "/gold-lists/" + key;
    case "warm":
      return "/warm-list?focus=" + key;
    case "breakfast":
      return "/breakfasts/" + key;
    case "invitation":
      return "/breakfasts?invitation=" + key;
    case "followup":
      return "/actions?focus=" + key;
    default:
      return null;
  }
}
