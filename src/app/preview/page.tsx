import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { getFounderAccessState } from "@/lib/auth";
import {
  WARM_BRIEFS,
  type SendTimingTone,
} from "@/lib/preview/warm-briefs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Working Brief Previews (Founder Hub)",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

function badgeClass(tone: SendTimingTone): string {
  if (tone === "ready") {
    return "border-[#15803d]/40 bg-[#f0fdf4] text-[#166534]";
  }
  if (tone === "pre_call") {
    return "border-[#b45309]/35 bg-[#fffbeb] text-[#92400e]";
  }
  return "border-[#d6d3c8] bg-[#f3f1ea] text-[#4b5563]";
}

const COLD_PREVIEWS = [
  {
    href: "/preview/brewdog",
    title: "BrewDog — John Beasley",
    subtitle: "Ben’s minimalist version",
    description:
      "Ben’s verbatim outreach letter with the real IT consultancy Before / After visual, three quiet buttons, and direct email.",
  },
  {
    href: "/preview/brit",
    title: "Brit Insurance — Lois Ireson",
    subtitle: "Tim’s outside-in version",
    description:
      "First-touch outside-in Living Working Brief with three co-editable cards, text-only conversation box, and London CMO Breakfast card.",
  },
] as const;

export default async function PreviewHubPage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");

  const viewerName =
    access.status === "authenticated" ? access.founder.name : null;

  return (
    <div className="min-h-screen w-full bg-[#fafaf7] text-[#14171f]">
      {/* Private Founder Bar */}
      <div className="border-b border-[#e5e2d9] bg-[#f3f1ea] text-[#5c626f]">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs sm:px-6">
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
              Founder Preview Hub · Private to Tim &amp; Ben
              {viewerName ? ` (${viewerName})` : ""}
            </span>
          </div>
          <span className="font-mono text-[11px]">noindex · Clerk-protected</span>
        </div>
      </div>

      <main className="mx-auto max-w-4xl space-y-12 px-4 py-10 sm:px-6 sm:py-14">
        <header className="space-y-2">
          <p className="text-xs uppercase tracking-wider text-[#5c626f]">
            Committed Citizens · Living Working Briefs
          </p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            All founder previews
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-[#5c626f] sm:text-[15px]">
            Private drafts for internal review before creating live{" "}
            <code className="rounded bg-[#efece3] px-1.5 py-0.5 text-xs text-[#14171f]">
              committedcitizens.co.uk/for/&lt;opaque-code&gt;
            </code>{" "}
            pages. Every warm brief includes a collapsible{" "}
            <strong>Founder notes</strong> strip at the top with send timing,
            cadence, and redacted context.
          </p>
        </header>

        {/* Warm Prospect Cohort (6) */}
        <section aria-labelledby="warm-heading" className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="warm-heading" className="text-lg font-semibold sm:text-xl">
              Warm Prospect Cohort ({WARM_BRIEFS.length})
            </h2>
            <p className="text-xs text-[#5c626f]">
              Ordered by recommended rollout sequence (v2, 30 Dec 2026)
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {WARM_BRIEFS.map((brief, idx) => (
              <article
                key={brief.slug}
                className="flex flex-col justify-between gap-4 rounded-xl border border-[#e5e2d9] bg-white p-5"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-[#5c626f]">
                      0{idx + 1} · /preview/{brief.slug}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badgeClass(
                        brief.founderNotes.sendTimingTone,
                      )}`}
                    >
                      {brief.founderNotes.sendTimingBadge}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-semibold">
                      {brief.recipientName}
                    </h3>
                    <p className="text-xs text-[#5c626f]">
                      {brief.role} · {brief.company}
                    </p>
                  </div>

                  <p className="text-sm leading-relaxed text-[#374151]">
                    {brief.founderNotes.topAngle}
                  </p>

                  <p className="text-xs text-[#5c626f]">
                    <strong>Breakfast:</strong>{" "}
                    {brief.founderNotes.breakfastStatus}
                  </p>
                </div>

                <div className="border-t border-[#ebe8df] pt-3">
                  <Link
                    href={`/preview/${brief.slug}`}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-[#b45309] hover:text-[#92400e] hover:underline"
                  >
                    Open preview
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Cold Proof-of-Concept Previews (2) */}
        <section
          aria-labelledby="cold-heading"
          className="space-y-4 border-t border-[#e5e2d9] pt-10"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="cold-heading" className="text-lg font-semibold sm:text-xl">
              Cold Proof-of-Concept Previews ({COLD_PREVIEWS.length})
            </h2>
            <p className="text-xs text-[#5c626f]">
              Original format comparison for Tim &amp; Ben
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {COLD_PREVIEWS.map((item) => (
              <article
                key={item.href}
                className="flex flex-col justify-between gap-4 rounded-xl border border-[#e5e2d9] bg-white p-5"
              >
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#5c626f]">
                    {item.subtitle}
                  </p>
                  <h3 className="text-base font-semibold">{item.title}</h3>
                  <p className="text-sm leading-relaxed text-[#374151]">
                    {item.description}
                  </p>
                </div>

                <div className="border-t border-[#ebe8df] pt-3">
                  <Link
                    href={item.href}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-[#b45309] hover:text-[#92400e] hover:underline"
                  >
                    Open preview
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
