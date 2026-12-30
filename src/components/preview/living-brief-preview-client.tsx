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
  Send,
} from "lucide-react";
import { CcBrandHeader } from "@/components/preview/cc-brand-header";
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

// Six strict typographic styles used consistently across the prospect page
const TYPE_PAGE_TITLE =
  "font-cc-display text-4xl font-bold leading-[1.0] tracking-[-0.025em] text-[#181716] sm:text-5xl lg:text-[3.25rem]";
const TYPE_SECTION_HEADING =
  "font-cc-display text-3xl font-bold leading-snug tracking-[-0.02em] text-[#181716] sm:text-4xl";
const TYPE_CARD_TITLE =
  "font-cc-display text-xl font-bold leading-snug tracking-[-0.015em] text-[#181716] sm:text-2xl";
const TYPE_EYEBROW =
  "text-xs font-semibold uppercase tracking-[0.14em] text-[#5a5654]";
const TYPE_BODY = "text-[17px] leading-relaxed text-[#181716]";
const TYPE_SMALL = "text-sm leading-relaxed text-[#5a5654]";

function timingPillClasses(tone: SendTimingTone): string {
  if (tone === "ready") {
    return "border-[#ffeb3e]/70 bg-[#ffeb3e] text-[#181716]";
  }
  if (tone === "pre_call") {
    return "border-[#fc66a7]/70 bg-[#fc66a7] text-[#181716]";
  }
  return "border-[#e3dcdc]/30 bg-transparent text-[#e3dcdc]";
}

