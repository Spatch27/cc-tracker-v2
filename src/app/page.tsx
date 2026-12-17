import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { WeeklyBriefingClient } from "@/components/weekly/weekly-briefing-client";
import { getDb, isDatabaseConfigured } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import { getOverviewSummary } from "@/lib/dashboard";
import { getIntegrationStatus } from "@/lib/env";
import {
  getWeeklyBriefingData,
  type WeeklyBriefingPayload,
} from "@/lib/weekly-briefing";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") {
    redirect("/sign-in");
  }
  if (access.status === "forbidden") {
    redirect("/access-denied");
  }

  const founder = access.status === "authenticated" ? access.founder : null;
  const envStatus = getIntegrationStatus();
  const summary = await getOverviewSummary();

  let briefingData: WeeklyBriefingPayload = {
    generatedAt: new Date().toISOString(),
    weekEnding: new Date().toISOString(),
    ownerUserId: founder?.userId ?? "all",
    founders: [],
    pendingReviewsCount: summary.pendingProposalsCount,
    conflictProposalsCount: summary.conflictProposalsCount,
    pendingReviewItems: [],
    awaitingApprovalMessagesCount: summary.awaitingApprovalMessagesCount,
    breakfasts: [],
    breakfastChasesDue: [],
    warmListDue: [],
    warmListTotalActive: 0,
    warmListUpcomingCount: 0,
    goldFollowUpActions: [],
    goldPriorityAccounts: [],
  };

  let loaded = false;
  if (summary.dbReady && isDatabaseConfigured()) {
    try {
      briefingData = await getWeeklyBriefingData(getDb(), {
        ownerUserId: founder?.userId ?? "all",
        includePlanOptions: true,
      });
      loaded = true;
    } catch {
      // Keep a failed briefing distinct from an empty week.
    }
  }

  const integrationAttentionNeeded =
    !summary.dbReady ||
    !envStatus.databaseConfigured ||
    !envStatus.folkConfigured ||
    !envStatus.clerkConfigured ||
    !envStatus.allowlistConfigured;

  return (
    <AppShell activePath="/" founder={founder}>
      <div className="space-y-6">
        {integrationAttentionNeeded && (
          <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-xs text-warning flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {summary.dbError
                  ? `Database setup needed: ${summary.dbError}`
                  : "One or more core integrations need attention (Database, Clerk, Allowlist, or Folk CRM)."}
              </span>
            </div>
            <Link href="/admin" className="underline font-semibold">
              Open Administration &amp; Setup →
            </Link>
          </div>
        )}

        {!loaded ? (
          <div
            role="alert"
            className="rounded-xl border border-warning p-4 text-sm"
          >
            Weekly briefing unavailable.{" "}
            <Link className="underline" href="/">
              Try again
            </Link>
          </div>
        ) : (
          <WeeklyBriefingClient
            initialData={briefingData}
            currentFounderUserId={founder?.userId ?? null}
            dbReady={summary.dbReady}
          />
        )}
      </div>
    </AppShell>
  );
}
