"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Bookmark, ArrowRight } from "lucide-react";
import type { Post } from "@/lib/prospects/research";
import type { Plan } from "@/lib/weekly-plan";
import { dateLabel, Evidence } from "./research-history";
type Row = Plan["rows"][number];
const endpoint = "/api/prospect-research";
const secondary =
  "rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-surface-elevated disabled:opacity-50";
const groups = ["To review", "Saved", "Planned", "Dismissed"] as const;

export function usePosts(reload: string, owner: string, current: Row[]) {
  const [posts, setPosts] = useState<Post[]>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const controller = new AbortController();
    const tick = setInterval(() => setClock(Date.now()), 60000);
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const result = await r.json();
        if (!Array.isArray(result)) throw Error();
        if (!controller.signal.aborted) {
          setPosts(result);
          setFailed(false);
          setClock(Date.now());
          setError("");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPosts(undefined);
          setFailed(true);
        }
      });
    return () => {
      controller.abort();
      clearInterval(tick);
    };
  }, [reload]);
  const items = (posts ?? []).flatMap((post) => {
    const planned = current.find(
      (r) => r.source === "linkedin" && r.sourceId === post.id,
    );
    const live = post.live && Date.parse(post.until) > clock;
    if (!live && !planned && post.decision !== "saved") return [];
    if (
      owner !== "all" &&
      (planned
        ? planned.ownerId !== owner
        : !post.prospect.memberships.some(
            (m) => m.shared || m.ownerId === owner,
          ))
    )
      return [];
    const group = planned
      ? "Planned"
      : post.decision === "saved"
        ? "Saved"
        : post.decision === "dismissed"
          ? "Dismissed"
          : "To review";
    return [{ ...post, live, planned, group }];
  });
  async function decide(id: string, decision: Post["decision"]) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ findingId: id, decision }),
      });
      if (!response.ok || (await response.json()).decision !== decision)
        throw Error();
      setPosts((prev) =>
        prev?.map((p) => (p.id === id ? { ...p, decision } : p)),
      );
    } catch {
      setError(
        "Could not update this post. Refresh the weekly plan and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return {
    items,
    context: (posts ?? []).map((post) => ({
      ...post,
      live: post.live && Date.parse(post.until) > clock,
    })),
    ready: !!posts,
    failed,
    error,
    busy,
    decide,
    count: items.filter((x) => x.group === "To review").length,
  };
}

export function PostContext({ post }: { post: Post }) {
  return (
    <div className="min-w-0 space-y-3 break-words">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link
            className="font-semibold hover:text-accent"
            href={"/contacts/" + post.prospect.prospectId.slice(7)}
          >
            {post.prospect.name} →
          </Link>
          <div className="text-xs text-muted">
            {[post.prospect.role, post.prospect.company]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        <span className="text-xs text-muted">
          {post.live
            ? "Review by " + dateLabel(post.until)
            : "Review window closed"}
        </span>
      </div>
      <Evidence item={post} />
    </div>
  );
}
export function Engagement({
  state,
  onPlan,
  name,
}: {
  state: ReturnType<typeof usePosts>;
  onPlan: (post: Post, planned?: Row) => void;
  name: (id: string) => string;
}) {
  const [group, setGroup] = useState<(typeof groups)[number]>("To review");
  const [limit, setLimit] = useState(5);
  const items = state.items.filter((x) => x.group === group);
  return (
    <section
      aria-label="LinkedIn posts"
      className="space-y-3 rounded-xl border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">LinkedIn posts</h3>
        <span className="text-xs text-muted">
          Founder review only · Nothing posts automatically
        </span>
      </div>
      {!state.ready ? (
        <p role="status" className="text-sm text-muted">
          {state.failed
            ? "Posts unavailable. Refresh the plan to retry."
            : "Loading posts…"}
        </p>
      ) : !state.items.length ? (
        <p className="text-sm text-muted">
          No posts to review in this view. Eligible suggestions appear here
          after agent checks.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {groups.map((g) => (
              <button
                key={g}
                aria-pressed={group === g}
                onClick={() => {
                  setGroup(g);
                  setLimit(5);
                }}
                className={
                  "rounded-lg px-3 py-2 text-xs font-medium " +
                  (group === g
                    ? "bg-accent/15 text-accent"
                    : "bg-surface-elevated text-muted")
                }
              >
                {g} · {state.items.filter((x) => x.group === g).length}
              </button>
            ))}
          </div>
          {state.error && (
            <p role="alert" className="text-danger">
              {state.error}
            </p>
          )}
          {!items.length && (
            <p className="text-sm text-muted">No posts in this section.</p>
          )}
          {items.slice(0, limit).map((post) => (
            <article
              key={post.id}
              className="space-y-3 border-t border-border pt-4"
            >
              <PostContext post={post} />
              <div className="flex flex-wrap items-center gap-2">
                {(post.live || post.planned) && group !== "Dismissed" && (
                  <button
                    className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-foreground"
                    onClick={() => onPlan(post, post.planned)}
                  >
                    {post.planned
                      ? "View commitment · " + name(post.planned.ownerId)
                      : "Add to plan"}{" "}
                    <ArrowRight size={14} />
                  </button>
                )}
                {!post.planned && (
                  <>
                    {group === "To review" && (
                      <button
                        disabled={state.busy}
                        className={
                          secondary + " inline-flex items-center gap-1"
                        }
                        onClick={() => state.decide(post.id, "saved")}
                      >
                        <Bookmark size={13} />
                        Save for me
                      </button>
                    )}
                    {group !== "To review" && (
                      <button
                        disabled={state.busy}
                        className={secondary}
                        onClick={() => state.decide(post.id, "open")}
                      >
                        {post.live ? "Restore to review" : "Remove bookmark"}
                      </button>
                    )}
                    {group !== "Dismissed" && post.live && (
                      <button
                        disabled={state.busy}
                        className={secondary}
                        onClick={() => state.decide(post.id, "dismissed")}
                      >
                        Dismiss for me
                      </button>
                    )}
                  </>
                )}
              </div>
            </article>
          ))}
          {items.length > limit && (
            <button
              className={secondary}
              onClick={() => setLimit((n) => n + 5)}
            >
              More posts
            </button>
          )}
        </>
      )}
    </section>
  );
}