export function LivingBriefPreviewClient({
  brief,
  viewerName,
}: {
  brief: WarmBriefData;
  viewerName: string | null;
}) {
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

  const updatedCount = Object.keys(feedbackByCard).length;
  const hasUpdates = updatedCount > 0 || Boolean(focusLabel);
  const senderFirstName = brief.senderName.split(" ")[0];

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
      "Thanks for sharing that. I’ve noted it for Tim so he sees it directly. Feel free to sharpen any of the notes above or email him directly below.";

    if (isPricingQuestion) {
      reply = brief.allowWaypointMention
        ? "Tim will happily talk through scope, fees, or a Waypoint session directly. Drop him a line below or at tim@committedcitizens.co.uk."
        : "Tim will happily talk through scope and fees directly. Drop him a line below or at tim@committedcitizens.co.uk.";
    }

    setMessages((prev) => [
      ...prev,
      { role: "user", text: raw },
      { role: "agent", text: reply },
    ]);
  }

  return (
    <div className="min-h-screen w-full bg-[#e3dcdc] text-[#181716]">
      {/* Slim Dark Private Founder Bar */}
      <div className="bg-[#181716] text-[#e3dcdc]">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-3 px-6 py-2.5 text-xs lg:px-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 font-medium text-[#e3dcdc] transition-opacity hover:opacity-75"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Tracker
            </Link>
            <span aria-hidden="true" className="text-[#9a9490]">
              |
            </span>
            <Link
              href="/preview"
              className="font-medium text-[#e3dcdc] transition-opacity hover:opacity-75"
            >
              All previews
            </Link>
            <span aria-hidden="true" className="text-[#9a9490]">
              |
            </span>
            <span className="text-[#cbc4c4]">
              Founder Preview · Private to Tim &amp; Ben
              {viewerName ? ` (${viewerName})` : ""}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-[4px] border px-2 py-0.5 font-medium ${timingPillClasses(
                brief.founderNotes.sendTimingTone,
              )}`}
            >
              {brief.founderNotes.sendTimingBadge}
            </span>

            <button
              type="button"
              onClick={() => setShowFounderNotes((prev) => !prev)}
              aria-expanded={showFounderNotes}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-[4px] border border-[#e3dcdc]/35 px-2.5 py-1 text-xs font-medium text-[#e3dcdc] transition-colors hover:bg-[#e3dcdc] hover:text-[#181716]"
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
          </div>
        </div>

        {/* Collapsible Private Founder Notes Panel */}
        {showFounderNotes && (
          <div className="border-t border-[#e3dcdc]/15 bg-[#22201e]">
            <div className="mx-auto max-w-[1180px] space-y-4 px-6 py-5 text-xs text-[#e3dcdc] lg:px-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold uppercase tracking-[0.14em] text-[#ffeb3e]">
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
                        className={`rounded-[4px] border px-2 py-0.5 font-medium transition-colors ${
                          isCurrent
                            ? "border-[#ffeb3e] bg-[#ffeb3e] text-[#181716]"
                            : "border-[#e3dcdc]/25 text-[#e3dcdc] hover:border-[#e3dcdc]"
                        }`}
                      >
                        {item.shortCompany}
                      </Link>
                    );
                  })}
                </nav>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1 border border-[#e3dcdc]/15 bg-[#181716] p-3.5">
                  <p className="font-semibold uppercase tracking-wide text-[#9a9490]">
                    Send timing &amp; cadence
                  </p>
                  <p className="leading-relaxed">
                    {brief.founderNotes.cadenceSummary}
                  </p>
                </div>
                <div className="space-y-1 border border-[#e3dcdc]/15 bg-[#181716] p-3.5">
                  <p className="font-semibold uppercase tracking-wide text-[#9a9490]">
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
                <div className="space-y-1.5 border border-[#e3dcdc]/15 bg-[#181716] p-3.5">
                  <p className="font-semibold uppercase tracking-wide text-[#9a9490]">
                    Kept private / redacted
                  </p>
                  <ul className="list-disc space-y-1 pl-4 leading-relaxed">
                    {brief.founderNotes.redactions.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1.5 border border-[#e3dcdc]/15 bg-[#181716] p-3.5">
                  <p className="font-semibold uppercase tracking-wide text-[#9a9490]">
                    Reminders
                  </p>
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

      {/* Committed Citizens Brand Header + Pink Accent Bar */}
      <CcBrandHeader />
      <div className="h-1 w-full bg-[#fc66a7]" aria-hidden="true" />

      {/* 1. Editorial Dossier Hero Band (Warm Stone #e3dcdc) */}
      <section className="w-full bg-[#e3dcdc] text-[#181716]">
        <div className="mx-auto max-w-[1180px] px-6 py-12 lg:px-8 lg:py-16">
          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,740px)_minmax(18rem,1fr)] lg:gap-12">
            {/* Left: Single reading width (740px) */}
            <div className="space-y-5">
              <p className={TYPE_EYEBROW}>Living Working Brief · Private</p>

              <h1 className={TYPE_PAGE_TITLE}>{brief.headline}</h1>

              <div className="space-y-4">
                <p className={TYPE_BODY}>{brief.openingPrimary}</p>
                <p className={TYPE_BODY}>{brief.openingSecondary}</p>
              </div>
            </div>

            {/* Right: Quiet 'Prepared for' Plaque (plain border, no stripe) */}
            <aside
              aria-label="Brief details"
              className="border border-[#cbc4c4] bg-white p-6"
            >
              <p className={TYPE_EYEBROW}>Prepared for</p>
              <p className={`mt-2 ${TYPE_CARD_TITLE}`}>{brief.company}</p>
              <div className="mt-2 space-y-0.5">
                <p className={TYPE_BODY}>{brief.recipientName}</p>
                <p className={TYPE_SMALL}>{brief.role}</p>
              </div>

              <div className="mt-5 space-y-4 border-t border-[#cbc4c4] pt-4">
                <div className="space-y-1">
                  <p className={TYPE_EYEBROW}>From</p>
                  <p className={TYPE_SMALL}>
                    <span className="text-[#181716]">
                      {brief.senderName} · Committed Citizens
                    </span>
                  </p>
                </div>

                <div
                  className={`flex flex-wrap items-center justify-between gap-2 border px-3 py-2 ${
                    hasUpdates
                      ? "border-[#181716] bg-[#ffeb3e] text-[#181716]"
                      : "border-[#cbc4c4] bg-[#faf9f8] text-[#181716]"
                  }`}
                >
                  <span className="inline-flex items-center gap-2 text-sm font-medium text-[#181716]">
                    {hasUpdates ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <span
                        className="inline-block h-2 w-2 rounded-full bg-[#fc66a7]"
                        aria-hidden="true"
                      />
                    )}
                    {hasUpdates
                      ? `${updatedCount} of ${brief.cards.length} notes updated`
                      : `${brief.cards.length} notes · 0 updated`}
                  </span>
                </div>

                {focusLabel && (
                  <p className={TYPE_SMALL}>
                    <strong className="font-semibold text-[#181716]">
                      Focus:
                    </strong>{" "}
                    {focusLabel}
                  </p>
                )}
              </div>
            </aside>
          </div>
        </div>
      </section>

      {/* 2. What We Think We Know Band (White #ffffff) */}
      <section
        aria-labelledby="picture-heading"
        className="w-full bg-white py-14 sm:py-20"
      >
        <div className="mx-auto max-w-[1180px] px-6 lg:px-8">
          <div className="max-w-[740px] space-y-8">
            <div className="space-y-2">
              <p className={TYPE_EYEBROW}>Outside-in picture</p>
              <h2 id="picture-heading" className={TYPE_SECTION_HEADING}>
                What we think we know
              </h2>
              <p className={TYPE_BODY}>
                We’ve kept public facts separate from our hunches and open
                questions. Correct anything that’s out of date or off-target.
              </p>
            </div>

            <div className="space-y-6">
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
                    className="space-y-5 border border-[#cbc4c4] border-l-4 border-l-[#fc66a7] bg-white p-6 sm:p-8"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className={TYPE_EYEBROW}>
                        0{idx + 1} · {card.tag}
                      </p>

                      {fb && (
                        <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#181716] bg-[#ffeb3e] px-2.5 py-1 text-sm font-semibold text-[#181716]">
                          <Check className="h-4 w-4" aria-hidden="true" />
                          {badgeLabel}
                        </span>
                      )}
                    </div>

                    <h3 className={TYPE_CARD_TITLE}>{card.title}</h3>

                    <div className="space-y-4">
                      <p className={TYPE_BODY}>{card.leadText}</p>
                      {card.hunchText && (
                        <p className={TYPE_BODY}>
                          <strong className="font-semibold">Our hunch: </strong>
                          {card.hunchText}
                        </p>
                      )}
                    </div>

                    {fb &&
                      fb.note &&
                      (isOpenQuestion ? !isEditingOpen : !isEditing) && (
                        <div className="border border-[#cbc4c4] bg-[#faf9f8] px-4 py-3">
                          <p className={TYPE_EYEBROW}>
                            {fb.via === "chat"
                              ? "Added from your reply"
                              : isOpenQuestion
                                ? "Your answer"
                                : "Your note"}
                          </p>
                          <p className={`mt-1 ${TYPE_BODY}`}>“{fb.note}”</p>
                        </div>
                      )}

                    {isOpenQuestion ? (
                      <div className="border-t border-[#181716]/10 pt-5">
                        {fb && !isEditingOpen ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className={TYPE_SMALL}>
                              Preview only. Live version queues in /reviews.
                            </span>
                            <button
                              type="button"
                              onClick={() => openOpenAnswerEditor(card.id)}
                              className="cursor-pointer text-sm font-semibold text-[#181716] underline decoration-[#fc66a7] decoration-2 underline-offset-4 hover:decoration-[#181716]"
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
                            className="space-y-3"
                          >
                            <div className="flex flex-wrap items-end gap-4 sm:flex-nowrap">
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
                                className="min-w-0 flex-1 border-0 border-b-2 border-[#181716]/25 bg-transparent px-0 py-2.5 text-sm text-[#181716] placeholder:text-[#5a5654]/80 focus:border-[#fc66a7] focus:outline-none"
                              />
                              <div className="flex shrink-0 items-center gap-3">
                                {fb && isEditingOpen && (
                                  <button
                                    type="button"
                                    onClick={() => setEditingOpenCardId(null)}
                                    className="cursor-pointer text-sm font-medium text-[#5a5654] hover:text-[#181716] hover:underline"
                                  >
                                    Cancel
                                  </button>
                                )}
                                <button
                                  type="submit"
                                  disabled={!openDraft.trim()}
                                  className="cursor-pointer rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-5 py-2 text-sm font-semibold text-[#181716] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                            <p className={TYPE_SMALL}>
                              Preview only. Live version queues in /reviews.
                            </p>
                          </form>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2 border-t border-[#181716]/10 pt-5">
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
                                aria-pressed={active}
                                onClick={() => openCardEditor(card.id, r)}
                                className={`cursor-pointer rounded-[4px] border px-3.5 py-2 text-sm font-semibold transition-colors ${
                                  active
                                    ? "border-[#181716] bg-[#181716] text-white"
                                    : "border-[#181716]/25 bg-[#faf9f8] text-[#181716] hover:border-[#181716] hover:bg-[#e3dcdc]"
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
                              className="ml-auto cursor-pointer text-sm font-semibold text-[#181716] underline decoration-[#fc66a7] decoration-2 underline-offset-4 hover:decoration-[#181716]"
                            >
                              Edit note
                            </button>
                          )}
                        </div>

                        {isEditing && (
                          <div className="space-y-4 border-t border-[#181716]/10 bg-[#faf9f8] p-4 sm:p-5">
                            <label
                              htmlFor={`note-${brief.slug}-${card.id}`}
                              className={`block ${TYPE_SMALL}`}
                            >
                              Optional: add a line to sharpen this note
                            </label>
                            <input
                              id={`note-${brief.slug}-${card.id}`}
                              type="text"
                              value={draftNote}
                              onChange={(e) => setDraftNote(e.target.value)}
                              placeholder="Add a quick line of context…"
                              className="w-full border-0 border-b-2 border-[#181716]/25 bg-transparent px-0 py-2 text-sm text-[#181716] placeholder:text-[#5a5654]/80 focus:border-[#fc66a7] focus:outline-none"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <span className={TYPE_SMALL}>
                                Preview only. Live version queues in /reviews.
                              </span>
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => setEditingCardId(null)}
                                  className="cursor-pointer text-sm font-medium text-[#5a5654] hover:text-[#181716] hover:underline"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => saveCardUpdate(card.id)}
                                  className="cursor-pointer rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-4 py-1.5 text-sm font-semibold text-[#181716] transition-colors hover:bg-white"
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
          </div>
        </div>
      </section>

      {/* 3. Set Us Straight, or Ask Us Anything Band (Warm Stone #e3dcdc) */}
      <section
        aria-labelledby="agent-heading"
        className="w-full border-y border-[#181716]/10 bg-[#e3dcdc] py-14 sm:py-20"
      >
        <div className="mx-auto max-w-[1180px] px-6 lg:px-8">
          <div className="max-w-[740px] space-y-6">
            <div className="space-y-2">
              <p className={TYPE_EYEBROW}>
                Add context · Set us straight · Ask a question
              </p>
              <h2 id="agent-heading" className={TYPE_SECTION_HEADING}>
                Set us straight, or ask us anything
              </h2>
              <p className={TYPE_BODY}>
                Share how your team is actually set up, tell us where we’ve got
                the wrong end of the stick, or ask how we work with other teams.
              </p>
            </div>

            <div className="space-y-5 border border-[#cbc4c4] bg-white p-6 sm:p-8">
              <div className="space-y-3">
                {messages.map((m, i) => (
                  <div
                    key={i}
                    className={`w-full border p-4 sm:p-5 ${
                      m.role === "user"
                        ? "border-[#cbc4c4] bg-[#f6f4f4]"
                        : "border-[#cbc4c4] border-l-4 border-l-[#fc66a7] bg-white"
                    }`}
                  >
                    <p className={`mb-1 ${TYPE_EYEBROW}`}>
                      {m.role === "user" ? "You" : "Committed Citizens"}
                    </p>
                    <p className={TYPE_BODY}>{m.text}</p>
                    {m.updatedBadge && (
                      <p className="mt-3 inline-flex items-center gap-1.5 rounded-[4px] border border-[#181716] bg-[#ffeb3e] px-2.5 py-1 text-sm font-semibold text-[#181716]">
                        <Check className="h-4 w-4" aria-hidden="true" />
                        {m.updatedBadge}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleChatSubmit}
                className="flex flex-wrap items-end gap-4 border-t border-[#181716]/10 pt-5 sm:flex-nowrap"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Add context, set us straight, or ask a question…"
                  className="min-w-0 flex-1 border-0 border-b-2 border-[#181716]/25 bg-transparent px-0 py-2.5 text-sm text-[#181716] placeholder:text-[#5a5654]/80 focus:border-[#fc66a7] focus:outline-none"
                />
                <button
                  type="submit"
                  className="group inline-flex shrink-0 cursor-pointer items-center gap-2.5 rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-6 py-2.5 text-sm font-semibold text-[#181716] transition-colors hover:bg-white"
                >
                  <span>Send</span>
                  <Send
                    className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </button>
              </form>

              <div className="flex flex-col gap-2 pt-1">
                {brief.starterChips.map((chip) => (
                  <button
                    key={chip.intent}
                    type="button"
                    onClick={() => runStarterChip(chip)}
                    className="w-full cursor-pointer rounded-[4px] border border-[#181716]/25 bg-[#faf9f8] px-4 py-2.5 text-left text-sm leading-relaxed text-[#181716] transition-colors hover:border-[#181716] hover:bg-[#e3dcdc]"
                  >
                    <span className="mr-1.5 font-semibold">{chip.intent}:</span>
                    “{chip.prompt}”
                  </button>
                ))}
              </div>
            </div>

            <p className={TYPE_SMALL}>
              Founder preview. Responses are simulated here; the live version
              routes to /reviews.
            </p>
          </div>
        </div>
      </section>

      {/* 4. Why We Think We Could Help Band (White #ffffff) */}
      <section
        aria-labelledby="proof-heading"
        className="w-full bg-white py-14 sm:py-20"
      >
        <div className="mx-auto max-w-[1180px] px-6 lg:px-8">
          <div className="max-w-[740px] space-y-8">
            <div className="space-y-3">
              <p className={TYPE_EYEBROW}>Why we think we could help</p>
              <h2 id="proof-heading" className={TYPE_SECTION_HEADING}>
                {brief.proofHeading}
              </h2>
              <p className={TYPE_BODY}>{brief.proofBody}</p>
            </div>

            {/* Quiet Light-Outlined 6-Week Peek */}
            <div className="border border-[#cbc4c4]">
              <button
                type="button"
                onClick={() => setShowSixWeeks((prev) => !prev)}
                aria-expanded={showSixWeeks}
                className="flex w-full cursor-pointer items-center justify-between gap-3 bg-[#faf9f8] px-6 py-4 text-left text-sm font-semibold text-[#181716] transition-colors hover:bg-[#f2efef]"
              >
                <span>Curious how we’d tackle this in six weeks?</span>
                {showSixWeeks ? (
                  <ChevronUp className="h-5 w-5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown
                    className="h-5 w-5 shrink-0"
                    aria-hidden="true"
                  />
                )}
              </button>

              {showSixWeeks && (
                <div className="grid grid-cols-1 gap-6 border-t border-[#cbc4c4] bg-white p-6 sm:grid-cols-3">
                  {brief.sixWeekSteps.map((step) => (
                    <div key={step.label} className="space-y-1.5">
                      <p className={TYPE_EYEBROW}>{step.label}</p>
                      <p className={TYPE_CARD_TITLE}>{step.title}</p>
                      <p className={TYPE_SMALL}>{step.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 5. Quiet Close Band & Sources Footer (Warm Stone #e3dcdc) */}
      <footer className="w-full border-t border-[#181716]/10 bg-[#e3dcdc] py-14 text-[#181716] sm:py-16">
        <div className="mx-auto max-w-[1180px] px-6 lg:px-8">
          <div className="max-w-[740px] space-y-10">
            <div className="space-y-4 border border-[#cbc4c4] bg-white p-6 sm:p-8">
              <p className={TYPE_EYEBROW}>Email {senderFirstName}</p>
              <p className={TYPE_BODY}>
                {brief.closeNote ??
                  `Easier to just reply? Write to ${senderFirstName} directly.`}
              </p>
              <a
                href={`mailto:${brief.senderEmail}`}
                className="inline-flex items-center rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-5 py-2.5 text-sm font-semibold text-[#181716] transition-colors hover:bg-white"
              >
                {brief.senderEmail}
              </a>
            </div>

            {brief.sources.length > 0 && (
              <div className="space-y-2 border-t border-[#181716]/10 pt-6">
                <p className={TYPE_EYEBROW}>Sources</p>
                <div className="space-y-1.5">
                  {brief.sources.map((source) => (
                    <p key={source.marker} className={TYPE_SMALL}>
                      <span className="mr-1.5 font-semibold text-[#181716]">
                        {source.marker}
                      </span>
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#181716] underline decoration-[#fc66a7] underline-offset-4 transition-colors hover:decoration-[#181716]"
                      >
                        {source.label}
                      </a>
                    </p>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2 border-t border-[#181716]/10 pt-6">
              <p className={TYPE_SMALL}>
                Your notes stay between us. We don’t share them, we don’t
                publish them, and we don’t put you on a mailing list.
              </p>
              <p className={TYPE_SMALL}>
                Private link · Not listed on Google · Committed Citizens
              </p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
