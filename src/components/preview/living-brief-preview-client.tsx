"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Moon,
  Send,
  Sun,
} from "lucide-react";
import {
  WARM_BRIEFS,
  type CardReaction,
  type SendTimingTone,
  type WarmBriefData,
  type WarmBriefStarterChip,
} from "@/lib/preview/warm-briefs";

interface CardFeedback {
  reaction?: CardReaction;
  note: string;
  via: "click" | "chat";
}

interface ChatMessage {
  role: "agent" | "user";
  text: string;
  updatedBadge?: string;
}

const CARD_REACTION_LABELS: Record<CardReaction, string> = {
  spot_on: "Spot on",
  not_quite: "Not quite",
  different_priority: "Different priority",
};

function timingPillClasses(tone: SendTimingTone, dark: boolean): string {
  if (tone === "ready") {
    return dark
      ? "border-[#22c55e]/50 bg-[#22c55e]/10 text-[#86efac]"
      : "border-[#15803d]/40 bg-[#f0fdf4] text-[#166534]";
  }
  if (tone === "pre_call") {
    return dark
      ? "border-[#f59e0b]/50 bg-[#f59e0b]/10 text-[#fcd34d]"
      : "border-[#b45309]/35 bg-[#fffbeb] text-[#92400e]";
  }
  return dark
    ? "border-[#334155] bg-[#1e293b]/70 text-[#cbd5e1]"
    : "border-[#d6d3c8] bg-[#f3f1ea] text-[#4b5563]";
}

