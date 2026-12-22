"use client";
import type { TaskState } from "@/lib/weekly-tasks";
import { WeeklyReply } from "./weekly-reply";
import { commitmentLink } from "@/components/founder-controls";
import { OpportunityInbox, useInbox } from "./opportunity-inbox";

import { useEffect, useState, type FormEvent } from "react";
import { InsightList, useWeeklyInsights } from "./weekly-insights";
import { PostContext, usePosts } from "@/components/prospects/engagement";
import Link from "next/link";
import { Plus, RefreshCw } from "lucide-react";
import type { Plan } from "@/lib/weekly-plan";
import type { WeeklyBriefingPayload } from "@/lib/weekly-briefing";

type Row = Plan["rows"][number] & { task?: TaskState };
type DisplayPlan = Omit<Plan, "rows"> & { rows: Row[] };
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
  open: "To do",
  waiting: "Waiting",
  moved: "Progressed",
  completed: "Closed — no result",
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
  onEditingChange,
  onSourceChange,
}: {
  data: WeeklyBriefingPayload;
  founder: string;
  onSourceChange: () => Promise<void>;
  onEditingChange: (editing: boolean) => void;
}) {
  const [plan, setPlan] = useState<DisplayPlan>();
  const [reload, setReload] = useState(0);
  const insights = useWeeklyInsights(data.generatedAt + ":" + reload);
  const [error, setError] = useState("");
  const [focusReply, setFocusReply] = useState<string | null>(null);
  const [tab, setTab] = useState("Plan");
  const [view, setView] = useState("all");
  const [selected, setSelected] = useState("");
  const [resolveOnly, setResolveOnly] = useState(false);
  const [draft, setDraft] = useState<Candidate | Row>();
  const isEditing = !!draft;
  useEffect(() => {
    onEditingChange(isEditing);
    return () => onEditingChange(false);
  }, [isEditing, onEditingChange]);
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
        return (await r.json()) as DisplayPlan;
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
  const inbox = useInbox(
    data.ownerUserId,
    data.generatedAt + ":" + reload,
    current,
  );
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

  const replies = data.breakfastReplies ?? [];
  const held = (id: string | null) =>
    replies.some((r) => r.invitationId === id);
  const findings = insights
    .forOwner(data.ownerUserId, current)
    .filter(
      (x) =>
        !(x.source === "invitation" && x.code === "REPLY" && held(x.sourceId)),
    );
  const risks = findings.filter((x) => x.category === "Risks" && !x.dismissed);
  const riskCount = risks.length + replies.length;
  const team = current.filter(visible);
  const moved = team.filter((r) => r.status === "moved");
  const open = team.filter((r) => r.status === "open");
  const previous = plan.rows.filter(
    (r) => r.week === plan.previous && visible(r),
  );

  const last = tab === "Last week";
  const rows = last
    ? previous
    : view === "all"
      ? team
      : team.filter((r) => r.status === view);
  const planTitle =
    data.ownerUserId === "all"
      ? "Team plan"
      : owner === founder
        ? "My plan"
        : name(owner).split(" ")[0] + "’s plan";
  const today = new Date(data.generatedAt).toLocaleDateString("en-CA", {
    timeZone: "Europe/London",
  });
  const displayDate = (d: string | Date) =>
    new Date(d).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "Europe/London",
    });
  const order = Object.keys(statuses);
  const sorted = [...rows].sort(
    (a, b) =>
      Number(b.id === selected) - Number(a.id === selected) ||
      order.indexOf(a.status) - order.indexOf(b.status) ||
      (a.reviewOn ?? "9999").localeCompare(b.reviewOn ?? "9999"),
  );
  const postFor = (r: Candidate | Row) =>
    r.source === "linkedin"
      ? posts.context.find((x) => x.id === r.sourceId)
      : undefined;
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
  function start(item: Candidate | Row, next?: string) {
    setResolveOnly(false);
    setDraft(item);
    setStatus(
      "status" in item
        ? item.suppressed
          ? "parked"
          : (next ?? item.status)
        : "open",
    );
    setNote("");
    setSaveError("");
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!draft || !plan || busy) return;
    const form = Object.fromEntries(new FormData(e.currentTarget));
    if (
      !resolveOnly &&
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
        ? {
            mode: resolveOnly ? "resolve" : "edit",
            id: draft.id,
            revision: draft.revision,
          }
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
            ? "The plan or linked task has changed. Cancel and refresh before trying again."
            : "Could not save. Check the fields and refresh if the week has changed.",
        );
        return;
      }
      const saved: Row = await response.json();
      setPlan({
        ...plan,
        rows: [...plan.rows.filter((r) => r.id !== saved.id), saved],
      });
      if (form.resolveTask) await onSourceChange();
      setReload((n) => n + 1);
      setSelected(saved.id);
      if (view !== saved.status) setView("all");
      setDraft(undefined);
      setTab("Plan");
      setFilter("");
      setNote(
        "Weekly plan saved for " +
          name(saved.ownerId) +
          (visible(saved) ? "." : ". Switch to Both to see it.") +
          (form.resolveTask
            ? saved.source === "warm"
              ? " Warm reminder cleared."
              : " Gold follow-up completed."
            : ["warm", "followup", "invitation"].includes(saved.source)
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

  const editing = draft && "id" in draft;
  const locked = editing && draft.suppressed;
  const task = editing ? draft.task : undefined;
  const canResolve =
    task?.version &&
    !locked &&
    ["waiting", "moved", "completed"].includes(status);
  const editor = draft ? (
    <form
      onSubmit={save}
      key={editing ? draft.id : "new"}
      aria-label="Commitment editor"
      className="grid min-w-0 gap-4 rounded-xl border border-border bg-surface p-5 text-xs sm:grid-cols-2"
    >
      {resolveOnly && canResolve ? (
        <>
          <h3 className="text-base font-semibold sm:col-span-2">
            Resolve linked task
          </h3>
          <p className="sm:col-span-2">
            {task.label} ·{" "}
            {draft.source === "warm"
              ? "Only the reminder date will be cleared. Contact history stays unchanged."
              : "This closes the follow-up without sending a message."}{" "}
            The Plan status stays unchanged.
          </p>
          <input type="hidden" name="resolveTask" value={task.version} />
        </>
      ) : (
        <>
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
          <details open={!editing} className="sm:col-span-2">
            <summary className="cursor-pointer font-medium text-accent">
              Edit details or hand over
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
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
                Weekly owner
                <select
                  className={input}
                  required
                  name="ownerId"
                  aria-label="Weekly owner"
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
                  defaultValue={
                    !("id" in draft) &&
                    "outcome" in draft &&
                    draft.outcome ===
                      "Validate a live client need or rule out the signal"
                      ? ""
                      : "outcome" in draft
                        ? draft.outcome
                        : ""
                  }
                  placeholder={
                    !("id" in draft) &&
                    "outcome" in draft &&
                    draft.outcome ===
                      "Validate a live client need or rule out the signal"
                      ? draft.outcome
                      : "The introduction is made"
                  }
                />
              </label>
            </div>
            <p className="mt-2 text-muted">
              Change the weekly owner to hand over this commitment. The original
              record keeps its owner.
            </p>
          </details>
          <label>
            What happened?
            <select
              className={input}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {Object.entries(statuses)
                .filter(([k]) => !locked || k === "parked")
                .map(([k, v]) => (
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
                : status === "completed"
                  ? "How was this finished?"
                  : status === "waiting"
                    ? "What did you do or hear?"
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

          {status === "waiting" && (
            <label>
              Review on
              <input
                className={input}
                name="reviewOn"
                min={today}
                type="date"
                required
                defaultValue={editing ? (draft.reviewOn ?? "") : ""}
              />
            </label>
          )}
          <p className="text-muted sm:col-span-2">
            {status === "moved"
              ? "Only record confirmed progress with the client. "
              : status === "completed"
                ? "Task finished without confirmed client progress. "
                : ""}
            {canResolve
              ? "The linked task changes only if you tick the box."
              : "Saving updates the weekly plan only."}{" "}
            No message is sent.
          </p>
          {canResolve && (
            <label className="rounded-lg border border-border p-3 text-sm sm:col-span-2">
              <input
                type="checkbox"
                name="resolveTask"
                value={task.version}
                className="mr-2 accent-amber-500"
              />
              Also {task.action?.toLowerCase()}
              <span className="mt-1 block text-xs text-muted">
                {task.label}
                {draft.source === "warm"
                  ? " · Clears the date only. Contact history stays unchanged."
                  : ""}
              </span>
            </label>
          )}
        </>
      )}
      {saveError && (
        <p role="alert" className="text-danger sm:col-span-2">
          {saveError}
        </p>
      )}
      <div className="flex gap-2">
        <button disabled={busy} className={primary}>
          {busy ? "Saving…" : resolveOnly ? task?.action : "Save commitment"}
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
  ) : null;
  return (
    <section className="space-y-4" aria-label="Weekly plan">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            This week’s progress
          </h2>
          <p className="text-sm text-muted">
            {team.length ? (
              <>
                <span className="font-semibold text-success">
                  {moved.length} of {team.length} progressed
                </span>{" "}
                · {team.filter((r) => r.status === "waiting").length} awaiting a
                result · {open.length} to do
              </>
            ) : (
              "Choose the relationships you want to move forward this week."
            )}
          </p>
          {team.length > 0 && (
            <div aria-hidden className="mt-2 h-1 rounded bg-surface-elevated">
              <div
                className="h-full rounded bg-success"
                style={{ width: (100 * moved.length) / team.length + "%" }}
              />
            </div>
          )}
        </div>
        {!draft && (
          <div className="flex gap-2">
            <button
              className={button}
              onClick={() => {
                refresh();
                void onSourceChange();
              }}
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
      {draft && !editing ? (
        editor
      ) : (
        <>
          <div className="flex flex-wrap gap-3 border-b border-border">
            {[
              "Plan",
              "Opportunities",
              "Risks",
              ...(tab === "Add" ? ["Add"] : []),
            ].map((t) => {
              const chosen = tab === t || (last && t === "Plan");
              return (
                <button
                  key={t}
                  disabled={editing}
                  aria-pressed={chosen}
                  className={
                    "border-b-2 pb-2 text-sm font-medium " +
                    (chosen
                      ? "border-accent text-foreground"
                      : "border-transparent text-muted")
                  }
                  onClick={() => {
                    setTab(t);
                    setNote("");
                    setSelected("");
                    setView("all");
                  }}
                >
                  {t === "Plan" ? planTitle : t}
                  {t !== "Add" && (
                    <span
                      className={
                        "ml-1 rounded px-1.5 py-0.5 text-xs " +
                        (t === "Risks" && riskCount
                          ? "bg-warning/10 text-warning"
                          : "bg-surface-elevated text-muted")
                      }
                    >
                      {t === "Plan"
                        ? team.length
                        : t === "Opportunities"
                          ? inbox.count
                          : insights.report
                            ? riskCount
                            : "…"}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {tab !== "Risks" && replies.length > 0 && (
            <button
              disabled={editing}
              onClick={() => setTab("Risks")}
              className="text-xs text-warning"
            >
              Team · Breakfast replies to review ({replies.length}) · Chases
              paused →
            </button>
          )}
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
          {tab === "Opportunities" ? (
            <OpportunityInbox
              key={data.ownerUserId}
              state={inbox}
              founders={data.founders}
              retry={refresh}
              onPlan={(saved) => {
                setPlan({ ...plan, rows: [...plan.rows, saved] });
                setReload((n) => n + 1);
                setView("all");
                setSelected(saved.id);
                setTab("Plan");
                setFilter("");
                setNote(
                  "Added to this week for " +
                    name(saved.ownerId) +
                    (visible(saved)
                      ? "."
                      : ". Switch to Both to view this commitment."),
                );
              }}
            />
          ) : tab === "Risks" ? (
            <>
              {replies.map((reply) => (
                <WeeklyReply
                  key={reply.invitationId + reply.version}
                  focus={focusReply === reply.invitationId}
                  reply={reply}
                  onReviewed={async (message) => {
                    setNote(message);
                    await onSourceChange();
                    refresh();
                  }}
                />
              ))}
              {(!replies.length ||
                findings.some((f) => f.category === "Risks")) && (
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
                      setView("all");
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
              )}
            </>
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
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {Object.entries({
                  all: "All",
                  ...statuses,
                  last: "Last week",
                }).map(([k, v]) => (
                  <button
                    key={k}
                    disabled={editing}
                    className={
                      button +
                      ((last ? k === "last" : k === view)
                        ? " border-accent/40 bg-accent/10 text-accent"
                        : " text-muted") +
                      (k === "last" ? " sm:ml-auto" : "")
                    }
                    aria-pressed={last ? k === "last" : k === view}
                    onClick={() => {
                      setView(k === "last" ? "all" : k);
                      setTab(k === "last" ? "Last week" : "Plan");
                      setSelected("");
                      setNote("");
                    }}
                  >
                    {v}{" "}
                    <span className="opacity-75">
                      {k === "last"
                        ? previous.length
                        : k === "all"
                          ? team.length
                          : team.filter((r) => r.status === k).length}
                    </span>
                  </button>
                ))}
              </div>
              {!sorted.length && (
                <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted">
                  {last
                    ? "No commitments last week."
                    : !team.length
                      ? "Add a commitment, choose an opportunity or carry work over from last week."
                      : "No commitments in this view."}
                </p>
              )}
              <div className="space-y-3">
                {sorted.map((active) => {
                  const activePost = postFor(active);
                  const expiredResearch =
                    active?.source === "research" &&
                    (!active.research ||
                      new Date(active.research.until) <=
                        new Date(data.generatedAt));
                  const link =
                    active && commitmentLink(active.source, active.sourceId);

                  const pending = ["open", "waiting"].includes(active.status);
                  const replyPending =
                    active.source === "invitation" && held(active.sourceId);
                  const finished = active.task?.answered || active.task?.closed;
                  const reviewFirst = finished || replyPending;
                  const reviewReplyFirst =
                    replyPending && !finished && !active.suppressed;
                  const showReply = () => {
                    setFocusReply(active.sourceId);
                    setTab("Risks");
                    setNote("");
                  };
                  return (
                    <article
                      key={active.id}
                      className="space-y-2 break-words rounded-xl border border-border bg-surface p-4 text-sm [overflow-wrap:anywhere]"
                    >
                      <header className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-semibold">
                            {active.subject}
                          </h3>
                          <p className="text-xs text-muted">
                            {labels[active.source]} · {name(active.ownerId)}
                          </p>
                        </div>
                        <span
                          className={
                            "rounded-md px-2 py-1 text-xs font-medium " +
                            (active.status === "moved"
                              ? "bg-success/10 text-success"
                              : active.status === "waiting"
                                ? "bg-warning/10 text-warning"
                                : "bg-surface-elevated")
                          }
                        >
                          {statuses[active.status]}
                        </span>
                      </header>
                      <p>
                        {pending && reviewFirst
                          ? replyPending
                            ? "Check the reply before any follow-up."
                            : "Review the outcome and update the plan."
                          : active.action}
                      </p>
                      {active.task && (
                        <p className="text-xs text-muted">
                          {active.task.label}
                        </p>
                      )}
                      {active.source === "invitation" &&
                        held(active.sourceId) &&
                        !reviewReplyFirst && (
                          <button
                            disabled={editing}
                            className="text-warning"
                            onClick={showReply}
                          >
                            Chase paused · Review reply →
                          </button>
                        )}
                      <p className="text-muted">
                        {active.evidence || "Aim · " + active.outcome}
                      </p>
                      {active.reviewOn && (
                        <p
                          className={
                            active.reviewOn <= today
                              ? "text-warning"
                              : "text-muted"
                          }
                        >
                          {active.reviewOn < today
                            ? "Review overdue"
                            : "Review"}{" "}
                          · {displayDate(active.reviewOn)}
                        </p>
                      )}
                      {(expiredResearch ||
                        (active.source === "linkedin" &&
                          posts.ready &&
                          !activePost?.live)) && (
                        <p className="text-warning">
                          Evidence expired or unavailable. Check before acting.
                        </p>
                      )}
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
                      {active.suppressed && (
                        <p className="text-warning">
                          Do not contact · Park this commitment.
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        {tab === "Last week" ? (
                          !["moved", "completed"].includes(active.status) && (
                            <button
                              className={primary}
                              disabled={
                                active.suppressed ||
                                reviewFirst ||
                                !!existing(active) ||
                                expiredResearch ||
                                (active.source === "linkedin" &&
                                  !activePost?.live)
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
                                : reviewFirst
                                  ? "Review source"
                                  : expiredResearch
                                    ? "Evidence expired"
                                    : active.source === "linkedin" &&
                                        !activePost?.live
                                      ? "Post unavailable"
                                      : existing(active)
                                        ? "Already planned"
                                        : "Carry into this week"}
                            </button>
                          )
                        ) : (
                          <>
                            <button
                              disabled={editing}
                              className={pending ? primary : button}
                              onClick={
                                reviewReplyFirst
                                  ? showReply
                                  : () =>
                                      start(
                                        active,
                                        pending && reviewFirst
                                          ? "completed"
                                          : active.status === "open"
                                            ? "waiting"
                                            : active.status === "parked"
                                              ? "open"
                                              : active.status,
                                      )
                              }
                            >
                              {active.suppressed
                                ? "Park commitment"
                                : reviewReplyFirst
                                  ? "Review reply"
                                  : pending && reviewFirst
                                    ? "Review plan"
                                    : active.status === "open"
                                      ? "Record action"
                                      : active.status === "waiting"
                                        ? "Record response"
                                        : active.status === "parked"
                                          ? "Reopen"
                                          : "Update"}
                            </button>
                            {active.task?.version &&
                              !active.suppressed &&
                              ["moved", "completed"].includes(
                                active.status,
                              ) && (
                                <button
                                  disabled={editing}
                                  className={button}
                                  onClick={() => {
                                    start(active);
                                    setResolveOnly(true);
                                  }}
                                >
                                  Resolve linked task
                                </button>
                              )}
                            {pending &&
                              !active.suppressed &&
                              !reviewReplyFirst && (
                                <button
                                  className={button}
                                  disabled={editing}
                                  onClick={() => start(active, "moved")}
                                >
                                  Mark progressed
                                </button>
                              )}
                          </>
                        )}
                      </div>
                      <details>
                        <summary className="cursor-pointer text-xs font-medium text-accent">
                          View context
                        </summary>
                        <div className="mt-3 space-y-2">
                          {pending && reviewFirst && (
                            <p>Original action · {active.action}</p>
                          )}
                          <div className="rounded-lg bg-accent/10 p-3">
                            <p className="mb-1 text-xs font-semibold text-accent">
                              What counts as progress
                            </p>
                            {active.outcome}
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
                          <p className="text-xs text-muted">
                            Updated by {name(active.updatedBy)} ·{" "}
                            {displayDate(active.updatedAt)}
                          </p>
                          {link && (
                            <Link className={button} href={link}>
                              {active.source === "warm"
                                ? "View Warm contact"
                                : active.source === "invitation"
                                  ? "View invitation"
                                  : "View " + labels[active.source]}
                            </Link>
                          )}
                        </div>
                      </details>
                      {editing && draft.id === active.id && editor}
                    </article>
                  );
                })}
              </div>
            </>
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
