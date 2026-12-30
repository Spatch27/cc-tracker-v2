"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ArrowLeft, Check, Moon, Sun } from "lucide-react";

type ComparisonMode = "before" | "after";
type ReactionKey = "got_it_covered" | "worth_a_chat" | "different_issue";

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
      "Great — drop your details below if you’d like Tim to get in touch, or just email him directly.",
  },
  different_issue: {
    label: "Different issue",
    prompt:
      "Fair enough. If there’s something else taking up your time at the moment, feel free to say.",
  },
};

export function BritPreviewClient({
  viewerName,
}: {
  viewerName: string | null;
}) {
  const [dark, setDark] = useState(false);
  const [comparison, setComparison] = useState<ComparisonMode>("before");
  const [reaction, setReaction] = useState<ReactionKey | null>(null);
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [confirmedSummary, setConfirmedSummary] = useState<string | null>(null);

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
  const placeholderClass = dark
    ? "border-[#f59e0b]/40 bg-[#f59e0b]/5 text-[#f4f6fb]"
    : "border-[#d97706]/40 bg-[#fef3c7]/40 text-[#14171f]";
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
                className={`rounded px-2 py-0.5 font-medium transition-colors ${inactivePillClass}`}
              >
                BrewDog
              </Link>
              <Link
                href="/preview/brit"
                aria-current="page"
                className={`rounded px-2 py-0.5 font-medium transition-colors ${activePillClass}`}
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
        {/* 1. Editorial Header & Tim's 4-Beat Note */}
        <header className="space-y-5">
          <div
            className={`flex flex-wrap items-center justify-between gap-2 text-xs ${mutedClass}`}
          >
            <span className="uppercase tracking-wider">
              Committed Citizens · A note for Brit
            </span>
            <span>From Tim Burley</span>
          </div>

          <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            Growing in Bermuda while London softens
          </h1>

          <article className="max-w-2xl space-y-4 pt-2 text-[15px] leading-relaxed sm:text-base">
            <p>Lois,</p>

            <p>
              Growing Brit Re quickly in Bermuda while London specialty rates
              soften
              <sup className={`ml-0.5 text-xs ${mutedClass}`}>
                <a href="#source-1" className={`${linkClass} hover:underline`}>
                  1
                </a>
              </sup>{" "}
              is a good position to be in — especially alongside your push for
              sensible, disciplined AI rather than more marketing noise
              <sup className={`ml-0.5 text-xs ${mutedClass}`}>
                <a href="#source-2" className={`${linkClass} hover:underline`}>
                  2
                </a>
              </sup>
              .
            </p>

            <p>
              From the outside, I’d guess the squeeze isn’t strategy, it’s time:
              one lean marketing team trying to turn specialist underwriting
              knowledge into sharp material for brokers across two markets
              moving at different speeds — without pulling underwriters off the
              box.
            </p>

            {/* Explicit Founder Placeholder for Beat 3 */}
            <aside
              aria-label="Founder proof story placeholder"
              className={`rounded-xl border border-dashed p-4 text-sm leading-relaxed ${placeholderClass}`}
            >
              <p
                className={`mb-1 font-mono text-xs font-medium uppercase tracking-wide ${accentTextClass}`}
              >
                Founder placeholder — swap in a real pre-CC / CC B2B story
                before sharing
              </p>
              <p className={mutedClass}>
                Intended beat: a B2B business where two fast-moving divisions
                ended up duplicating briefs and getting stuck in slow technical
                sign-offs. More content and AI tools made it worse; one simple,
                agreed way of getting expert input to marketing sped things up
                in six weeks without losing accuracy.
              </p>
            </aside>

            <p>
              If I were starting anywhere, I’d look at where technical sign-offs
              and cross-market briefs actually slow down today — before adding
              another tool or asking underwriters for more time.
            </p>

            <p>
              You may have this running smoothly already. If so, I’d love to
              hear how. If not, come and compare notes at our London breakfast,
              or give us half an hour.
            </p>

            <p className="pt-1 font-medium">Tim</p>
          </article>

          <div
            className={`max-w-2xl space-y-1 border-t pt-3 text-xs ${softDividerClass} ${mutedClass}`}
          >
            <p id="source-1">
              <sup>1</sup> Brit Group FY2025 &amp; H1 2026 interim reporting —
              Brit Re third-party premiums +69.8% to $150.6m in H1 2026; FY25
              risk-adjusted rates -4.8% average (
              <a
                href="https://www.britinsurance.com/"
                target="_blank"
                rel="noreferrer"
                className={`${linkClass} hover:underline`}
              >
                britinsurance.com
              </a>{" "}
              — verify canonical results URL before sharing).
            </p>
            <p id="source-2">
              <sup>2</sup> Financial Promoter <em>FP Live</em> comments on
              standing out through service delivery in a softening market (
              <a
                href="https://www.financialpromoter.co.uk/"
                target="_blank"
                rel="noreferrer"
                className={`${linkClass} hover:underline`}
              >
                financialpromoter.co.uk
              </a>{" "}
              — verify canonical article URL before sharing).
            </p>
          </div>
        </header>

        {/* 2. Real Third-Party Before / After Visual */}
        <section
          aria-labelledby="story-heading"
          className={`space-y-6 border-t pt-10 ${dividerClass}`}
        >
          <div className="max-w-2xl space-y-2">
            <p className={`text-xs uppercase tracking-wider ${mutedClass}`}>
              How this looked somewhere else
            </p>
            <h2
              id="story-heading"
              className="text-xl font-semibold tracking-tight sm:text-2xl"
            >
              A regulated business stuck in sign-off
            </h2>
            <p className={`text-sm leading-relaxed ${mutedClass}`}>
              Before Committed Citizens, we worked with a home security business
              where personalised campaigns kept stalling in review.{" "}
              <span className="italic">
                (Founder note: verified pre-CC story — swap if you prefer
                another B2B example.)
              </span>
            </p>
          </div>

          <div
            className={`inline-flex rounded-lg border p-1 text-xs ${cardClass}`}
            role="tablist"
            aria-label="Compare before and after"
          >
            <button
              type="button"
              role="tab"
              aria-selected={comparison === "before"}
              onClick={() => setComparison("before")}
              className={`cursor-pointer whitespace-nowrap rounded-md px-3.5 py-1.5 font-medium transition-colors ${
                comparison === "before" ? activePillClass : inactivePillClass
              }`}
            >
              Before
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={comparison === "after"}
              onClick={() => setComparison("after")}
              className={`cursor-pointer whitespace-nowrap rounded-md px-3.5 py-1.5 font-medium transition-colors ${
                comparison === "after" ? activePillClass : inactivePillClass
              }`}
            >
              After
            </button>
          </div>

          {comparison === "before" ? (
            <div role="tabpanel" className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className={`space-y-2 rounded-xl border p-5 ${cardClass}`}>
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full bg-[#d97706]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold">
                      Three weeks per campaign
                    </h3>
                  </div>
                  <p className={`text-sm leading-relaxed ${mutedClass}`}>
                    Drafts bounced back and forth waiting for specialist
                    sign-off.
                  </p>
                </div>

                <div className={`space-y-2 rounded-xl border p-5 ${cardClass}`}>
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full bg-[#2563eb]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold">
                      Faster writing didn’t fix it
                    </h3>
                  </div>
                  <p className={`text-sm leading-relaxed ${mutedClass}`}>
                    Producing copy faster only added more work to the same
                    review bottleneck.
                  </p>
                </div>
              </div>

              <div className="hidden px-12 sm:block" aria-hidden="true">
                <svg
                  viewBox="0 0 600 32"
                  className={`h-8 w-full ${mutedClass}`}
                  fill="none"
                >
                  <path
                    d="M150 0 V16 H300 M450 0 V16 H300 M300 16 V28"
                    stroke="currentColor"
                    strokeWidth="1.25"
                    strokeDasharray="4 4"
                    opacity="0.55"
                  />
                  <path
                    d="M295 23 L300 29 L305 23"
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
                  className={`shrink-0 text-xs font-semibold uppercase tracking-wider ${accentTextClass}`}
                >
                  What happened
                </p>
                <p className="text-sm sm:text-right">
                  Speed got stuck at sign-off, not creation.
                </p>
              </div>
            </div>
          ) : (
            <div
              role="tabpanel"
              className={`space-y-4 rounded-xl border p-6 sm:p-7 ${cardClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p
                  className={`text-xs font-semibold uppercase tracking-wider ${successTextClass}`}
                >
                  What changed
                </p>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${subtleCardClass} ${mutedClass}`}
                >
                  <span
                    className="h-2 w-2 rounded-full bg-[#15803d]"
                    aria-hidden="true"
                  />
                  3 weeks → 6 days
                </span>
              </div>

              <div className="max-w-xl space-y-2">
                <h3 className="text-lg font-semibold sm:text-xl">
                  Campaigns went from three weeks to six days
                </h3>
                <p className={`text-sm leading-relaxed sm:text-base ${mutedClass}`}>
                  One clear sign-off workflow agreed upfront meant checks stayed
                  thorough without the endless back-and-forth.
                </p>
              </div>
            </div>
          )}
        </section>

        {/* 3. Low-Decision-Load Close */}
        <section
          aria-labelledby="respond-heading"
          className={`space-y-5 border-t pt-10 ${dividerClass}`}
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
                    htmlFor="brit-preview-note"
                    className={`mb-1 block text-xs ${mutedClass}`}
                  >
                    Optional note
                  </label>
                  <textarea
                    id="brit-preview-note"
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
                      htmlFor="brit-preview-name"
                      className={`mb-1 block text-xs ${mutedClass}`}
                    >
                      Your name (optional)
                    </label>
                    <input
                      id="brit-preview-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Only if you’d like a reply"
                      className={`w-full rounded-lg border px-3 py-2 text-sm outline-none transition-colors ${inputClass}`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="brit-preview-email"
                      className={`mb-1 block text-xs ${mutedClass}`}
                    >
                      Work email (optional)
                    </label>
                    <input
                      id="brit-preview-email"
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

          <p className={`pt-2 text-sm ${mutedClass}`}>
            Or just write to Tim directly —{" "}
            <a
              href="mailto:tim@committedcitizens.co.uk"
              className={`font-medium hover:underline ${linkClass}`}
            >
              tim@committedcitizens.co.uk
            </a>
          </p>
        </section>

        <footer
          className={`flex flex-wrap items-center justify-between gap-2 border-t pb-4 pt-6 text-xs ${dividerClass} ${mutedClass}`}
        >
          <span>Private link · Not listed on Google · Committed Citizens</span>
          <span className="font-mono">
            committedcitizens.co.uk/for/&lt;opaque-code&gt;
          </span>
        </footer>
      </main>
    </div>
  );
}
