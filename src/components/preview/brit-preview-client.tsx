"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Send,
} from "lucide-react";
import { CcBrandHeader } from "@/components/preview/cc-brand-header";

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

  const [biggestDrag, setBiggestDrag] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES);
  const [chatInput, setChatInput] = useState("");
  const [agentBreakfastOffer, setAgentBreakfastOffer] = useState(false);
  const [showSixWeeks, setShowSixWeeks] = useState(false);

  const [breakfastOpen, setBreakfastOpen] = useState(false);
  const [breakfastSubmitted, setBreakfastSubmitted] = useState(false);
  const [breakfastTopic, setBreakfastTopic] = useState("");
  const [breakfastName, setBreakfastName] = useState("");
  const [breakfastEmail, setBreakfastEmail] = useState("");

  const updatedCount = Object.keys(feedbackByCard).length;
  const hasUpdates = updatedCount > 0 || Boolean(biggestDrag);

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
      "Thanks for sharing that. I’ve noted it for Tim so he sees it directly. Feel free to sharpen any of the notes above or email him directly below.";
    let badge: string | undefined;

    if (
      lower.includes("price") ||
      lower.includes("cost") ||
      lower.includes("fee") ||
      lower.includes("budget")
    ) {
      reply =
        "Tim will happily talk through scope and fees directly. Drop him a line below or at tim@committedcitizens.co.uk.";
    } else if (
      lower.includes("breakfast") ||
      lower.includes("london") ||
      lower.includes("event")
    ) {
      reply =
        "The London CMO Breakfasts are small, off-the-record tables of 12–14 CMOs — no pitches, no slides. The next one is planned for Q1 2027. You can note interest right below.";
      setAgentBreakfastOffer(true);
    } else if (
      lower.includes("sign") ||
      lower.includes("approval") ||
      lower.includes("compliance") ||
      lower.includes("review")
    ) {
      reply =
        "I’ve noted technical sign-offs as your focus above. Where do drafts usually stall longest — with underwriters, compliance, or agency handoffs?";
      setBiggestDrag("Technical sign-offs");
      badge = "Focus noted: Technical sign-offs";
    } else if (
      lower.includes("bermuda") ||
      lower.includes("brit re") ||
      lower.includes("dedicated")
    ) {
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
    } else if (
      lower.includes("team") ||
      lower.includes("process") ||
      lower.includes("tech") ||
      lower.includes("data") ||
      lower.includes("setup") ||
      lower.includes("set up")
    ) {
      reply =
        "That’s right in our wheelhouse — we support the team doing the work across team, process, tech, and data rather than taking over the marketing. Which of those four feels clunkiest for your team right now?";
    } else if (
      lower.includes("priority") ||
      lower.includes("priorities") ||
      lower.includes("2027")
    ) {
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
            <span className="text-[#cbc4c4]">
              Founder Preview · Private to Tim &amp; Ben
              {viewerName ? ` (${viewerName})` : ""}
            </span>
          </div>

          <nav
            aria-label="Preview switcher"
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#e3dcdc]/25 p-0.5"
          >
            <Link
              href="/preview"
              className="rounded-[3px] px-2.5 py-1 font-medium text-[#e3dcdc] transition-colors hover:bg-[#e3dcdc]/15"
            >
              All previews
            </Link>
            <Link
              href="/preview/brewdog"
              className="rounded-[3px] px-2.5 py-1 font-medium text-[#e3dcdc] transition-colors hover:bg-[#e3dcdc]/15"
            >
              BrewDog (Ben’s)
            </Link>
            <Link
              href="/preview/brit"
              aria-current="page"
              className="rounded-[3px] bg-[#ffeb3e] px-2.5 py-1 font-semibold text-[#181716]"
            >
              Brit (Tim’s)
            </Link>
          </nav>
        </div>
      </div>

      {/* Committed Citizens Brand Header + Pink Accent Bar */}
      <CcBrandHeader />
      <div className="h-1 w-full bg-[#fc66a7]" aria-hidden="true" />

      {/* 1. Editorial Dossier Hero Band (Warm Stone #e3dcdc) */}
      <section className="w-full bg-[#e3dcdc] text-[#181716]">
        <div className="mx-auto max-w-[1180px] space-y-10 px-6 pb-10 pt-10 lg:px-8 lg:pb-14 lg:pt-14">
          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(19rem,0.8fr)] lg:gap-12">
            {/* Left: Eyebrow, Headline, Positioning */}
            <div className="space-y-5">
              <p className="text-xs font-medium uppercase tracking-[0.18em] text-[#5a5654]">
                Living Working Brief · Private
              </p>

              <h1 className="font-cc-display text-4xl font-bold leading-[0.96] tracking-[-0.025em] [text-wrap:balance] sm:text-5xl lg:text-[3.4rem]">
                Growing in Bermuda while London softens
              </h1>

              <div className="max-w-[60ch] space-y-3 text-base leading-relaxed lg:text-lg">
                <p className="text-[#181716]">
                  Lois — we’re not here to do Brit’s marketing. We support the
                  teams that do the work — across team, process, tech, and data
                  — so they can do the best work of their careers.
                </p>
                <p className="text-[15px] text-[#5a5654] lg:text-base">
                  Rather than sending a credentials deck, we put together a
                  short outside-in picture of Brit from public sources. Parts of
                  it will be slightly off — click any note to sharpen it, or
                  tell us how you’re set up below.
                </p>
              </div>
            </div>

            {/* Right: Sharp 'Prepared for' Dossier Plaque */}
            <aside
              aria-label="Brief details"
              className="border border-[#181716]/15 border-l-4 border-l-[#fc66a7] bg-white p-6"
            >
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#5a5654]">
                Prepared for
              </p>
              <p className="font-cc-display mt-2 text-2xl font-bold leading-tight tracking-[-0.02em] text-[#181716]">
                Brit Insurance
              </p>
              <div className="mt-2 space-y-0.5 text-sm">
                <p className="font-semibold text-[#181716]">Lois Ireson</p>
                <p className="text-[#5a5654]">Chief Marketing Officer</p>
              </div>

              <div className="mt-5 space-y-3 border-t border-[#181716]/10 pt-4 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold uppercase tracking-[0.14em] text-[#5a5654]">
                    From
                  </span>
                  <span className="font-medium text-[#181716]">
                    Tim Burley · Committed Citizens
                  </span>
                </div>

                <div
                  className={`flex flex-wrap items-center justify-between gap-2 border px-3 py-2 ${
                    hasUpdates
                      ? "border-[#181716] bg-[#ffeb3e] text-[#181716]"
                      : "border-[#cbc4c4] bg-[#faf9f8] text-[#181716]"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {hasUpdates ? (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <span
                        className="inline-block h-2 w-2 rounded-full bg-[#fc66a7]"
                        aria-hidden="true"
                      />
                    )}
                    {hasUpdates
                      ? `Updated · ${updatedCount} of ${BRIEF_CARDS.length} notes`
                      : `${BRIEF_CARDS.length} notes · 0 updated yet`}
                  </span>
                  {!hasUpdates && (
                    <span className="text-[#5a5654]">Updates live</span>
                  )}
                </div>

                {biggestDrag && (
                  <p className="text-xs text-[#181716]">
                    <span className="font-semibold">Focus:</span> {biggestDrag}
                  </p>
                )}
              </div>
            </aside>
          </div>

          {/* Bottom Editorial Rule Strip */}
          <dl className="grid grid-cols-1 gap-6 border-y border-[#181716] py-5 sm:grid-cols-3 sm:gap-8">
            <div className="flex flex-col gap-1">
              <dt className="order-2 text-xs font-medium uppercase tracking-[0.06em] text-[#5a5654]">
                working notes
              </dt>
              <dd className="font-cc-display order-1 text-[2rem] font-bold leading-none tabular-nums text-[#181716]">
                {BRIEF_CARDS.length}
              </dd>
            </div>
            <div className="flex flex-col gap-1 sm:border-l sm:border-[#181716]/20 sm:pl-8">
              <dt className="order-2 text-xs font-medium uppercase tracking-[0.06em] text-[#5a5654]">
                to skim or correct
              </dt>
              <dd className="font-cc-display order-1 text-[2rem] font-bold leading-none tabular-nums text-[#181716]">
                2 min
              </dd>
            </div>
            <div className="flex flex-col gap-1 sm:border-l sm:border-[#181716]/20 sm:pl-8">
              <dt className="order-2 text-xs font-medium uppercase tracking-[0.06em] text-[#5a5654]">
                not indexed or shared
              </dt>
              <dd className="font-cc-display order-1 text-[2rem] font-bold leading-none text-[#181716]">
                Private
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* 2. What We Think We Know Band (White #ffffff) */}
      <section
        aria-labelledby="picture-heading"
        className="w-full bg-white py-14 sm:py-20"
      >
        <div className="mx-auto max-w-[1180px] space-y-8 px-6 lg:px-8">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#5a5654]">
              Outside-in picture
            </p>
            <h2
              id="picture-heading"
              className="font-cc-display text-3xl font-bold tracking-[-0.025em] text-[#181716] sm:text-4xl"
            >
              What we think we know
            </h2>
            <p className="text-sm leading-relaxed text-[#5a5654] sm:text-base">
              We’ve kept public facts separate from our hunches and open
              questions. Correct anything that’s out of date or off-target.
            </p>
          </div>

          <div className="space-y-5">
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
                  className={`space-y-5 border border-[#cbc4c4] border-l-4 bg-white p-6 transition-shadow sm:p-8 ${
                    fb ? "border-l-[#181716]" : "border-l-[#fc66a7]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5a5654]">
                        0{idx + 1}
                      </span>
                      <span className="text-xs font-medium uppercase tracking-[0.12em] text-[#5a5654]">
                        {card.tag}
                      </span>
                    </div>

                    {fb && (
                      <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#181716] bg-[#ffeb3e] px-2.5 py-1 text-xs font-semibold text-[#181716]">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        {badgeLabel}
                      </span>
                    )}
                  </div>

                  <h3 className="font-cc-display text-xl font-bold leading-snug tracking-[-0.02em] text-[#181716] sm:text-2xl">
                    {card.title}
                  </h3>

                  <div className="max-w-3xl space-y-4 text-sm leading-relaxed sm:text-[15px]">
                    <div>
                      <p className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-[#5a5654]">
                        {card.publicFactLabel}
                      </p>
                      <p className="text-[#181716]">{card.publicFact}</p>
                    </div>
                    {card.hunch && (
                      <div>
                        <p className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-[#5a5654]">
                          {card.hunchLabel}
                        </p>
                        <p className="text-[#5a5654]">{card.hunch}</p>
                      </div>
                    )}
                  </div>

                  {fb &&
                    fb.note &&
                    (isOpenQuestion ? !isEditingOpen : !isEditing) && (
                      <div className="border-l-4 border-[#ffeb3e] bg-[#faf9f4] px-4 py-3 text-sm text-[#181716]">
                        <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[#5a5654]">
                          {fb.via === "chat"
                            ? "Added from your reply"
                            : isOpenQuestion
                              ? "Your answer"
                              : "Your note"}
                        </p>
                        <p className="mt-1">“{fb.note}”</p>
                      </div>
                    )}

                  {isOpenQuestion ? (
                    <div className="border-t border-[#181716]/10 pt-5">
                      {fb && !isEditingOpen ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-[#5a5654]">
                            Preview only — live version queues in /reviews
                          </span>
                          <button
                            type="button"
                            onClick={() => openOpenAnswerEditor(card.id)}
                            className="cursor-pointer text-xs font-semibold text-[#181716] underline decoration-[#fc66a7] decoration-2 underline-offset-4 hover:decoration-[#181716]"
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
                              className="min-w-0 flex-1 border-0 border-b-2 border-[#181716]/20 bg-transparent px-0 py-2.5 text-sm text-[#181716] placeholder:text-[#5a5654]/75 focus:border-[#fc66a7] focus:outline-none sm:text-[15px]"
                            />
                            <div className="flex shrink-0 items-center gap-3">
                              {fb && isEditingOpen && (
                                <button
                                  type="button"
                                  onClick={() => setEditingOpenCardId(null)}
                                  className="cursor-pointer text-xs font-medium text-[#5a5654] hover:text-[#181716] hover:underline"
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
                          <p className="text-xs text-[#5a5654]">
                            Preview only — live version queues in /reviews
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
                              className={`cursor-pointer rounded-[4px] border px-3.5 py-2 text-xs font-semibold transition-colors ${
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
                            className="ml-auto cursor-pointer text-xs font-semibold text-[#181716] underline decoration-[#fc66a7] decoration-2 underline-offset-4 hover:decoration-[#181716]"
                          >
                            Edit note
                          </button>
                        )}
                      </div>

                      {isEditing && (
                        <div className="space-y-4 border-t border-[#181716]/10 bg-[#faf9f8] p-4 sm:p-5">
                          <label
                            htmlFor={`note-${card.id}`}
                            className="block text-xs font-medium text-[#5a5654]"
                          >
                            Optional: add a line to sharpen this note
                          </label>
                          <input
                            id={`note-${card.id}`}
                            type="text"
                            value={draftNote}
                            onChange={(e) => setDraftNote(e.target.value)}
                            placeholder="e.g. We actually have a dedicated Brit Re lead already…"
                            className="w-full border-0 border-b-2 border-[#181716]/20 bg-transparent px-0 py-2 text-sm text-[#181716] placeholder:text-[#5a5654]/75 focus:border-[#fc66a7] focus:outline-none"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <span className="text-xs text-[#5a5654]">
                              Preview only — live version queues in /reviews
                            </span>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => setEditingCardId(null)}
                                className="cursor-pointer text-xs font-medium text-[#5a5654] hover:text-[#181716] hover:underline"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => saveCardUpdate(card.id)}
                                className="cursor-pointer rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-4 py-1.5 text-xs font-semibold text-[#181716] transition-colors hover:bg-white"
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

          <div className="space-y-1.5 border-t border-[#181716]/10 pt-5 text-xs leading-relaxed text-[#5a5654]">
            <p>
              <span className="mr-1.5 font-semibold text-[#181716]">¹</span>
              Brit Group FY2025 &amp; H1 2026 interim reporting (
              <a
                href="https://www.britinsurance.com/"
                target="_blank"
                rel="noreferrer"
                className="text-[#181716] underline decoration-[#fc66a7] underline-offset-4 hover:decoration-[#181716]"
              >
                britinsurance.com
              </a>{" "}
              — replace with canonical results URL before sharing).
            </p>
            <p>
              <span className="mr-1.5 font-semibold text-[#181716]">²</span>
              Financial Promoter <em>FP Live</em> (
              <a
                href="https://www.financialpromoter.co.uk/"
                target="_blank"
                rel="noreferrer"
                className="text-[#181716] underline decoration-[#fc66a7] underline-offset-4 hover:decoration-[#181716]"
              >
                financialpromoter.co.uk
              </a>{" "}
              — replace with canonical article URL before sharing).
            </p>
          </div>
        </div>
      </section>

      {/* 3. Set Us Straight Band (Warm Stone #e3dcdc) */}
      <section
        aria-labelledby="agent-heading"
        className="w-full border-y border-[#181716]/10 bg-[#e3dcdc] py-14 sm:py-20"
      >
        <div className="mx-auto max-w-[1180px] space-y-6 px-6 lg:px-8">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#5a5654]">
              Add context · Set us straight · Ask a question
            </p>
            <h2
              id="agent-heading"
              className="font-cc-display text-3xl font-bold tracking-[-0.025em] text-[#181716] sm:text-4xl"
            >
              Set us straight, or ask us anything
            </h2>
            <p className="text-sm leading-relaxed text-[#5a5654] sm:text-base">
              Share how your team is actually set up, tell us where we’ve got
              the wrong end of the stick, or ask how we work with other teams.
            </p>
          </div>

          <div className="space-y-5 border border-[#cbc4c4] bg-white p-6 sm:p-8">
            <div className="space-y-3">
              {messages.map((m, i) => (
                <div
                  key={i}
                  className={`border p-4 text-sm leading-relaxed ${
                    m.role === "user"
                      ? "ml-auto max-w-[85%] border-[#181716]/15 bg-[#f6f4f4] text-[#181716]"
                      : "max-w-[92%] border-[#cbc4c4] border-l-4 border-l-[#fc66a7] bg-white text-[#181716]"
                  }`}
                >
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5a5654]">
                    {m.role === "user" ? "You" : "Committed Citizens"}
                  </p>
                  <p>{m.text}</p>
                  {m.updatedBadge && (
                    <p className="mt-2.5 inline-flex items-center gap-1 rounded-[4px] border border-[#181716] bg-[#ffeb3e] px-2.5 py-0.5 text-xs font-semibold text-[#181716]">
                      <Check className="h-3 w-3" aria-hidden="true" />
                      {m.updatedBadge}
                    </p>
                  )}
                </div>
              ))}
            </div>

            {agentBreakfastOffer && (
              <div className="pt-1">
                <a
                  href="#breakfast-card"
                  onClick={() => setBreakfastOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border-2 border-[#181716] bg-[#ffeb3e] px-4 py-2 text-xs font-semibold text-[#181716] transition-colors hover:bg-[#ffd100]"
                >
                  Note my interest for Q1 London breakfast
                </a>
              </div>
            )}

            <form
              onSubmit={handleChatSubmit}
              className="flex flex-wrap items-end gap-4 border-t border-[#181716]/10 pt-5 sm:flex-nowrap"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Add context, set us straight, or ask a question…"
                className="min-w-0 flex-1 border-0 border-b-2 border-[#181716]/20 bg-transparent px-0 py-2.5 text-sm text-[#181716] placeholder:text-[#5a5654]/75 focus:border-[#fc66a7] focus:outline-none sm:text-[15px]"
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

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => runDemoPrompt("signoff")}
                className="cursor-pointer rounded-[4px] border border-[#181716]/20 bg-[#f6f4f4] px-3.5 py-2 text-left text-xs leading-relaxed text-[#181716] transition-colors hover:border-[#181716] hover:bg-[#ffeb3e]/40"
              >
                <span className="mr-1.5 font-semibold">Set us straight:</span>
                “We already have a Brit Re lead — sign-off speed is the real
                headache.”
              </button>
              <button
                type="button"
                onClick={() => runDemoPrompt("ai_priority")}
                className="cursor-pointer rounded-[4px] border border-[#181716]/20 bg-[#f6f4f4] px-3.5 py-2 text-left text-xs leading-relaxed text-[#181716] transition-colors hover:border-[#181716] hover:bg-[#ffeb3e]/40"
              >
                <span className="mr-1.5 font-semibold">Add context:</span>
                “Our main 2027 priority is making AI useful without adding
                noise.”
              </button>
              <button
                type="button"
                onClick={() => runDemoPrompt("how_we_work")}
                className="cursor-pointer rounded-[4px] border border-[#181716]/20 bg-[#f6f4f4] px-3.5 py-2 text-left text-xs leading-relaxed text-[#181716] transition-colors hover:border-[#181716] hover:bg-[#ffeb3e]/40"
              >
                <span className="mr-1.5 font-semibold">Ask a question:</span>
                “How do you usually work with a team like ours?”
              </button>
            </div>
          </div>

          <p className="text-xs text-[#5a5654]">
            Founder preview — responses are simulated here; live version routes
            to <code className="font-mono text-[#181716]">/reviews</code>.
          </p>
        </div>
      </section>

      {/* 4. Why We Think We Could Help Band (White #ffffff) */}
      <section
        aria-labelledby="proof-heading"
        className="w-full bg-white py-14 sm:py-20"
      >
        <div className="mx-auto max-w-[1180px] space-y-8 px-6 lg:px-8">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#5a5654]">
              Why we think we could help
            </p>
            <h2
              id="proof-heading"
              className="font-cc-display text-3xl font-bold tracking-[-0.025em] text-[#181716] sm:text-4xl"
            >
              How this looked in another regulated business
            </h2>
            <p className="text-base leading-relaxed text-[#5a5654]">
              Before founding Committed Citizens, we worked with a home security
              company where sign-off and compliance held up personalised
              campaigns. Once we agreed one clear sign-off flow upfront,
              turnaround went from{" "}
              <strong className="text-[#181716]">
                three weeks to six days
              </strong>
              .
            </p>
          </div>

          <div className="border border-[#181716]">
            <button
              type="button"
              onClick={() => setShowSixWeeks((prev) => !prev)}
              aria-expanded={showSixWeeks}
              className="flex w-full cursor-pointer items-center justify-between gap-3 bg-[#ffeb3e] px-6 py-4 text-left text-sm font-semibold text-[#181716] transition-colors hover:bg-[#ffd100] sm:text-base"
            >
              <span className="font-cc-display font-bold">
                Curious how we’d tackle this in six weeks?
              </span>
              {showSixWeeks ? (
                <ChevronUp className="h-5 w-5 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-5 w-5 shrink-0" aria-hidden="true" />
              )}
            </button>

            {showSixWeeks && (
              <div className="grid grid-cols-1 gap-6 border-t border-[#181716] bg-white p-6 sm:grid-cols-3 sm:p-8">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5a5654]">
                    Weeks 1–2
                  </p>
                  <p className="font-cc-display text-lg font-bold text-[#181716]">
                    See where time goes
                  </p>
                  <p className="text-sm leading-relaxed text-[#5a5654]">
                    Short conversations tracing a few recent broker pieces from
                    first idea to sign-off.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5a5654]">
                    Weeks 3–4
                  </p>
                  <p className="font-cc-display text-lg font-bold text-[#181716]">
                    Build one simple flow
                  </p>
                  <p className="text-sm leading-relaxed text-[#5a5654]">
                    Agree a quick capture and human-checked drafting process
                    that doesn’t pull underwriters off the box.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5a5654]">
                    Weeks 5–6
                  </p>
                  <p className="font-cc-display text-lg font-bold text-[#181716]">
                    Test it on live work
                  </p>
                  <p className="text-sm leading-relaxed text-[#5a5654]">
                    Run two real updates through it, iron out any bumps, and
                    hand it over cleanly to your team.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 5. Quiet Close Band (Warm Stone #e3dcdc) */}
      <footer className="w-full border-t border-[#181716]/10 bg-[#e3dcdc] py-12 text-[#181716] sm:py-16">
        <div className="mx-auto max-w-[1180px] space-y-10 px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div
              id="breakfast-card"
              className="space-y-4 border border-[#cbc4c4] border-l-4 border-l-[#181716] bg-white p-6"
            >
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#5a5654]">
                London CMO Breakfast
              </p>
              <p className="text-sm leading-relaxed text-[#181716] sm:text-base">
                Small, off-the-record tables of 12–14 CMOs comparing notes on
                things like this. Next London table: <strong>Q1 2027</strong>.
              </p>

              {!breakfastOpen && !breakfastSubmitted && (
                <button
                  type="button"
                  onClick={() => setBreakfastOpen(true)}
                  className="cursor-pointer rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-4 py-2 text-xs font-semibold text-[#181716] transition-colors hover:bg-white"
                >
                  Let me know about the next London table
                </button>
              )}

              {breakfastOpen && !breakfastSubmitted && (
                <form
                  onSubmit={handleBreakfastSubmit}
                  className="space-y-3 pt-1"
                >
                  <input
                    type="text"
                    value={breakfastTopic}
                    onChange={(e) => setBreakfastTopic(e.target.value)}
                    placeholder="Any topic you’d want on the table? (optional)"
                    className="w-full border-0 border-b-2 border-[#181716]/20 bg-transparent px-0 py-2 text-xs text-[#181716] placeholder:text-[#5a5654]/75 focus:border-[#fc66a7] focus:outline-none"
                  />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      value={breakfastName}
                      onChange={(e) => setBreakfastName(e.target.value)}
                      placeholder="Your name"
                      className="w-full border-0 border-b-2 border-[#181716]/20 bg-transparent px-0 py-2 text-xs text-[#181716] placeholder:text-[#5a5654]/75 focus:border-[#fc66a7] focus:outline-none"
                    />
                    <input
                      type="email"
                      value={breakfastEmail}
                      onChange={(e) => setBreakfastEmail(e.target.value)}
                      placeholder="Work email"
                      className="w-full border-0 border-b-2 border-[#181716]/20 bg-transparent px-0 py-2 text-xs text-[#181716] placeholder:text-[#5a5654]/75 focus:border-[#fc66a7] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setBreakfastOpen(false)}
                      className="cursor-pointer text-xs font-medium text-[#5a5654] hover:text-[#181716] hover:underline"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="cursor-pointer rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-4 py-1.5 text-xs font-semibold text-[#181716] transition-colors hover:bg-white"
                    >
                      Register interest
                    </button>
                  </div>
                </form>
              )}

              {breakfastSubmitted && (
                <div className="space-y-1.5 border-l-4 border-[#ffeb3e] bg-[#faf9f4] px-3.5 py-2.5 text-xs">
                  <p className="inline-flex items-center gap-1.5 font-semibold text-[#181716]">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Interest noted for Q1 2027 London table.
                  </p>
                  <p className="text-[#5a5654]">
                    Preview only — in the live version this enters /reviews
                    rather than auto-confirming a seat.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-3 border border-[#cbc4c4] border-l-4 border-l-[#fc66a7] bg-white p-6">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#5a5654]">
                Email Tim
              </p>
              <p className="text-sm leading-relaxed text-[#181716] sm:text-base">
                Easier to just reply? Write to Tim directly.
              </p>
              <a
                href="mailto:tim@committedcitizens.co.uk"
                className="inline-flex items-center rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-4 py-2 text-sm font-semibold text-[#181716] transition-colors hover:bg-white"
              >
                tim@committedcitizens.co.uk
              </a>
            </div>
          </div>

          <p className="mx-auto max-w-xl text-center text-xs leading-relaxed text-[#5a5654]">
            Your notes stay between us. We don’t share them, we don’t publish
            them, and we don’t put you on a mailing list.
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#181716]/10 pt-5 text-xs text-[#5a5654]">
            <span>Private link · Not listed on Google · Committed Citizens</span>
            <span className="font-mono text-[#181716]">
              committedcitizens.co.uk/for/&lt;opaque-code&gt;
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
