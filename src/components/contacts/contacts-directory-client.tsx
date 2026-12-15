"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Ban,
  CalendarDays,
  ChevronRight,
  Crown,
  FileText,
  Search,
  Users,
  X,
} from "lucide-react";
import {
  formatCoverageStatusLabel,
  formatResponseStatusLabel,
  formatRoleCategoryLabel,
  matchesContactSearch,
} from "@/lib/contacts/format";
import type { ContactDirectoryItem } from "@/lib/contacts/queries";

function getStatusBadgeClass(status: string): string {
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

function isBreakfastInvitee(c: ContactDirectoryItem): boolean {
  return c.breakfastCount > 0 || c.queuedLocales.length > 0;
}

function isGoldListContact(c: ContactDirectoryItem): boolean {
  return Boolean(c.goldAccountId);
}

type ContactScope = "all" | "invitees" | "gold";

export function ContactsDirectoryClient({
  initialContacts,
  initialQuery = "",
  dbReady,
}: {
  initialContacts: ContactDirectoryItem[];
  initialQuery?: string;
  dbReady: boolean;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [scope, setScope] = useState<ContactScope>("all");

  const inviteeCount = initialContacts.filter(isBreakfastInvitee).length;
  const goldCount = initialContacts.filter(isGoldListContact).length;
  const totalCount = initialContacts.length;

  const filtered = initialContacts.filter((c) => {
    if (scope === "invitees" && !isBreakfastInvitee(c)) return false;
    if (scope === "gold" && !isGoldListContact(c)) return false;
    return matchesContactSearch(
      {
        fullName: c.fullName,
        email: c.email,
        jobTitle: c.jobTitle,
        companyName: c.companyName,
        breakfastTitles: c.searchableBreakfasts,
        breakfastLocales: c.searchableLocales,
        notesSnippets: c.searchableNotes,
        tags: [
          c.goldAccountId ? "gold list" : "",
          c.goldAccountCompanyName ?? "",
          formatRoleCategoryLabel(c.goldRoleCategory),
          formatCoverageStatusLabel(c.goldCoverageStatus),
        ].filter(Boolean),
      },
      query,
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-accent" />
            <h1 className="text-2xl font-semibold tracking-tight">
              Contacts &amp; History
            </h1>
          </div>
          <p className="text-sm text-muted mt-1">
            Search any contact across CMO Breakfasts and Gold Lists to see
            their role, breakfast history, response statuses, and saved notes.
          </p>
        </div>
      </div>

      {!dbReady && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-xs text-warning">
          Database is not configured yet.
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-muted absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, company, email, role, city, or note..."
            className="w-full rounded-lg border border-border bg-surface-elevated pl-9 pr-9 py-2 text-xs text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-2 text-muted hover:text-foreground p-0.5"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setScope("all")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors ${
              scope === "all"
                ? "border-accent bg-accent/15 text-accent"
                : "border-border bg-surface text-muted hover:text-foreground"
            }`}
          >
            All Contacts ({totalCount})
          </button>
          <button
            type="button"
            onClick={() => setScope("invitees")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors ${
              scope === "invitees"
                ? "border-accent bg-accent/15 text-accent"
                : "border-border bg-surface text-muted hover:text-foreground"
            }`}
          >
            Breakfast Invitees ({inviteeCount})
          </button>
          <button
            type="button"
            onClick={() => setScope("gold")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors ${
              scope === "gold"
                ? "border-accent bg-accent/15 text-accent"
                : "border-border bg-surface text-muted hover:text-foreground"
            }`}
          >
            Gold List ({goldCount})
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center space-y-2">
          <p className="text-sm text-muted">
            No contacts matched{query.trim() ? ` "${query.trim()}"` : ""}.
          </p>
          {scope !== "all" && totalCount > 0 && (
            <button
              type="button"
              onClick={() => setScope("all")}
              className="text-xs text-accent hover:underline"
            >
              Search across all {totalCount} linked contacts instead →
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-surface divide-y divide-border overflow-hidden">
          {filtered.map((c) => (
            <Link
              key={c.id}
              href={`/contacts/${c.id}`}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 hover:bg-surface-elevated/70 transition-colors"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    {c.fullName}
                  </span>
                  {c.contactSuppressed && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-[10px] font-medium text-danger">
                      <Ban className="h-2.5 w-2.5" />
                      Do Not Contact
                    </span>
                  )}
                  {c.hasNotes && (
                    <span
                      title="Has saved notes"
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-elevated px-2 py-0.5 text-[10px] text-muted"
                    >
                      <FileText className="h-2.5 w-2.5 text-warning" />
                      Notes
                    </span>
                  )}
                </div>

                <p className="text-xs text-muted truncate">
                  {[c.companyName, c.jobTitle, c.email]
                    .filter(Boolean)
                    .join(" · ") || "No company or email recorded"}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
                {c.goldAccountId && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-accent">
                    <Crown className="h-3 w-3" />
                    Gold List
                    {c.goldRoleCategory
                      ? ` · ${formatRoleCategoryLabel(c.goldRoleCategory)}`
                      : ""}
                  </span>
                )}

                {c.queuedLocales.length > 0 && (
                  <span className="rounded-full border border-warning/40 bg-warning/10 px-2.5 py-0.5 text-[11px] font-medium text-warning">
                    Queued: {c.queuedLocales.join(", ")}
                  </span>
                )}

                {c.latestBreakfast ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-foreground">
                      <CalendarDays className="h-3 w-3 text-muted" />
                      {c.breakfastCount}{" "}
                      {c.breakfastCount === 1 ? "breakfast" : "breakfasts"}
                    </span>
                    <span className="text-[11px] text-muted hidden md:inline">
                      {c.latestBreakfast.title}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${getStatusBadgeClass(
                        c.latestBreakfast.responseStatus,
                      )}`}
                    >
                      {formatResponseStatusLabel(
                        c.latestBreakfast.responseStatus,
                      )}
                    </span>
                  </>
                ) : !c.goldAccountId ? (
                  <span className="text-[11px] text-muted">
                    No breakfasts yet
                  </span>
                ) : null}

                <ChevronRight className="h-4 w-4 text-muted" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
