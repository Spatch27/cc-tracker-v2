"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ArrowLeft, Check, Moon, Sun } from "lucide-react";

type ComparisonMode = "today" | "week6";
type ReactionKey = "got_it_covered" | "worth_a_chat" | "different_issue";

const PHASES = [
  {
    label: "Weeks 1–2",
    title: "Put the numbers side by side",
    summary:
      "Half an hour each with Marketing, Off-Trade Sales, and Bars using the reports they already trust. No new tools, no rebuild.",
    output: "One page showing where the numbers disagree",
    teamTime: "About 3 hours in total",
  },
  {
    label: "Weeks 3–4",
    title: "Agree what “it worked” means",
    summary:
      "One 90-minute session with all three teams to pick the five or six numbers that separate listings, promos, and repeat sales.",
    output: "One shared set of definitions everyone signs off",
    teamTime: "One 90-minute session",
  },
  {
    label: "Weeks 5–6",
    title: "Use it in a real review",
    summary:
      "Run one real monthly trading meeting off the new pack, tidy up anything clunky, and hand it over to your team.",
    output: "A monthly review your team owns",
    teamTime: "Your normal meeting, plus 30 minutes to tidy up",
  },
] as const;

const REACTION_META: Record<
  ReactionKey,
  { label: string; prompt: string }
> = {
  got_it_covered: {
    label: "We’ve got this covered",
    prompt:
      "Good to hear. If you feel like sharing how you sorted it, add a line below.",
  },
  worth_a_chat: {
    label: "Worth 30 mins",
    prompt:
      "Great — drop your details below if you’d like Ben to get in touch, or just email him directly.",
  },
  different_issue: {
    label: "Different issue",
    prompt:
      "Fair enough. If there’s something else taking up your time at the moment, feel free to say.",
  },
};

