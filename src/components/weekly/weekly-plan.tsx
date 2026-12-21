"use client";
import { commitmentLink } from "@/components/founder-controls";
import { SharedThemePanel } from "../prospects/shared-themes";

import { useEffect, useState, type FormEvent } from "react";
import { InsightList, useWeeklyInsights } from "./weekly-insights";
import {
  Engagement,
  PostContext,
  usePosts,
} from "@/components/prospects/engagement";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Plus, RefreshCw } from "lucide-react";
import type { Plan } from "@/lib/weekly-plan";
import type { WeeklyBriefingPayload } from "@/lib/weekly-briefing";

type Row = Plan["rows"][number];
type Candidate = Pick<
  Row,
  "source" | "sourceId" | "subject" | "action" | "ownerId"
> & { hint: string; outcome?: string };
const labels: Record<string, string> = {
  gold: "Gold List",
  followup: "Gold follow-up",
  warm: "Warm List",
  breakfast: "CMO Breakfast",
  invitation: "Breakfast chase",
  manual: "Other",
  research: "Research",
  linkedin: "LinkedIn post",
};
const statuses: Record<string, string> = {
  open: "Open",
  waiting: "Action taken",
  moved: "Moved",
  parked: "Parked",
};
const input =
  "mt-1 block w-full rounded-lg border border-border bg-background p-2 text-sm text-foreground";
const button =
  "inline-flex items-center justify-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-surface-elevated disabled:opacity-50";
const primary =
  "inline-flex items-center justify-center gap-1 rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-foreground disabled:opacity-50";
function sourceKey(row: Pick<Row, "source" | "sourceId">) {
  return row.source + ":" + row.sourceId;
}
function candidates(d: WeeklyBriefingPayload, ownerId: string): Candidate[] {
  return [
    ...d.goldFollowUpActions.map((a) => ({
      source: "followup",
      sourceId: a.id,
      subject: a.companyName || a.personName || a.title,
      action: a.title,
      ownerId: a.ownerUserId,
      hint:
        a.status === "needs_review"
          ? "Review before outreach"
          : a.isOverdue
            ? "Overdue follow-up"
            : "Follow-up due",
    })),
    ...(d.warmPlanOptions ?? [])
      .filter((w) => !w.suppressed)
      .map((w) => ({
        source: "warm",
        sourceId: w.id,
        subject: w.fullName,
        action: w.nextAction || "",
        ownerId: w.ownerUserId || ownerId,
        hint: [w.companyOrRole, w.dueBucket.replaceAll("_", " ")]
          .filter(Boolean)
          .join(" · "),
      })),
    ...d.breakfasts.map((b) => ({
      source: "breakfast",
      sourceId: b.id,
      subject: b.title,
      action: "",
      ownerId,
      hint:
        b.confirmedGuestCount +
        " of " +
        b.guestCapacity +
        " guest places confirmed",
    })),
    ...d.breakfastChasesDue.map((c) => ({
      source: "invitation",
      sourceId: c.invitationId,
      subject: c.fullName + " · " + c.eventTitle,
      action: c.nextChaseLabel,
      ownerId,
      hint:
        "Shared · " +
        (c.emailBounced ? "Email bounced · " : "") +
        (c.recommendedChannel || "Check channel"),
    })),
    ...d.goldPriorityAccounts.map((g) => ({
      source: "gold",
      sourceId: g.accountId,
      subject: g.companyName,
      action: "",
      ownerId: g.ownerUserId,
      hint: g.cueLabel,
    })),
  ];
}

