"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
import type { SerializedBriefResponse } from "@/lib/public-briefs";

const KIND_LABELS: Record<SerializedBriefResponse["kind"], string> = {
  card_reaction: "Card reaction",
  open_answer: "Open answer",
  message: "Message",
  breakfast_interest: "Breakfast interest",
};

const REACTION_LABELS: Record<
  NonNullable<SerializedBriefResponse["reaction"]>,
  string
> = {
  spot_on: "Spot on",
  not_quite: "Not quite",
  different_priority: "Different priority",
};

export function BriefResponseItem({
  item,
  onUpdated,
}: {
  item: SerializedBriefResponse;
  onUpdated: (message: string) => void;
}) {
  const [busy, setBusy] = useState<"reviewed" | "dismissed" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submitStatus(reviewStatus: "reviewed" | "dismissed") {
    setBusy(reviewStatus);
    setError(null);
    try {
      const res = await fetch(`/api/briefs/responses/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewStatus }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(json?.error ?? "Could not update response.");
        return;
      }
      onUpdated(
        reviewStatus === "reviewed"
          ? `Marked brief response from ${item.recipientName} as reviewed.`
          : `Dismissed brief response from ${item.recipientName}.`,
      );
    } catch {
      setError("Network error while updating response.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-foreground">
              {item.recipientName}
            </span>
            <span className="text-xs text-muted">{item.companyName}</span>
            <span className="rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
              {KIND_LABELS[item.kind]}
            </span>
            {item.reaction && (
              <span className="rounded-full border border-border bg-surface-elevated px-2 py-0.5 text-[11px] font-medium text-foreground">
                {REACTION_LABELS[item.reaction]}
              </span>
            )}
          </div>
          {item.cardTitle && (
            <p className="text-xs text-muted">On: {item.cardTitle}</p>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-muted">
          <span>
            {new Intl.DateTimeFormat("en-GB", {
              dateStyle: "medium",
              timeStyle: "short",
            }).format(new Date(item.createdAt))}
          </span>
          {item.previewSlug && (
            <Link
              href={`/preview/${item.previewSlug}`}
              className="font-medium text-accent hover:underline"
            >
              View brief →
            </Link>
          )}
        </div>
      </div>

      {item.comment && (
        <blockquote className="rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm leading-relaxed text-foreground">
          “{item.comment}”
        </blockquote>
      )}

      {(item.responderName || item.responderEmail) && (
        <p className="text-xs text-muted">
          From:{" "}
          <span className="text-foreground">
            {[item.responderName, item.responderEmail]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </p>
      )}

      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => submitStatus("reviewed")}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-45"
        >
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          {busy === "reviewed" ? "Saving…" : "Mark reviewed"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => submitStatus("dismissed")}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-xs font-medium text-muted hover:text-foreground disabled:opacity-45"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          {busy === "dismissed" ? "Dismissing…" : "Dismiss"}
        </button>
      </div>
    </div>
  );
}
