"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Ban,
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Crown,
  ExternalLink,
  Flame,
  Lock,
  Sparkles,
  Users,
} from "lucide-react";
import type { CompanyRelationshipContext } from "@/lib/relationships/company-profile";
import { normalizeLinkedinUrl } from "@/lib/urls";

function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatRoleCategory(cat: string | null): string | null {
  switch (cat) {
    case "cmo":
      return "CMO";
    case "vp_marketing":
      return "VP Marketing";
    case "marketing_director":
      return "Marketing Director";
    case "marketing_ops":
      return "Marketing Ops";
    case "other":
      return "Marketing / Other";
    default:
      return null;
  }
}

export function CompanyContextPanel({
  context,
  excludePersonLinkId,
  title,
}: {
  context: CompanyRelationshipContext;
  excludePersonLinkId?: string | null;
  title?: string;
}) {
  const [showFormer, setShowFormer] = useState(false);

  const visibleColleagues = excludePersonLinkId
    ? context.currentContacts.filter(
        (c) => c.personLinkId !== excludePersonLinkId,
      )
    : context.currentContacts;

  return (
    <div className="rounded-xl border border-border bg-surface p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-accent" />
          <h2 className="text-base font-semibold text-foreground">
            {title ?? `Organisation Relationships — ${context.company.name}`}
          </h2>
          {context.company.domain && (
            <span className="text-xs text-muted">
              ({context.company.domain})
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {context.company.goldAccountId && (
            <Link
              href={`/gold-lists/${context.company.goldAccountId}`}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated px-2.5 py-1 text-accent hover:border-accent"
            >
              <Crown className="h-3.5 w-3.5" />
              Gold Account ({context.company.goldAccountStatus})
              {context.company.goldOwnerName
                ? ` · ${context.company.goldOwnerName}`
                : ""}
            </Link>
          )}
        </div>
      </div>

      {/* Confirmed Potential Warm Introduction Routes */}
      {context.warmIntroRoutes.length > 0 && (
        <div className="rounded-lg border border-accent/30 bg-accent/5 p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-accent">
            <Sparkles className="h-3.5 w-3.5" />
            Potential Warm Introduction Routes (confirmed relationships — not
            guaranteed intros)
          </div>
          <div className="space-y-2">
            {context.warmIntroRoutes.map((route) => (
              <div
                key={route.warmItemId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs"
              >
                <p className="text-foreground/90">{route.explanation}</p>
                <div className="flex items-center gap-2.5 shrink-0">
                  <Link
                    href={route.contactHref}
                    className="text-accent hover:underline font-medium"
                  >
                    Open contact
                  </Link>
                  <Link
                    href={route.warmListHref}
                    className="text-muted hover:text-foreground"
                  >
                    Warm List
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Known Current Colleagues */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
          <Users className="h-3.5 w-3.5" />
          Known contacts at {context.company.name} ({visibleColleagues.length})
        </div>

        {visibleColleagues.length === 0 ? (
          <p className="text-xs text-muted">
            No other linked contacts recorded at {context.company.name}.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {visibleColleagues.map((col) => {
              const linkedIn = normalizeLinkedinUrl(col.linkedinUrl);
              const roleLabel = formatRoleCategory(col.goldRoleCategory);
              const lastDate = formatShortDate(col.lastMeaningfulAt);
              return (
                <div
                  key={col.personLinkId}
                  className="rounded-lg border border-border bg-surface-elevated p-3 text-xs space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/contacts/${col.personLinkId}`}
                        className="font-medium text-foreground hover:text-accent hover:underline"
                      >
                        {col.fullName}
                      </Link>
                      {col.jobTitle && (
                        <p className="text-muted truncate">{col.jobTitle}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 shrink-0">
                      {col.contactSuppressed && (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-danger/40 bg-danger/10 px-1.5 py-0.5 text-[10px] text-danger">
                          <Ban className="h-2.5 w-2.5" />
                          DNC
                        </span>
                      )}
                      {col.warmListEntry && (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-[10px] text-warning">
                          <Flame className="h-2.5 w-2.5" />
                          Warm ({col.warmListEntry.temperature})
                        </span>
                      )}
                      {roleLabel && (
                        <span className="rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted">
                          {roleLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                    {col.foundersWhoInteracted.length > 0 ? (
                      <span>
                        Contacted by: {col.foundersWhoInteracted.join(" & ")}
                      </span>
                    ) : col.strongestConnectionName ? (
                      <span>
                        Folk connection: {col.strongestConnectionName}
                      </span>
                    ) : (
                      <span>No recent outreach recorded</span>
                    )}
                    {lastDate && <span>Last meaningful: {lastDate}</span>}
                  </div>

                  {col.breakfastSummary && (
                    <div className="text-[11px] text-muted flex items-center gap-1">
                      <CalendarDays className="h-3 w-3 text-accent shrink-0" />
                      <span>
                        Breakfasts: {col.breakfastSummary.invitedCount} invited,{" "}
                        {col.breakfastSummary.attendedCount} attended
                        {col.breakfastSummary.latestEventTitle
                          ? ` (${col.breakfastSummary.latestEventTitle})`
                          : ""}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
                    <Link
                      href={`/contacts/${col.personLinkId}`}
                      className="text-accent hover:underline"
                    >
                      View relationship history →
                    </Link>
                    <a
                      href={col.folkProfileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-muted hover:text-foreground"
                    >
                      Folk
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                    {linkedIn.href && (
                      <a
                        href={linkedIn.href}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-muted hover:text-foreground"
                      >
                        LinkedIn
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Company-Wide Communications + Open Actions */}
      {(context.recentCompanyActivities.length > 0 ||
        context.openActions.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
          <div className="space-y-2">
            <h3 className="text-xs font-medium text-muted">
              Recent activity across {context.company.name} (company-scoped)
            </h3>
            {context.recentCompanyActivities.length === 0 ? (
              <p className="text-xs text-muted">
                No recent company communications recorded.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {context.recentCompanyActivities.slice(0, 8).map((act) => (
                  <div
                    key={act.id}
                    className="rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground truncate">
                        {act.personName ?? "Company contact"} · {act.channel}{" "}
                        ({act.direction})
                      </span>
                      <span className="text-[11px] text-muted shrink-0">
                        {formatShortDate(act.occurredAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-muted">
                      <span>{act.founderName ?? "Unattributed"}</span>
                      {act.visibilityRestricted && (
                        <span className="inline-flex items-center gap-1 text-warning">
                          <Lock className="h-2.5 w-2.5" />
                          Restricted
                        </span>
                      )}
                      {act.subject && (
                        <span className="truncate">— {act.subject}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-medium text-muted">
              Open actions & breakfast history ({context.openActions.length}{" "}
              open, {context.breakfastHistory.length} invite
              {context.breakfastHistory.length === 1 ? "" : "s"})
            </h3>
            {context.openActions.length === 0 &&
            context.breakfastHistory.length === 0 ? (
              <p className="text-xs text-muted">
                No open actions or breakfast records at this company.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {context.openActions.map((fu) => (
                  <div
                    key={fu.id}
                    className="rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-foreground truncate">
                        {fu.title}
                      </div>
                      <div className="text-[11px] text-muted">
                        {fu.personName ? `${fu.personName} · ` : ""}
                        Owner: {fu.ownerName ?? "Founder"} · Due{" "}
                        {formatShortDate(fu.dueDate)}
                      </div>
                    </div>
                    {fu.isOverdue && (
                      <span className="rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-[10px] text-danger shrink-0">
                        Overdue
                      </span>
                    )}
                  </div>
                ))}
                {context.breakfastHistory.slice(0, 6).map((b) => (
                  <div
                    key={b.invitationId}
                    className="rounded-lg border border-border bg-surface-elevated px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <Link
                        href={`/breakfasts/${b.eventId}`}
                        className="font-medium text-accent hover:underline truncate block"
                      >
                        {b.eventTitle}
                      </Link>
                      <div className="text-[11px] text-muted">
                        {b.personName} · {b.responseStatus}
                        {b.attendanceOutcome !== "pending"
                          ? ` · ${b.attendanceOutcome}`
                          : ""}
                      </div>
                    </div>
                    <span className="text-[11px] text-muted shrink-0">
                      {formatShortDate(b.eventDate)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Former Employees (Explicitly Separated) */}
      {context.formerContacts.length > 0 && (
        <div className="border-t border-border pt-3 space-y-2">
          <button
            type="button"
            onClick={() => setShowFormer((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-foreground"
          >
            {showFormer ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            Former contacts ({context.formerContacts.length})
          </button>
          {showFormer && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {context.formerContacts.map((fc) => (
                <div
                  key={fc.personLinkId}
                  className="rounded-lg border border-border bg-surface-elevated/50 px-3 py-2 text-xs flex items-center justify-between gap-2 opacity-80"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/contacts/${fc.personLinkId}`}
                      className="font-medium text-foreground hover:text-accent hover:underline"
                    >
                      {fc.fullName}
                    </Link>
                    <p className="text-[11px] text-muted truncate">
                      {fc.jobTitle ?? "Former contact"}
                    </p>
                  </div>
                  <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted shrink-0">
                    Former
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
