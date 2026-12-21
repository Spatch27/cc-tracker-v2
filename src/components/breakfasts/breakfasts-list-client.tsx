"use client";
import { MoreTools } from "@/components/founder-controls";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  CheckCircle2,
  MapPin,
  Plus,
  Search,
  Upload,
  Users,
  X,
} from "lucide-react";
import type { FounderOption } from "@/lib/founders";
import { formatResponseStatusLabel } from "@/lib/contacts/format";
import type { ContactDirectoryItem } from "@/lib/contacts/queries";
import {
  partitionBreakfastEvents,
  removeLocaleFromCarryForward,
  type BreakfastCapacityMetrics,
} from "@/lib/breakfasts/rules";

export interface BreakfastSummaryItem {
  id: string;
  locale: string;
  title: string;
  eventDate: string;
  venueName: string | null;
  totalCapacity: number;
  status: string;
  bookingStatus: string | null;
  depositPaid: boolean;
  balancePaid: boolean;
  inviteeCount: number;
  invitedCount: number;
  notInvitedCount: number;
  capacity: BreakfastCapacityMetrics;
}

export interface SerializedQueuedItem {
  id: string;
  locale: string;
  folkPersonLinkId: string;
  fullName: string;
  companyName: string | null;
  email: string | null;
  sourceEventId: string;
  sourceEventTitle: string;
  sourceCarryForwardLocales?: string[];
  createdAt: string;
}

const PRESET_LOCALES = ["London", "Bristol", "Exeter"];

