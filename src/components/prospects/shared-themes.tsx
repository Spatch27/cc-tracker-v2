"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { SharedThemes } from "@/lib/prospects/research";
import { dateLabel } from "./research-history";

const reviewLabels = {
  job_move: [
    "Possible job move",
    "Verify the role change before any outreach",
    "Decide whether to update the relationship and research a successor",
  ],
  reconnection: [
    "Reason to reconnect",
    "Check recent contact and consider a personal reconnection",
    "Agree whether there is a reason for a conversation",
  ],
  commercial: [
    "Commercial signal",
    "Check the signal against the account and relationship history",
    "Decide whether the evidence warrants a conversation",
  ],
  context: [
    "Account news",
    "Review the news and its relevance to this relationship",
    "Decide whether this changes the account plan",
  ],
};
export function SharedThemePanel({
  owner,
  onPlan,
  onReview,
}: {
  owner: string;
  onPlan: (label: string) => void;
  onReview: (subject: string, action: string, outcome: string) => void;
}) {
  const [data, setData] = useState<SharedThemes | null>();
  const [maxReviews, setMaxReviews] = useState(3);
  const [limit, setLimit] = useState(3);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(
      "/api/prospect-research?view=themes&owner=" + encodeURIComponent(owner),
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (r) => {
        if (!r.ok) throw Error();
        const result = await r.json();
        if (!Array.isArray(result?.themes)) throw Error();
        if (!controller.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setData(null);
      });
    return () => controller.abort();
  }, [owner, retry]);
  return (
    <section
      aria-label="Prospect research"
      className="space-y-3 rounded-xl border border-border bg-surface p-4 text-sm"
    >
      <h3 className="font-semibold">
        Prospect research{" "}
        <span className="text-xs font-normal text-muted">· Last 90 days</span>
      </h3>
      {data === undefined ? (
        <p role="status">Loading research…</p>
      ) : data === null ? (
        <p role="alert">
          Research unavailable.{" "}
          <button
            className="text-accent"
            onClick={() => {
              setData(undefined);
              setRetry((n) => n + 1);
            }}
          >
            Try again
          </button>
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <span>
              <strong>{data.coverage.checked}</strong> checked
            </span>
            <span>
              <strong>{data.coverage.withFindings}</strong> with findings
            </span>
            <span className="text-muted">
              {data.coverage.partialChannels} partial ·{" "}
              {data.coverage.failedChannels} failed channel checks
            </span>
          </div>
          <p className="text-xs text-muted">
            Linked prospects only. Checked means at least one channel’s latest
            check was complete. Findings include older evidence within 90 days.
          </p>
          <h4 className="font-medium">
            Research to review · {data.reviews.length}
          </h4>
          {!data.reviews.length && (
            <p className="text-muted">No current research to review.</p>
          )}
          {data.reviews.slice(0, maxReviews).map((item) => {
            const [label, action, outcome] = reviewLabels[item.signal];
            return (
              <article
                key={item.id}
                className="rounded-lg border border-border p-3 space-y-2 [overflow-wrap:anywhere]"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-xs font-semibold text-accent">
                    {label}
                  </span>
                  <Link
                    className="font-semibold hover:underline"
                    href={"/contacts/" + item.person}
                  >
                    {item.name}
                    {item.company ? " · " + item.company : ""} →
                  </Link>
                </div>
                {item.reports.map((r, i) => (
                  <p key={i}>{r.summary}</p>
                ))}
                {item.interpretation && (
                  <p className="text-muted">
                    Interpretation · {item.interpretation}
                  </p>
                )}
                {item.signal === "job_move" && (
                  <p className="text-warning">
                    Verify the role before outreach. The employer shown is the
                    tracker record.
                  </p>
                )}
                <div className="flex flex-wrap justify-between items-center gap-2 text-xs">
                  <span className="text-muted">
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent hover:underline"
                    >
                      {item.author} ↗
                    </a>{" "}
                    · {dateLabel(item.published)} · Review by{" "}
                    {dateLabel(item.until)}
                  </span>
                  <button
                    className="rounded-lg bg-accent px-3 py-2 font-semibold text-black"
                    onClick={() =>
                      onReview(item.name + " · " + label, action, outcome)
                    }
                  >
                    Add to plan
                  </button>
                </div>
              </article>
            );
          })}
          {maxReviews < data.reviews.length && (
            <button
              className="text-accent"
              onClick={() => setMaxReviews((n) => n + 5)}
            >
              Show more research ({data.reviews.length - maxReviews})
            </button>
          )}
          <h4 className="font-medium border-t border-border pt-3">
            Shared prospect themes
          </h4>
          <p className="text-xs text-muted">
            A theme needs at least two prospects and two distinct sources.
          </p>
          {!data.themes.length ? (
            <p>No shared themes yet.</p>
          ) : (
            <>
              <p className="text-xs text-muted">
                Counts reflect agent research coverage. A shared topic alone
                doesn’t establish buying intent.
              </p>
              {data.themes.slice(0, limit).map((t) => (
                <details
                  key={t.label}
                  className="rounded-lg border border-border p-3 [overflow-wrap:anywhere]"
                >
                  <summary className="cursor-pointer">
                    <span className="font-semibold">{t.label}</span>
                    <span className="ml-2 inline-block text-xs text-accent">
                      {t.people} prospects · {t.sources} sources
                    </span>
                    <span className="mt-1 block text-xs text-muted">
                      Prospects in the last 30 days · {t.recent} &nbsp; Previous
                      30 days · {t.previous}
                    </span>
                  </summary>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-medium">Supporting evidence</h4>
                    <button
                      className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-black"
                      onClick={() => onPlan(t.label)}
                    >
                      Add to plan
                    </button>
                  </div>
                  {t.items.map((item, i) => (
                    <div
                      key={i}
                      className="mt-3 space-y-2 border-t border-border pt-3"
                    >
                      <Link
                        href={"/contacts/" + item.person}
                        className="font-medium hover:underline"
                      >
                        {item.name}
                        {item.company ? " · " + item.company : ""} →
                      </Link>
                      <p className="text-xs text-muted">
                        {item.author} · {dateLabel(item.published)} ·{" "}
                        <a
                          className="text-accent hover:underline"
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          View source ↗
                        </a>
                      </p>
                      {item.reports.map((r, j) => (
                        <p key={j}>
                          <span className="text-xs text-muted">
                            {r.agent} ·{" "}
                          </span>
                          {r.summary}
                        </p>
                      ))}
                    </div>
                  ))}
                </details>
              ))}
              {limit < data.themes.length && (
                <button
                  className="text-accent"
                  onClick={() => setLimit((n) => n + 5)}
                >
                  Show more themes ({data.themes.length - limit})
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