export function LivingBriefPreviewClient({
  brief,
  viewerName,
}: {
  brief: WarmBriefData;
  viewerName: string | null;
}) {
  const [dark, setDark] = useState(false);
  const [showFounderNotes, setShowFounderNotes] = useState(false);

  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [draftReaction, setDraftReaction] = useState<CardReaction>("spot_on");
  const [draftNote, setDraftNote] = useState("");
  const [openAnswerDrafts, setOpenAnswerDrafts] = useState<
    Record<string, string>
  >({});
  const [editingOpenCardId, setEditingOpenCardId] = useState<string | null>(
    null,
  );
  const [feedbackByCard, setFeedbackByCard] = useState<
    Record<string, CardFeedback>
  >({});

  const [focusLabel, setFocusLabel] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "agent",
      text: brief.chatOpeningMessage,
    },
  ]);
  const [chatInput, setChatInput] = useState("");
  const [showSixWeeks, setShowSixWeeks] = useState(false);

  const sharpenedCount = Object.keys(feedbackByCard).length;
  const profileCount = focusLabel ? 1 : 0;

  const shellClass = dark
    ? "bg-[#090b0f] text-[#f4f6fb]"
    : "bg-[#fafaf7] text-[#14171f]";
  const barClass = dark
    ? "border-[#232a38] bg-[#11151d] text-[#8b95a7]"
    : "border-[#e5e2d9] bg-[#f3f1ea] text-[#5c626f]";
  const cardClass = dark
    ? "border-[#232a38] bg-[#11151d]"
    : "border-[#e5e2d9] bg-white";
  const subtleCardClass = dark
    ? "border-[#1d2432] bg-[#0e1219]"
    : "border-[#ebe8df] bg-[#f7f5ef]";
  const dividerClass = dark ? "border-[#232a38]" : "border-[#e5e2d9]";
  const softDividerClass = dark ? "border-[#1d2432]" : "border-[#ebe8df]";
  const mutedClass = dark ? "text-[#8b95a7]" : "text-[#5c626f]";
  const linkClass = dark
    ? "text-[#f59e0b] hover:text-[#fbbf24]"
    : "text-[#b45309] hover:text-[#92400e]";
  const activePillClass = dark
    ? "bg-[#f4f6fb] text-[#090b0f]"
    : "bg-[#14171f] text-[#fafaf7]";
  const inputClass = dark
    ? "border-[#232a38] bg-[#0e1219] text-[#f4f6fb] placeholder:text-[#647084] focus:border-[#f59e0b]"
    : "border-[#dcd8cd] bg-[#fafaf7] text-[#14171f] placeholder:text-[#8b8f99] focus:border-[#14171f]";
  const successBorderClass = dark ? "border-[#22c55e]/60" : "border-[#15803d]/45";
  const successBgClass = dark ? "bg-[#22c55e]/10" : "bg-[#f0fdf4]";
  const successTextClass = dark ? "text-[#22c55e]" : "text-[#15803d]";

  function openCardEditor(cardId: string, preset: CardReaction) {
    const existing = feedbackByCard[cardId];
    setEditingCardId(cardId);
    setDraftReaction(preset);
    setDraftNote(existing?.note ?? "");
  }

  function saveCardUpdate(cardId: string) {
    setFeedbackByCard((prev) => ({
      ...prev,
      [cardId]: {
        reaction: draftReaction,
        note: draftNote.trim(),
        via: "click",
      },
    }));
    setEditingCardId(null);
    setDraftNote("");
  }

  function saveOpenAnswer(cardId: string) {
    const trimmed = (openAnswerDrafts[cardId] ?? "").trim();
    if (!trimmed) return;
    setFeedbackByCard((prev) => ({
      ...prev,
      [cardId]: {
        note: trimmed,
        via: "click",
      },
    }));
    setEditingOpenCardId(null);
  }

  function openOpenAnswerEditor(cardId: string) {
    setOpenAnswerDrafts((prev) => ({
      ...prev,
      [cardId]: feedbackByCard[cardId]?.note ?? "",
    }));
    setEditingOpenCardId(cardId);
  }

  function runStarterChip(chip: WarmBriefStarterChip) {
    setMessages((prev) => [
      ...prev,
      { role: "user", text: chip.prompt },
      {
        role: "agent",
        text: chip.reply,
        updatedBadge: chip.updatedBadge,
      },
    ]);

    if (chip.cardUpdate) {
      const { cardId, reaction, note } = chip.cardUpdate;
      setFeedbackByCard((prev) => ({
        ...prev,
        [cardId]: {
          reaction,
          note,
          via: "chat",
        },
      }));
    }

    if (chip.focusLabel) {
      setFocusLabel(chip.focusLabel);
    }
  }

  function handleChatSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const raw = chatInput.trim();
    if (!raw) return;
    setChatInput("");

    const lower = raw.toLowerCase();
    const isPricingQuestion =
      lower.includes("price") ||
      lower.includes("pricing") ||
      lower.includes("cost") ||
      lower.includes("fee") ||
      lower.includes("budget") ||
      lower.includes("charge");

    let reply =
      "Thanks for sharing that — I’ve noted it for Tim so he sees it directly. Feel free to sharpen any of the notes above or email him directly below.";

    if (isPricingQuestion) {
      reply = brief.allowWaypointMention
        ? "Tim will happily talk through scope, fees, or a Waypoint session directly — drop him a line below or at tim@committedcitizens.co.uk."
        : "Tim will happily talk through scope and fees directly — drop him a line below or at tim@committedcitizens.co.uk.";
    }

    setMessages((prev) => [
      ...prev,
      { role: "user", text: raw },
      { role: "agent", text: reply },
    ]);
  }

  return (
    <div
      className={`min-h-screen w-full transition-colors duration-200 ${shellClass}`}
    >
      {/* Private Founder Bar */}
      <div className={`border-b ${barClass}`}>
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs sm:px-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 font-medium transition-opacity hover:opacity-80"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Tracker
            </Link>
            <span aria-hidden="true" className="opacity-40">
              |
            </span>
            <Link
              href="/preview"
              className="font-medium transition-opacity hover:opacity-80"
            >
              All previews
            </Link>
            <span aria-hidden="true" className="opacity-40">
              |
            </span>
            <span>
              Founder Preview · Private to Tim &amp; Ben
              {viewerName ? ` (${viewerName})` : ""}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 font-medium ${timingPillClasses(
                brief.founderNotes.sendTimingTone,
                dark,
              )}`}
            >
              {brief.founderNotes.sendTimingBadge}
            </span>

            <button
              type="button"
              onClick={() => setShowFounderNotes((prev) => !prev)}
              aria-expanded={showFounderNotes}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${cardClass}`}
            >
              {showFounderNotes ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                  Hide notes
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Founder notes
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setDark((prev) => !prev)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${cardClass}`}
              aria-label={
                dark ? "Switch to light paper theme" : "Switch to dark theme"
              }
            >
              {dark ? (
                <>
                  <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                  Light paper
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                  Dark
                </>
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Private Founder Notes Panel */}
        {showFounderNotes && (
          <div className={`border-t ${dividerClass} ${subtleCardClass}`}>
            <div className="mx-auto max-w-3xl space-y-4 px-4 py-5 text-xs sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold uppercase tracking-wider">
                  Private founder notes — not visible to prospect
                </p>
                <nav
                  aria-label="Quick warm preview switcher"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {WARM_BRIEFS.map((item) => {
                    const isCurrent = item.slug === brief.slug;
                    return (
                      <Link
                        key={item.slug}
                        href={`/preview/${item.slug}`}
                        aria-current={isCurrent ? "page" : undefined}
                        className={`rounded border px-2 py-0.5 font-medium transition-colors ${
                          isCurrent
                            ? `${activePillClass} border-transparent`
                            : `${cardClass} hover:opacity-80`
                        }`}
                      >
                        {item.shortCompany}
                      </Link>
                    );
                  })}
                </nav>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className={`space-y-1 rounded-lg border p-3 ${cardClass}`}>
                  <p className={`font-medium ${mutedClass}`}>
                    Send timing &amp; cadence
                  </p>
                  <p className="leading-relaxed">
                    {brief.founderNotes.cadenceSummary}
                  </p>
                </div>
                <div className={`space-y-1 rounded-lg border p-3 ${cardClass}`}>
                  <p className={`font-medium ${mutedClass}`}>
                    Breakfast &amp; top angle
                  </p>
                  <p className="leading-relaxed">
                    <strong>Breakfast:</strong>{" "}
                    {brief.founderNotes.breakfastStatus}
                  </p>
                  <p className="leading-relaxed">
                    <strong>Angle:</strong> {brief.founderNotes.topAngle}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className={`space-y-1.5 rounded-lg border p-3 ${cardClass}`}>
                  <p className={`font-medium ${mutedClass}`}>
                    Kept private / redacted
                  </p>
                  <ul className="list-disc space-y-1 pl-4 leading-relaxed">
                    {brief.founderNotes.redactions.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div className={`space-y-1.5 rounded-lg border p-3 ${cardClass}`}>
                  <p className={`font-medium ${mutedClass}`}>Reminders</p>
                  <ul className="list-disc space-y-1 pl-4 leading-relaxed">
                    {brief.founderNotes.reminders.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <main className="mx-auto max-w-3xl space-y-12 px-4 py-10 sm:space-y-14 sm:px-6 sm:py-16">
        {/* 1. Calm Opening + Live Picture Meter */}
        <header className="space-y-6">
          <div
            className={`flex flex-wrap items-center justify-between gap-2 text-xs ${mutedClass}`}
          >
            <span className="uppercase tracking-wider">
              Committed Citizens · Live Working Brief for {brief.shortCompany}
            </span>
            <span>From {brief.senderName}</span>
          </div>

          <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            {brief.headline}
          </h1>

          <div className="max-w-2xl space-y-3 text-[15px] leading-relaxed sm:text-base">
            <p>{brief.openingPrimary}</p>
            <p className={mutedClass}>{brief.openingSecondary}</p>
          </div>

          {/* Live Picture Meter */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs sm:px-5 ${
              sharpenedCount > 0 || profileCount > 0
                ? `${successBorderClass} ${successBgClass}`
                : subtleCardClass
            }`}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  sharpenedCount > 0 || profileCount > 0
                    ? "bg-[#15803d]"
                    : "bg-[#94a3b8]"
                }`}
                aria-hidden="true"
              />
              <span className="font-medium">
                {sharpenedCount > 0 || profileCount > 0
                  ? `Updated from your view · ${sharpenedCount} of ${brief.cards.length} notes updated`
                  : `${brief.cards.length} notes · 0 updated yet`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {focusLabel ? (
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-medium ${cardClass}`}
                >
                  Focus: {focusLabel}
                </span>
              ) : (
                <span className={mutedClass}>
                  Updates live as you click or reply
                </span>
              )}
            </div>
          </div>
        </header>

        {/* 2. Co-Editable Conversation Cards */}
        <section aria-labelledby="picture-heading" className="space-y-5">
          <div className="space-y-1">
            <h2 id="picture-heading" className="text-lg font-semibold sm:text-xl">
              What we think we know
            </h2>
            <p className={`text-sm ${mutedClass}`}>
              We’ve kept public facts separate from our hunches and open
              questions. Correct anything that’s out of date or off-target.
            </p>
          </div>

          <div className="space-y-4">
            {brief.cards.map((card, idx) => {
              const fb = feedbackByCard[card.id];
              const isOpenQuestion = card.responseMode === "open_answer";
              const isEditing = editingCardId === card.id;
              const isEditingOpen = editingOpenCardId === card.id;
              const openDraft = openAnswerDrafts[card.id] ?? "";
              const badgeLabel = isOpenQuestion
                ? fb?.via === "chat"
                  ? "Updated from chat"
                  : "Answered by you"
                : `${
                    fb?.via === "chat" ? "Updated from chat" : "Updated by you"
                  }${fb?.reaction ? ` · ${CARD_REACTION_LABELS[fb.reaction]}` : ""}`;

              return (
                <article
                  key={card.id}
                  className={`space-y-4 rounded-xl border p-5 sm:p-6 ${cardClass} ${
                    fb ? successBorderClass : ""
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`font-mono text-xs ${mutedClass}`}>
                        0{idx + 1}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs ${subtleCardClass} ${mutedClass}`}
                      >
                        {card.tag}
                      </span>
                    </div>

                    {fb && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${successBorderClass} ${successBgClass} ${successTextClass}`}
                      >
                        <Check className="h-3 w-3" aria-hidden="true" />
                        {badgeLabel}
                      </span>
                    )}
                  </div>

                  <h3 className="text-base font-semibold sm:text-lg">
                    {card.title}
                  </h3>

                  <div className="space-y-3 text-sm leading-relaxed sm:text-[15px]">
                    <div>
                      <p className={`mb-0.5 text-xs font-medium ${mutedClass}`}>
                        {card.leadLabel}
                      </p>
                      <p>{card.leadText}</p>
                    </div>
                    {card.hunchText && (
                      <div>
                        <p className={`mb-0.5 text-xs font-medium ${mutedClass}`}>
                          {card.hunchLabel ?? "Our hunch"}
                        </p>
                        <p className={mutedClass}>{card.hunchText}</p>
                      </div>
                    )}
                  </div>

                  {fb &&
                    fb.note &&
                    (isOpenQuestion ? !isEditingOpen : !isEditing) && (
                      <div
                        className={`rounded-lg border px-4 py-2.5 text-sm ${successBorderClass} ${successBgClass}`}
                      >
                        <p className={`text-xs font-medium ${successTextClass}`}>
                          {fb.via === "chat"
                            ? "Added from your reply"
                            : isOpenQuestion
                              ? "Your answer"
                              : "Your note"}
                        </p>
                        <p className="mt-0.5">“{fb.note}”</p>
                      </div>
                    )}

                  {isOpenQuestion ? (
                    <div className={`border-t pt-3.5 ${softDividerClass}`}>
                      {fb && !isEditingOpen ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-xs ${mutedClass}`}>
                            Preview only — live version queues in /reviews
                          </span>
                          <button
                            type="button"
                            onClick={() => openOpenAnswerEditor(card.id)}
                            className={`cursor-pointer text-xs font-medium hover:underline ${mutedClass}`}
                          >
                            Edit answer
                          </button>
                        </div>
                      ) : (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            saveOpenAnswer(card.id);
                          }}
                          className="space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                            <input
                              id={`answer-${brief.slug}-${card.id}`}
                              type="text"
                              value={openDraft}
                              onChange={(e) =>
                                setOpenAnswerDrafts((prev) => ({
                                  ...prev,
                                  [card.id]: e.target.value,
                                }))
                              }
                              aria-label={`Answer for: ${card.title}`}
                              placeholder="Share a quick thought…"
                              className={`min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm outline-none transition-colors ${inputClass}`}
                            />
                            <div className="flex shrink-0 items-center gap-2">
                              {fb && isEditingOpen && (
                                <button
                                  type="button"
                                  onClick={() => setEditingOpenCardId(null)}
                                  className={`cursor-pointer rounded-md px-2.5 py-2 text-xs hover:underline ${mutedClass}`}
                                >
                                  Cancel
                                </button>
                              )}
                              <button
                                type="submit"
                                disabled={!openDraft.trim()}
                                className={`cursor-pointer rounded-lg px-3.5 py-2 text-xs font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 ${activePillClass}`}
                              >
                                Save
                              </button>
                            </div>
                          </div>
                          <p className={`text-xs ${mutedClass}`}>
                            Preview only — live version queues in /reviews
                          </p>
                        </form>
                      )}
                    </div>
                  ) : (
                    <>
                      <div
                        className={`flex flex-wrap items-center gap-2 border-t pt-3.5 ${softDividerClass}`}
                      >
                        {(
                          ["spot_on", "not_quite", "different_priority"] as const
                        ).map((r) => {
                          const active =
                            (isEditing && draftReaction === r) ||
                            (!isEditing && fb?.reaction === r);
                          return (
                            <button
                              key={r}
                              type="button"
                              onClick={() => openCardEditor(card.id, r)}
                              className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                                active
                                  ? `${activePillClass} border-transparent`
                                  : `${subtleCardClass} hover:opacity-85`
                              }`}
                            >
                              {CARD_REACTION_LABELS[r]}
                            </button>
                          );
                        })}
                        {fb && !isEditing && fb.reaction && (
                          <button
                            type="button"
                            onClick={() =>
                              openCardEditor(card.id, fb.reaction as CardReaction)
                            }
                            className={`ml-auto cursor-pointer text-xs hover:underline ${mutedClass}`}
                          >
                            Edit note
                          </button>
                        )}
                      </div>

                      {isEditing && (
                        <div
                          className={`space-y-3 rounded-lg border p-3.5 ${subtleCardClass}`}
                        >
                          <label
                            htmlFor={`note-${brief.slug}-${card.id}`}
                            className={`block text-xs ${mutedClass}`}
                          >
                            Optional — add a line to sharpen this note
                          </label>
                          <input
                            id={`note-${brief.slug}-${card.id}`}
                            type="text"
                            value={draftNote}
                            onChange={(e) => setDraftNote(e.target.value)}
                            placeholder="Add a quick line of context…"
                            className={`w-full rounded-lg border px-3 py-2 text-sm outline-none transition-colors ${inputClass}`}
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className={`text-xs ${mutedClass}`}>
                              Preview only — live version queues in /reviews
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingCardId(null)}
                                className={`cursor-pointer rounded-md px-2.5 py-1.5 text-xs hover:underline ${mutedClass}`}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => saveCardUpdate(card.id)}
                                className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 ${activePillClass}`}
                              >
                                Update note
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })}
          </div>

          {/* Primary-source footnote legend wired 1-for-1 */}
          {brief.sources.length > 0 && (
            <div className={`space-y-1.5 pt-1 text-xs leading-relaxed ${mutedClass}`}>
              {brief.sources.map((source) => (
                <p key={source.marker}>
                  <span className="mr-1 font-medium">{source.marker}</span>
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noreferrer"
                    className={`${linkClass} hover:underline`}
                  >
                    {source.label}
                  </a>
                </p>
              ))}
            </div>
          )}
        </section>

        {/* 3. Set us straight — or ask us anything */}
        <section
          aria-labelledby="agent-heading"
          className={`space-y-5 border-t pt-10 ${dividerClass}`}
        >
          <div className="max-w-2xl space-y-1.5">
            <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
              Add context · Set us straight · Ask a question
            </p>
            <h2 id="agent-heading" className="text-xl font-semibold">
              Set us straight — or ask us anything
            </h2>
            <p className={`text-sm leading-relaxed ${mutedClass}`}>
              Share how your team is actually set up, tell us where we’ve got
              the wrong end of the stick, or ask how we work with other teams.
            </p>
          </div>

          <div className={`space-y-4 rounded-xl border p-5 sm:p-6 ${cardClass}`}>
            <div className="space-y-3">
              {messages.map((m, i) => (
                <div
                  key={i}
                  className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${
                    m.role === "user"
                      ? `ml-auto max-w-[85%] ${subtleCardClass}`
                      : `max-w-[92%] ${cardClass}`
                  }`}
                >
                  <p className={`mb-1 text-xs font-medium ${mutedClass}`}>
                    {m.role === "user" ? "You" : "Committed Citizens"}
                  </p>
                  <p>{m.text}</p>
                  {m.updatedBadge && (
                    <p
                      className={`mt-2 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${successBorderClass} ${successBgClass} ${successTextClass}`}
                    >
                      <Check className="h-3 w-3" aria-hidden="true" />
                      {m.updatedBadge}
                    </p>
                  )}
                </div>
              ))}
            </div>

            <form
              onSubmit={handleChatSubmit}
              className={`flex items-center gap-2 border-t pt-4 ${softDividerClass}`}
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Add context, set us straight, or ask a question…"
                className={`min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm outline-none transition-colors ${inputClass}`}
              />
              <button
                type="submit"
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-opacity hover:opacity-90 ${activePillClass}`}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Send
              </button>
            </form>

            <div className="flex flex-wrap gap-2 pt-1">
              {brief.starterChips.map((chip) => (
                <button
                  key={chip.intent}
                  type="button"
                  onClick={() => runStarterChip(chip)}
                  className={`cursor-pointer rounded-lg border px-3 py-2 text-left text-xs transition-colors ${subtleCardClass} hover:opacity-85`}
                >
                  <span className="mr-1.5 font-semibold">{chip.intent}:</span>“
                  {chip.prompt}”
                </button>
              ))}
            </div>
          </div>

          <p className={`text-xs ${mutedClass}`}>
            Founder preview — responses are simulated here; live version routes
            to <code>/reviews</code>.
          </p>
        </section>

        {/* 4. Why We Think We Could Help */}
        <section
          aria-labelledby="proof-heading"
          className={`space-y-5 border-t pt-10 ${dividerClass}`}
        >
          <div className="max-w-2xl space-y-2">
            <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
              Why we think we could help
            </p>
            <h2 id="proof-heading" className="text-xl font-semibold">
              {brief.proofHeading}
            </h2>
            <p className={`text-sm leading-relaxed ${mutedClass}`}>
              {brief.proofBody}
            </p>
          </div>

          <div className={`rounded-xl border ${cardClass}`}>
            <button
              type="button"
              onClick={() => setShowSixWeeks((prev) => !prev)}
              aria-expanded={showSixWeeks}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-left text-sm font-medium"
            >
              <span>Curious how we’d tackle this in six weeks?</span>
              {showSixWeeks ? (
                <ChevronUp
                  className={`h-4 w-4 ${mutedClass}`}
                  aria-hidden="true"
                />
              ) : (
                <ChevronDown
                  className={`h-4 w-4 ${mutedClass}`}
                  aria-hidden="true"
                />
              )}
            </button>

            {showSixWeeks && (
              <div
                className={`grid grid-cols-1 gap-4 border-t p-5 sm:grid-cols-3 ${softDividerClass}`}
              >
                {brief.sixWeekSteps.map((step) => (
                  <div key={step.label} className="space-y-1">
                    <p className={`font-mono text-xs ${mutedClass}`}>
                      {step.label}
                    </p>
                    <p className="text-sm font-semibold">{step.title}</p>
                    <p className={`text-xs leading-relaxed ${mutedClass}`}>
                      {step.detail}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 5. Quiet Close */}
        <footer className={`space-y-8 border-t pt-10 ${dividerClass}`}>
          {brief.secondaryCloseCard ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className={`space-y-3 rounded-xl border p-5 ${cardClass}`}>
                <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
                  {brief.secondaryCloseCard.eyebrow}
                </p>
                <p className="text-sm leading-relaxed">
                  {brief.secondaryCloseCard.body}
                </p>
              </div>

              <div className={`space-y-3 rounded-xl border p-5 ${cardClass}`}>
                <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
                  Email {brief.senderName.split(" ")[0]}
                </p>
                <p className="text-sm leading-relaxed">
                  Easier to just reply? Write to{" "}
                  {brief.senderName.split(" ")[0]} directly.
                </p>
                <a
                  href={`mailto:${brief.senderEmail}`}
                  className={`inline-block text-sm font-medium hover:underline ${linkClass}`}
                >
                  {brief.senderEmail}
                </a>
              </div>
            </div>
          ) : (
            <div className={`space-y-3 rounded-xl border p-5 ${cardClass}`}>
              <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
                Email {brief.senderName.split(" ")[0]}
              </p>
              <p className="text-sm leading-relaxed">
                Easier to just reply? Write to {brief.senderName.split(" ")[0]}{" "}
                directly.
              </p>
              <a
                href={`mailto:${brief.senderEmail}`}
                className={`inline-block text-sm font-medium hover:underline ${linkClass}`}
              >
                {brief.senderEmail}
              </a>
            </div>
          )}

          <div
            className={`flex flex-wrap items-center justify-between gap-2 pb-4 pt-2 text-xs ${mutedClass}`}
          >
            <span>Private link · Not listed on Google · Committed Citizens</span>
            <span className="font-mono">
              committedcitizens.co.uk/for/&lt;opaque-code&gt;
            </span>
          </div>
        </footer>
      </main>
    </div>
  );
}
