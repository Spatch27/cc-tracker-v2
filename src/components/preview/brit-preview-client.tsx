"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Moon,
  Send,
  Sun,
} from "lucide-react";

type CardReaction = "spot_on" | "not_quite" | "different_priority";
type CardResponseMode = "reaction" | "open_answer";

interface BriefCard {
  id: string;
  tag: string;
  title: string;
  responseMode: CardResponseMode;
  publicFactLabel: string;
  publicFact: string;
  hunchLabel?: string;
  hunch?: string;
}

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

const BRIEF_CARDS: readonly BriefCard[] = [
  {
    id: "two-speeds",
    tag: "Public fact + hunch",
    title: "Two markets moving at different speeds",
    responseMode: "reaction",
    publicFactLabel: "What’s public",
    publicFact:
      "Brit Re third-party premiums in Bermuda grew 69.8% to $150.6m in H1 2026 while London specialty rates softened an average of 4.8% in FY25.¹",
    hunchLabel: "Our hunch",
    hunch:
      "Turning specialist underwriting knowledge into sharp material for brokers across both London lead lines and expanding Bermuda lines probably stretches a lean marketing team across two very different speeds.",
  },
  {
    id: "disciplined-ai",
    tag: "Public fact + hunch",
    title: "Disciplined AI in a broker-led market",
    responseMode: "reaction",
    publicFactLabel: "What’s public",
    publicFact:
      "Brit’s reporting highlights data and AI across underwriting, claims, and actuarial — and at FP Live you pushed for sensible, service-led use of AI in marketing rather than noise.²",
    hunchLabel: "Our hunch",
    hunch:
      "Generic AI drafts add editing drag and sign-off risk in specialty insurance. The real win is usually speeding up how technical underwriting insight gets onto the page without pulling underwriters off the box.",
  },
  {
    id: "team-setup",
    tag: "Open question",
    title: "How the team is set up",
    responseMode: "open_answer",
    publicFactLabel: "What we can’t see from outside",
    publicFact:
      "As Bermuda scales alongside established London lines under Martin Thompson’s Focus and Simplification pillars, does marketing still run as one shared team — or are the two sides starting to ask for different things?",
  },
] as const;

const CARD_REACTION_LABELS: Record<CardReaction, string> = {
  spot_on: "Spot on",
  not_quite: "Not quite",
  different_priority: "Different priority",
};

const INITIAL_MESSAGES: ChatMessage[] = [
  {
    role: "agent",
    text: "If you’d like to add a bit of context on how Brit’s team is set up, correct anything above, or ask how we work, just reply below. Anything you share goes straight to Tim.",
  },
];

