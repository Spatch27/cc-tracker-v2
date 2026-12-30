"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Mic,
  Moon,
  Send,
  Sparkles,
  Sun,
} from "lucide-react";

type CardReaction = "spot_on" | "not_quite" | "different_priority";
type AgentMode = "voice" | "text";

interface BriefCard {
  id: string;
  tag: string;
  title: string;
  publicFactLabel: string;
  publicFact: string;
  hunchLabel?: string;
  hunch?: string;
}

interface CardFeedback {
  reaction: CardReaction;
  note: string;
  via: "click" | "voice";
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

const TEAM_SIZES = ["Under 10", "10–25", "25+"] as const;
const DRAG_OPTIONS = [
  "Underwriter time",
  "Technical sign-offs",
  "London & Bermuda alignment",
  "Making AI genuinely useful",
  "Something else",
] as const;

const INITIAL_MESSAGES: ChatMessage[] = [
  {
    role: "agent",
    text: "Hi Lois — I’m a preview of Committed Citizens’ working-brief agent. I only know the public notes on this page and how Tim and Ben work. Tell me what’s off, ask how we’d help, or ask about the London breakfasts.",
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
  const [feedbackByCard, setFeedbackByCard] = useState<
    Record<string, CardFeedback>
  >({});

  // Progressive profiling state
  const [teamSize, setTeamSize] = useState<string | null>(null);
  const [biggestDrag, setBiggestDrag] = useState<string | null>(null);

  // Interactive Voice / Text agent demo state
  const [agentMode, setAgentMode] = useState<AgentMode>("voice");
  const [listening, setListening] = useState(false);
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
  const profileCount = (teamSize ? 1 : 0) + (biggestDrag ? 1 : 0);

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

  function runDemoPrompt(promptKey: "signoff" | "help" | "breakfast") {
    setListening(false);
    setAgentBreakfastOffer(false);

    if (promptKey === "signoff") {
      setMessages((prev) => [
        ...prev,
        {
          role: "user",
          text: "We already have a dedicated Brit Re lead — our real headache is technical sign-off speed.",
        },
        {
          role: "agent",
          text: "Helpful correction — I’ve updated the team card and flagged technical sign-offs as the main drag heading into 2027. I’ll keep that in the note for Tim so you don’t have to repeat yourself.",
          updatedBadge: "Updated Card 1, Card 3 & profile",
        },
      ]);
      setFeedbackByCard((prev) => ({
        ...prev,
        "two-speeds": {
          reaction: "not_quite",
          note: "Real headache is technical sign-off speed rather than two-speed stretch.",
          via: "voice",
        },
        "team-setup": {
          reaction: "not_quite",
          note: "Dedicated Brit Re lead already in place.",
          via: "voice",
        },
      }));
      setBiggestDrag("Technical sign-offs");
      return;
    }

    if (promptKey === "help") {
      setMessages((prev) => [
        ...prev,
        {
          role: "user",
          text: "How would you actually help with something like that?",
        },
        {
          role: "agent",
          text: "In a regulated home security business we worked with before starting Committed Citizens, personalised campaigns went from three weeks to six days by agreeing one clear sign-off flow upfront — not by throwing more AI copy at the team. Anything specific to Brit, or pricing, is always best discussed directly with Tim.",
        },
      ]);
      return;
    }

    setMessages((prev) => [
      ...prev,
      {
        role: "user",
        text: "Tell me about your London CMO Breakfasts.",
      },
      {
        role: "agent",
        text: "They’re small, off-the-record tables of around 12–14 senior marketing leaders comparing notes on things like this — no pitches, no slides. The next London table is planned for Q1 2027. Would you like me to note your interest below?",
      },
    ]);
    setAgentBreakfastOffer(true);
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
        "I’ve noted technical sign-offs as the main drag in your working picture above. Before starting Committed Citizens, Tim and Ben helped a regulated home security business cut campaign turnaround from three weeks to six days by fixing the review flow upfront.";
      setBiggestDrag("Technical sign-offs");
      badge = "Updated profile: Technical sign-offs";
    } else if (lower.includes("bermuda") || lower.includes("brit re") || lower.includes("dedicated")) {
      reply =
        "Got it — I’ve marked that note as updated on the team card so Tim sees the right picture straight away.";
      setFeedbackByCard((prev) => ({
        ...prev,
        "team-setup": {
          reaction: "not_quite",
          note: raw,
          via: "voice",
        },
      }));
      badge = "Updated Card 3 from your reply";
    } else if (lower.includes("ai")) {
      reply =
        "On AI, our view matches what you said publicly: faster generic drafts usually create more editing work than they save. It only pays off when there’s a clear human-checked flow around it.";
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

          <p className="max-w-2xl text-[15px] leading-relaxed sm:text-base">
            Lois — rather than sending another credentials deck, we put together
            a short working picture of Brit from public sources. It’s an
            outside-in view, so parts of it will be slightly off. Click any card
            to sharpen it, tell us where we’ve missed the mark, or talk it
            through with our agent below.
          </p>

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
                  ? `Updated from your view · ${sharpenedCount} of ${BRIEF_CARDS.length} notes sharpened`
                  : `${BRIEF_CARDS.length} outside-in notes · 0 sharpened yet`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {teamSize && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-medium ${cardClass}`}
                >
                  Team: {teamSize}
                </span>
              )}
              {biggestDrag && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-medium ${cardClass}`}
                >
                  Focus: {biggestDrag}
                </span>
              )}
              {!teamSize && !biggestDrag && (
                <span className={mutedClass}>
                  Updates live as you click or talk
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
              const isEditing = editingCardId === card.id;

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
                        {fb.via === "voice"
                          ? "Updated via voice"
                          : "Updated by you"}
                        {" · "}
                        {CARD_REACTION_LABELS[fb.reaction]}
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

                  {/* Live attached correction / note */}
                  {fb && fb.note && !isEditing && (
                    <div
                      className={`rounded-lg border px-4 py-2.5 text-sm ${successBorderClass} ${successBgClass}`}
                    >
                      <p className={`text-xs font-medium ${successTextClass}`}>
                        {fb.via === "voice" ? "Your voice note" : "Your note"}
                      </p>
                      <p className="mt-0.5">“{fb.note}”</p>
                    </div>
                  )}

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
                    {fb && !isEditing && (
                      <button
                        type="button"
                        onClick={() => openCardEditor(card.id, fb.reaction)}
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

        {/* 3. Lightweight Progressive Profiling */}
        <section
          aria-labelledby="profile-heading"
          className={`space-y-5 rounded-xl border p-5 sm:p-6 ${cardClass}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <h2 id="profile-heading" className="text-base font-semibold">
                Help us sharpen the picture
              </h2>
              <p className={`text-xs sm:text-sm ${mutedClass}`}>
                Optional — two quick clicks so any follow-up actually fits Brit.
              </p>
            </div>
            {(teamSize || biggestDrag) && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-medium ${successTextClass}`}
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Saved to preview
              </span>
            )}
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <p className={`text-xs font-medium ${mutedClass}`}>
                Marketing team size
              </p>
              <div className="flex flex-wrap gap-2">
                {TEAM_SIZES.map((size) => {
                  const active = teamSize === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() =>
                        setTeamSize((prev) => (prev === size ? null : size))
                      }
                      className={`cursor-pointer rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? `${activePillClass} border-transparent`
                          : `${subtleCardClass} hover:opacity-85`
                      }`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className={`text-xs font-medium ${mutedClass}`}>
                Biggest drag heading into 2027
              </p>
              <div className="flex flex-wrap gap-2">
                {DRAG_OPTIONS.map((opt) => {
                  const active = biggestDrag === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() =>
                        setBiggestDrag((prev) => (prev === opt ? null : opt))
                      }
                      className={`cursor-pointer rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? `${activePillClass} border-transparent`
                          : `${subtleCardClass} hover:opacity-85`
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {(teamSize || biggestDrag) && (
            <p className={`font-mono text-xs ${mutedClass}`}>
              Simulated: queued for Tim in Tracker /reviews (never auto-writes
              to Folk CRM).
            </p>
          )}
        </section>

        {/* 4. Interactive Voice & Text Agent Preview */}
        <section
          aria-labelledby="agent-heading"
          className={`space-y-5 border-t pt-10 ${dividerClass}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-xl space-y-1.5">
              <p
                className={`inline-flex items-center gap-1.5 text-xs uppercase tracking-wider ${mutedClass}`}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Interactive Agent Preview · Voice &amp; Text
              </p>
              <h2 id="agent-heading" className="text-xl font-semibold">
                Talk it through instead of filling in forms
              </h2>
              <p className={`text-xs leading-relaxed sm:text-sm ${mutedClass}`}>
                Grounded only in this public brief and how Committed Citizens
                works — no pricing quotes, no internal data. In the live
                version, voice is opt-in and only transcribed if you start a
                session.
              </p>
            </div>

            <div
              className={`inline-flex rounded-lg border p-1 text-xs ${cardClass}`}
              role="tablist"
              aria-label="Choose voice or text mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={agentMode === "voice"}
                onClick={() => setAgentMode("voice")}
                className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 font-medium transition-colors ${
                  agentMode === "voice" ? activePillClass : inactivePillClass
                }`}
              >
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                Voice
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={agentMode === "text"}
                onClick={() => setAgentMode("text")}
                className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 font-medium transition-colors ${
                  agentMode === "text" ? activePillClass : inactivePillClass
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                Type instead
              </button>
            </div>
          </div>

          <div className={`space-y-4 rounded-xl border p-5 sm:p-6 ${cardClass}`}>
            {agentMode === "voice" && (
              <div
                className={`flex flex-col items-start justify-between gap-4 border-b pb-4 sm:flex-row sm:items-center ${softDividerClass}`}
              >
                <div className="flex items-center gap-3.5">
                  <button
                    type="button"
                    onClick={() => setListening((prev) => !prev)}
                    className={`inline-flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${
                      listening
                        ? "bg-[#15803d] text-white"
                        : activePillClass
                    }`}
                    aria-label={
                      listening
                        ? "Stop simulated listening"
                        : "Start simulated voice session"
                    }
                  >
                    <Mic className="h-5 w-5" aria-hidden="true" />
                  </button>
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium">
                      {listening
                        ? "Simulated mic listening — click a prompt below"
                        : "Try a simulated voice prompt"}
                    </p>
                    <p className={`text-xs ${mutedClass}`}>
                      Preview only — real audio stays off until Phase 2. Watch
                      the cards above update live.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Quick demo prompts */}
            <div className="space-y-2">
              <p className={`text-xs ${mutedClass}`}>Try asking:</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => runDemoPrompt("signoff")}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 text-left text-xs font-medium transition-colors ${subtleCardClass} hover:opacity-85`}
                >
                  “We already have a Brit Re lead — sign-off speed is the real headache.”
                </button>
                <button
                  type="button"
                  onClick={() => runDemoPrompt("help")}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 text-left text-xs font-medium transition-colors ${subtleCardClass} hover:opacity-85`}
                >
                  “How would you actually help?”
                </button>
                <button
                  type="button"
                  onClick={() => runDemoPrompt("breakfast")}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 text-left text-xs font-medium transition-colors ${subtleCardClass} hover:opacity-85`}
                >
                  “Tell me about your London CMO Breakfasts.”
                </button>
              </div>
            </div>

            {/* Conversation log */}
            <div className="space-y-3 pt-1">
              {messages.map((m, i) => (
                <div
                  key={i}
                  className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${
                    m.role === "user"
                      ? `ml-auto max-w-[85%] ${subtleCardClass}`
                      : `max-w-[92%] ${cardClass}`
                  }`}
                >
                  <p
                    className={`mb-1 text-xs font-medium ${mutedClass}`}
                  >
                    {m.role === "user" ? "You" : "Committed Citizens agent"}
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

            {/* Working text chat input */}
            <form
              onSubmit={handleChatSubmit}
              className={`flex items-center gap-2 border-t pt-4 ${softDividerClass}`}
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask a question or test a guardrail (e.g. “What do you charge?”)…"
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
          </div>
        </section>

        {/* 5. Why We Think We Could Help (Real Proof + Collapsible 6-Week Peek) */}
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

        {/* 6. Quiet Close: London CMO Breakfast + Direct to Tim */}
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
