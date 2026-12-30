import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { LivingBriefPreviewClient } from "@/components/preview/living-brief-preview-client";
import { getFounderAccessState } from "@/lib/auth";
import { getWarmBriefBySlug } from "@/lib/preview/warm-briefs";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const brief = getWarmBriefBySlug(slug);

  return {
    title: brief
      ? `${brief.company} — Working Brief (Founder Preview)`
      : "Working Brief (Founder Preview)",
    robots: {
      index: false,
      follow: false,
      nocache: true,
    },
  };
}

export default async function WarmBriefPreviewPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");

  const { slug } = await params;
  const brief = getWarmBriefBySlug(slug);
  if (!brief) notFound();

  const viewerName =
    access.status === "authenticated" ? access.founder.name : null;

  return <LivingBriefPreviewClient brief={brief} viewerName={viewerName} />;
}
