import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AlertTriangle,
  CalendarDays,
  Clock3,
  Crown,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { ContactQuickSearch } from "@/components/contacts/contact-quick-search";
import { getFounderAccessState } from "@/lib/auth";
import { formatLocaleLabel } from "@/lib/breakfasts/rules";
import { getOverviewCockpitData, getOverviewSummary } from "@/lib/dashboard";
import { getIntegrationStatus } from "@/lib/env";
import { classifyFollowUpActions } from "@/lib/gold-lists/rules";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") {
    redirect("/sign-in");
  }
  if (access.status === "forbidden") {
    redirect("/access-denied");
  }

  const founder = access.status === "authenticated" ? access.founder : null;
  const envStatus = getIntegrationStatus();
  const [summary, cockpit] = await Promise.all([
    getOverviewSummary(),
    getOverviewCockpitData(),
  ]);

  const now = new Date();
  const classifiedActions = classifyFollowUpActions(
    cockpit.priorityActions.map((a) => ({
      ...a,
      dueDate: new Date(a.dueDate),
    })),
    now,
  );
  const overdueActionIds = new Set(
    classifiedActions.overdue.map((a) => a.id),
  );
  const dueTodayActionIds = new Set(
    classifiedActions.dueToday.map((a) => a.id),
  );
  const integrationAttentionNeeded =
    !summary.dbReady ||
    !envStatus.databaseConfigured ||
    !envStatus.folkConfigured ||
    !envStatus.clerkConfigured ||
    !envStatus.allowlistConfigured;

  return (
    <AppShell activePath="/" founder={founder}>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
            <p className="text-sm text-muted mt-1">
              Upcoming breakfasts, due actions, pending reviews, and message
              approvals across both founders.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/gold-lists"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium hover:border-accent/50"
            >
              <Crown className="h-3.5 w-3.5 text-accent" />
              Gold Lists: {summary.activeGoldAccountsCount} / 100
            </Link>
            <Link
              href="/breakfasts"
              className="rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium hover:border-accent/50"
            >
              CMO Breakfasts ({summary.upcomingBreakfastsCount})
            </Link>
          </div>
        </div>

        {integrationAttentionNeeded && (
          <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-xs text-warning flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {summary.dbError
                  ? `Database setup needed: ${summary.dbError}`
                  : "One or more core integrations need attention (Database, Clerk, Allowlist, or Folk CRM)."}
              </span>
            </div>
            <Link href="/admin" className="underline font-semibold">
              Open Administration &amp; Setup →
            </Link>
          </div>
        )}

        {/* Daily Founder Cockpit (single set of lists, no duplicate KPI row) */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: Upcoming Breakfasts + Pending Reviews/Approvals */}
          <div className="space-y-6">
            <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-accent" />
                  Upcoming CMO Breakfasts ({summary.upcomingBreakfastsCount})
                </h2>
                <Link
                  href="/breakfasts"
                  className="text-xs text-accent hover:underline font-medium"
                >
                  View all →
                </Link>
              </div>

              {cockpit.upcomingBreakfasts.length === 0 ? (
                <p className="text-xs text-muted">
                  No active upcoming breakfasts scheduled.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {cockpit.upcomingBreakfasts.map((ev) => (
                    <li key={ev.id}>
                      <Link
                        href={`/breakfasts/${ev.id}`}
                        className="rounded-lg border border-border bg-surface-elevated p-3 flex items-center justify-between gap-3 hover:border-accent/50 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-xs font-semibold text-foreground truncate">
                              {ev.title}
                            </p>
                            {ev.hasOverduePayment && (
                              <span className="rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-[10px] font-medium text-danger shrink-0">
                                Overdue payment
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted truncate">
                            {formatLocaleLabel(ev.locale)} ·{" "}
                            {new Date(ev.eventDate).toLocaleDateString(
                              "en-GB",
                              {
                                weekday: "short",
                                day: "numeric",
                                month: "short",
                              },
                            )}
                            {ev.venueName ? ` · ${ev.venueName}` : ""}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs font-semibold text-foreground tabular-nums">
                            {ev.confirmedGuestCount} / {ev.guestCapacity} seats
                          </p>
                          <p className="text-[11px] text-muted">
                            {ev.inviteeCount} on invite list
                          </p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-accent" />
                  Pending Reviews &amp; Approvals (
                  {summary.pendingProposalsCount +
                    summary.conflictProposalsCount +
                    summary.awaitingApprovalMessagesCount}
                  )
                </h2>
                <div className="flex items-center gap-3 text-xs">
                  <Link href="/reviews" className="text-accent hover:underline">
                    Reviews (
                    {summary.pendingProposalsCount +
                      summary.conflictProposalsCount}
                    ) →
                  </Link>
                  <Link href="/approvals" className="text-accent hover:underline">
                    Approvals ({summary.awaitingApprovalMessagesCount}) →
                  </Link>
                </div>
              </div>

              {cockpit.pendingReviews.length === 0 &&
              cockpit.pendingMessages.length === 0 ? (
                <p className="text-xs text-muted">
                  All agent proposals, Folk conflicts, and outbound drafts are
                  cleared.
                </p>
              ) : (
                <div className="space-y-2 text-xs">
                  {cockpit.pendingMessages.map((msg) => (
                    <Link
                      key={msg.id}
                      href="/approvals"
                      className="rounded-lg border border-border bg-surface-elevated px-3 py-2 flex items-center justify-between gap-2 hover:border-accent/50"
                    >
                      <span className="truncate text-foreground">
                        <strong className="font-mono text-accent">
                          [Draft · {msg.channel}]
                        </strong>{" "}
                        {msg.recipientName}
                        {msg.subject ? ` — ${msg.subject}` : ""}
                      </span>
                      <span className="text-[11px] text-muted shrink-0">
                        Approve
                      </span>
                    </Link>
                  ))}
                  {cockpit.pendingReviews.map((prop) => (
                    <Link
                      key={prop.id}
                      href="/reviews"
                      className="rounded-lg border border-border bg-surface-elevated px-3 py-2 flex items-center justify-between gap-2 hover:border-accent/50"
                    >
                      <span className="truncate text-foreground">
                        <strong
                          className={`font-mono ${
                            prop.status === "conflict"
                              ? "text-warning"
                              : "text-accent"
                          }`}
                        >
                          [{prop.status === "conflict" ? "Conflict" : "Review"}]
                        </strong>{" "}
                        {prop.summary}
                      </span>
                      <span className="text-[11px] text-muted shrink-0">
                        {prop.targetSystem}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Due / Overdue / Needs-Review Actions + Folk Sync Summary */}
          <div className="space-y-6">
            <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <Clock3 className="h-4 w-4 text-accent" />
                  Next Actions ({summary.dueTodayOrOpenActionsCount})
                  {summary.overdueActionsCount > 0 && (
                    <span className="rounded-full bg-warning/15 text-warning px-2 py-0.5 text-[10px] font-medium">
                      {summary.overdueActionsCount} overdue
                    </span>
                  )}
                </h2>
                <Link
                  href="/actions"
                  className="text-xs text-accent hover:underline font-medium shrink-0"
                >
                  Open full queue →
                </Link>
              </div>

              {cockpit.priorityActions.length === 0 ? (
                <p className="text-xs text-muted">
                  No open follow-up actions right now.
                </p>
              ) : (
                <ul className="space-y-2.5 text-xs">
                  {cockpit.priorityActions.map((act) => {
                    const isOverdue = overdueActionIds.has(act.id);
                    const isDueToday = dueTodayActionIds.has(act.id);
                    return (
                      <li
                        key={act.id}
                        className="rounded-lg border border-border bg-surface-elevated p-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-foreground truncate">
                              {act.title}
                            </span>
                            {act.status === "needs_review" && (
                              <span className="rounded bg-warning/20 text-warning px-1.5 py-0.5 text-[10px] font-medium">
                                Reply arrived
                              </span>
                            )}
                            {isOverdue && (
                              <span className="rounded bg-danger/15 text-danger px-1.5 py-0.5 text-[10px] font-medium">
                                Overdue
                              </span>
                            )}
                            {!isOverdue && isDueToday && (
                              <span className="rounded bg-accent/15 text-accent px-1.5 py-0.5 text-[10px] font-medium">
                                Due today
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted truncate">
                            {act.ownerName}
                            {act.companyName ? ` · ${act.companyName}` : ""}
                            {act.personName ? ` (${act.personName})` : ""} · Due{" "}
                            {new Date(act.dueDate).toLocaleDateString("en-GB")}
                          </p>
                        </div>
                        {act.goldAccountId ? (
                          <Link
                            href={`/gold-lists/${act.goldAccountId}`}
                            className="shrink-0 text-accent hover:underline font-medium"
                          >
                            Account →
                          </Link>
                        ) : (
                          <Link
                            href="/actions"
                            className="shrink-0 text-accent hover:underline font-medium"
                          >
                            Queue →
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <Users className="h-4 w-4 text-accent" />
                  Contacts ({summary.totalContactsCount})
                </h2>
                <Link
                  href="/contacts"
                  className="text-xs text-accent hover:underline font-medium shrink-0"
                >
                  View all →
                </Link>
              </div>

              <div className="grid grid-cols-3 gap-2.5 rounded-lg border border-border bg-surface-elevated p-3 text-xs">
                <div>
                  <span className="text-[11px] text-muted block">
                    All Contacts
                  </span>
                  <span className="text-sm font-semibold text-foreground tabular-nums">
                    {summary.totalContactsCount}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted block">
                    Breakfast Invitees
                  </span>
                  <span className="text-sm font-semibold text-foreground tabular-nums">
                    {summary.breakfastInviteesCount}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted block">Gold List</span>
                  <span className="text-sm font-semibold text-foreground tabular-nums">
                    {summary.goldListContactsCount}
                  </span>
                </div>
              </div>

              <ContactQuickSearch dbReady={summary.dbReady} />
            </div>

            <div className="rounded-xl border border-border bg-surface p-5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-foreground font-medium">
                  <Sparkles className="h-3.5 w-3.5 text-accent" />
                  <span>Last Folk Sync</span>
                </div>
                <Link
                  href="/admin"
                  className="text-accent hover:underline font-medium"
                >
                  Admin &amp; Diagnostics →
                </Link>
              </div>
              {summary.lastSyncRun ? (
                <p className="text-muted">
                  {summary.lastSyncRun.source} ({summary.lastSyncRun.scope}) —{" "}
                  <strong className="text-foreground">
                    {summary.lastSyncRun.status}
                  </strong>
                  , {summary.lastSyncRun.recordsRead} record(s) read.
                  {summary.lastSyncRun.visibilityGapNote
                    ? ` ${summary.lastSyncRun.visibilityGapNote}`
                    : ""}
                </p>
              ) : (
                <p className="text-muted">
                  No Folk sync run recorded yet. Run the read-only Folk API
                  probe in Administration if needed.
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
