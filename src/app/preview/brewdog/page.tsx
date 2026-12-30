import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BrewdogPreviewClient } from "@/components/preview/brewdog-preview-client";
import { getFounderAccessState } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "BrewDog — Working Note (Founder Preview)",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default async function BrewdogPreviewPage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");

  const viewerName =
    access.status === "authenticated" ? access.founder.name : null;

  return <BrewdogPreviewClient viewerName={viewerName} />;
}