export function BritPreviewClient({
  viewerName,
}: {
  viewerName: string | null;
}) {
  const [dark, setDark] = useState(false);

  // Live co-editing state for the 3 cards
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

  // Focus captured naturally via the Voice / Text agent
  const [biggestDrag, setBiggestDrag] = useState<string | null>(null);

  // Interactive text assistant demo state
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES);
  const [chatInput, setChatInput] = useState("");
  const [agentBreakfastOffer, setAgentBreakfastOffer] = useState(false);

  // Collapsible 6-week peek
  const [showSixWeeks, setShowSixWeeks] = useState(false);

  // London CMO Breakfast interest state
  const [breakfastOpen, setBreakfastOpen] = useState(false);
  const [breakfastSubmitted, setBreakfastSubmitted] = useState(false);
  const [breakfastTopic, setBreakfastTopic] = useState("");
  const [breakfastName, setBreakfastName] = useState("");
  const [breakfastEmail, setBreakfastEmail] = useState("");

  const sharpenedCount = Object.keys(feedbackByCard).length;
  const profileCount = biggestDrag ? 1 : 0;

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
  const inactivePillClass = dark
    ? "text-[#8b95a7] hover:text-[#f4f6fb]"
    : "text-[#5c626f] hover:text-[#14171f]";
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

  function runDemoPrompt(
    promptKey: "signoff" | "ai_priority" | "how_we_work",
  ) {
    setAgentBreakfastOffer(false);

    if (promptKey === "signoff") {
      setMessages((prev) => [
        ...prev,
        {
          role: "user",
          text: "We already have a Brit Re lead — sign-off speed is the real headache.",
        },
        {
          role: "agent",
          text: "Thanks — I’ve updated the notes above and noted technical sign-offs as the focus. Where do drafts usually sit longest: with underwriters, compliance, or agency handoffs?",
          updatedBadge: "Updated Card 1, Card 3 & focus",
        },
      ]);
      setFeedbackByCard((prev) => ({
        ...prev,
        "two-speeds": {
          reaction: "not_quite",
          note: "Real headache is technical sign-off speed rather than two-speed stretch.",
          via: "chat",
        },
        "team-setup": {
          note: "Dedicated Brit Re lead already in place.",
          via: "chat",
        },
      }));
      setBiggestDrag("Technical sign-offs");
      return;
    }

    if (promptKey === "ai_priority") {
      setMessages((prev) => [
        ...prev,
        {
          role: "user",
          text: "Our main 2027 priority is making AI useful without adding noise.",
        },
        {
          role: "agent",
          text: "That matches what you said at FP Live. I’ve noted disciplined AI workflows as your focus above. What’s holding that back most right now — tooling, team confidence, or agreeing clear review rules?",
          updatedBadge: "Focus noted: Disciplined AI workflows",
        },
      ]);
      setBiggestDrag("Disciplined AI workflows");
      return;
    }

    setMessages((prev) => [
      ...prev,
      {
        role: "user",
        text: "How do you usually work with a team like ours?",
      },
      {
        role: "agent",
        text: "We don’t take over the marketing — we support the team doing the work across team, process, tech, and data. For example, in a regulated home security business we worked with before starting Committed Citizens, fixing the sign-off process cut campaign turnaround from three weeks to six days. Happy to share more context on whatever feels most relevant to Brit.",
      },
    ]);
  }

  function handleChatSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const raw = chatInput.trim();
    if (!raw) return;
    setChatInput("");
    setAgentBreakfastOffer(false);

    const lower = raw.toLowerCase();
    let reply =
      "Good point — I’m only grounded in the public notes on this brief and how Committed Citizens works, so I won’t guess at Brit’s internals. I can pass this straight to Tim if you’d like, or you can update any card above directly.";
    let badge: string | undefined;

    if (lower.includes("price") || lower.includes("cost") || lower.includes("fee") || lower.includes("budget")) {
      reply =
        "I don’t quote pricing or commercial terms — Tim will happily talk through what a sensible starting scope looks like directly.";
    } else if (lower.includes("breakfast") || lower.includes("london") || lower.includes("event")) {
      reply =
        "The London CMO Breakfasts are small, off-the-record tables of 12–14 CMOs — no pitches, no slides. The next one is planned for Q1 2027. You can note interest right below.";
      setAgentBreakfastOffer(true);
    } else if (lower.includes("sign") || lower.includes("approval") || lower.includes("compliance") || lower.includes("review")) {
      reply =
        "I’ve noted technical sign-offs as your focus above. Where do drafts usually stall longest — with underwriters, compliance, or agency handoffs?";
      setBiggestDrag("Technical sign-offs");
      badge = "Focus noted: Technical sign-offs";
    } else if (lower.includes("bermuda") || lower.includes("brit re") || lower.includes("dedicated")) {
      reply =
        "Got it — I’ve marked that note as updated on the team card so Tim sees the right picture straight away. What’s the biggest thing competing for your team’s time heading into 2027?";
      setFeedbackByCard((prev) => ({
        ...prev,
        "team-setup": {
          note: raw,
          via: "chat",
        },
      }));
      badge = "Updated Card 3 from your reply";
    } else if (lower.includes("team") || lower.includes("process") || lower.includes("tech") || lower.includes("data") || lower.includes("setup") || lower.includes("set up")) {
      reply =
        "That’s right in our wheelhouse — we support the team doing the work across team, process, tech, and data rather than taking over the marketing. Which of those four feels clunkiest for your team right now?";
    } else if (lower.includes("priority") || lower.includes("priorities") || lower.includes("2027")) {
      reply =
        "Useful to hear — I’ve kept that in mind for Tim. Is the main challenge getting leadership alignment, freeing up team bandwidth, or tightening how data and tools support the work?";
    } else if (lower.includes("ai")) {
      reply =
        "On AI, our view matches what you said publicly: faster generic drafts usually create more editing work than they save. Is the bottleneck today tooling, team confidence, or review rules?";
      setBiggestDrag("Disciplined AI workflows");
      badge = "Focus noted: Disciplined AI workflows";
    }

    setMessages((prev) => [
      ...prev,
      { role: "user", text: raw },
      { role: "agent", text: reply, updatedBadge: badge },
    ]);
  }

  function handleBreakfastSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBreakfastSubmitted(true);
  }

  return (
    <div className={`min-h-screen w-full transition-colors duration-200 ${shellClass}`}>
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
            <span>
              Founder Preview · Private to Tim &amp; Ben
              {viewerName ? ` (${viewerName})` : ""}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <nav
              aria-label="Preview switcher"
              className={`inline-flex items-center rounded-md border p-0.5 ${cardClass}`}
            >
              <Link
                href="/preview"
                className={`rounded px-2 py-0.5 font-medium transition-colors ${inactivePillClass}`}
              >
                All previews
              </Link>
              <Link
                href="/preview/brewdog"
                className={`rounded px-2 py-0.5 font-medium transition-colors ${inactivePillClass}`}
              >
                BrewDog (Ben’s)
              </Link>
              <Link
                href="/preview/brit"
                aria-current="page"
                className={`rounded px-2 py-0.5 font-medium transition-colors ${activePillClass}`}
              >
                Brit (Tim’s)
              </Link>
            </nav>

            <button
              type="button"
              onClick={() => setDark((prev) => !prev)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${cardClass}`}
              aria-label={dark ? "Switch to light paper theme" : "Switch to dark theme"}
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
      </div>

      <main className="mx-auto max-w-3xl space-y-12 px-4 py-10 sm:space-y-14 sm:px-6 sm:py-16">
        {/* 1. Calm Opening + Live Working-Picture Status Strip */}
        <header className="space-y-6">
          <div
            className={`flex flex-wrap items-center justify-between gap-2 text-xs ${mutedClass}`}
          >
            <span className="uppercase tracking-wider">
              Committed Citizens · Live Working Brief for Brit
            </span>
            <span>From Tim Burley</span>
          </div>

          <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            Growing in Bermuda while London softens
          </h1>

          <div className="max-w-2xl space-y-3 text-[15px] leading-relaxed sm:text-base">
            <p>
              Lois — we’re not here to do Brit’s marketing. We support the teams
              that do the work — across team, process, tech, and data — so they
              can do the best work of their careers.
            </p>
            <p className={mutedClass}>
              Rather than sending a credentials deck, we put together a short
              outside-in picture of Brit from public sources. Parts of it will
              be slightly off — click any note to sharpen it, or tell us how
              you’re set up below.
            </p>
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
                  ? `Updated from your view · ${sharpenedCount} of ${BRIEF_CARDS.length} notes updated`
                  : `${BRIEF_CARDS.length} outside-in notes · 0 updated yet`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {biggestDrag && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-medium ${cardClass}`}
                >
                  Focus: {biggestDrag}
                </span>
              )}
              {!biggestDrag && (
                <span className={mutedClass}>
                  Updates live as you click or reply
                </span>
              )}
            </div>
          </div>
        </header>

        {/* 2. Interactive "What We Think We Know" (Co-Editable Cards) */}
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
            {BRIEF_CARDS.map((card, idx) => {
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
                        {card.publicFactLabel}
                      </p>
                      <p>{card.publicFact}</p>
                    </div>
                    {card.hunch && (
                      <div>
                        <p className={`mb-0.5 text-xs font-medium ${mutedClass}`}>
                          {card.hunchLabel}
                        </p>
                        <p className={mutedClass}>{card.hunch}</p>
                      </div>
                    )}
                  </div>

                  {/* Live attached correction / answer */}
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
                              id={`answer-${card.id}`}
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
                      {/* Reaction chips */}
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

                      {/* Inline 1-line correction box */}
                      {isEditing && (
                        <div
                          className={`space-y-3 rounded-lg border p-3.5 ${subtleCardClass}`}
                        >
                          <label
                            htmlFor={`note-${card.id}`}
                            className={`block text-xs ${mutedClass}`}
                          >
                            Optional — add a line to sharpen this note
                          </label>
                          <input
                            id={`note-${card.id}`}
                            type="text"
                            value={draftNote}
                            onChange={(e) => setDraftNote(e.target.value)}
                            placeholder="e.g. We actually have a dedicated Brit Re lead already…"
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

          {/* Subtle source footnotes */}
          <div className={`space-y-1 pt-1 text-xs ${mutedClass}`}>
            <p>
              ¹ Brit Group FY2025 &amp; H1 2026 interim reporting (
              <a
                href="https://www.britinsurance.com/"
                target="_blank"
                rel="noreferrer"
                className={`${linkClass} hover:underline`}
              >
                britinsurance.com
              </a>{" "}
              — replace with canonical results URL before sharing).
            </p>
            <p>
              ² Financial Promoter <em>FP Live</em> (
              <a
                href="https://www.financialpromoter.co.uk/"
                target="_blank"
                rel="noreferrer"
                className={`${linkClass} hover:underline`}
              >
                financialpromoter.co.uk
              </a>{" "}
              — replace with canonical article URL before sharing).
            </p>
          </div>
        </section>

        {/* 3. Add context, set us straight, or ask a question */}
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
            {/* Conversation log */}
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

            {agentBreakfastOffer && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href="#breakfast-card"
                  onClick={() => setBreakfastOpen(true)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-opacity hover:opacity-90 ${activePillClass}`}
                >
                  Note my interest for Q1 London breakfast
                </a>
              </div>
            )}

            {/* Text input */}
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

            {/* Three tagged starter chips */}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => runDemoPrompt("signoff")}
                className={`cursor-pointer rounded-lg border px-3 py-2 text-left text-xs transition-colors ${subtleCardClass} hover:opacity-85`}
              >
                <span className="mr-1.5 font-semibold">Set us straight:</span>
                “We already have a Brit Re lead — sign-off speed is the real headache.”
              </button>
              <button
                type="button"
                onClick={() => runDemoPrompt("ai_priority")}
                className={`cursor-pointer rounded-lg border px-3 py-2 text-left text-xs transition-colors ${subtleCardClass} hover:opacity-85`}
              >
                <span className="mr-1.5 font-semibold">Add context:</span>
                “Our main 2027 priority is making AI useful without adding noise.”
              </button>
              <button
                type="button"
                onClick={() => runDemoPrompt("how_we_work")}
                className={`cursor-pointer rounded-lg border px-3 py-2 text-left text-xs transition-colors ${subtleCardClass} hover:opacity-85`}
              >
                <span className="mr-1.5 font-semibold">Ask a question:</span>
                “How do you usually work with a team like ours?”
              </button>
            </div>
          </div>

          <p className={`text-xs ${mutedClass}`}>
            Founder preview — responses are simulated here; live version routes
            to <code>/reviews</code>.
          </p>
        </section>

        {/* 4. Why We Think We Could Help (Real Proof + Collapsible 6-Week Peek) */}
        <section
          aria-labelledby="proof-heading"
          className={`space-y-5 border-t pt-10 ${dividerClass}`}
        >
          <div className="max-w-2xl space-y-2">
            <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
              Why we think we could help
            </p>
            <h2 id="proof-heading" className="text-xl font-semibold">
              How this looked in another regulated business
            </h2>
            <p className={`text-sm leading-relaxed ${mutedClass}`}>
              Before starting Committed Citizens, we worked with a home security
              business where personalised campaigns kept stalling in review.
              Writing copy faster didn’t help — agreeing one clear sign-off
              flow upfront cut turnaround from{" "}
              <strong className={dark ? "text-[#f4f6fb]" : "text-[#14171f]"}>
                three weeks to six days
              </strong>
              , with thorough checks still intact.{" "}
              <span className="italic">
                (Founder note: swap for another real B2B story if preferred.)
              </span>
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
                <ChevronUp className={`h-4 w-4 ${mutedClass}`} aria-hidden="true" />
              ) : (
                <ChevronDown className={`h-4 w-4 ${mutedClass}`} aria-hidden="true" />
              )}
            </button>

            {showSixWeeks && (
              <div
                className={`grid grid-cols-1 gap-4 border-t p-5 sm:grid-cols-3 ${softDividerClass}`}
              >
                <div className="space-y-1">
                  <p className={`font-mono text-xs ${mutedClass}`}>Weeks 1–2</p>
                  <p className="text-sm font-semibold">See where time goes</p>
                  <p className={`text-xs leading-relaxed ${mutedClass}`}>
                    Short conversations tracing a few recent broker pieces from
                    first idea to sign-off.
                  </p>
                </div>
                <div className="space-y-1">
                  <p className={`font-mono text-xs ${mutedClass}`}>Weeks 3–4</p>
                  <p className="text-sm font-semibold">Build one simple flow</p>
                  <p className={`text-xs leading-relaxed ${mutedClass}`}>
                    Agree a quick capture and human-checked drafting process
                    that doesn’t pull underwriters off the box.
                  </p>
                </div>
                <div className="space-y-1">
                  <p className={`font-mono text-xs ${mutedClass}`}>Weeks 5–6</p>
                  <p className="text-sm font-semibold">Test it on live work</p>
                  <p className={`text-xs leading-relaxed ${mutedClass}`}>
                    Run two real updates through it, iron out any bumps, and
                    hand it over cleanly to your team.
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 5. Quiet Close: London CMO Breakfast + Direct to Tim */}
        <footer className={`space-y-8 border-t pt-10 ${dividerClass}`}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* London CMO Breakfast */}
            <div
              id="breakfast-card"
              className={`space-y-3 rounded-xl border p-5 ${cardClass} ${
                breakfastSubmitted ? successBorderClass : ""
              }`}
            >
              <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
                London CMO Breakfast
              </p>
              <p className="text-sm leading-relaxed">
                Small, off-the-record tables of 12–14 CMOs comparing notes on
                things like this. Next London table: <strong>Q1 2027</strong>.
              </p>

              {!breakfastOpen && !breakfastSubmitted && (
                <button
                  type="button"
                  onClick={() => setBreakfastOpen(true)}
                  className={`cursor-pointer rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${subtleCardClass} hover:opacity-85`}
                >
                  Let me know about the next London table
                </button>
              )}

              {breakfastOpen && !breakfastSubmitted && (
                <form onSubmit={handleBreakfastSubmit} className="space-y-2.5 pt-1">
                  <input
                    type="text"
                    value={breakfastTopic}
                    onChange={(e) => setBreakfastTopic(e.target.value)}
                    placeholder="Any topic you’d want on the table? (optional)"
                    className={`w-full rounded-lg border px-3 py-1.5 text-xs outline-none ${inputClass}`}
                  />
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      value={breakfastName}
                      onChange={(e) => setBreakfastName(e.target.value)}
                      placeholder="Your name"
                      className={`w-full rounded-lg border px-3 py-1.5 text-xs outline-none ${inputClass}`}
                    />
                    <input
                      type="email"
                      value={breakfastEmail}
                      onChange={(e) => setBreakfastEmail(e.target.value)}
                      placeholder="Work email"
                      className={`w-full rounded-lg border px-3 py-1.5 text-xs outline-none ${inputClass}`}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setBreakfastOpen(false)}
                      className={`cursor-pointer text-xs hover:underline ${mutedClass}`}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium ${activePillClass}`}
                    >
                      Register interest
                    </button>
                  </div>
                </form>
              )}

              {breakfastSubmitted && (
                <div className={`space-y-1 text-xs ${successTextClass}`}>
                  <p className="inline-flex items-center gap-1.5 font-medium">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Interest noted for Q1 2027 London table.
                  </p>
                  <p className={mutedClass}>
                    Preview only — in the live version this enters /reviews
                    rather than auto-confirming a seat.
                  </p>
                </div>
              )}
            </div>

            {/* Direct to Tim */}
            <div className={`space-y-3 rounded-xl border p-5 ${cardClass}`}>
              <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
                Email Tim
              </p>
              <p className="text-sm leading-relaxed">
                Easier to just reply? Write to Tim directly.
              </p>
              <a
                href="mailto:tim@committedcitizens.co.uk"
                className={`inline-block text-sm font-medium hover:underline ${linkClass}`}
              >
                tim@committedcitizens.co.uk
              </a>
            </div>
          </div>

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
