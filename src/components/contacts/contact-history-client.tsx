"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Ban,
  Building2,
  CalendarDays,
  Clock3,
  Crown,
  Edit3,
  ExternalLink,
  FileText,
  Flame,
  History,
  Mail,
  MapPin,
} from "lucide-react";
import {
  formatAttendanceLabel,
  formatChaseStatusLabel,
  formatCoverageStatusLabel,
  formatInvitationHistoryLine,
  formatResponseStatusLabel,
  formatRoleCategoryLabel,
  formatWaitlistLabel,
} from "@/lib/contacts/format";
import {
  GOLD_ROLE_LABELS,
  type GoldRoleCategory,
} from "@/lib/gold-lists/rules";
import type { ContactFullHistory } from "@/lib/contacts/queries";
import { normalizeLinkedinUrl } from "@/lib/urls";

function getResponseBadgeClass(status: string): string {
  switch (status) {
    case "accepted":
      return "border-success/40 bg-success/10 text-success";
    case "interested_next_time":
      return "border-warning/40 bg-warning/10 text-warning";
    case "no_response":
    case "maybe":
      return "border-accent/40 bg-accent/10 text-accent";
    case "declined":
      return "border-danger/40 bg-danger/10 text-danger";
    default:
      return "border-border bg-surface-elevated text-muted";
  }
}

