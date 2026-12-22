"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { Inbox } from "@/lib/opportunity-inbox";
import type { Plan } from "@/lib/weekly-plan";
import type { WeeklyBriefingPayload } from "@/lib/weekly-briefing";
import { PostContext } from "../prospects/engagement";
import { dateLabel } from "../prospects/research-history";
import { Check, ArrowRight, CalendarClock, RotateCcw } from "lucide-react";

type Item = Inbox["items"][number];
type Row = Plan["rows"][number];
const filters = {
  review: "To review",
  confirmed: "Confirmed",
  later: "Later",
  dismissed: "Dismissed",
  addressed: "Addressed",
};
const btn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:border-accent disabled:opacity-50";
const main = btn + " bg-accent text-accent-foreground font-semibold";
const quiet =
  "px-2 py-2 text-xs text-muted hover:text-foreground hover:underline";
const input =
  "mt-1 block w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm";
const endpoint = "/api/opportunities";

export function useInbox(owner: string, reload: string, current: Row[]) {
  const key = owner + ":" + reload;
  const [snapshot, setSnapshot] = useState<{
    key: string;
    data: Inbox | null;
  }>();
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const controller = new AbortController();
    const tick = setInterval(() => setClock(Date.now()), 60000);
    fetch(endpoint + "?owner=" + encodeURIComponent(owner), {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data: Inbox = await r.json();
        if (!Array.isArray(data.items)) throw Error();
        if (!controller.signal.aborted) setSnapshot({ key, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSnapshot({ key, data: null });
      });
    return () => {
      controller.abort();
      clearInterval(tick);
    };
  }, [key, owner]);
  const data = snapshot?.key === key ? snapshot.data : undefined;
  const items = (data?.items ?? []).filter(
    (i) =>
      (!i.until || Date.parse(i.until) > clock) &&
      !current.some(
        (r) =>
          r.sourceId === i.sourceId &&
          (r.source === i.source ||
            (["research", "linkedin"].includes(i.source) &&
              ["research", "linkedin"].includes(r.source))),
      ),
  );
  function update(item: Item) {
    setSnapshot((prev) =>
      prev?.key === key && prev.data
        ? {
            key,
            data: {
              ...prev.data,
              items: prev.data.items.map((x) =>
                x.key === item.key ? item : x,
              ),
            },
          }
        : prev,
    );
  }
  return {
    data,
    owner,
    items,
    update,
    count: data
      ? items.filter((i) => i.decision === "review").length
      : data === null
        ? "!"
        : "…",
  };
}
function Evidence({ item: x }: { item: Item }) {
  const r = x.company ?? x.review;
  return (
    <details className="text-xs text-muted">
      <summary className="cursor-pointer py-1 text-foreground">
        View evidence and context
      </summary>
      <div className="mt-2 space-y-3 rounded-lg bg-background p-3 leading-relaxed">
        {x.post && <PostContext post={x.post} />}
        {r && (
          <>
            <a
              className="text-accent underline"
              href={r.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {r.author} · {dateLabel(r.published)} ↗
            </a>
            {r.reports.map((a, i) => (
              <p key={i}>
                {a.agent} · {a.summary}
              </p>
            ))}
          </>
        )}
        {x.company?.reports.map(({ company: c }, i) => (
          <p key={i} className={c.remit !== "confirmed" ? "text-warning" : ""}>
            {c.division} · {c.contact ?? "Decision-maker"} ·{" "}
            {c.remit === "confirmed"
              ? "Remit confirmed"
              : c.remit === "different_division"
                ? "Different division"
                : "Remit unverified"}{" "}
            · {c.remitEvidence}
          </p>
        ))}
        {x.company && (
          <p>
            Possible introductions ·{" "}
            {x.company.warmRoutes.length
              ? x.company.warmRoutes.map((c) => (
                  <a
                    className="mr-2 underline"
                    key={c.id}
                    href={"/contacts/" + c.id}
                  >
                    {c.name}
                  </a>
                ))
              : "No current Warm List route"}
          </p>
        )}
        {x.theme && (
          <>
            <p>
              Prospects in past 30 days · {x.theme.recent} · Previous 30 days ·{" "}
              {x.theme.previous}
            </p>
            {x.theme.items.map((e, i) => (
              <div key={i}>
                <a
                  href={"/contacts/" + e.person}
                  className="font-semibold underline"
                >
                  {e.name}
                </a>{" "}
                ·{" "}
                <a
                  href={e.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent"
                >
                  {e.author} · {dateLabel(e.published)} ↗
                </a>
                {e.reports.map((r, j) => (
                  <p key={j}>{r.summary}</p>
                ))}
              </div>
            ))}
          </>
        )}
        {x.href && (
          <a href={x.href} className="inline-block text-accent underline">
            View record →
          </a>
        )}
        <p>What counts as progress · {x.outcome}</p>
      </div>
    </details>
  );
}
export function OpportunityInbox({
  state,
  founders,
  onPlan,
  retry,
}: {
  state: ReturnType<typeof useInbox>;
  founders: WeeklyBriefingPayload["founders"];
  onPlan: (saved: Row) => void;
  retry: () => void;
}) {
  const { data, owner, items } = state;
  const [filter, choose] = useState<Item["decision"]>("review");
  const [editor, setEditor] = useState<{ key: string; later: boolean }>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, say] = useState("");
  const [limit, more] = useState(8);
  if (!data)
    return data === null ? (
      <p role="alert">
        Opportunities unavailable.{" "}
        <button className={btn} onClick={retry}>
          Retry
        </button>
      </p>
    ) : (
      <p role="status">Checking opportunities…</p>
    );
  const visible = items.filter((x) => x.decision === filter);
  const tomorrow = new Date(Date.parse(data.day) + 86400000)
    .toISOString()
    .slice(0, 10);
  function view(group: Item["decision"]) {
    choose(group);
    setEditor(undefined);
    setError("");
    say("");
    more(8);
  }
  async function act(
    x: Item,
    decision: Item["decision"] | "plan",
    e?: FormEvent<HTMLFormElement>,
  ) {
    e?.preventDefault();
    if (!data || busy) return;
    const fields = e ? Object.fromEntries(new FormData(e.currentTarget)) : {};
    setBusy(true);
    setError("");
    say("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...fields,
          owner,
          week: data.week,
          key: x.key,
          revision: x.revision,
          decision,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(
          result.error || "Could not save. Refresh to check the decision.",
        );
        return;
      }
      if (result.saved) {
        onPlan(result.saved);
        return;
      }
      if (decision === "plan" || !result.updated) throw Error();
      state.update(result.updated);
      setEditor(undefined);
      if (decision === "confirmed") {
        view("confirmed");
        say("Confirmed for later. Add it to the plan when you’re ready.");
      } else
        say(
          x.subject +
            " · " +
            (decision === "review"
              ? "Restored to review"
              : decision === "later"
                ? "Review on " + result.updated.reviewOn
                : filters[decision]) +
            ".",
        );
    } catch {
      setError("Save unconfirmed. Refresh before trying again.");
    } finally {
      setBusy(false);
    }
  }
  const { coverage: c, companyCoverage: g, impact } = data;
  return (
    <section aria-label="Opportunity inbox" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          Which relationships are worth pursuing?
        </h3>
        <span className="text-xs text-muted">
          Your decisions · Shared weekly plan
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(filters) as Item["decision"][]).map((f) => (
          <button
            key={f}
            disabled={busy}
            aria-pressed={filter === f}
            onClick={() => view(f)}
            className={
              btn +
              (filter === f
                ? " bg-surface-elevated text-accent border-accent"
                : " text-muted")
            }
          >
            {filters[f]} · {items.filter((x) => x.decision === f).length}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}{" "}
          <button className={btn} onClick={retry}>
            Refresh
          </button>
        </p>
      )}
      <p role="status" className="text-sm text-success">
        {notice}
      </p>
      {editor && !visible.some((x) => x.key === editor.key) && (
        <p className="text-warning">
          Evidence expired. Refresh to check for new information.
        </p>
      )}
      {!visible.length && (
        <p className="rounded-lg border border-dashed border-border p-6 text-sm text-muted">
          {filter === "review"
            ? "No new opportunities to review. Confirmed ideas stay available until planned or expired."
            : "No items here for this view."}
        </p>
      )}
      {visible.slice(0, limit).map((x) => {
        const active = editor?.key === x.key,
          ready = filter === "confirmed";
        const begin = (later: boolean) => {
          setEditor({ key: x.key, later });
          say("");
          setError("");
        };
        const ownerName =
          founders.find((f) => f.id === x.ownerId)?.name ?? "Shared";
        return (
          <article
            key={x.key}
            className="space-y-2 rounded-xl border border-border bg-surface p-4 text-sm [overflow-wrap:anywhere]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-base font-semibold">{x.subject}</h4>
              <span className="text-xs font-medium text-accent">{x.kind}</span>
            </div>
            <div className="text-xs text-muted">
              {x.source === "gold"
                ? "Gold List"
                : x.source === "warm"
                  ? "Warm List"
                  : x.source === "invitation"
                    ? "CMO Breakfasts"
                    : x.source === "manual"
                      ? "Research theme"
                      : x.company
                        ? "Company research"
                        : x.post
                          ? "LinkedIn"
                          : "Research"}{" "}
              · {ownerName}
              {x.until ? " · Expires " + dateLabel(x.until) : ""}
              {x.reviewOn ? " · Review on " + x.reviewOn : ""}
            </div>
            <p>{x.fact}</p>
            {x.interpretation && (
              <p className="text-muted">
                Possible relevance · {x.interpretation}
              </p>
            )}
            {x.warning && <p className="text-warning">{x.warning}</p>}
            <p>
              <strong>Next step</strong> · {x.action}
            </p>
            <Evidence item={x} />
            {active ? (
              <form
                className="space-y-3 border-t border-border pt-3"
                onSubmit={(e) =>
                  act(
                    x,
                    editor.later
                      ? "later"
                      : (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                            "value",
                          ) === "confirmed"
                        ? "confirmed"
                        : "plan",
                    e,
                  )
                }
              >
                {editor.later ? (
                  <label className="block">
                    Return to review on (UK date)
                    <input
                      required
                      type="date"
                      min={tomorrow}
                      className={input}
                      name="reviewOn"
                    />
                  </label>
                ) : (
                  <>
                    <label className="block">
                      Next action
                      <input
                        required
                        maxLength={500}
                        name="action"
                        defaultValue={x.action}
                        className={input}
                      />
                    </label>
                    <label className="block">
                      What would count as progress?
                      <input
                        required
                        maxLength={500}
                        name="outcome"
                        defaultValue={ready ? x.outcome : ""}
                        placeholder={
                          x.outcome || "What result would you recognise by Friday?"
                        }
                        className={input}
                      />
                    </label>
                    <label className="block">
                      Weekly owner
                      <select
                        name="ownerId"
                        required
                        className={input}
                        defaultValue={
                          x.ownerId ??
                          (owner === "all" ? founders[0]?.id : owner)
                        }
                      >
                        {founders
                          .filter(
                            (f) =>
                              !x.eligibleOwnerIds ||
                              x.eligibleOwnerIds.includes(f.id),
                          )
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <p className="text-xs text-muted">
                      Confirming saves your idea. Adding it creates one weekly
                      commitment. Nothing is sent or posted.
                    </p>
                  </>
                )}
                <div className="flex flex-wrap gap-2">
                  <button className={main} disabled={busy}>
                    {editor.later
                      ? "Save date"
                      : ready
                        ? "Add to this week"
                        : "Confirm & add to plan"}
                  </button>
                  {!editor.later && (
                    <button className={btn} value="confirmed" disabled={busy}>
                      {ready ? "Save changes" : "Confirm for later"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={quiet}
                    disabled={busy}
                    onClick={() => {
                      setEditor(undefined);
                      setError("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {filter === "review" || ready ? (
                  <>
                    <button
                      className={main}
                      disabled={busy}
                      onClick={() => begin(false)}
                    >
                      {ready ? <ArrowRight size={14} /> : <Check size={14} />}
                      {ready ? "Add to plan" : "Confirm opportunity"}
                    </button>
                    <button
                      className={btn}
                      disabled={busy}
                      onClick={() => begin(true)}
                    >
                      <CalendarClock size={14} />
                      Later
                    </button>
                    <button
                      className={quiet}
                      disabled={busy}
                      onClick={() => act(x, "dismissed")}
                    >
                      Dismiss for me
                    </button>
                    <button
                      className={quiet}
                      disabled={busy}
                      onClick={() => act(x, "addressed")}
                    >
                      Already addressed
                    </button>
                  </>
                ) : null}
                {filter !== "review" && (
                  <button
                    className={btn}
                    disabled={busy}
                    onClick={() => act(x, "review")}
                  >
                    <RotateCcw size={13} />
                    Restore to review
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
      {visible.length > limit && (
        <button className={btn} onClick={() => more(limit + 8)}>
          Show more ({visible.length - limit} remaining)
        </button>
      )}
      <details className="space-y-2 rounded-lg border border-border p-3 text-xs text-muted">
        <summary className="cursor-pointer">
          Research coverage and outcomes · 90 days
        </summary>
        <p>
          {c.checked} linked prospects checked · {c.withFindings} with findings
          · {c.partialChannels} partial and {c.failedChannels} failed channel
          checks. Checked means at least one complete channel.
        </p>
        <p>
          {g.checked} companies checked · {g.withFindings} with findings
        </p>
        <p>
          {impact.planned} of {impact.findings} findings planned ·{" "}
          {impact.conversations} conversations · {impact.meetings} meetings ·{" "}
          {impact.opportunities} commercial opportunities. Includes expired
          evidence. Outcomes can overlap.
        </p>
        <p>
          Later returns an item on its UK review date if still eligible. New
          evidence may reopen a decision. Planned work appears under Plan.
        </p>
      </details>
    </section>
  );
}
