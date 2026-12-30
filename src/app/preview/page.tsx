import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { CcBrandHeader } from "@/components/preview/cc-brand-header";
import { PreviewPublishControls } from "@/components/preview/preview-publish-controls";
import { getDb, isDatabaseConfigured } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import {
  WARM_BRIEFS,
  type SendTimingTone,
} from "@/lib/preview/warm-briefs";
import {
  getPublicSiteUrl,
  listWarmBriefPublishStates,
  type BriefPublishState,
} from "@/lib/public-briefs";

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
    return "border-[#181716] bg-[#ffeb3e] text-[#181716]";
  }
  if (tone === "pre_call") {
    return "border-[#181716] bg-[#fc66a7] text-[#181716]";
  }
  return "border-[#181716]/25 bg-[#f6f4f4] text-[#5a5654]";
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
      "First-touch outside-in Living Working Brief styled with the Committed Citizens Editorial Dossier Hero, reaction cards, open answer, and London CMO Breakfast card.",
  },
] as const;

export default async function PreviewHubPage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");

  const viewerName =
    access.status === "authenticated" ? access.founder.name : null;

  let publishStates: Record<string, BriefPublishState> = {};
  let migrationsReady = false;
  if (isDatabaseConfigured()) {
    try {
      publishStates = await listWarmBriefPublishStates(getDb());
      migrationsReady = true;
    } catch {
      publishStates = {};
      migrationsReady = false;
    }
  }
  const publicSiteUrl = getPublicSiteUrl();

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
              Founder Preview Hub · Private to Tim &amp; Ben
              {viewerName ? ` (${viewerName})` : ""}
            </span>
          </div>
          <span className="font-mono text-[11px] text-[#9a9490]">
            noindex · Clerk-protected
          </span>
        </div>
      </div>

      <CcBrandHeader />
      <div className="h-1 w-full bg-[#fc66a7]" aria-hidden="true" />

      <main className="w-full">
        {/* Intro Band */}
        <section className="w-full bg-[#e3dcdc] py-12 lg:py-16">
          <div className="mx-auto max-w-[1180px] space-y-3 px-6 lg:px-8">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#5a5654]">
              Committed Citizens · Living Working Briefs
            </p>
            <h1 className="font-cc-display text-4xl font-bold leading-[0.96] tracking-[-0.025em] sm:text-5xl">
              All founder previews
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-[#5a5654] sm:text-base">
              Private drafts styled on the{" "}
              <strong className="text-[#181716]">committedcitizens.co.uk</strong>{" "}
              brand system for review before wiring live{" "}
              <code className="bg-white px-1.5 py-0.5 font-mono text-xs text-[#181716]">
                /for/&lt;opaque-code&gt;
              </code>{" "}
              pages. Every warm brief includes a collapsible{" "}
              <strong className="text-[#181716]">Founder notes</strong> bar with
              send timing, cadence, and redacted context.
            </p>
          </div>
        </section>

        {/* Warm Prospect Cohort (6) */}
        <section
          aria-labelledby="warm-heading"
          className="w-full bg-white py-14 lg:py-16"
        >
          <div className="mx-auto max-w-[1180px] space-y-6 px-6 lg:px-8">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="warm-heading"
                className="font-cc-display text-2xl font-bold tracking-[-0.02em] sm:text-3xl"
              >
                Warm Prospect Cohort ({WARM_BRIEFS.length})
              </h2>
              <p className="text-xs font-medium text-[#5a5654]">
                Ordered by recommended rollout sequence (v2, 30 Dec 2026)
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              {WARM_BRIEFS.map((brief, idx) => (
                <article
                  key={brief.slug}
                  className="flex flex-col justify-between gap-5 border border-[#cbc4c4] border-l-4 border-l-[#fc66a7] bg-white p-6"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs text-[#5a5654]">
                        0{idx + 1} · /preview/{brief.slug}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-[4px] border px-2.5 py-0.5 text-[11px] font-semibold ${badgeClass(
                          brief.founderNotes.sendTimingTone,
                        )}`}
                      >
                        {brief.founderNotes.sendTimingBadge}
                      </span>
                    </div>

                    <div>
                      <h3 className="font-cc-display text-xl font-bold tracking-[-0.02em] text-[#181716]">
                        {brief.recipientName}
                      </h3>
                      <p className="text-xs text-[#5a5654]">
                        {brief.role} · {brief.company}
                      </p>
                    </div>

                    <p className="text-sm leading-relaxed text-[#5a5654]">
                      {brief.founderNotes.topAngle}
                    </p>

                    <p className="text-xs text-[#5a5654]">
                      <strong className="text-[#181716]">Breakfast:</strong>{" "}
                      {brief.founderNotes.breakfastStatus}
                    </p>
                  </div>

                  <div className="space-y-3 border-t border-[#181716]/10 pt-4">
                    <Link
                      href={`/preview/${brief.slug}`}
                      className="group inline-flex items-center gap-2 rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-4 py-2 text-xs font-semibold text-[#181716] transition-colors hover:bg-white"
                    >
                      <span>Open preview</span>
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </Link>

                    <PreviewPublishControls
                      previewSlug={brief.slug}
                      initialState={publishStates[brief.slug] ?? null}
                      publicSiteUrl={publicSiteUrl}
                      migrationsReady={migrationsReady}
                    />
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Cold Proof-of-Concept Previews (2) */}
        <section
          aria-labelledby="cold-heading"
          className="w-full border-t border-[#181716]/10 bg-[#e3dcdc] py-14 lg:py-16"
        >
          <div className="mx-auto max-w-[1180px] space-y-6 px-6 lg:px-8">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="cold-heading"
                className="font-cc-display text-2xl font-bold tracking-[-0.02em] sm:text-3xl"
              >
                Cold Proof-of-Concept Previews ({COLD_PREVIEWS.length})
              </h2>
              <p className="text-xs font-medium text-[#5a5654]">
                Original format comparison for Tim &amp; Ben
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              {COLD_PREVIEWS.map((item) => (
                <article
                  key={item.href}
                  className="flex flex-col justify-between gap-5 border border-[#cbc4c4] border-l-4 border-l-[#181716] bg-white p-6"
                >
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5a5654]">
                      {item.subtitle}
                    </p>
                    <h3 className="font-cc-display text-xl font-bold tracking-[-0.02em] text-[#181716]">
                      {item.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#5a5654]">
                      {item.description}
                    </p>
                  </div>

                  <div className="border-t border-[#181716]/10 pt-4">
                    <Link
                      href={item.href}
                      className="group inline-flex items-center gap-2 rounded-[4px] border-2 border-[#181716] bg-[#e3dcdc] px-4 py-2 text-xs font-semibold text-[#181716] transition-colors hover:bg-white"
                    >
                      <span>Open preview</span>
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