export function ContactHistoryClient({
  contact,
}: {
  contact: ContactFullHistory;
}) {
  const router = useRouter();
  const {
    person,
    summary,
    followUpActions,
    activeQueues,
    invitations,
    outreachActivities,
    messages,
    warmListEntries = [],
  } = contact;
  const [memberships, setMemberships] = useState(contact.goldMemberships);
  const [savingMembershipId, setSavingMembershipId] = useState<string | null>(
    null,
  );
  const [editingMembershipId, setEditingMembershipId] = useState<string | null>(
    null,
  );
  const [editRole, setEditRole] = useState<GoldRoleCategory>("other");
  const [editPrimary, setEditPrimary] = useState(false);
  const [editCoverage, setEditCoverage] = useState<"mapped" | "former">(
    "mapped",
  );
  const [editNotes, setEditNotes] = useState("");
  const [goldBanner, setGoldBanner] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  type GoldMembership = ContactFullHistory["goldMemberships"][number];

  async function patchGoldMembership(
    membership: GoldMembership,
    payload: {
      roleCategory?: GoldRoleCategory;
      isPrimaryDecisionMaker?: boolean;
      coverageStatus?: "mapped" | "former";
      notes?: string | null;
    },
    successMsg: string,
  ) {
    setSavingMembershipId(membership.id);
    setGoldBanner(null);
    try {
      const res = await fetch(
        `/api/gold-lists/${membership.goldAccountId}/contacts`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contactId: membership.id, ...payload }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setGoldBanner({
          kind: "error",
          text: data.error ?? "Failed to update Gold List contact",
        });
        return;
      }
      const updated = data.contact as
        | {
            roleCategory?: string | null;
            isPrimaryDecisionMaker?: boolean;
            coverageStatus?: string | null;
            notes?: string | null;
          }
        | undefined;
      setMemberships((prev) =>
        prev.map((item) =>
          item.id === membership.id
            ? {
                ...item,
                roleCategory:
                  updated?.roleCategory ??
                  payload.roleCategory ??
                  item.roleCategory,
                isPrimaryDecisionMaker:
                  updated?.isPrimaryDecisionMaker ??
                  payload.isPrimaryDecisionMaker ??
                  item.isPrimaryDecisionMaker,
                coverageStatus:
                  updated?.coverageStatus ??
                  payload.coverageStatus ??
                  item.coverageStatus,
                notes:
                  updated && "notes" in updated
                    ? (updated.notes ?? null)
                    : payload.notes !== undefined
                      ? payload.notes?.trim() || null
                      : item.notes,
              }
            : item,
        ),
      );
      setEditingMembershipId(null);
      setGoldBanner({ kind: "info", text: successMsg });
      router.refresh();
    } finally {
      setSavingMembershipId(null);
    }
  }
  const openActions = followUpActions.filter(
    (a) => a.status === "open" || a.status === "needs_review",
  );
  const closedActions = followUpActions.filter(
    (a) => a.status !== "open" && a.status !== "needs_review",
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
        <Link
          href="/contacts"
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Contacts
        </Link>
        <span>·</span>
        <Link href="/breakfasts" className="hover:text-foreground">
          CMO Breakfasts
        </Link>
        <span>·</span>
        <Link href="/gold-lists" className="hover:text-foreground">
          Gold Lists
        </Link>
      </div>

      {/* Contact Header */}
      <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                {person.fullName}
              </h1>
              {person.contactSuppressed && (
                <span className="inline-flex items-center gap-1 rounded-full border border-danger/40 bg-danger/10 px-2.5 py-0.5 text-xs font-medium text-danger">
                  <Ban className="h-3.5 w-3.5" />
                  Do Not Contact
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              {(person.companyName || person.jobTitle) && (
                <span className="inline-flex items-center gap-1.5 text-foreground/90">
                  <Building2 className="h-3.5 w-3.5 text-muted" />
                  {[person.companyName, person.jobTitle]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
              {person.email && (
                <a
                  href={`mailto:${person.email}`}
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <Mail className="h-3.5 w-3.5" />
                  {person.email}
                </a>
              )}
              {person.linkedinUrl && (() => {
                const linkedIn = normalizeLinkedinUrl(person.linkedinUrl);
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
                  <span
                    title={`Invalid LinkedIn URL in CRM: ${linkedIn.raw ?? ""}`}
                    className="inline-flex items-center gap-1 text-warning"
                  >
                    Invalid LinkedIn URL ({linkedIn.raw})
                  </span>
                ) : null;
              })()}
            </div>
          </div>

          {person.goldAccountId && (
            <Link
              href={`/gold-lists/${person.goldAccountId}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium text-accent hover:border-accent shrink-0"
            >
              <Crown className="h-3.5 w-3.5" />
              Gold List: {person.goldCompanyName ?? person.companyName ?? "Account"}
              <span aria-hidden="true">→</span>
            </Link>
          )}
        </div>

        {person.contactSuppressed && (
          <div className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
            <strong>Do Not Contact active:</strong>{" "}
            {person.suppressionReason ??
              "This person is suppressed from invite drafts and automatic carry-forward."}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          <div className="rounded-lg border border-border bg-surface-elevated p-3">
            <span className="text-[11px] text-muted block">Breakfasts</span>
            <span className="text-lg font-semibold text-foreground tabular-nums">
              {summary.totalBreakfasts}
            </span>
          </div>
          <div className="rounded-lg border border-border bg-surface-elevated p-3">
            <span className="text-[11px] text-muted block">Invited</span>
            <span className="text-lg font-semibold text-foreground tabular-nums">
              {summary.invitedCount}
            </span>
          </div>
          <div className="rounded-lg border border-border bg-surface-elevated p-3">
            <span className="text-[11px] text-muted block">Accepted</span>
            <span className="text-lg font-semibold text-success tabular-nums">
              {summary.acceptedCount}
            </span>
          </div>
          <div className="rounded-lg border border-border bg-surface-elevated p-3">
            <span className="text-[11px] text-muted block">Attended</span>
            <span className="text-lg font-semibold text-accent tabular-nums">
              {summary.attendedCount}
            </span>
          </div>
        </div>
      </div>

      {/* Active Carry-Forward Queue */}
      {activeQueues.length > 0 && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-xs space-y-2">
          <p className="font-semibold text-warning">
            Waiting in Carry-Forward Queue
          </p>
          <div className="flex flex-wrap gap-2">
            {activeQueues.map((q) => (
              <div
                key={q.id}
                className="inline-flex items-center gap-2 rounded-lg border border-warning/30 bg-surface px-3 py-1.5 text-foreground"
              >
                <span className="font-semibold text-warning">{q.locale}</span>
                <span className="text-muted">from</span>
                <Link
                  href={`/breakfasts/${q.sourceEventId}`}
                  className="text-accent hover:underline"
                >
                  {q.sourceEventTitle}
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Gold List */}
      {memberships.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Crown className="h-4 w-4 text-accent" />
            <h2 className="text-base font-semibold text-foreground">
              Gold List ({memberships.length})
            </h2>
          </div>

          {goldBanner && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                goldBanner.kind === "error"
                  ? "border-danger/40 bg-danger/10 text-danger"
                  : "border-success/40 bg-success/10 text-success"
              }`}
            >
              {goldBanner.text}
            </div>
          )}

          <div className="space-y-3">
            {memberships.map((m) => {
              const isEditingThis = editingMembershipId === m.id;
              const isSavingThis = savingMembershipId === m.id;
              const currentRole = (
                m.roleCategory && m.roleCategory in GOLD_ROLE_LABELS
                  ? m.roleCategory
                  : "other"
              ) as GoldRoleCategory;

              return (
                <div
                  key={m.id}
                  className="rounded-xl border border-border bg-surface p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <Link
                        href={`/gold-lists/${m.goldAccountId}`}
                        className="text-sm font-semibold text-foreground hover:text-accent inline-flex items-center gap-1.5"
                      >
                        {m.companyName}
                        <span aria-hidden="true">→</span>
                      </Link>
                      <p className="text-[11px] text-muted">
                        Status: <span className="text-foreground">{m.accountStatus}</span>
                        {m.ownerName ? (
                          <>
                            {" "}
                            · Account owner:{" "}
                            <span className="text-foreground">{m.ownerName}</span>
                          </>
                        ) : null}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {m.isPrimaryDecisionMaker && (
                        <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 font-medium text-accent">
                          Primary Decision Maker
                        </span>
                      )}
                      <select
                        aria-label={`Gold List role at ${m.companyName}`}
                        disabled={isSavingThis}
                        value={currentRole}
                        onChange={(e) => {
                          const nextRole = e.target.value as GoldRoleCategory;
                          if (isEditingThis) {
                            setEditRole(nextRole);
                          }
                          void patchGoldMembership(
                            m,
                            { roleCategory: nextRole },
                            `Updated role at ${m.companyName} to ${formatRoleCategoryLabel(nextRole)}.`,
                          );
                        }}
                        className="rounded-full border border-accent/35 bg-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-accent cursor-pointer hover:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
                      >
                        {Object.entries(GOLD_ROLE_LABELS).map(([val, lbl]) => (
                          <option
                            key={val}
                            value={val}
                            className="bg-surface text-foreground"
                          >
                            {lbl}
                          </option>
                        ))}
                      </select>
                      {m.coverageStatus && (
                        <span
                          className={`rounded-full border px-2.5 py-0.5 font-medium ${
                            m.coverageStatus === "mapped"
                              ? "border-success/40 bg-success/10 text-success"
                              : m.coverageStatus === "gap"
                                ? "border-warning/40 bg-warning/10 text-warning"
                                : "border-border bg-surface-elevated text-muted"
                          }`}
                        >
                          {formatCoverageStatusLabel(m.coverageStatus)}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={isSavingThis}
                        onClick={() => {
                          if (isEditingThis) {
                            setEditingMembershipId(null);
                            return;
                          }
                          setEditingMembershipId(m.id);
                          setEditRole(currentRole);
                          setEditPrimary(m.isPrimaryDecisionMaker);
                          setEditCoverage(
                            m.coverageStatus === "former" ? "former" : "mapped",
                          );
                          setEditNotes(m.notes ?? "");
                        }}
                        className="inline-flex items-center gap-1 rounded border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-foreground hover:border-accent/60"
                      >
                        <Edit3 className="h-3 w-3 text-muted" />
                        {isEditingThis ? "Close" : "Edit"}
                      </button>
                    </div>
                  </div>

                  {isEditingThis && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void patchGoldMembership(
                          m,
                          {
                            roleCategory: editRole,
                            isPrimaryDecisionMaker:
                              editCoverage === "mapped" ? editPrimary : false,
                            coverageStatus: editCoverage,
                            notes: editNotes,
                          },
                          `Updated Gold List contact details at ${m.companyName}.`,
                        );
                      }}
                      className="space-y-2 border-t border-border pt-3 text-xs"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <select
                          aria-label="Role category"
                          value={editRole}
                          onChange={(e) =>
                            setEditRole(e.target.value as GoldRoleCategory)
                          }
                          className="rounded border border-border bg-surface-elevated px-2 py-1"
                        >
                          {Object.entries(GOLD_ROLE_LABELS).map(
                            ([val, lbl]) => (
                              <option key={val} value={val}>
                                {lbl}
                              </option>
                            ),
                          )}
                        </select>
                        <select
                          aria-label="Coverage status"
                          value={editCoverage}
                          onChange={(e) =>
                            setEditCoverage(
                              e.target.value as "mapped" | "former",
                            )
                          }
                          className="rounded border border-border bg-surface-elevated px-2 py-1"
                        >
                          <option value="mapped">Active (Mapped)</option>
                          <option value="former">Former (Left role)</option>
                        </select>
                        <label className="inline-flex items-center gap-1.5 px-1">
                          <input
                            type="checkbox"
                            disabled={editCoverage !== "mapped"}
                            checked={
                              editCoverage === "mapped" && editPrimary
                            }
                            onChange={(e) => setEditPrimary(e.target.checked)}
                          />
                          Primary DM
                        </label>
                      </div>
                      <input
                        type="text"
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        placeholder="Gold List notes about this contact's remit or relationship..."
                        className="w-full rounded border border-border bg-surface-elevated px-2 py-1"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingMembershipId(null)}
                          className="rounded border border-border px-2.5 py-1 text-muted hover:text-foreground"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isSavingThis}
                          className="rounded bg-accent px-3 py-1 font-semibold text-accent-foreground"
                        >
                          {isSavingThis ? "Saving..." : "Save"}
                        </button>
                      </div>
                    </form>
                  )}

                  {m.notes && !isEditingThis && (
                    <div className="rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs space-y-1">
                      <p className="font-semibold text-foreground inline-flex items-center gap-1.5">
                        <FileText className="h-3.5 w-3.5 text-warning" />
                        Gold List Notes
                      </p>
                      <p className="text-foreground whitespace-pre-wrap">{m.notes}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Warm List */}
      {warmListEntries.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-accent" />
              <h2 className="text-base font-semibold text-foreground">
                Warm List ({warmListEntries.length})
              </h2>
            </div>
            <Link
              href="/warm-list"
              className="text-xs text-accent hover:underline"
            >
              Open Warm List →
            </Link>
          </div>
          <div className="space-y-2.5">
            {warmListEntries.map((w) => (
              <div
                key={w.id}
                className="rounded-xl border border-border bg-surface p-4 text-xs space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] font-medium text-foreground">
                    {w.status}
                  </span>
                  <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] text-muted">
                    {w.temperature} · {w.relationshipType} · {w.ownerName}
                  </span>
                  {w.nextFollowUpDate && (
                    <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] text-accent">
                      Follow-up{" "}
                      {new Date(w.nextFollowUpDate).toLocaleDateString("en-GB")}
                    </span>
                  )}
                </div>
                {w.nextAction && (
                  <p className="text-foreground">
                    <strong>Next action:</strong> {w.nextAction}
                  </p>
                )}
                {w.notes && <p className="text-muted">{w.notes}</p>}
                {w.agentBriefingNote && (
                  <p className="text-accent">{w.agentBriefingNote}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Open Follow-up Actions */}
      {followUpActions.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock3 className="h-4 w-4 text-accent" />
              <h2 className="text-base font-semibold text-foreground">
                Follow-up Actions ({openActions.length} open)
              </h2>
            </div>
            <Link
              href="/"
              className="text-xs text-accent hover:underline"
            >
              Open This Week →
            </Link>
          </div>

          {openActions.length > 0 && (
            <div className="rounded-xl border border-border bg-surface divide-y divide-border">
              {openActions.map((a) => (
                <div key={a.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      {a.title}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0 text-[11px]">
                      {a.status === "needs_review" && (
                        <span className="rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 font-medium text-warning">
                          Needs review
                        </span>
                      )}
                      <span
                        className={`rounded-full border px-2 py-0.5 font-medium ${
                          a.isOverdue
                            ? "border-danger/40 bg-danger/10 text-danger"
                            : "border-border bg-surface-elevated text-muted"
                        }`}
                      >
                        {a.isOverdue ? "Overdue · " : "Due "}
                        {new Date(a.dueDate).toLocaleDateString("en-GB")}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                    {a.ownerName && <span>Owner: {a.ownerName}</span>}
                    {a.breakfastTitle && a.breakfastEventId && (
                      <Link
                        href={`/breakfasts/${a.breakfastEventId}`}
                        className="text-accent hover:underline"
                      >
                        {a.breakfastTitle}
                      </Link>
                    )}
                  </div>
                  {a.notes && (
                    <p className="text-muted whitespace-pre-wrap pt-0.5">
                      {a.notes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {closedActions.length > 0 && (
            <details className="rounded-xl border border-border bg-surface p-3.5 text-xs">
              <summary className="cursor-pointer select-none font-medium text-muted hover:text-foreground">
                Completed / past actions ({closedActions.length})
              </summary>
              <div className="mt-3 divide-y divide-border rounded-lg border border-border bg-surface-elevated">
                {closedActions.map((a) => (
                  <div key={a.id} className="p-3 flex items-center justify-between gap-2">
                    <span className="text-foreground">{a.title}</span>
                    <span className="text-[11px] text-muted shrink-0">
                      {a.status} · {new Date(a.dueDate).toLocaleDateString("en-GB")}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>
      )}

      {/* Breakfast History */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-accent" />
          <h2 className="text-base font-semibold text-foreground">
            Breakfast History ({invitations.length})
          </h2>
        </div>

        {invitations.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-xs text-muted">
            This contact has not been added to any breakfast events yet.
          </div>
        ) : (
          <div className="space-y-4">
            {invitations.map((inv) => {
              const showAttendance =
                inv.attendanceOutcome !== "pending" || inv.isPastEvent;
              const hasNotes = Boolean(
                inv.specialRequests?.trim() ||
                  inv.dietaryNotes?.trim() ||
                  inv.earlyDepartureNote?.trim(),
              );
              const hasCarryForward = Boolean(
                inv.carryForwardReason?.trim() ||
                  inv.carryForwardLocales.length > 0,
              );

              return (
                <div
                  key={inv.id}
                  className="rounded-xl border border-border bg-surface p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-md bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">
                          <MapPin className="h-3 w-3" />
                          {inv.eventLocale}
                        </span>
                        <span className="rounded-md border border-border bg-surface-elevated px-2 py-0.5 text-[11px] font-mono text-muted">
                          {inv.eventStatus}
                        </span>
                        {inv.carriedForwardFromEventId && (
                          <Link
                            href={`/breakfasts/${inv.carriedForwardFromEventId}`}
                            className="rounded-md border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-muted hover:text-accent"
                          >
                            Carried forward
                            {inv.carriedForwardFromTitle
                              ? ` from ${inv.carriedForwardFromTitle}`
                              : ""}
                          </Link>
                        )}
                      </div>

                      <Link
                        href={`/breakfasts/${inv.eventId}`}
                        className="text-base font-semibold text-foreground hover:text-accent inline-flex items-center gap-1.5"
                      >
                        {inv.eventTitle}
                        <span aria-hidden="true">→</span>
                      </Link>

                      <p className="text-xs text-muted">
                        {new Date(inv.eventDate).toLocaleDateString("en-GB", {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                        {inv.venueName ? ` · ${inv.venueName}` : " · Venue TBC"}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${getResponseBadgeClass(
                          inv.responseStatus,
                        )}`}
                      >
                        {formatResponseStatusLabel(inv.responseStatus)}
                      </span>
                      <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] text-muted">
                        {formatChaseStatusLabel(inv.chaseStatus)}
                      </span>
                      {showAttendance && (
                        <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] text-foreground">
                          Attendance:{" "}
                          {formatAttendanceLabel(inv.attendanceOutcome)}
                        </span>
                      )}
                      {inv.waitlistStatus !== "none" && (
                        <span className="rounded-full border border-warning/40 bg-warning/10 px-2.5 py-0.5 text-[11px] text-warning">
                          Waitlist: {formatWaitlistLabel(inv.waitlistStatus)}
                        </span>
                      )}
                    </div>
                  </div>

                  {hasCarryForward && (
                    <div className="rounded-lg border border-warning/30 bg-warning/5 px-3.5 py-2.5 text-xs space-y-1">
                      <p className="font-semibold text-foreground">
                        Carry-Forward Preferences
                      </p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted">
                        {inv.carryForwardLocales.length > 0 && (
                          <span>
                            Cities:{" "}
                            <span className="text-foreground">
                              {inv.carryForwardLocales.join(", ")}
                            </span>
                          </span>
                        )}
                        {inv.carryForwardReason && (
                          <span>
                            Reason:{" "}
                            <span className="text-foreground">
                              {inv.carryForwardReason}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {hasNotes && (
                    <div className="rounded-lg border border-border bg-surface-elevated px-3.5 py-2.5 text-xs space-y-1.5">
                      <p className="font-semibold text-foreground inline-flex items-center gap-1.5">
                        <FileText className="h-3.5 w-3.5 text-warning" />
                        Notes
                      </p>
                      {inv.specialRequests && (
                        <p className="text-foreground whitespace-pre-wrap">
                          {inv.specialRequests}
                        </p>
                      )}
                      {(inv.dietaryNotes || inv.earlyDepartureNote) && (
                        <div className="flex flex-wrap gap-3 text-[11px] text-muted pt-0.5">
                          {inv.dietaryNotes && (
                            <span>
                              Dietary:{" "}
                              <span className="text-foreground">
                                {inv.dietaryNotes}
                              </span>
                            </span>
                          )}
                          {inv.earlyDepartureNote && (
                            <span>
                              Timing:{" "}
                              <span className="text-foreground">
                                {inv.earlyDepartureNote}
                              </span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {inv.history.length > 0 && (
                    <div className="border-t border-border pt-3 text-xs">
                      {inv.history.length <= 3 ? (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                            <History className="h-3 w-3" />
                            Status History ({inv.history.length})
                          </p>
                          <ul className="space-y-1 text-[11px] text-muted">
                            {inv.history.map((h) => (
                              <li
                                key={h.id}
                                className="flex flex-wrap items-baseline justify-between gap-2"
                              >
                                <span className="text-foreground/90">
                                  {formatInvitationHistoryLine(h)}
                                </span>
                                <span className="text-[10px] text-muted shrink-0">
                                  {h.changedByName ? `${h.changedByName} · ` : ""}
                                  {new Date(h.createdAt).toLocaleString(
                                    "en-GB",
                                    {
                                      day: "numeric",
                                      month: "short",
                                      year: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    },
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        <details className="space-y-1.5">
                          <summary className="cursor-pointer select-none text-[11px] font-semibold text-muted hover:text-foreground inline-flex items-center gap-1">
                            <History className="h-3 w-3" />
                            Show Status History ({inv.history.length})
                          </summary>
                          <ul className="mt-2 space-y-1 text-[11px] text-muted">
                            {inv.history.map((h) => (
                              <li
                                key={h.id}
                                className="flex flex-wrap items-baseline justify-between gap-2"
                              >
                                <span className="text-foreground/90">
                                  {formatInvitationHistoryLine(h)}
                                </span>
                                <span className="text-[10px] text-muted shrink-0">
                                  {h.changedByName ? `${h.changedByName} · ` : ""}
                                  {new Date(h.createdAt).toLocaleString(
                                    "en-GB",
                                    {
                                      day: "numeric",
                                      month: "short",
                                      year: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    },
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Outreach & Messages (collapsed by default) */}
      {(outreachActivities.length > 0 || messages.length > 0) && (
        <details className="rounded-xl border border-border bg-surface p-5 text-xs">
          <summary className="cursor-pointer select-none font-semibold text-foreground">
            Outreach &amp; Messages ({outreachActivities.length} activit
            {outreachActivities.length === 1 ? "y" : "ies"},{" "}
            {messages.length} draft/sent message
            {messages.length === 1 ? "" : "s"})
          </summary>

          <div className="mt-4 space-y-4">
            {messages.length > 0 && (
              <div className="space-y-2">
                <p className="font-semibold text-muted">Messages</p>
                <div className="divide-y divide-border rounded-lg border border-border bg-surface-elevated">
                  {messages.map((m) => (
                    <div key={m.id} className="p-3 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {m.subject ?? `(${m.channel})`}
                        </span>
                        <div className="flex items-center gap-2 text-[11px] text-muted">
                          <span className="rounded border border-border px-1.5 py-0.5 font-mono">
                            {m.status}
                          </span>
                          <span>
                            {new Date(
                              m.executedAt ?? m.createdAt,
                            ).toLocaleDateString("en-GB")}
                          </span>
                        </div>
                      </div>
                      {m.breakfastTitle && m.breakfastEventId && (
                        <Link
                          href={`/breakfasts/${m.breakfastEventId}`}
                          className="text-[11px] text-accent hover:underline inline-block"
                        >
                          {m.breakfastTitle}
                        </Link>
                      )}
                      <p className="text-muted line-clamp-2 whitespace-pre-wrap">
                        {m.body}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {outreachActivities.length > 0 && (
              <div className="space-y-2">
                <p className="font-semibold text-muted">Outreach Log</p>
                <div className="divide-y divide-border rounded-lg border border-border bg-surface-elevated">
                  {outreachActivities.map((a) => (
                    <div key={a.id} className="p-3 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {a.subject ?? `${a.channel} (${a.direction})`}
                        </span>
                        <span className="text-[11px] text-muted">
                          {a.channel} ·{" "}
                          {new Date(a.occurredAt).toLocaleDateString("en-GB")}
                        </span>
                      </div>
                      {a.breakfastTitle && a.breakfastEventId && (
                        <Link
                          href={`/breakfasts/${a.breakfastEventId}`}
                          className="text-[11px] text-accent hover:underline inline-block"
                        >
                          {a.breakfastTitle}
                        </Link>
                      )}
                      {a.bodyPreview && (
                        <p className="text-muted line-clamp-2">
                          {a.bodyPreview}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