export function WeeklyPlan({
  data,
  founder,
}: {
  data: WeeklyBriefingPayload;
  founder: string;
}) {
  const [plan, setPlan] = useState<Plan>();
  const [reload, setReload] = useState(0);
  const insights = useWeeklyInsights(data.generatedAt + ":" + reload);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("Plan");
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState<Candidate | Row>();
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("open");
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    fetch("/api/weekly-plan", { cache: "no-store", signal: abort.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        return (await r.json()) as Plan;
      })
      .then((p) => {
        if (!abort.signal.aborted) {
          setPlan(p);
          setError("");
        }
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError("Weekly plan unavailable. Refresh to try again.");
      });
    return () => abort.abort();
  }, [reload]);
  function refresh() {
    setPlan(undefined);
    setError("");
    setDraft(undefined);
    setReload((n) => n + 1);
  }
  const current = plan?.rows.filter((r) => r.week === plan.current) ?? [];
  const posts = usePosts(
    data.generatedAt + ":" + reload,
    data.ownerUserId,
    current,
  );
  if (!plan)
    return (
      <div
        role="status"
        className="rounded-xl border border-border p-5 text-sm"
      >
        {error || "Loading weekly commitments…"}{" "}
        {error && (
          <button className={button} onClick={refresh}>
            Retry
          </button>
        )}
      </div>
    );
  const owner = data.ownerUserId === "all" ? founder : data.ownerUserId;
  const visible = (r: Row) => data.ownerUserId === "all" || r.ownerId === owner;
  const name = (id: string) =>
    data.founders.find((f) => f.id === id)?.name || "Former owner";

  const findings = insights.forOwner(data.ownerUserId, current);
  const risks = findings.filter((x) => x.category === "Risks" && !x.dismissed);
  const opportunities = findings.filter(
    (x) => x.category === "Opportunities" && !x.dismissed,
  );
  const team = current.filter(visible);
  const moved = team.filter((r) => r.status === "moved");
  const open = team.filter((r) => r.status === "open");
  const previous = plan.rows.filter(
    (r) => r.week === plan.previous && visible(r),
  );
  const rows =
    tab === "Last week"
      ? previous
      : tab === "Moved"
        ? moved
        : tab === "Open"
          ? open
          : team;
  const order = Object.keys(statuses);
  const sorted = [...rows].sort(
    (a, b) => order.indexOf(a.status) - order.indexOf(b.status),
  );
  const active = sorted.find((r) => r.id === selected) || sorted[0];
  const postFor = (r: Candidate | Row) =>
    r.source === "linkedin"
      ? posts.context.find((x) => x.id === r.sourceId)
      : undefined;
  const expiredResearch =
    active?.source === "research" &&
    (!active.research ||
      new Date(active.research.until) <= new Date(data.generatedAt));
  const activePost = active && postFor(active);
  const options = candidates(data, owner);
  const choices = options.filter((c) =>
    [c.subject, c.action, labels[c.source], c.hint]
      .join(" ")
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  const existing = (c: Candidate | Row) =>
    current.find((r) =>
      c.source === "manual" && "id" in c
        ? r.source === "manual" && r.sourceId === c.id
        : sourceKey(r) === sourceKey(c),
    );
  function start(item: Candidate | Row) {
    setDraft(item);
    setStatus(
      "status" in item ? (item.suppressed ? "parked" : item.status) : "open",
    );
    setNote("");
    setSaveError("");
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!draft || !plan || busy) return;
    const form = Object.fromEntries(new FormData(e.currentTarget));
    if (
      status === "moved" &&
      "id" in draft &&
      draft.status !== "moved" &&
      String(form.evidence).trim() === draft.evidence
    ) {
      setSaveError("Describe the new outcome.");
      return;
    }
    const identity =
      "id" in draft
        ? { mode: "edit", id: draft.id, revision: draft.revision }
        : { mode: "create", source: draft.source, sourceId: draft.sourceId };
    setBusy(true);
    setSaveError("");
    try {
      const response = await fetch("/api/weekly-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...identity,
          ...form,
          week: plan.current,
          status,
        }),
      });
      if (!response.ok) {
        if (draft.source === "linkedin" && response.status === 400) {
          setSaveError(
            "Check your fields and refresh the plan. This post may no longer be eligible.",
          );
          return;
        }
        setSaveError(
          response.status === 409
            ? "Plan changed or item already added. Cancel and refresh before editing again."
            : "Could not save. Check the fields and refresh if the week has changed.",
        );
        return;
      }
      const saved: Row = await response.json();
      setPlan({
        ...plan,
        rows: [...plan.rows.filter((r) => r.id !== saved.id), saved],
      });
      setSelected(saved.id);
      setDraft(undefined);
      setTab("Plan");
      setFilter("");
      setNote(
        "Weekly plan saved for " +
          name(saved.ownerId) +
          (visible(saved) ? "." : ". Switch to Both to see it.") +
          (["warm", "followup", "invitation"].includes(saved.source)
            ? " The linked record is unchanged. Update it separately if needed."
            : ""),
      );
    } catch {
      setSaveError(
        "Save unconfirmed. Refresh and check the plan before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  const link = active && commitmentLink(active.source, active.sourceId);
  return (
    <section className="space-y-4" aria-label="Weekly plan">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            Weekly commitments
          </h2>
          <p className="text-sm text-muted">
            {team.length ? (
              <>
                <span className="font-semibold text-success">
                  {moved.length} of {team.length} moved forward
                </span>{" "}
                · {team.filter((r) => r.status === "waiting").length} awaiting a
                result · {open.length} open
              </>
            ) : (
              "Choose the relationships you want to move forward this week."
            )}
          </p>
        </div>
        {!draft && (
          <div className="flex gap-2">
            <button
              className={button}
              onClick={refresh}
              aria-label="Refresh plan"
            >
              <RefreshCw size={15} />
            </button>
            <button
              className={primary}
              onClick={() => {
                setTab("Add");
                setNote("");
              }}
            >
              <Plus size={15} />
              Add commitment
            </button>
          </div>
        )}
      </div>
      {note && (
        <p role="status" className="text-sm text-success">
          {note}
        </p>
      )}
      {draft ? (
        <form
          onSubmit={save}
          className="grid gap-4 rounded-xl border border-border bg-surface p-5 text-xs sm:grid-cols-2"
        >
          <h3 className="text-base font-semibold sm:col-span-2">
            {labels[draft.source]} ·{" "}
            {"id" in draft ? "Update commitment" : "New commitment"}
          </h3>
          {draft.source === "linkedin" && postFor(draft) && (
            <div className="sm:col-span-2">
              <PostContext post={postFor(draft)!} />
            </div>
          )}
          {"hint" in draft && draft.hint && (
            <p className="text-sm text-muted sm:col-span-2">{draft.hint}</p>
          )}
          <label>
            Client, contact or event
            <input
              className={input}
              name="subject"
              required
              maxLength={500}
              defaultValue={draft.subject}
            />
          </label>
          <label>
            Owner
            <select
              className={input}
              required
              name="ownerId"
              defaultValue={draft.ownerId}
            >
              {data.founders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Next action
            <textarea
              className={input}
              name="action"
              required
              maxLength={500}
              defaultValue={draft.action}
              placeholder="Ask for an introduction to the CMO"
            />
          </label>
          <label>
            What would count as progress?
            <textarea
              className={input}
              name="outcome"
              required
              maxLength={500}
              defaultValue={"outcome" in draft ? draft.outcome : ""}
              placeholder="The introduction is made"
            />
          </label>
          <label>
            Status
            <select
              className={input}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {Object.entries(statuses).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {status === "moved" &&
            ["research", "linkedin"].includes(draft.source) && (
              <label>
                Research outcome
                <select
                  className={input}
                  name="researchOutcome"
                  defaultValue={
                    "researchOutcome" in draft
                      ? (draft.researchOutcome ?? "")
                      : ""
                  }
                >
                  <option value="">Other progress</option>
                  <option value="conversation">Conversation</option>
                  <option value="meeting">Meeting</option>
                  <option value="opportunity">Commercial opportunity</option>
                </select>
              </label>
            )}
          <label>
            {status === "moved"
              ? "What changed for the client?"
              : status === "parked"
                ? "Why pause this?"
                : "Latest update"}
            <textarea
              className={input}
              required={status !== "open"}
              key={status}
              name="evidence"
              maxLength={1000}
              defaultValue={
                "evidence" in draft && draft.status === status
                  ? draft.evidence
                  : ""
              }
            />
          </label>
          <p className="text-muted sm:col-span-2">
            Choose Moved only for a confirmed outcome. Changing the owner hands over this commitment only. Saving sends nothing and leaves the original record unchanged.
          </p>
          {saveError && (
            <p role="alert" className="text-danger sm:col-span-2">
              {saveError}
            </p>
          )}
          <div className="flex gap-2">
            <button disabled={busy} className={primary}>
              {busy ? "Saving…" : "Save commitment"}
            </button>
            <button
              type="button"
              disabled={busy}
              className={button}
              onClick={() => setDraft(undefined)}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="flex flex-wrap gap-4 border-b border-border">
            {[
              "Plan",
              "Open",
              "Risks",
              "Opportunities",
              "Moved",
              "Last week",
              ...(tab === "Add" ? ["Add"] : []),
            ].map((t) => (
              <button
                key={t}
                aria-pressed={tab === t}
                className={
                  "border-b-2 pb-2 text-sm font-medium " +
                  (tab === t
                    ? "border-accent text-foreground"
                    : "border-transparent text-muted")
                }
                onClick={() => {
                  setTab(t);
                  setNote("");
                }}
              >
                {t}
                {insights.report &&
                  (t === "Risks" || t === "Opportunities") && (
                    <span
                      className={
                        "ml-1.5 rounded-md px-1.5 py-0.5 text-xs " +
                        (t === "Risks" && risks.length
                          ? "bg-warning/10 text-warning"
                          : "bg-surface-elevated text-muted")
                      }
                    >
                      {t === "Risks"
                        ? risks.length
                        : opportunities.length + posts.count}
                    </span>
                  )}
              </button>
            ))}
          </div>
          {insights.failed && (
            <p role="alert" className="text-xs text-warning">
              Commercial checks unavailable. Refresh the plan to retry.
            </p>
          )}
          {!!insights.report?.incomplete && (
            <p className="text-xs text-warning">
              Some team history is stale or incomplete. Checks that depend on it
              skipped {insights.report.incomplete} records.
            </p>
          )}
          {tab === "Opportunities" && (
            <>
              <Engagement
                state={posts}
                name={name}
                onPlan={(post, planned) => {
                  if (planned) {
                    setSelected(planned.id);
                    setTab("Plan");
                    return;
                  }
                  const preferred = post.prospect.memberships.find(
                    (m) => m.ownerId,
                  )?.ownerId;
                  start({
                    source: "linkedin",
                    sourceId: post.id,
                    subject: post.prospect.name,
                    ownerId:
                      data.ownerUserId === "all" ? (preferred ?? owner) : owner,
                    action:
                      "Review the LinkedIn post and decide whether to comment",
                    outcome:
                      "A substantive reply or an agreed next conversation",
                    hint: "",
                  });
                }}
              />
              <SharedThemePanel
                key={data.ownerUserId + data.generatedAt + reload}
                owner={data.ownerUserId}
                planned={(id) =>
                  current.some(
                    (r) =>
                      r.source === "research" &&
                      r.sourceId === id &&
                      visible(r),
                  )
                }
                onReview={(subject, action, outcome, id, accountOwner) => {
                  const linked = current.find(
                    (r) =>
                      r.source === "research" &&
                      r.sourceId === id &&
                      visible(r),
                  );
                  if (linked) {
                    setSelected(linked.id);
                    setTab("Plan");
                    return;
                  }
                  start({
                    source: "research",
                    sourceId: id,
                    ownerId: accountOwner ?? owner,
                    subject,
                    action,
                    outcome,
                    hint: "",
                  });
                }}
                onPlan={(label) =>
                  start({
                    source: "manual",
                    sourceId: null,
                    ownerId: owner,
                    subject: label,
                    action:
                      "Compare the evidence and choose one prospect to follow up with",
                    outcome:
                      "A prospect confirms how this issue affects their plans",
                    hint: "",
                  })
                }
              />
              <h3 className="font-semibold">Relationship opportunities</h3>
            </>
          )}
          {tab === "Risks" || tab === "Opportunities" ? (
            <InsightList
              state={insights}
              items={findings}
              name={name}
              labels={labels}
              category={tab}
              onPlan={(item) => {
                if (item.planned) {
                  if (!visible(item.planned)) {
                    setNote(
                      "Switch to Both to see the commitment owned by " +
                        name(item.planned.ownerId) +
                        ".",
                    );
                    return;
                  }
                  setSelected(item.planned.id);
                  setTab("Plan");
                  return;
                }
                start({
                  source: item.source,
                  sourceId: item.sourceId,
                  subject: item.subject,
                  ownerId: item.ownerId ?? owner,
                  action: item.action,
                  outcome: item.outcome,
                  hint: item.evidence,
                });
              }}
            />
          ) : tab === "Add" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  className={input + " min-w-0 flex-1"}
                  aria-label="Find a source"
                  placeholder="Search Warm contacts, Gold accounts and breakfasts"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <button
                  className={button}
                  onClick={() =>
                    start({
                      source: "manual",
                      sourceId: null,
                      subject: "",
                      action: "",
                      hint: "",
                      ownerId: owner,
                    })
                  }
                >
                  Write my own
                </button>
              </div>
              <p className="text-xs text-muted">
                {choices.length} suggestions · Includes shared breakfast work.
                Pick an owner when adding it.
              </p>
              <div className="max-h-96 divide-y divide-border overflow-auto rounded-xl border border-border bg-surface">
                {choices.map((c) => {
                  const match = existing(c);
                  return (
                    <button
                      key={sourceKey(c)}
                      disabled={!!match}
                      onClick={() => start(c)}
                      className="flex w-full items-center justify-between gap-3 p-3 text-left text-sm hover:bg-surface-elevated disabled:opacity-60"
                    >
                      <span className="min-w-0 break-words">
                        <b>{c.subject}</b> {c.action}
                        <span className="block text-xs text-muted">
                          {labels[c.source]} · {c.hint}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-accent">
                        {match ? "Planned · " + name(match.ownerId) : "Add +"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : !active ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted">
              {tab === "Plan"
                ? "No commitments in this view yet. Add one or carry unfinished work from last week."
                : tab === "Moved"
                  ? "No confirmed client progress yet. Record the outcome when it happens."
                  : tab === "Open"
                    ? "No open commitments. Check Plan for anything awaiting a response."
                    : "No commitments last week for this view. Open Plan to start this week."}
            </div>
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-[1.4fr_1fr]">
              <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
                {sorted.map((r) => (
                  <button
                    key={r.id}
                    aria-pressed={active.id === r.id}
                    onClick={() => setSelected(r.id)}
                    className={
                      "block w-full border-l-[3px] p-4 text-left " +
                      (active.id === r.id
                        ? "border-l-accent bg-accent/5"
                        : "border-l-transparent hover:bg-surface-elevated")
                    }
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <b className="break-words text-sm">
                        {r.suppressed && "Do not contact · "}
                        {r.subject}
                      </b>
                      <span
                        className={
                          r.status === "moved"
                            ? "text-xs text-success"
                            : "text-xs text-muted"
                        }
                      >
                        {statuses[r.status]}
                      </span>
                    </span>
                    <span className="my-1 block break-words text-sm">
                      {r.action}
                    </span>
                    <span className="text-xs text-muted">
                      {labels[r.source]} · {name(r.ownerId)}
                      {risks.some((x) => x.planned?.id === r.id) && (
                        <span className="ml-2 text-warning">Review risk</span>
                      )}
                    </span>
                  </button>
                ))}
              </div>
              <article className="space-y-4 break-words rounded-xl border border-border bg-surface p-5 text-sm lg:sticky lg:top-4">
                <div>
                  <div className="text-xs text-muted">
                    {name(active.ownerId)} · {statuses[active.status]}
                  </div>
                  <h3 className="text-lg font-semibold">{active.subject}</h3>
                </div>
                {risks
                  .filter((x) => x.planned?.id === active.id)
                  .map((x) => (
                    <div
                      key={x.fingerprint}
                      className="rounded-lg border border-warning/30 p-3 text-xs"
                    >
                      <strong className="text-warning">{x.title}</strong>
                      <p className="my-1">{x.evidence}</p>
                      <Link href={x.href} className="underline">
                        View record
                      </Link>
                    </div>
                  ))}
                <div className="rounded-lg bg-accent/10 p-3">
                  <p className="mb-1 text-xs font-semibold text-accent">
                    What counts as progress
                  </p>
                  {active.outcome}
                </div>
                <div>
                  <p className="mb-1 text-xs text-muted">Next action</p>
                  {active.action}
                </div>
                {active.source === "linkedin" &&
                  (activePost ? (
                    <PostContext post={activePost} />
                  ) : (
                    <p className="text-xs text-muted">
                      {posts.ready
                        ? "Post no longer available for engagement. Check the contact history."
                        : posts.failed
                          ? "Research unavailable."
                          : "Loading post…"}
                    </p>
                  ))}
                {active.suppressed && (
                  <p className="text-warning">
                    Do not contact · Park this commitment.
                  </p>
                )}
                {active.research && (
                  <a
                    className="block text-sm text-accent"
                    href={active.research.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {active.research.author} ↗{" "}
                    {expiredResearch ? " · Evidence expired" : ""}
                  </a>
                )}
                {active.researchOutcome && (
                  <p className="text-sm">
                    Research outcome · {active.researchOutcome}
                  </p>
                )}
                {active.evidence && (
                  <div>
                    <p className="mb-1 flex items-center gap-1 text-xs text-muted">
                      {active.status === "moved" && <CheckCircle2 size={13} />}{" "}
                      {active.status === "moved"
                        ? "Confirmed progress"
                        : "Latest update"}{" "}
                      · {name(active.updatedBy)}
                    </p>
                    {active.evidence}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {tab === "Last week" ? (
                    active.status !== "moved" && (
                      <button
                        className={primary}
                        disabled={
                          active.suppressed ||
                          !!existing(active) ||
                          expiredResearch ||
                          (active.source === "linkedin" && !activePost?.live)
                        }
                        onClick={() =>
                          start({
                            source: active.source,
                            sourceId:
                              active.source === "manual"
                                ? active.id
                                : active.sourceId,
                            subject: active.subject,
                            action: active.action,
                            ownerId: active.ownerId,
                            hint: "",
                            outcome: active.outcome,
                          })
                        }
                      >
                        {active.suppressed
                          ? "Do not contact"
                          : expiredResearch
                            ? "Evidence expired"
                            : active.source === "linkedin" && !activePost?.live
                              ? "Post unavailable"
                              : existing(active)
                                ? "Already planned"
                                : "Carry into this week"}
                      </button>
                    )
                  ) : (
                    <button className={primary} onClick={() => start(active)}>
                      Update or hand over <ArrowRight size={14} />
                    </button>
                  )}
                  {link && (
                    <Link className={button} href={link}>
                      {active.source === "warm" ? "View Warm contact" : active.source === "invitation" ? "View invitation" : "View " + labels[active.source]}
                    </Link>
                  )}
                </div>
              </article>
            </div>
          )}
        </>
      )}
      {!draft && data.breakfasts.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface p-4 text-xs">
          <span className="font-medium">Team · Breakfast places confirmed</span>
          {data.breakfasts.map((b) => (
            <Link
              key={b.id}
              href={"/breakfasts/" + b.id}
              className="rounded-lg bg-surface-elevated px-3 py-2 hover:text-accent"
            >
              {b.title} · {b.confirmedGuestCount}/{b.guestCapacity}
              {b.hasOverduePayment ? " · Payment overdue" : ""}
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