export function BrewdogPreviewClient({
  viewerName,
}: {
  viewerName: string | null;
}) {
  const [dark, setDark] = useState(false);
  const [comparison, setComparison] = useState<ComparisonMode>("today");
  const [phaseIdx, setPhaseIdx] = useState(0);
  const [reaction, setReaction] = useState<ReactionKey | null>(null);
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [confirmedSummary, setConfirmedSummary] = useState<string | null>(null);
  const [breakfastMarked, setBreakfastMarked] = useState(false);

  const activePhase = PHASES[phaseIdx];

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
  const accentTextClass = dark ? "text-[#f59e0b]" : "text-[#b45309]";
  const successBorderClass = dark ? "border-[#22c55e]/60" : "border-[#15803d]/50";
  const successTextClass = dark ? "text-[#22c55e]" : "text-[#15803d]";

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!reaction) return;
    const parts = [`Reaction: ${REACTION_META[reaction].label}`];
    if (note.trim()) parts.push(`Note: “${note.trim()}”`);
    if (name.trim()) parts.push(`From: ${name.trim()}`);
    if (email.trim()) parts.push(`Email: ${email.trim()}`);
    setConfirmedSummary(parts.join(" · "));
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
                aria-current="page"
                className={`rounded px-2 py-0.5 font-medium transition-colors ${activePillClass}`}
              >
                BrewDog
              </Link>
              <Link
                href="/preview/brit"
                className={`rounded px-2 py-0.5 font-medium transition-colors ${inactivePillClass}`}
              >
                Brit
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
        {/* 1. Editorial Header & Ben's Verbatim Note */}
        <header className="space-y-5">
          <div
            className={`flex flex-wrap items-center justify-between gap-2 text-xs ${mutedClass}`}
          >
            <span className="uppercase tracking-wider">
              Committed Citizens · A note for BrewDog
            </span>
            <span>From Ben Scoggins</span>
          </div>

          <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            Punk’s selling again. But where’s the credit due?
          </h1>

          <article className="max-w-2xl space-y-4 pt-2 text-[15px] leading-relaxed sm:text-base">
            <p>John,</p>

            <p>
              Punk IPA sales up 2.87 times in the big off-trade retailers
              <sup className={`ml-0.5 text-xs ${mutedClass}`}>
                <a href="#source-note" className={`${linkClass} hover:underline`}>
                  1
                </a>
              </sup>{" "}
              is a lovely problem to have. But the campaign, the promotions and
              the new listings all landed close together, so I’d guess there’s
              already more than one theory about what did it.
            </p>

            <p>It matters because budget may follow whichever theory wins.</p>

            <p>
              Before Tim and I started Committed Citizens, we worked with an IT
              consultancy where marketing had one set of numbers and the
              commercial team had another. Decisions went to whoever argued
              hardest. Another dashboard wouldn’t have fixed it. Getting both
              sides to one view they’d each defend did.
            </p>

            <p>
              If I were starting anywhere, I’d get marketing, sales and the bars
              to agree now what counts as “it worked”, while the news is good.
              It’s a much harder conversation after a bad month.
            </p>

            <p>
              You may have this sorted already. If so, I’d love to hear how. If
              not, come and compare notes over breakfast, or give us half an
              hour.
            </p>

            <p className="pt-1 font-medium">Ben</p>
          </article>

          <p
            id="source-note"
            className={`max-w-2xl border-t pt-3 text-xs ${softDividerClass} ${mutedClass}`}
          >
            <sup>1</sup> Publicly announced figure covering two weeks across
            BrewDog’s top six off-trade retailers (
            <a
              href="https://menafn.com/1111774020/Brewdog-Rallies-Beer-Lovers-Across-The-UK-To-Choose-Craft"
              target="_blank"
              rel="noreferrer"
              className={`${linkClass} hover:underline`}
            >
              source
            </a>
            , verified Dec 2026).
          </p>
        </header>

        {/* 2. The Visual Differentiator — What 6 Weeks Actually Looks Like */}
        <section
          aria-labelledby="visual-heading"
          className={`space-y-8 border-t pt-10 ${dividerClass}`}
        >
          <div className="max-w-2xl space-y-2">
            <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
              What six weeks looks like
            </p>
            <h2
              id="visual-heading"
              className="text-xl font-semibold tracking-tight sm:text-2xl"
            >
              Three teams, one number
            </h2>
            <p className={`text-sm leading-relaxed ${mutedClass}`}>
              If it helps to share this with Sales or Bars, here’s how we’d get
              everyone onto the same page without building another dashboard.
            </p>
          </div>

          {/* Module A: Now vs. Six weeks later */}
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <div
                className={`inline-flex rounded-lg border p-1 text-xs ${cardClass}`}
                role="tablist"
                aria-label="Compare now and six weeks later"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={comparison === "today"}
                  onClick={() => setComparison("today")}
                  className={`cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 font-medium transition-colors ${
                    comparison === "today" ? activePillClass : inactivePillClass
                  }`}
                >
                  Now
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={comparison === "week6"}
                  onClick={() => setComparison("week6")}
                  className={`cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 font-medium transition-colors ${
                    comparison === "week6" ? activePillClass : inactivePillClass
                  }`}
                >
                  Six weeks later
                </button>
              </div>
            </div>

            {comparison === "today" ? (
              <div role="tabpanel" className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-3">
                  <div
                    className={`flex flex-col justify-between gap-4 rounded-xl border p-5 ${cardClass}`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full bg-[#d97706]"
                          aria-hidden="true"
                        />
                        <h3 className="text-sm font-semibold">Marketing</h3>
                      </div>
                      <div className="space-y-1">
                        <p className={`text-xs ${mutedClass}`}>Their view</p>
                        <p className="text-sm leading-snug">
                          “The reset and <em>Choose Craft</em> brought drinkers
                          back.”
                        </p>
                      </div>
                    </div>
                    <div className={`space-y-0.5 border-t pt-3 ${softDividerClass}`}>
                      <p className={`text-xs ${mutedClass}`}>
                        Where they’d spend
                      </p>
                      <p className="text-xs font-medium">Brand and creative</p>
                    </div>
                  </div>

                  <div
                    className={`flex flex-col justify-between gap-4 rounded-xl border p-5 ${cardClass}`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full bg-[#2563eb]"
                          aria-hidden="true"
                        />
                        <h3 className="text-sm font-semibold">
                          Off-Trade Sales
                        </h3>
                      </div>
                      <div className="space-y-1">
                        <p className={`text-xs ${mutedClass}`}>Their view</p>
                        <p className="text-sm leading-snug">
                          “Promos and new listings drove the 2.87× lift.”
                        </p>
                      </div>
                    </div>
                    <div className={`space-y-0.5 border-t pt-3 ${softDividerClass}`}>
                      <p className={`text-xs ${mutedClass}`}>
                        Where they’d spend
                      </p>
                      <p className="text-xs font-medium">
                        Price promos and trade support
                      </p>
                    </div>
                  </div>

                  <div
                    className={`flex flex-col justify-between gap-4 rounded-xl border p-5 ${cardClass}`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full bg-[#0d9488]"
                          aria-hidden="true"
                        />
                        <h3 className="text-sm font-semibold">Bars</h3>
                      </div>
                      <div className="space-y-1">
                        <p className={`text-xs ${mutedClass}`}>Their view</p>
                        <p className="text-sm leading-snug">
                          “Our venues and taps got people trying it again.”
                        </p>
                      </div>
                    </div>
                    <div className={`space-y-0.5 border-t pt-3 ${softDividerClass}`}>
                      <p className={`text-xs ${mutedClass}`}>
                        Where they’d spend
                      </p>
                      <p className="text-xs font-medium">
                        Bars and local activity
                      </p>
                    </div>
                  </div>
                </div>

                {/* Convergence connector */}
                <div className="hidden px-8 md:block" aria-hidden="true">
                  <svg
                    viewBox="0 0 640 36"
                    className={`h-9 w-full ${mutedClass}`}
                    fill="none"
                  >
                    <path
                      d="M100 0 V18 H320 M320 0 V32 M540 0 V18 H320"
                      stroke="currentColor"
                      strokeWidth="1.25"
                      strokeDasharray="4 4"
                      opacity="0.55"
                    />
                    <path
                      d="M315 27 L320 33 L325 27"
                      stroke="currentColor"
                      strokeWidth="1.25"
                      opacity="0.8"
                    />
                  </svg>
                </div>

                <div
                  className={`flex flex-col justify-between gap-2 rounded-xl border px-5 py-3.5 sm:flex-row sm:items-center ${subtleCardClass}`}
                >
                  <p
                    className={`text-xs font-semibold uppercase tracking-wider ${accentTextClass}`}
                  >
                    Why it matters
                  </p>
                  <p className="text-sm sm:text-right">
                    Three decks, three stories — and budget goes to whoever
                    argues hardest.
                  </p>
                </div>
              </div>
            ) : (
              <div
                role="tabpanel"
                className={`space-y-5 rounded-xl border p-5 sm:p-6 ${cardClass}`}
              >
                <div
                  className={`flex flex-wrap items-center justify-between gap-3 border-b pb-4 ${softDividerClass}`}
                >
                  <div className="space-y-1">
                    <p
                      className={`text-xs font-semibold uppercase tracking-wider ${successTextClass}`}
                    >
                      Six weeks later
                    </p>
                    <h3 className="text-base font-semibold sm:text-lg">
                      One set of numbers all three teams will stand behind
                    </h3>
                  </div>
                  <div className={`flex flex-wrap items-center gap-2 text-xs ${mutedClass}`}>
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${subtleCardClass}`}>
                      <span className="h-2 w-2 rounded-full bg-[#d97706]" aria-hidden="true" />
                      Marketing
                    </span>
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${subtleCardClass}`}>
                      <span className="h-2 w-2 rounded-full bg-[#2563eb]" aria-hidden="true" />
                      Off-Trade
                    </span>
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${subtleCardClass}`}>
                      <span className="h-2 w-2 rounded-full bg-[#0d9488]" aria-hidden="true" />
                      Bars
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className={`space-y-2 rounded-lg border p-4 ${subtleCardClass}`}>
                    <p className={`font-mono text-xs ${mutedClass}`}>01</p>
                    <h4 className="text-sm font-semibold">
                      Agreed ground rules
                    </h4>
                    <p className={`text-sm leading-relaxed ${mutedClass}`}>
                      How you split out new listings, promos, and regular repeat
                      sales, so everyone shares the credit fairly.
                    </p>
                  </div>
                  <div className={`space-y-2 rounded-lg border p-4 ${subtleCardClass}`}>
                    <p className={`font-mono text-xs ${mutedClass}`}>02</p>
                    <h4 className="text-sm font-semibold">One trading pack</h4>
                    <p className={`text-sm leading-relaxed ${mutedClass}`}>
                      Not another dashboard. Just five or six numbers used in
                      both marketing and commercial meetings.
                    </p>
                  </div>
                  <div className={`space-y-2 rounded-lg border p-4 ${subtleCardClass}`}>
                    <p className={`font-mono text-xs ${mutedClass}`}>03</p>
                    <h4 className="text-sm font-semibold">
                      Clear rules for next quarter
                    </h4>
                    <p className={`text-sm leading-relaxed ${mutedClass}`}>
                      What would make you shift budget next time, agreed{" "}
                      <em>while trading is good</em> rather than after a tough
                      month.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Module B: Clickable 6-Week Stepper */}
          <div className="space-y-4 pt-4">
            <h3 className="text-sm font-semibold">How we’d get there</h3>

            <div
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
              role="tablist"
              aria-label="Six week steps"
            >
              {PHASES.map((phase, idx) => {
                const active = idx === phaseIdx;
                return (
                  <button
                    key={phase.label}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setPhaseIdx(idx)}
                    className={`cursor-pointer rounded-xl border p-3.5 text-left transition-colors ${
                      active
                        ? `${cardClass} ${dark ? "border-[#f59e0b]" : "border-[#14171f]"}`
                        : `${subtleCardClass} hover:opacity-90`
                    }`}
                  >
                    <p className={`font-mono text-xs ${mutedClass}`}>
                      {phase.label}
                    </p>
                    <p className="mt-0.5 text-sm font-medium">{phase.title}</p>
                  </button>
                );
              })}
            </div>

            <div className={`space-y-4 rounded-xl border p-5 sm:p-6 ${cardClass}`}>
              <div className="space-y-1.5">
                <p className={`font-mono text-xs ${mutedClass}`}>
                  {activePhase.label} · {activePhase.title}
                </p>
                <p className="text-sm leading-relaxed sm:text-base">
                  {activePhase.summary}
                </p>
              </div>
              <div
                className={`grid grid-cols-1 gap-3 border-t pt-3.5 sm:grid-cols-2 ${softDividerClass}`}
              >
                <div className="space-y-0.5">
                  <p className={`text-xs ${mutedClass}`}>What you get</p>
                  <p className="text-sm font-medium">{activePhase.output}</p>
                </div>
                <div className="space-y-0.5">
                  <p className={`text-xs ${mutedClass}`}>Time from your team</p>
                  <p className="text-sm font-medium">{activePhase.teamTime}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Lightweight 1-Click Response Strip (Simulated) */}
        <section
          aria-labelledby="respond-heading"
          className={`space-y-4 border-t pt-10 ${dividerClass}`}
        >
          <div className="space-y-1">
            <h2 id="respond-heading" className="text-lg font-semibold">
              Where are you with this?
            </h2>
            <p className={`text-sm ${mutedClass}`}>A quick click is plenty.</p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {(Object.keys(REACTION_META) as ReactionKey[]).map((key) => {
              const active = reaction === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setReaction(key);
                    setConfirmedSummary(null);
                  }}
                  className={`cursor-pointer rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors ${
                    active
                      ? `${activePillClass} border-transparent`
                      : `${cardClass} hover:opacity-85`
                  }`}
                >
                  {REACTION_META[key].label}
                </button>
              );
            })}
          </div>

          {reaction && !confirmedSummary && (
            <div className={`space-y-4 rounded-xl border p-5 ${cardClass}`}>
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-medium">
                  {REACTION_META[reaction].prompt}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setReaction(null);
                    setConfirmedSummary(null);
                  }}
                  className={`cursor-pointer text-xs hover:underline ${mutedClass}`}
                >
                  Clear
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                <div>
                  <label
                    htmlFor="preview-note"
                    className={`mb-1 block text-xs ${mutedClass}`}
                  >
                    Optional note
                  </label>
                  <textarea
                    id="preview-note"
                    rows={2}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Add a quick line if you like, or just hit send."
                    className={`w-full rounded-lg border px-3 py-2 text-sm outline-none transition-colors ${inputClass}`}
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="preview-name"
                      className={`mb-1 block text-xs ${mutedClass}`}
                    >
                      Your name (optional)
                    </label>
                    <input
                      id="preview-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Only if you’d like a reply"
                      className={`w-full rounded-lg border px-3 py-2 text-sm outline-none transition-colors ${inputClass}`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="preview-email"
                      className={`mb-1 block text-xs ${mutedClass}`}
                    >
                      Work email (optional)
                    </label>
                    <input
                      id="preview-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Only if you’d like a reply"
                      className={`w-full rounded-lg border px-3 py-2 text-sm outline-none transition-colors ${inputClass}`}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className={`text-xs ${mutedClass}`}>
                    Preview only — nothing is saved to the database.
                  </span>
                  <button
                    type="submit"
                    className={`cursor-pointer rounded-lg px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 ${activePillClass}`}
                  >
                    Send response
                  </button>
                </div>
              </form>
            </div>
          )}

          {confirmedSummary && (
            <div
              className={`space-y-2 rounded-xl border p-5 ${cardClass} ${successBorderClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-sm font-medium">
                  <Check
                    className={`h-4 w-4 ${successTextClass}`}
                    aria-hidden="true"
                  />
                  Noted — thank you.
                </p>
                <span className={`font-mono text-xs ${successTextClass}`}>
                  Simulated /reviews item
                </span>
              </div>
              <p className={`text-sm ${mutedClass}`}>{confirmedSummary}</p>
              <p
                className={`border-t pt-2 font-mono text-xs ${softDividerClass} ${mutedClass}`}
              >
                Live version: POST /api/public-briefs/&lt;opaqueSlug&gt;/respond
                → gold_brief_responses (status: new)
              </p>
            </div>
          )}
        </section>

        {/* 4. Unhurried Close */}
        <footer className={`space-y-8 border-t pt-10 ${dividerClass}`}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className={`space-y-2 rounded-xl border p-5 ${cardClass}`}>
              <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
                Email Ben
              </p>
              <p className="text-sm leading-relaxed">
                Easier to just reply? Write to Ben directly.
              </p>
              <a
                href="mailto:ben@committedcitizens.co.uk"
                className={`inline-block pt-1 text-sm font-medium hover:underline ${linkClass}`}
              >
                ben@committedcitizens.co.uk
              </a>
            </div>

            <div className={`space-y-2 rounded-xl border p-5 ${cardClass}`}>
              <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
                CMO Breakfast
              </p>
              <p className="text-sm leading-relaxed">
                We host small, informal breakfasts for CMOs to compare notes off
                the record.
              </p>
              <button
                type="button"
                onClick={() => setBreakfastMarked((prev) => !prev)}
                className={`mt-1 inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  breakfastMarked
                    ? `${subtleCardClass} ${successBorderClass} ${successTextClass}`
                    : `${subtleCardClass} hover:opacity-85`
                }`}
              >
                {breakfastMarked && (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {breakfastMarked
                  ? "Got it — we’ll let you know about the next one"
                  : "Let me know about the next one"}
              </button>
              {breakfastMarked && (
                <p className={`text-xs ${successTextClass}`}>
                  Preview only — in the live version this goes to /reviews.
                </p>
              )}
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