export function BreakfastsListClient({
  initialEvents,
  founders,
  queueCountsByLocale,
  initialQueuedItems = [],
  dbReady,
}: {
  initialEvents: BreakfastSummaryItem[];
  founders: FounderOption[];
  queueCountsByLocale: Record<string, number>;
  initialQueuedItems?: SerializedQueuedItem[];
  dbReady: boolean;
}) {
  const router = useRouter();
  const [events, setEvents] = useState<BreakfastSummaryItem[]>(initialEvents);
  const [queuedItems, setQueuedItems] = useState<SerializedQueuedItem[]>(
    initialQueuedItems,
  );
  const [removingQueueId, setRemovingQueueId] = useState<string | null>(null);
  const [localeFilter, setLocaleFilter] = useState<string>("all");
  const [showCreate, setShowCreate] = useState(false);

  const [locale, setLocale] = useState("London");
  const [customLocale, setCustomLocale] = useState("");
  const [title, setTitle] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [venueName, setVenueName] = useState("");
  const [totalCapacity, setTotalCapacity] = useState(14);
  const [hostIds, setHostIds] = useState<string[]>(() =>
    founders.map((f) => f.id),
  );
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingLastCityRemoval, setPendingLastCityRemoval] =
    useState<SerializedQueuedItem | null>(null);
  const [inviteeQuery, setInviteeQuery] = useState("");
  const [inviteeResults, setInviteeResults] = useState<ContactDirectoryItem[]>(
    [],
  );
  const [resolvedInviteeQuery, setResolvedInviteeQuery] = useState("");

  useEffect(() => {
    const trimmed = inviteeQuery.trim();
    if (trimmed.length < 2 || !dbReady) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/contacts?q=${encodeURIComponent(trimmed)}&limit=8`,
        );
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled) {
          setInviteeResults(data.contacts ?? []);
          setResolvedInviteeQuery(trimmed);
        }
      } catch {
        if (!cancelled) {
          setResolvedInviteeQuery(trimmed);
        }
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [inviteeQuery, dbReady]);

  const trimmedInviteeQuery = inviteeQuery.trim();
  const searchingInvitees =
    dbReady &&
    trimmedInviteeQuery.length >= 2 &&
    resolvedInviteeQuery !== trimmedInviteeQuery;

  const allLocales = Array.from(
    new Set([...PRESET_LOCALES, ...events.map((e) => e.locale)]),
  );

  const filteredEvents =
    localeFilter === "all"
      ? events
      : events.filter(
          (e) => e.locale.toLowerCase() === localeFilter.toLowerCase(),
        );

  const activeQueueCounts: Record<string, number> =
    queuedItems.length > 0
      ? queuedItems.reduce<Record<string, number>>((acc, item) => {
          acc[item.locale] = (acc[item.locale] ?? 0) + 1;
          return acc;
        }, {})
      : initialQueuedItems.length === 0
        ? queueCountsByLocale
        : {};
  const totalQueued = Object.values(activeQueueCounts).reduce(
    (sum, n) => sum + n,
    0,
  );
  const { upcoming: upcomingEvents, past: pastEvents } =
    partitionBreakfastEvents(filteredEvents);

  function renderEventCard(ev: BreakfastSummaryItem) {
    return (
      <Link
        key={ev.id}
        href={`/breakfasts/${ev.id}`}
        className="rounded-xl border border-border bg-surface p-5 hover:border-accent/60 transition-colors space-y-4 block"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">
                <MapPin className="h-3 w-3" />
                {ev.locale}
              </span>
              <span className="rounded-md border border-border bg-surface-elevated px-2 py-0.5 text-[11px] font-mono text-muted">
                {ev.status.charAt(0).toUpperCase() + ev.status.slice(1)}
              </span>
            </div>
            <h2 className="text-base font-semibold mt-2 text-foreground">
              {ev.title}
            </h2>
            <p className="text-xs text-muted mt-0.5">
              {new Date(ev.eventDate).toLocaleDateString("en-GB", {
                weekday: "short",
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
              {ev.venueName ? ` · ${ev.venueName}` : " · Venue TBC"}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-border bg-surface-elevated p-3 text-xs">
          <div>
            <span className="text-muted block">Invitees</span>
            <span className="inline-flex items-center gap-1 font-semibold text-foreground text-sm tabular-nums">
              <Users className="h-3.5 w-3.5 text-muted" />
              {ev.inviteeCount}
            </span>
          </div>
          <div>
            <span className="text-muted block">Invited</span>
            <span className="font-semibold text-foreground text-sm tabular-nums">
              {ev.invitedCount ?? 0}
            </span>
          </div>
          <div>
            <span className="text-muted block">Not invited</span>
            <span className="font-semibold text-foreground text-sm tabular-nums">
              {ev.notInvitedCount ?? 0}
            </span>
          </div>
          <div>
            <span className="text-muted block">Seats filled</span>
            <span className="font-semibold text-foreground text-sm tabular-nums">
              {ev.capacity.confirmedGuestCount} / {ev.capacity.guestCapacity}
            </span>
          </div>
        </div>

        {(ev.capacity.waitlistedCount > 0 ||
          (ev.bookingStatus && ev.bookingStatus !== "unconfirmed") ||
          ev.depositPaid) && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            {ev.capacity.waitlistedCount > 0 && (
              <span className="rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-warning">
                {ev.capacity.waitlistedCount} waitlisted
              </span>
            )}
            {ev.bookingStatus && ev.bookingStatus !== "unconfirmed" && (
              <span className="rounded-full border border-border bg-surface-elevated px-2 py-0.5">
                Booking: {ev.bookingStatus.replaceAll("_", " ")}
              </span>
            )}
            {ev.depositPaid && (
              <span className="rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-success">
                Deposit paid
              </span>
            )}
          </div>
        )}
      </Link>
    );
  }

  function toggleHost(id: string) {
    setHostIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreating(true);

    const chosenLocale =
      locale === "__custom__" ? customLocale.trim() : locale;

    try {
      const res = await fetch("/api/breakfasts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locale: chosenLocale,
          title,
          eventDate: new Date(eventDate).toISOString(),
          venueName: venueName || null,
          totalCapacity: Number(totalCapacity),
          attendingHostUserIds: hostIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create breakfast");
        return;
      }

      if (data.carriedForwardCount > 0) {
        setNotice(
          `Created "${data.event.title}" and automatically carried forward ${data.carriedForwardCount} same-locale contact(s) into the provisional invite list.`,
        );
      }

      const listRes = await fetch("/api/breakfasts");
      if (listRes.ok) {
        const listData = await listRes.json();
        setEvents(
          listData.events.map((ev: BreakfastSummaryItem & { eventDate: string }) => ({
            ...ev,
            eventDate: new Date(ev.eventDate).toISOString(),
          })),
        );
        if (Array.isArray(listData.queuedItems)) {
          setQueuedItems(
            listData.queuedItems.map(
              (q: SerializedQueuedItem & { createdAt: string }) => ({
                ...q,
                createdAt: new Date(q.createdAt).toISOString(),
              }),
            ),
          );
        }
      }

      setShowCreate(false);
      setTitle("");
      setVenueName("");
      router.refresh();
    } catch {
      setError("Network error creating breakfast event");
    } finally {
      setCreating(false);
    }
  }

  async function executeRemoveQueuedItem(
    item: SerializedQueuedItem,
    keepStatus: boolean,
  ) {
    const { nextLocales, isEmpty } = removeLocaleFromCarryForward(
      item.sourceCarryForwardLocales,
      item.locale,
    );
    setPendingLastCityRemoval(null);
    setError(null);
    setNotice(null);
    setRemovingQueueId(item.id);
    try {
      const res = await fetch(
        `/api/breakfasts/carry-forward-queue/${item.id}?keepStatus=${keepStatus ? "true" : "false"}`,
        { method: "DELETE" },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to remove queued contact");
        return;
      }
      setQueuedItems((prev) =>
        prev
          .filter((q) => q.id !== item.id)
          .map((q) =>
            q.sourceEventId === item.sourceEventId &&
            q.folkPersonLinkId === item.folkPersonLinkId
              ? { ...q, sourceCarryForwardLocales: nextLocales }
              : q,
          ),
      );
      setNotice(
        isEmpty && !keepStatus
          ? `Removed ${item.fullName} from the ${item.locale} queue and reverted "${item.sourceEventTitle}" status to Invited (no reply).`
          : `Removed ${item.fullName} from the ${item.locale} carry-forward queue and updated "${item.sourceEventTitle}".`,
      );
      router.refresh();
    } catch {
      setError("Network error removing queued contact");
    } finally {
      setRemovingQueueId(null);
    }
  }

  function removeQueuedItem(item: SerializedQueuedItem) {
    const { isEmpty } = removeLocaleFromCarryForward(
      item.sourceCarryForwardLocales,
      item.locale,
    );
    if (isEmpty) {
      setPendingLastCityRemoval(item);
      return;
    }
    void executeRemoveQueuedItem(item, true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-accent" />
            <h1 className="text-2xl font-semibold tracking-tight">
              CMO Breakfasts
            </h1>
          </div>
          <p className="text-sm text-muted mt-1">
            Open a breakfast to review replies, manage guests and check the venue booking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <MoreTools>
            <Link
              href="/breakfasts/import"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2 text-xs font-medium text-foreground hover:border-accent"
            >
              <Upload className="h-3.5 w-3.5 text-accent" />
              Import from Excel
            </Link>
          </MoreTools>
          <button
            type="button"
            disabled={!dbReady}
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
            New Breakfast
          </button>
        </div>
      </div>

      {!dbReady && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-xs text-warning">
          Database tables need an update for Phase 2. Go to{" "}
          <Link href="/" className="underline font-semibold">
            Overview
          </Link>{" "}
          and click <strong>Update Database Tables</strong>.
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-success/40 bg-success/10 p-3.5 text-xs text-success flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {totalQueued > 0 && (
        <details className="rounded-xl border border-accent/40 bg-accent/10 p-4 text-xs text-foreground">
          <summary className="cursor-pointer list-none flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-accent">
                Carry-forward queue ({totalQueued} contact
                {totalQueued === 1 ? "" : "s"} waiting)
              </p>
              <p className="text-muted mt-0.5">
                {Object.entries(activeQueueCounts)
                  .map(([loc, count]) => `${loc}: ${count}`)
                  .join(" · ")}{" "}
                — automatically added as provisional invitees when you create the
                next breakfast in that city.
              </p>
            </div>
            <span className="text-[11px] font-medium text-accent hover:underline">
              Inspect / manage
            </span>
          </summary>

          {queuedItems.length > 0 && (
            <div className="mt-3 pt-3 border-t border-accent/25 space-y-2">
              {queuedItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                        {item.locale}
                      </span>
                      <Link
                        href={`/contacts/${item.folkPersonLinkId}`}
                        className="font-medium text-foreground hover:text-accent hover:underline"
                      >
                        {item.fullName}
                      </Link>
                      {item.companyName && (
                        <span className="text-muted">· {item.companyName}</span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted mt-0.5 truncate">
                      From {item.sourceEventTitle}
                      {item.email ? ` · ${item.email}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={removingQueueId === item.id}
                    onClick={() => removeQueuedItem(item)}
                    className="shrink-0 rounded-md border border-danger/30 bg-danger/10 px-2.5 py-1 text-[11px] text-danger hover:bg-danger/20 disabled:opacity-40"
                  >
                    {removingQueueId === item.id ? "Removing..." : "Remove"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </details>
      )}

      {/* Quick invitee history search */}
      <div className="relative">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={inviteeQuery}
            onChange={(e) => {
              const nextVal = e.target.value;
              setInviteeQuery(nextVal);
              if (nextVal.trim().length < 2) {
                setInviteeResults([]);
                setResolvedInviteeQuery("");
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && inviteeQuery.trim()) {
                e.preventDefault();
                router.push(
                  `/contacts?q=${encodeURIComponent(inviteeQuery.trim())}`,
                );
              }
            }}
            placeholder="Search invitee history across all breakfasts (name, company, email, note)..."
            className="w-full rounded-lg border border-border bg-surface-elevated pl-9 pr-9 py-2 text-xs text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
          />
          {inviteeQuery && (
            <button
              type="button"
              onClick={() => {
                setInviteeQuery("");
                setInviteeResults([]);
              }}
              aria-label="Clear invitee search"
              className="absolute right-2.5 top-2 text-muted hover:text-foreground p-0.5"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {inviteeQuery.trim().length >= 2 && (
          <div className="mt-1.5 rounded-xl border border-border bg-surface shadow-lg overflow-hidden text-xs">
            {searchingInvitees ? (
              <p className="px-3.5 py-2.5 text-muted">Searching contacts...</p>
            ) : inviteeResults.length === 0 ? (
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-muted">
                <span>No contacts matched &ldquo;{inviteeQuery.trim()}&rdquo;.</span>
                <Link
                  href={`/contacts?q=${encodeURIComponent(inviteeQuery.trim())}`}
                  className="text-accent hover:underline"
                >
                  Open Contacts →
                </Link>
              </div>
            ) : (
              <>
                <div className="divide-y divide-border">
                  {inviteeResults.map((c) => (
                    <Link
                      key={c.id}
                      href={`/contacts/${c.id}`}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 px-3.5 py-2.5 hover:bg-surface-elevated transition-colors"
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
                      <div className="flex items-center gap-2 shrink-0 text-[11px] text-muted">
                        {c.latestBreakfast ? (
                          <span>
                            {c.breakfastCount}{" "}
                            {c.breakfastCount === 1 ? "breakfast" : "breakfasts"}{" "}
                            · Latest: {c.latestBreakfast.title} (
                            {formatResponseStatusLabel(
                              c.latestBreakfast.responseStatus,
                            )}
                            )
                          </span>
                        ) : (
                          <span>No breakfasts yet</span>
                        )}
                        <span className="text-accent">History →</span>
                      </div>
                    </Link>
                  ))}
                </div>
                <div className="border-t border-border bg-surface-elevated/60 px-3.5 py-2 text-right">
                  <Link
                    href={`/contacts?q=${encodeURIComponent(inviteeQuery.trim())}`}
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

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setLocaleFilter("all")}
          className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
            localeFilter === "all"
              ? "border-accent bg-accent/15 text-accent"
              : "border-border bg-surface text-muted hover:text-foreground"
          }`}
        >
          All Locales ({events.length})
        </button>
        {allLocales.map((loc) => (
          <button
            key={loc}
            type="button"
            onClick={() => setLocaleFilter(loc)}
            className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
              localeFilter.toLowerCase() === loc.toLowerCase()
                ? "border-accent bg-accent/15 text-accent"
                : "border-border bg-surface text-muted hover:text-foreground"
            }`}
          >
            {loc}
          </button>
        ))}
      </div>

      {filteredEvents.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center space-y-2">
          <p className="text-sm font-medium text-foreground">
            No breakfast events in this view yet
          </p>
          <p className="text-xs text-muted">
            Create your first London, Bristol, or Exeter CMO Breakfast to start
            building the invite list from Folk CRM.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {upcomingEvents.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
                Upcoming ({upcomingEvents.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {upcomingEvents.map(renderEventCard)}
              </div>
            </section>
          )}

          {pastEvents.length > 0 && (
            <details
              open={upcomingEvents.length === 0}
              className="space-y-3 rounded-xl border border-border/70 bg-surface/40 p-4"
            >
              <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-muted hover:text-foreground select-none">
                Past &amp; Completed ({pastEvents.length})
              </summary>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3">
                {pastEvents.map(renderEventCard)}
              </div>
            </details>
          )}
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Create CMO Breakfast</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                {error}
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-muted block">Locale</label>
                  <select
                    value={locale}
                    onChange={(e) => setLocale(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                  >
                    {PRESET_LOCALES.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                    <option value="__custom__">Other locale...</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted block">
                    Total Room Capacity (incl. hosts)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    required
                    value={totalCapacity}
                    onChange={(e) => setTotalCapacity(Number(e.target.value))}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              {locale === "__custom__" && (
                <div className="space-y-1">
                  <label className="text-xs text-muted block">
                    Custom Locale Name
                  </label>
                  <input
                    type="text"
                    required
                    value={customLocale}
                    onChange={(e) => setCustomLocale(e.target.value)}
                    placeholder="e.g. Manchester"
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs text-muted block">Event Title</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. London CMO Breakfast — Q1"
                  className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-muted block">
                    Date &amp; Start Time
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted block">
                    Venue (optional)
                  </label>
                  <input
                    type="text"
                    value={venueName}
                    onChange={(e) => setVenueName(e.target.value)}
                    placeholder="e.g. The Ned"
                    className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs text-muted block">
                  Attending Hosts (subtracted from total room capacity →{" "}
                  <strong className="text-foreground">
                    {Math.max(0, totalCapacity - hostIds.length)} guest seats
                  </strong>
                  )
                </span>
                {/* Quick invitee history search */}
      <div className="relative">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={inviteeQuery}
            onChange={(e) => {
              const nextVal = e.target.value;
              setInviteeQuery(nextVal);
              if (nextVal.trim().length < 2) {
                setInviteeResults([]);
                setResolvedInviteeQuery("");
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && inviteeQuery.trim()) {
                e.preventDefault();
                router.push(
                  `/contacts?q=${encodeURIComponent(inviteeQuery.trim())}`,
                );
              }
            }}
            placeholder="Search invitee history across all breakfasts (name, company, email, note)..."
            className="w-full rounded-lg border border-border bg-surface-elevated pl-9 pr-9 py-2 text-xs text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
          />
          {inviteeQuery && (
            <button
              type="button"
              onClick={() => {
                setInviteeQuery("");
                setInviteeResults([]);
              }}
              aria-label="Clear invitee search"
              className="absolute right-2.5 top-2 text-muted hover:text-foreground p-0.5"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {inviteeQuery.trim().length >= 2 && (
          <div className="mt-1.5 rounded-xl border border-border bg-surface shadow-lg overflow-hidden text-xs">
            {searchingInvitees ? (
              <p className="px-3.5 py-2.5 text-muted">Searching contacts...</p>
            ) : inviteeResults.length === 0 ? (
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-muted">
                <span>No contacts matched &ldquo;{inviteeQuery.trim()}&rdquo;.</span>
                <Link
                  href={`/contacts?q=${encodeURIComponent(inviteeQuery.trim())}`}
                  className="text-accent hover:underline"
                >
                  Open Contacts →
                </Link>
              </div>
            ) : (
              <>
                <div className="divide-y divide-border">
                  {inviteeResults.map((c) => (
                    <Link
                      key={c.id}
                      href={`/contacts/${c.id}`}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 px-3.5 py-2.5 hover:bg-surface-elevated transition-colors"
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
                      <div className="flex items-center gap-2 shrink-0 text-[11px] text-muted">
                        {c.latestBreakfast ? (
                          <span>
                            {c.breakfastCount}{" "}
                            {c.breakfastCount === 1 ? "breakfast" : "breakfasts"}{" "}
                            · Latest: {c.latestBreakfast.title} (
                            {formatResponseStatusLabel(
                              c.latestBreakfast.responseStatus,
                            )}
                            )
                          </span>
                        ) : (
                          <span>No breakfasts yet</span>
                        )}
                        <span className="text-accent">History →</span>
                      </div>
                    </Link>
                  ))}
                </div>
                <div className="border-t border-border bg-surface-elevated/60 px-3.5 py-2 text-right">
                  <Link
                    href={`/contacts?q=${encodeURIComponent(inviteeQuery.trim())}`}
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

      <div className="flex flex-wrap gap-2">
                  {founders.map((f) => {
                    const checked = hostIds.includes(f.id);
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => toggleHost(f.id)}
                        className={`rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                          checked
                            ? "border-accent bg-accent/15 text-accent font-medium"
                            : "border-border bg-surface-elevated text-muted"
                        }`}
                      >
                        {f.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-border px-4 py-2 text-xs text-muted hover:text-foreground"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground disabled:opacity-40"
                >
                  {creating ? "Creating..." : "Create Breakfast"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {pendingLastCityRemoval && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setPendingLastCityRemoval(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">
                  Last carry-forward city removed
                </h2>
                <p className="text-xs text-muted mt-1">
                  Removing <strong>{pendingLastCityRemoval.locale}</strong> leaves no
                  carry-forward cities for{" "}
                  <strong>{pendingLastCityRemoval.fullName}</strong> on &ldquo;
                  {pendingLastCityRemoval.sourceEventTitle}&rdquo;. Choose how to
                  update that invitation, or close to make no change:
                </p>
              </div>
              <button
                type="button"
                aria-label="Close without changing"
                onClick={() => setPendingLastCityRemoval(null)}
                className="text-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  void executeRemoveQueuedItem(pendingLastCityRemoval, true)
                }
                className="w-full rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground hover:opacity-90"
              >
                Keep Interested – next time
              </button>
              <button
                type="button"
                onClick={() =>
                  void executeRemoveQueuedItem(pendingLastCityRemoval, false)
                }
                className="w-full rounded-lg border border-warning/40 bg-warning/10 px-4 py-2 text-xs font-medium text-warning hover:bg-warning/20"
              >
                Revert to Invited (no reply)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
