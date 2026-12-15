"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Crown, Search, X } from "lucide-react";
import {
  formatResponseStatusLabel,
  formatRoleCategoryLabel,
} from "@/lib/contacts/format";
import type { ContactDirectoryItem } from "@/lib/contacts/queries";

export function ContactQuickSearch({
  dbReady,
  placeholder = "Quick search contacts (name, company, email, note)...",
}: {
  dbReady: boolean;
  placeholder?: string;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ContactDirectoryItem[]>([]);
  const [resolvedQuery, setResolvedQuery] = useState("");

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 || !dbReady) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/contacts?q=${encodeURIComponent(trimmed)}&limit=6`,
        );
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled) {
          setResults(data.contacts ?? []);
          setResolvedQuery(trimmed);
        }
      } catch {
        if (!cancelled) {
          setResolvedQuery(trimmed);
        }
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, dbReady]);

  const trimmedQuery = query.trim();
  const searching =
    dbReady && trimmedQuery.length >= 2 && resolvedQuery !== trimmedQuery;

  return (
    <div className="relative">
      <div className="relative">
        <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-2.5 pointer-events-none" />
        <input
          type="text"
          disabled={!dbReady}
          value={query}
          onChange={(e) => {
            const nextVal = e.target.value;
            setQuery(nextVal);
            if (nextVal.trim().length < 2) {
              setResults([]);
              setResolvedQuery("");
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && trimmedQuery) {
              e.preventDefault();
              router.push(`/contacts?q=${encodeURIComponent(trimmedQuery)}`);
            }
          }}
          placeholder={placeholder}
          className="w-full rounded-lg border border-border bg-surface-elevated pl-9 pr-9 py-2 text-xs text-foreground placeholder:text-muted focus:border-accent focus:outline-none disabled:opacity-40"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setResults([]);
              setResolvedQuery("");
            }}
            aria-label="Clear contact search"
            className="absolute right-2.5 top-2 text-muted hover:text-foreground p-0.5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {trimmedQuery.length >= 2 && (
        <div className="mt-1.5 rounded-xl border border-border bg-surface-elevated overflow-hidden text-xs">
          {searching ? (
            <p className="px-3.5 py-2.5 text-muted">Searching contacts...</p>
          ) : results.length === 0 ? (
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-muted">
              <span>No contacts matched &ldquo;{trimmedQuery}&rdquo;.</span>
              <Link
                href={`/contacts?q=${encodeURIComponent(trimmedQuery)}`}
                className="text-accent hover:underline shrink-0"
              >
                Open Contacts →
              </Link>
            </div>
          ) : (
            <>
              <div className="divide-y divide-border">
                {results.map((c) => (
                  <Link
                    key={c.id}
                    href={`/contacts/${c.id}`}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 px-3.5 py-2.5 hover:bg-surface transition-colors"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-foreground">
                        {c.fullName}
                      </span>
                      {(c.companyName || c.email) && (
                        <span className="text-muted ml-2">
                          {[c.companyName, c.email].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0 text-[11px] text-muted">
                      {c.goldAccountId && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
                          <Crown className="h-2.5 w-2.5" />
                          Gold List
                          {c.goldRoleCategory
                            ? ` · ${formatRoleCategoryLabel(c.goldRoleCategory)}`
                            : ""}
                        </span>
                      )}
                      {c.latestBreakfast && (
                        <span>
                          {c.breakfastCount}{" "}
                          {c.breakfastCount === 1 ? "breakfast" : "breakfasts"} ·{" "}
                          {formatResponseStatusLabel(
                            c.latestBreakfast.responseStatus,
                          )}
                        </span>
                      )}
                      <span className="text-accent">History →</span>
                    </div>
                  </Link>
                ))}
              </div>
              <div className="border-t border-border bg-surface px-3.5 py-2 text-right">
                <Link
                  href={`/contacts?q=${encodeURIComponent(trimmedQuery)}`}
                  className="text-[11px] font-medium text-accent hover:underline"
                >
                  See all matches in Contacts →
                </Link>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
