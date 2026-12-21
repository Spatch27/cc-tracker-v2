"use client";
import { meFirst, founderLabel } from "@/components/founder-controls";

import { WeeklyPlan } from "./weekly-plan";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  CalendarDays,
  Check,
  ClipboardCheck,
  Clock3,
  Crown,
  ExternalLink,
  Flame,
  MailCheck,
  PauseCircle,
  Sparkles,
  X,
} from "lucide-react";
import { ContactQuickSearch } from "@/components/contacts/contact-quick-search";
import {
  formatBreakfastChannelLabel,
  formatLocaleLabel,
} from "@/lib/breakfasts/rules";
import { normalizeLinkedinUrl } from "@/lib/urls";
import { computePushDate } from "@/lib/warm-list/rules";
import type {
  WeeklyBreakfastChaseItem,
  WeeklyBriefingPayload,
} from "@/lib/weekly-briefing";

function getCueBadgeClass(tone: string): string {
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

export function WeeklyBriefingClient({
  initialData,
  currentFounderUserId,
  dbReady,
}: {
  initialData: WeeklyBriefingPayload;
  currentFounderUserId: string | null;
  dbReady: boolean;
}) {
  const router = useRouter();
  const [data, setData] = useState<WeeklyBriefingPayload>(initialData);
  const [selectedOwner, setSelectedOwner] = useState<string>(
    initialData.ownerUserId,
  );
  const [editingPlan, setEditingPlan] = useState(false);
  const [loadingOwner, setLoadingOwner] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  // Inline Done prompt for Warm List item
  const [doneWarmId, setDoneWarmId] = useState<string | null>(null);
  const [doneTouchpoint, setDoneTouchpoint] = useState("");
  const [doneNextDate, setDoneNextDate] = useState("");

  // Breakfast chase filters
  const [chaseStageFilter, setChaseStageFilter] = useState<
    "all" | "chased_1" | "chased_2" | "final_chase"
  >("all");
  const [chaseEventFilter, setChaseEventFilter] = useState<string>("all");

  async function markBreakfastChaseSent(item: WeeklyBreakfastChaseItem) {
    setBusyId(item.invitationId);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/breakfasts/${item.eventId}/invitees/${item.invitationId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chaseStatus: item.nextChaseStatus,
          }),
        },
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setNotice({
          kind: "error",
          text: errData.error ?? "Failed to update breakfast chase",
        });
        return;
      }
      setNotice({
        kind: "info",
        text:
          item.nextChaseStatus === "final_chase"
            ? `Marked Final chase sent for ${item.fullName} — all 3 chases complete.`
            : `Marked ${item.nextChaseLabel} sent for ${item.fullName} — next chase due in 7 days.`,
      });
      await loadOwnerBriefing(selectedOwner);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function loadOwnerBriefing(nextOwner: string) {

    setLoadingOwner(true);
    try {
      const res = await fetch(
        `/api/weekly-briefing?owner=${encodeURIComponent(nextOwner)}`,
      );
      if (res.ok) {
        const nextData = (await res.json()) as WeeklyBriefingPayload;
        setData(nextData);
        setSelectedOwner(nextOwner);
      } else {
        throw new Error();
      }
    } catch {
      setNotice({kind:"error",text:"Could not refresh. Still showing the last loaded briefing."});
    } finally {
      setLoadingOwner(false);
    }
  }

  async function patchWarmItem(
    id: string,
    payload: Record<string, unknown>,
    successMsg: string,
  ) {
    setBusyId(id);
    setNotice(null);
    try {
      const res = await fetch(`/api/warm-list/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setNotice({
          kind: "error",
          text: errData.error ?? "Failed to update warm contact",
        });
        return;
      }
      setDoneWarmId(null);
      setNotice({ kind: "info", text: successMsg });
      await loadOwnerBriefing(selectedOwner);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function patchFollowUpAction(
    id: string,
    payload: Record<string, unknown>,
    successMsg: string,
  ) {
    setBusyId(id);
    setNotice(null);
    try {
      const res = await fetch(`/api/actions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setNotice({
          kind: "error",
          text: errData.error ?? "Failed to update action",
        });
        return;
      }
      setNotice({ kind: "info", text: successMsg });
      await loadOwnerBriefing(selectedOwner);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  const totalPendingReviews =
    data.pendingReviewsCount + data.conflictProposalsCount;

  const weekEndingLabel = new Date(data.weekEnding).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

  const nextWeekIsoDate = computePushDate(
    "next_week",
    new Date(data.generatedAt),
  )
    .toISOString()
    .slice(0, 10);

  return (
    <div className="space-y-6">
      {/* Header & Founder Switch */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">This Week</h1>
          <p className="text-sm text-muted mt-0.5">
            Client momentum ·
            Week ending {weekEndingLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-xs">
            {meFirst(data.founders, currentFounderUserId).map((f) => {
              const isSelected = selectedOwner === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  disabled={loadingOwner || editingPlan} title={editingPlan ? "Save or cancel the commitment before switching founders" : undefined}
                  onClick={() => void loadOwnerBriefing(f.id)}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                    isSelected
                      ? "bg-accent text-accent-foreground"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  {founderLabel(f, currentFounderUserId)}
                </button>
              );
            })}
            <button
              type="button"
              disabled={loadingOwner || editingPlan} title={editingPlan ? "Save or cancel the commitment before switching founders" : undefined}
              onClick={() => void loadOwnerBriefing("all")}
              className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                selectedOwner === "all"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted hover:text-foreground"
              }`}
            >
              Both
            </button>
          </div>

          {totalPendingReviews > 0 && (
            <Link
              href={
                selectedOwner === "all"
                  ? "/reviews?owner=all"
                  : `/reviews?owner=${selectedOwner}`
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs font-medium text-warning hover:bg-warning/15"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              {totalPendingReviews} Review{totalPendingReviews === 1 ? "" : "s"}
            </Link>
          )}
          {data.awaitingApprovalMessagesCount > 0 && (
            <Link
              href="/approvals"
              className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent/15"
            >
              <MailCheck className="h-3.5 w-3.5" />
              {data.awaitingApprovalMessagesCount} team draft
              {data.awaitingApprovalMessagesCount === 1 ? "" : "s"} to approve
            </Link>
          )}
        </div>
      </div>

      {currentFounderUserId && <div inert={loadingOwner}><WeeklyPlan data={data} founder={currentFounderUserId} onEditingChange={setEditingPlan} /></div>}

      {!!data.breakfastReplies?.length && (
        <section className="space-y-2 rounded-xl border border-border bg-surface p-4 text-sm">
          <h2 className="font-semibold">Team · Breakfast replies to review</h2>
          <p className="text-xs text-muted">Chases paused until a founder checks the response.</p>
          {data.breakfastReplies.map(r => (
            <Link key={r.invitationId} href={"/breakfasts/" + r.eventId + "#replies"}
              className="block text-accent hover:underline">
              {r.name} · {r.eventTitle} · Review reply →
            </Link>
          ))}
        </section>
      )}

      {/* Quick contact history search */}
      <div className="rounded-xl border border-border bg-surface p-3.5">
        <ContactQuickSearch dbReady={dbReady} />
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between gap-2 ${
            notice.kind === "error"
              ? "border-danger/40 bg-danger/10 text-danger"
              : "border-success/40 bg-success/10 text-success"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <details className="group space-y-4">
        <summary className="cursor-pointer rounded-lg border border-border bg-surface p-4 text-sm font-medium">
          Source tasks · {data.goldFollowUpActions.length} Gold follow-ups · {data.warmListDue.length} Warm · {data.breakfastChasesDue.length} shared breakfast chases
        </summary>
      {/* Section 1: CMO Breakfasts */}
      <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-accent" />
            1. CMO Breakfasts ({data.breakfasts.length} upcoming)
          </h2>
          <Link
            href="/breakfasts"
            className="text-xs text-accent hover:underline font-medium"
          >
            All Breakfasts →
          </Link>
        </div>

        {data.breakfasts.length === 0 ? (
          <p className="text-xs text-muted">
            No active upcoming breakfasts scheduled.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {data.breakfasts.map((ev) => {
              const seatsLeft = Math.max(
                0,
                ev.guestCapacity - ev.confirmedGuestCount,
              );
              return (
                <Link
                  key={ev.id}
                  href={`/breakfasts/${ev.id}`}
                  className="rounded-lg border border-border bg-surface-elevated p-3.5 space-y-2.5 hover:border-accent/60 transition-colors block"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-foreground truncate">
                        {ev.title}
                      </p>
                      <p className="text-[11px] text-muted truncate">
                        {formatLocaleLabel(ev.locale)} ·{" "}
                        {new Date(ev.eventDate).toLocaleDateString("en-GB", {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                        })}
                      </p>
                    </div>
                    <span className="rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] font-semibold tabular-nums shrink-0">
                      {ev.confirmedGuestCount}/{ev.guestCapacity} seats
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    {ev.needsChaseCount > 0 && (
                      <span
                        title={`${ev.firstChaseDueCount} 1st · ${ev.secondChaseDueCount} 2nd · ${ev.finalChaseDueCount} final`}
                        className="rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 font-medium text-warning"
                      >
                        {ev.needsChaseCount} chase{ev.needsChaseCount === 1 ? "" : "s"} due
                      </span>
                    )}
                    {ev.notInvitedCount > 0 && (
                      <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 font-medium text-accent">
                        {ev.notInvitedCount} not invited yet
                      </span>
                    )}
                    {seatsLeft > 0 ? (
                      <span className="rounded-full border border-border bg-surface px-2 py-0.5 text-muted">
                        {seatsLeft} open seat{seatsLeft === 1 ? "" : "s"}
                      </span>
                    ) : (
                      <span className="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 font-medium text-success">
                        Full
                      </span>
                    )}
                    {ev.hasOverduePayment && (
                      <span className="rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 font-medium text-danger">
                        Overdue payment
                      </span>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        )}

        {/* Weekly 3-chase schedule for non-replies */}
        <div className="border-t border-border pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-muted uppercase tracking-wider">
              Weekly Chase Schedule ({data.breakfastChasesDue.length} due)
            </h3>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {(
                [
                  ["all", `All (${data.breakfastChasesDue.length})`],
                  [
                    "chased_1",
                    `1st chase (${data.breakfastChasesDue.filter((c) => c.nextChaseStatus === "chased_1").length})`,
                  ],
                  [
                    "chased_2",
                    `2nd chase (${data.breakfastChasesDue.filter((c) => c.nextChaseStatus === "chased_2").length})`,
                  ],
                  [
                    "final_chase",
                    `Final chase (${data.breakfastChasesDue.filter((c) => c.nextChaseStatus === "final_chase").length})`,
                  ],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setChaseStageFilter(val)}
                  className={`rounded-full border px-2.5 py-0.5 font-medium ${
                    chaseStageFilter === val
                      ? "border-accent/60 bg-accent/10 text-accent"
                      : "border-border bg-surface-elevated text-muted hover:text-foreground"
                  }`}
                >
                  {lbl}
                </button>
              ))}

              {data.breakfasts.length > 1 && (
                <select
                  aria-label="Filter chases by breakfast"
                  value={chaseEventFilter}
                  onChange={(e) => setChaseEventFilter(e.target.value)}
                  className="rounded-lg border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-foreground"
                >
                  <option value="all">All breakfasts</option>
                  {data.breakfasts.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {formatLocaleLabel(ev.locale)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {(() => {
            const visibleChases = data.breakfastChasesDue.filter((c) => {
              if (
                chaseStageFilter !== "all" &&
                c.nextChaseStatus !== chaseStageFilter
              ) {
                return false;
              }
              if (chaseEventFilter !== "all" && c.eventId !== chaseEventFilter) {
                return false;
              }
              return true;
            });

            if (visibleChases.length === 0) {
              return (
                <p className="text-xs text-muted">
                  No breakfast invitees need chasing under this filter right now.
                </p>
              );
            }

            return (
              <ul className="space-y-2 text-xs">
                {visibleChases.map((item) => {
                  const isBusy = busyId === item.invitationId;
                  return (
                    <li
                      key={item.invitationId}
                      className="rounded-lg border border-border bg-surface-elevated p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Link
                            href={`/contacts/${item.folkPersonLinkId}`}
                            className="font-semibold text-foreground hover:text-accent hover:underline"
                          >
                            {item.fullName}
                          </Link>
                          {item.companyName && (
                            <span className="text-muted">
                              {item.companyName}
                            </span>
                          )}
                          <Link
                            href={`/breakfasts/${item.eventId}`}
                            className="rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] text-muted hover:text-foreground"
                          >
                            {formatLocaleLabel(item.eventLocale)}
                          </Link>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                              item.nextChaseStatus === "final_chase"
                                ? "border-danger/40 bg-danger/10 text-danger"
                                : item.nextChaseStatus === "chased_2"
                                  ? "border-warning/40 bg-warning/10 text-warning"
                                  : "border-accent/40 bg-accent/10 text-accent"
                            }`}
                          >
                            {item.nextChaseLabel} (chase {item.chaseNumber}/3)
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                              item.dueBucket === "overdue"
                                ? "border-danger/40 bg-danger/10 text-danger"
                                : "border-warning/40 bg-warning/10 text-warning"
                            }`}
                          >
                            {item.dueBucket === "overdue" ? "Overdue · " : "Due "}
                            {new Date(item.nextChaseDueAt).toLocaleDateString(
                              "en-GB",
                              { day: "numeric", month: "short" },
                            )}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted">
                          {item.invitedAt && (
                            <span>
                              Invited{" "}
                              {new Date(item.invitedAt).toLocaleDateString(
                                "en-GB",
                                { day: "numeric", month: "short" },
                              )}
                              {item.inviteChannel
                                ? ` (${formatBreakfastChannelLabel(
                                    item.inviteChannel,
                                  )})`
                                : ""}
                            </span>
                          )}
                          {item.recommendedChannel && (
                            <span className="text-accent font-medium">
                              Chase via{" "}
                              {formatBreakfastChannelLabel(
                                item.recommendedChannel,
                              )}
                            </span>
                          )}
                          {item.lastChasedAt && (
                            <span>
                              Last chased{" "}
                              {new Date(item.lastChasedAt).toLocaleDateString(
                                "en-GB",
                                { day: "numeric", month: "short" },
                              )}
                            </span>
                          )}
                          {item.email && (
                            <span
                              className={
                                item.emailBounced
                                  ? "line-through text-danger/80"
                                  : ""
                              }
                            >
                              {item.email}
                            </span>
                          )}
                          {item.emailBounced && (
                            <span className="text-danger font-medium">
                              Email bounced
                            </span>
                          )}
                          {item.linkedinUrl && (() => {
                            const linkedIn = normalizeLinkedinUrl(
                              item.linkedinUrl,
                            );
                            return linkedIn.href ? (
                              <a
                                href={linkedIn.href}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-accent hover:underline"
                              >
                                LinkedIn
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : linkedIn.isInvalid ? (
                              <span className="text-warning">
                                Invalid LinkedIn URL
                              </span>
                            ) : null;
                          })()}
                          {item.notes && <span>Note: {item.notes}</span>}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void markBreakfastChaseSent(item)}
                          className="inline-flex items-center gap-1 rounded border border-success/40 bg-success/10 px-2.5 py-1 text-[11px] font-medium text-success hover:bg-success/20 disabled:opacity-40"
                        >
                          <Check className="h-3 w-3" />
                          Mark {item.nextChaseLabel} sent
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            );
          })()}
        </div>
      </section>

      {/* Section 2: Warm List (Due & Overdue This Week) */}
      <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-semibold">
              2. Warm List Due This Week ({data.warmListDue.length})
            </h2>
            {data.warmListUpcomingCount > 0 && (
              <span className="text-[11px] text-muted">
                · {data.warmListUpcomingCount} scheduled later
              </span>
            )}
          </div>
          <Link
            href="/warm-list"
            className="text-xs text-accent hover:underline font-medium"
          >
            Full Warm List ({data.warmListTotalActive} active) →
          </Link>
        </div>

        {data.warmListDue.length === 0 ? (
          <p className="text-xs text-muted">
            Nothing overdue or due this week on the Warm List.{" "}
            <Link href="/warm-list" className="text-accent hover:underline">
              Browse all warm contacts
            </Link>
            .
          </p>
        ) : (
          <ul className="space-y-2.5 text-xs">
            {data.warmListDue.map((item) => {
              const isBusy = busyId === item.id;
              const isDoneOpen = doneWarmId === item.id;
              const formattedDue = item.nextFollowUpDate
                ? new Date(item.nextFollowUpDate).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                  })
                : null;

              return (
                <li
                  key={item.id}
                  className="rounded-lg border border-border bg-surface-elevated p-3.5 space-y-2"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {item.folkPerson ? (
                          <Link
                            href={`/contacts/${item.folkPerson.id}`}
                            className="font-semibold text-foreground hover:text-accent hover:underline"
                          >
                            {item.fullName}
                          </Link>
                        ) : (
                          <span className="font-semibold text-foreground">
                            {item.fullName}
                          </span>
                        )}
                        {item.companyOrRole && (
                          <span className="text-muted">
                            {item.companyOrRole}
                          </span>
                        )}
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                            item.dueBucket === "overdue"
                              ? "border-danger/40 bg-danger/10 text-danger"
                              : "border-warning/40 bg-warning/10 text-warning"
                          }`}
                        >
                          {item.dueBucket === "overdue"
                            ? `Overdue${formattedDue ? ` · ${formattedDue}` : ""}`
                            : `Due this week${formattedDue ? ` · ${formattedDue}` : ""}`}
                        </span>
                        <span className="rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] text-muted">
                          {item.ownerName}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted">
                        {item.nextAction && (
                          <span>
                            <strong className="text-foreground">Action:</strong>{" "}
                            {item.nextAction}
                          </span>
                        )}
                        {item.latestSyncedActivity ? (
                          <span>
                            <strong className="text-foreground">
                              Last Folk contact:
                            </strong>{" "}
                            {new Date(
                              item.latestSyncedActivity.occurredAt,
                            ).toLocaleDateString("en-GB", {
                              day: "numeric",
                              month: "short",
                            })}{" "}
                            · {item.latestSyncedActivity.channel}
                            {item.latestSyncedActivity.subject
                              ? ` — ${item.latestSyncedActivity.subject}`
                              : ""}
                          </span>
                        ) : item.lastTouchpointSummary ? (
                          <span>
                            <strong className="text-foreground">Last:</strong>{" "}
                            {item.lastTouchpointSummary}
                          </span>
                        ) : null}
                        {item.notes && <span>{item.notes}</span>}
                      </div>

                      {item.agentBriefingNote && (
                        <div className="rounded border border-accent/30 bg-accent/5 px-2.5 py-1.5 text-[11px] text-foreground flex items-start gap-1.5">
                          <Sparkles className="h-3 w-3 text-accent shrink-0 mt-0.5" />
                          <span>{item.agentBriefingNote}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          if (isDoneOpen) {
                            setDoneWarmId(null);
                            return;
                          }
                          setDoneWarmId(item.id);
                          setDoneTouchpoint("");
                          setDoneNextDate(nextWeekIsoDate);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-success/40 bg-success/10 px-2 py-1 text-[11px] font-medium text-success hover:bg-success/20 disabled:opacity-40"
                      >
                        <Check className="h-3 w-3" />
                        Done
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void patchWarmItem(
                            item.id,
                            { pushKind: "next_week" },
                            `Pushed ${item.fullName} to next week.`,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-foreground hover:border-accent/60 disabled:opacity-40"
                      >
                        <CalendarClock className="h-3 w-3 text-accent" />
                        +1 wk
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void patchWarmItem(
                            item.id,
                            { pushKind: "next_month" },
                            `Pushed ${item.fullName} to next month.`,
                          )
                        }
                        className="rounded border border-border bg-surface px-2 py-1 text-[11px] text-muted hover:text-foreground disabled:opacity-40"
                      >
                        +1 mo
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void patchWarmItem(
                            item.id,
                            { status: "parked" },
                            `Parked ${item.fullName}.`,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-muted hover:text-foreground disabled:opacity-40"
                      >
                        <PauseCircle className="h-3 w-3" />
                        Park
                      </button>
                    </div>
                  </div>

                  {isDoneOpen && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void patchWarmItem(
                          item.id,
                          {
                            markDone: true,
                            touchpointSummary: doneTouchpoint.trim() || null,
                            nextFollowUpDate: doneNextDate
                              ? `${doneNextDate}T09:00:00.000Z`
                              : null,
                          },
                          `Logged follow-up for ${item.fullName}.`,
                        );
                      }}
                      className="rounded border border-success/30 bg-success/5 p-2.5 flex flex-col sm:flex-row sm:items-center gap-2"
                    >
                      <input
                        type="text"
                        value={doneTouchpoint}
                        onChange={(e) => setDoneTouchpoint(e.target.value)}
                        placeholder="Quick note on what you sent/did..."
                        className="flex-1 rounded border border-border bg-surface px-2.5 py-1 text-xs"
                      />
                      <input
                        type="date"
                        value={doneNextDate}
                        onChange={(e) => setDoneNextDate(e.target.value)}
                        className="rounded border border-border bg-surface px-2 py-1 text-xs"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDoneWarmId(null)}
                          className="rounded border border-border px-2 py-1 text-muted hover:text-foreground"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="rounded bg-success px-2.5 py-1 font-semibold text-white"
                        >
                          Save
                        </button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Section 3: Gold Lists — Planned Outreach This Week */}
      <section className="rounded-xl border border-border bg-surface p-5 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Crown className="h-4 w-4 text-accent" />
            3. Gold Lists — Planned Outreach
          </h2>
          <div className="flex items-center gap-3 text-xs">
            <Link href="/actions" className="text-muted hover:text-foreground">
              All Actions
            </Link>
            <Link
              href="/gold-lists"
              className="text-accent hover:underline font-medium"
            >
              Open Gold Lists →
            </Link>
          </div>
        </div>

        {/* 3A: Due / Overdue / Needs-review Gold Follow-up Actions */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-muted uppercase tracking-wider flex items-center gap-1.5">
            <Clock3 className="h-3.5 w-3.5 text-accent" />
            Scheduled Follow-ups Due This Week ({data.goldFollowUpActions.length})
          </h3>

          {data.goldFollowUpActions.length === 0 ? (
            <p className="text-xs text-muted">
              No scheduled Gold follow-up actions due this week.
            </p>
          ) : (
            <ul className="space-y-2 text-xs">
              {data.goldFollowUpActions.map((act) => {
                const isBusy = busyId === act.id;
                return (
                  <li
                    key={act.id}
                    className="rounded-lg border border-border bg-surface-elevated p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-foreground">
                          {act.title}
                        </span>
                        {act.status === "needs_review" && (
                          <span className="rounded bg-warning/20 text-warning px-1.5 py-0.5 text-[10px] font-medium">
                            Reply arrived
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            act.isOverdue
                              ? "bg-danger/15 text-danger"
                              : "bg-accent/15 text-accent"
                          }`}
                        >
                          {act.isOverdue ? "Overdue · " : "Due "}
                          {new Date(act.dueDate).toLocaleDateString("en-GB", {
                            day: "numeric",
                            month: "short",
                          })}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted truncate">
                        {act.ownerName}
                        {act.companyName ? ` · ${act.companyName}` : ""}
                        {act.personName ? ` (${act.personName})` : ""}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void patchFollowUpAction(
                            act.id,
                            { action: "complete" },
                            `Completed "${act.title}".`,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-success/40 bg-success/10 px-2 py-1 text-[11px] font-medium text-success hover:bg-success/20 disabled:opacity-40"
                      >
                        <Check className="h-3 w-3" />
                        Done
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void patchFollowUpAction(
                            act.id,
                            {
                              action: "snooze",
                              newDueDate: `${nextWeekIsoDate}T09:00:00.000Z`,
                              reason: "Pushed from This Week briefing",
                            },
                            `Pushed "${act.title}" to next week.`,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-foreground hover:border-accent/60 disabled:opacity-40"
                      >
                        <CalendarClock className="h-3 w-3 text-accent" />
                        +1 wk
                      </button>
                      {act.goldAccountId && (
                        <Link
                          href={`/gold-lists/${act.goldAccountId}`}
                          className="rounded border border-border bg-surface px-2 py-1 text-[11px] text-accent hover:border-accent/60"
                        >
                          Account →
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* 3B: Priority Active Gold Accounts Ready for Outreach */}
        <div className="space-y-2.5 border-t border-border pt-4">
          <h3 className="text-xs font-semibold text-muted uppercase tracking-wider">
            Priority Active Gold Accounts ({data.goldPriorityAccounts.length})
          </h3>

          {data.goldPriorityAccounts.length === 0 ? (
            <p className="text-xs text-muted">
              No active non-held Gold accounts found for this view.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {data.goldPriorityAccounts.map((acc) => (
                <div
                  key={acc.accountId}
                  className="rounded-lg border border-border bg-surface-elevated p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/gold-lists/${acc.accountId}`}
                        className="font-semibold text-foreground hover:text-accent hover:underline"
                      >
                        {acc.companyName}
                      </Link>
                      <p className="text-[11px] text-muted truncate">
                        {acc.ownerName}
                        {acc.primaryContactName
                          ? ` · ${acc.primaryContactName}`
                          : " · No mapped contact"}
                        {acc.daysSinceActivity !== null
                          ? ` · ${acc.daysSinceActivity}d since outreach`
                          : " · No outreach yet"}
                      </p>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium shrink-0 ${getCueBadgeClass(
                        acc.cueTone,
                      )}`}
                    >
                      {acc.cueLabel}
                    </span>
                  </div>

                  {acc.latestSignalTitle && (
                    <p className="text-[11px] text-foreground/90 line-clamp-2">
                      <strong className="text-accent">Hook:</strong>{" "}
                      {acc.latestSignalTitle}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                    {(() => {
                      const linkedIn = normalizeLinkedinUrl(acc.primaryContactLinkedinUrl);
                      if (linkedIn.href) {
                        return (
                          <a
                            href={linkedIn.href}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-muted hover:text-accent"
                          >
                            LinkedIn
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        );
                      }
                      if (linkedIn.isInvalid) {
                        return (
                          <span
                            title={`Invalid LinkedIn URL: ${linkedIn.raw ?? ""}`}
                            className="text-warning"
                          >
                            Invalid LinkedIn URL
                          </span>
                        );
                      }
                      return <span />;
                    })()}
                    <Link
                      href={`/gold-lists/${acc.accountId}`}
                      className="text-accent hover:underline font-medium"
                    >
                      Open account →
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      </details>
    </div>
  );
}
