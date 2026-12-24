import { useState } from "react";
import type { WeeklyBriefingPayload } from "@/lib/weekly-briefing";

export function WeeklyReply({
  reply,
  focus,
  onReviewed,
}: {
  focus?: boolean;
  reply: NonNullable<WeeklyBriefingPayload["breakfastReplies"]>[number];
  onReviewed: (message: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const path = "/breakfasts/" + reply.eventId;
  return (
    <article className="rounded-xl border border-warning/40 bg-surface p-4 text-sm space-y-2 [overflow-wrap:anywhere]">
      <h3 className="font-semibold">
        {reply.name} · {reply.eventTitle}
      </h3>
      <p className="text-warning text-xs">
        Shared breakfast · Chase paused ·{" "}
        {new Date(reply.received).toLocaleString("en-GB", {
          timeZone: "Europe/London",
        })}{" "}
        UK
      </p>
      <p className="text-xs text-muted">Match · {reply.basis}</p>
      <p className="text-xs text-muted">
        Suggested outcome · {reply.suggestion?.replaceAll("_", " ") || "Check manually"}
      </p>
      <details
        open={focus}
        ref={(node) => {
          if (node && focus) node.scrollIntoView({ block: "nearest" });
        }}
      >
        <summary className="cursor-pointer text-accent">Review reply</summary>
        <p className="my-2">
          {reply.excerpt ||
            "No visible text. Check the original conversation first."}
        </p>
        <a className="underline text-xs" href={path + "#replies"}>
          Open breakfast
        </a>
        {reply.version && (
          <form
            className="mt-3 space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const decision = String(
                new FormData(e.currentTarget).get("decision"),
              );
              if (decision === "unclear") {
                setError("Chase remains paused. No change saved.");
                return;
              }
              setBusy(true);
              setError("");
              try {
                const response = await fetch(
                  "/api" + path + "/invitees/" + reply.invitationId + "/reply",
                  {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ decision, version: reply.version }),
                  },
                );
                const result = await response.json();
                if (!response.ok) {
                  setError(
                    result.error || "Refresh to review this reply again.",
                  );
                  return;
                }
                await onReviewed(
                  reply.name +
                    " · " +
                    (result.waitlisted
                      ? "Breakfast full. Added to waitlist."
                      : result.dismissed
                        ? "Unrelated reply. Normal chase rules apply."
                        : "Invitation updated · " +
                          result.response.replaceAll("_", " ")),
                );
              } catch {
                setError("Refresh to check the invitation before retrying.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <select
              aria-label="Reply decision"
              name="decision"
              required
              defaultValue=""
              className="block max-w-full rounded-lg border border-border bg-background p-2"
            >
              <option value="" disabled>
                Choose response
              </option>
              <option value="accepted">Accepted</option>
              <option value="declined">Declined</option>
              <option value="maybe">Maybe</option>
              <option value="interested_next_time">Interested next time</option>
              <option value="unclear">Unclear · keep paused</option>
              <option value="dismiss">
                Unrelated · resume normal chase rules
              </option>
            </select>
            <p className="text-xs text-muted">
              Updates the invitation only. If full, an acceptance goes to the
              waitlist. No message is sent.
            </p>
            <button
              disabled={busy}
              className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-foreground"
            >
              Confirm decision
            </button>
            {error && (
              <p role="status" className="text-warning">
                {error}
              </p>
            )}
          </form>
        )}
      </details>
    </article>
  );
}
