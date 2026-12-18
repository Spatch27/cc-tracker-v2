"use client";
import { useEffect, useState } from "react";
import { ExternalLink, ChevronDown } from "lucide-react";
import type { ResearchHistory } from "@/lib/prospects/research";

export function dateLabel(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
export function Evidence({ item }: { item: ResearchHistory["items"][number] }) {
  return (
    <div className="min-w-0 space-y-3 break-words text-sm">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>
          {item.author} · {dateLabel(item.published)}
        </span>
        {item.provisional && (
          <span className="text-warning">Unverified identity</span>
        )}
        {item.url && (
          <a
            className="inline-flex items-center gap-1 text-accent hover:underline"
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {item.kind === "linkedin_post"
              ? "Open LinkedIn post"
              : "View source"}
            <ExternalLink size={12} />
          </a>
        )}
      </div>
      {item.reports.map((report, index) => (
        <div key={index} className="space-y-2">
          <div className="text-xs text-muted">
            {report.agent} · Observed {dateLabel(report.observedAt)}
          </div>
          {report.signal && (
            <span className="text-xs font-medium text-accent">
              {report.signal === "job_move"
                ? "Possible job move · Verify before outreach"
                : report.signal === "reconnection"
                  ? "Reason to reconnect"
                  : "Commercial signal"}
            </span>
          )}
          <p>{report.summary}</p>
          {report.interpretation && (
            <p className="text-muted">
              <span className="font-medium text-foreground">
                Interpretation ·{" "}
              </span>
              {report.interpretation}
            </p>
          )}
          {report.commentAngle &&
            !item.provisional &&
            !item.reports.some((r) => r.signal === "job_move") && (
              <div className="rounded-lg bg-accent/10 p-3">
                <span className="mb-1 block text-xs font-semibold text-accent">
                  Suggested comment angle
                </span>
                {report.commentAngle}
              </div>
            )}
        </div>
      ))}
    </div>
  );
}

function ResearchBody({ prospectId }: { prospectId: string }) {
  const [data, setData] = useState<ResearchHistory | null>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [theme, setTheme] = useState("");
  const [limit, setLimit] = useState(6);
  useEffect(() => {
    const controller = new AbortController();
    fetch(
      "/api/prospect-research?prospectId=" + encodeURIComponent(prospectId),
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (r) => {
        if (!r.ok) throw Error();
        const result = await r.json();
        if (!controller.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [prospectId, retry]);
  if (failed)
    return (
      <p role="alert">
        Research unavailable.{" "}
        <button
          className="text-accent"
          onClick={() => {
            setFailed(false);
            setRetry((n) => n + 1);
          }}
        >
          Retry
        </button>
      </p>
    );
  if (data === undefined) return <p role="status">Loading research…</p>;
  if (!data)
    return (
      <p>Research is unavailable for this contact on the current watchlist.</p>
    );
  const selected = data.themes.find((t) => t.label === theme);
  const rows = selected
    ? data.items.filter((r) => selected.ids.includes(r.id))
    : data.items;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 text-xs text-muted">
        {data.checks.length
          ? data.checks.map((c) => (
              <span
                key={c.channel + c.source}
                className={c.status !== "complete" ? "text-warning" : ""}
              >
                {c.channel === "linkedin" ? "LinkedIn" : "Web"} ·{" "}
                {c.provisional && "Unverified Warm record · "}
                {dateLabel(c.at)} · {c.status} · {c.count} findings
              </span>
            ))
          : "No research check recorded yet."}
      </div>
      {data.items.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-semibold">Recurring themes · Last 90 days</h3>
          {data.themes.length ? (
            <>
              <p className="text-xs text-muted">
                Each source counts once. Compare the last 30 days with the
                previous 30. Changes in coverage can affect these counts.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {data.themes.map((t) => (
                  <button
                    type="button"
                    key={t.label}
                    aria-pressed={theme === t.label}
                    className={
                      "rounded-lg border p-3 text-left " +
                      (theme === t.label
                        ? "border-accent bg-accent/5"
                        : "border-border bg-surface-elevated")
                    }
                    onClick={() => {
                      setLimit(6);
                      setTheme(theme === t.label ? "" : t.label);
                    }}
                  >
                    <span className="block font-medium">
                      {t.label} · {t.ids.length} sources
                    </span>
                    <span className="text-xs text-muted">
                      {t.recent} in the last 30 days · {t.previous} in the
                      previous 30
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="text-xs text-muted">
              Themes appear after two distinct sources for a confirmed contact.
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-semibold">
          {selected ? selected.label : "Research evidence"} ({rows.length})
        </h3>
        {selected && (
          <button className="text-xs text-accent" onClick={() => setTheme("")}>
            Show all sources
          </button>
        )}
      </div>
      {rows.slice(0, limit).map((r) => (
        <div key={r.id} className="border-t border-border pt-3">
          <Evidence item={r} />
        </div>
      ))}
      {rows.length > limit && (
        <button className="text-accent" onClick={() => setLimit((x) => x + 6)}>
          More evidence
        </button>
      )}
    </div>
  );
}
export function ResearchHistoryPanel({ prospectId }: { prospectId: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section
      id="research"
      className="min-w-0 rounded-xl border border-border bg-surface p-4 text-sm"
    >
      <button
        type="button"
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 text-left font-semibold"
        onClick={() => setExpanded((v) => !v)}
      >
        Prospect intelligence{" "}
        <ChevronDown className={expanded ? "rotate-180" : ""} size={16} />
      </button>
      {expanded && (
        <div className="mt-4">
          <ResearchBody key={prospectId} prospectId={prospectId} />
        </div>
      )}
    </section>
  );
}
