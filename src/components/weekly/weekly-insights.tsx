"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, RotateCcw } from "lucide-react";
import type { WeeklyInsights } from "@/lib/weekly-insights";
import type { Plan } from "@/lib/weekly-plan";

type Item = WeeklyInsights["items"][number];
type Row = Plan["rows"][number];
type Resolved = Item & { planned?: Row };
export function useWeeklyInsights(reload: string) {
  const [report, setReport] = useState<WeeklyInsights>();
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    fetch("/api/weekly-insights", { cache: "no-store", signal: abort.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const payload: WeeklyInsights = await r.json();
        if (!Array.isArray(payload.items)) throw Error();
        if (!abort.signal.aborted) {
          setReport(payload);
          setFailed(false);
          setError("");
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setReport(undefined);
          setFailed(true);
        }
      });
    return () => abort.abort();
  }, [reload]);
  async function toggle(item: Item) {
    if (!report || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/warnings/acknowledge", {
        method: item.dismissed ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scopeKey: report.scopeKey,
          warningCode: item.code,
          fingerprint: item.fingerprint,
        }),
      });
      if (!response.ok || !(await response.json()).ok) throw Error();
      setReport(
        (latest) =>
          latest && {
            ...latest,
            items: latest.items.map((r) =>
              r.fingerprint === item.fingerprint
                ? { ...r, dismissed: !item.dismissed }
                : r,
            ),
          },
      );
    } catch {
      setError(
        "Could not save this change. Refresh the plan before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }
  function forOwner(owner: string, current: Row[]): Resolved[] {
    return (report?.items ?? []).flatMap((item) => {
      const planned = current.find(
        (r) => r.source === item.source && r.sourceId === item.sourceId,
      );
      const id = planned?.ownerId ?? item.ownerId;
      if (item.code !== "OVERLAP" && id && owner !== "all" && owner !== id)
        return [];
      if (
        planned &&
        (item.category === "Opportunities" ||
          planned.status === "moved" ||
          planned.status === "parked")
      )
        return [];
      return [{ ...item, ownerId: id, planned }];
    });
  }
  return { report, failed, error, busy, toggle, forOwner };
}

const secondary =
  "inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-surface-elevated disabled:opacity-50";
export function InsightList({
  items,
  state,
  name,
  labels,
  onPlan,
  category,
}: {
  items: Resolved[];
  state: ReturnType<typeof useWeeklyInsights>;
  name: (id: string) => string;
  labels: Record<string, string>;
  onPlan: (item: Resolved) => void;
  category: string;
}) {
  const rows = items.filter((x) => x.category === category);
  const dismissed = rows.filter((x) => x.dismissed);
  const visible = rows.filter((x) => !x.dismissed);
  function render(item: Resolved) {
    return (
      <article
        key={item.fingerprint}
        className="flex flex-wrap items-center justify-between gap-4 border-b border-border p-4 last:border-0"
      >
        <div className="min-w-0 flex-[1_1_320px] space-y-1.5 break-words">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span
              className={
                category === "Risks"
                  ? "font-semibold text-warning"
                  : "font-semibold text-success"
              }
            >
              {item.title}
            </span>
            <span>
              {labels[item.source]} ·{" "}
              {item.ownerId ? name(item.ownerId) : "Shared"}
            </span>
          </div>
          <h3 className="font-semibold">{item.subject}</h3>
          <p className="text-sm text-muted">{item.evidence}</p>
          {!item.dismissed && <p className="text-sm">{item.action}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {item.dismissed ? (
            <button
              className={secondary}
              disabled={state.busy}
              onClick={() => state.toggle(item)}
            >
              <RotateCcw size={13} />
              Restore
            </button>
          ) : (
            <>
              <Link className={secondary} href={item.href}>
                View record
              </Link>
              <button
                className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-foreground"
                onClick={() => onPlan(item)}
              >
                {item.planned ? "View commitment" : "Add to plan"}
                <ArrowRight size={13} />
              </button>
              <button
                className="px-2 py-2 text-xs text-muted hover:text-foreground"
                disabled={state.busy}
                onClick={() => state.toggle(item)}
              >
                Dismiss for me
              </button>
            </>
          )}
        </div>
      </article>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">
        {category === "Risks"
          ? "Review these before acting. A missing reply in the tracker may have happened elsewhere."
          : "Choose which opportunities deserve a place in this week’s plan."}{" "}
        Dismissals apply to you this week and reset with new evidence.
      </p>
      {state.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      {!state.report ? (
        <p role="status" className="text-sm text-muted">
          {state.failed
            ? "Findings unavailable. Refresh the plan to retry."
            : "Checking records…"}
        </p>
      ) : (
        <>
          <div className="rounded-xl border border-border bg-surface">
            {visible.length ? (
              visible.map(render)
            ) : (
              <p className="p-5 text-sm text-muted">
                No outstanding {category.toLowerCase()} in the records checked
                for this view.
              </p>
            )}
          </div>
          {dismissed.length > 0 && (
            <details className="rounded-xl border border-border">
              <summary className="cursor-pointer p-3 text-sm text-muted">
                Dismissed by you ({dismissed.length})
              </summary>
              {dismissed.map(render)}
            </details>
          )}
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">
              How these checks work ·{" "}
              {new Date(state.report.generatedAt).toLocaleString("en-GB", {
                timeZone: "Europe/London",
              })}{" "}
              UK
            </summary>
            <p className="mt-2 max-w-3xl leading-relaxed">
              Risks include overlapping founder follow-ups, overdue actions,
              flagged follow-ups, recent inbound messages with no recorded reply
              after 48 hours, replies that may change a breakfast chase, and
              three or more consecutive outbound touches in 30 days.
              Opportunities include warm introductions, attended breakfasts
              without visible follow-up, verified buying signals from the past
              30 days, quiet Warm contacts after six weeks and inactive Gold
              accounts after 30 days. Checks use tracker records and synced
              history. Review the source before outreach.
            </p>
          </details>
        </>
      )}
    </div>
  );
}
