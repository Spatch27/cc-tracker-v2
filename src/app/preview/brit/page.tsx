import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BritPreviewClient } from "@/components/preview/brit-preview-client";
import { getFounderAccessState } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Brit Insurance — Working Note (Founder Preview)",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default async function BritPreviewPage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");

  const viewerName =
    access.status === "authenticated" ? access.founder.name : null;

  return <BritPreviewClient viewerName={viewerName} />;
}
