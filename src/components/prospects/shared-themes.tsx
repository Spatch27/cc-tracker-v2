"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { SharedThemes } from "@/lib/prospects/research";
import { dateLabel } from "./research-history";

export function SharedThemePanel({
  owner,
  onPlan,
}: {
  owner: string;
  onPlan: (label: string) => void;
}) {
  const [data, setData] = useState<SharedThemes | null>();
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
      aria-label="Shared prospect themes"
      className="space-y-3 rounded-xl border border-border bg-surface p-4 text-sm"
    >
      <h3 className="font-semibold">
        Shared prospect themes{" "}
        <span className="text-xs font-normal text-muted">· Last 90 days</span>
      </h3>
      {data === undefined ? (
        <p role="status">Loading themes…</p>
      ) : data === null ? (
        <p role="alert">
          Themes unavailable.{" "}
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
          <p className="text-xs text-muted">
            {data.covered === 1
              ? "1 linked prospect has"
              : data.covered + " linked prospects have"}{" "}
            research in this view. A theme needs at least two prospects and two
            distinct sources.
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
