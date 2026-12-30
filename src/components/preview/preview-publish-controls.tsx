"use client";

import { useState } from "react";
import { Check, Copy, Pause, Send } from "lucide-react";
import type { BriefPublishState } from "@/lib/public-briefs";

export function PreviewPublishControls({
  previewSlug,
  initialState,
  publicSiteUrl,
  migrationsReady,
}: {
  previewSlug: string;
  initialState: BriefPublishState | null;
  publicSiteUrl: string;
  migrationsReady: boolean;
}) {
  const [state, setState] = useState<BriefPublishState | null>(initialState);
  const [busy, setBusy] = useState<"publish" | "pause" | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!migrationsReady) {
    return (
      <p className="text-xs text-[#5a5654]">
        Run migrations in Admin to enable live publishing.
      </p>
    );
  }

  const isPublished = state?.status === "published";
  const isPaused = state?.status === "paused";
  const liveUrl =
    isPublished && state?.opaqueSlug
      ? `${publicSiteUrl}/for/${state.opaqueSlug}`
      : null;

  async function runAction(action: "publish" | "pause") {
    setBusy(action);
    setError(null);
    try {
      const res = await fetch("/api/briefs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, previewSlug }),
      });
      const json = (await res.json()) as {
        state?: BriefPublishState;
        error?: string;
      };
      if (!res.ok || !json.state) {
        setError(json.error ?? "Could not update status.");
        return;
      }
      setState(json.state);
    } catch {
      setError("Network error while updating status.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCopy() {
    if (!liveUrl) return;
    try {
      await navigator.clipboard.writeText(liveUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Could not copy link. Select and copy manually.");
    }
  }

  return (
    <div className="space-y-2.5 border-t border-[#181716]/10 pt-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={`inline-flex items-center rounded-[4px] border px-2 py-0.5 font-semibold ${
            isPublished
              ? "border-[#181716] bg-[#ffeb3e] text-[#181716]"
              : isPaused
                ? "border-[#181716]/40 bg-[#f6f4f4] text-[#181716]"
                : "border-[#cbc4c4] bg-white text-[#5a5654]"
          }`}
        >
          {isPublished
            ? `Live · rev ${state.publishedRevision}`
            : isPaused
              ? "Paused (404)"
              : "Draft"}
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => runAction("publish")}
            className="inline-flex cursor-pointer items-center gap-1 rounded-[4px] border border-[#181716] bg-white px-2.5 py-1 font-semibold text-[#181716] transition-colors hover:bg-[#ffeb3e] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-3 w-3" aria-hidden="true" />
            {busy === "publish"
              ? "Saving…"
              : isPublished
                ? "Republish"
                : "Publish live"}
          </button>

          {isPublished && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => runAction("pause")}
              className="inline-flex cursor-pointer items-center gap-1 rounded-[4px] border border-[#181716]/35 bg-[#faf9f8] px-2.5 py-1 font-medium text-[#181716] transition-colors hover:border-[#181716] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Pause className="h-3 w-3" aria-hidden="true" />
              {busy === "pause" ? "Pausing…" : "Pause (404)"}
            </button>
          )}
        </div>
      </div>

      {liveUrl && (
        <div className="flex items-center gap-2 border border-[#cbc4c4] bg-[#faf9f8] px-2.5 py-1.5">
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#181716]">
            {liveUrl}
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[3px] border border-[#181716]/30 bg-white px-2 py-0.5 text-[11px] font-semibold text-[#181716] hover:border-[#181716]"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                Copy
              </>
            )}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[11px] font-medium text-[#b91c1c]">
          {error}
        </p>
      )}
    </div>
  );
}
