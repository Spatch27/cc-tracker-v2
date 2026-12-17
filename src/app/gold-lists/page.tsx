import { and, desc, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import {
  GoldListsClient,
  type GoldListItem,
  type SerializedBulkSyncRun,
} from "@/components/gold-lists/gold-lists-client";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import type { FounderOption } from "@/lib/founders";
import {
  summarizeSyncHealth,
  type SyncHealthSummary,
} from "@/lib/folk/sync-status";
import { listGoldAccountsSummary } from "@/lib/gold-lists/queries";

export const dynamic = "force-dynamic";

export default async function GoldListsPage({
  searchParams,
}: {
  searchParams?: Promise<{ owner?: string }>;
}) {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");
  const founder = access.status === "authenticated" ? access.founder : null;
  const resolvedParams = searchParams ? await searchParams : {};

  let dbReady = false;
  let founders: FounderOption[] = [];
  let ownerCounts: Record<string, number> = {};
  let accounts: GoldListItem[] = [];
  let lastBulkSync: SerializedBulkSyncRun | null = null;
  let syncHealth: SyncHealthSummary | null = null;

  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      const [summary, recentSyncRows] = await Promise.all([
        listGoldAccountsSummary(db),
        db
          .select()
          .from(schema.syncRuns)
          .where(
            and(
              eq(schema.syncRuns.source, "folk_rest"),
              eq(schema.syncRuns.scope, "gold_accounts_bulk"),
            ),
          )
          .orderBy(desc(schema.syncRuns.startedAt))
          .limit(25),
      ]);
      const serializedRuns: SerializedBulkSyncRun[] = recentSyncRows.map(
        (row) => ({
          id: row.id,
          status: row.status,
          triggerMode: row.triggerMode,
          recordsRead: row.recordsRead,
          accountsRemaining: row.accountsRemaining,
          startedAt: row.startedAt.toISOString(),
          finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
          visibilityGapNote: row.visibilityGapNote,
          errorSummary: row.errorSummary,
        }),
      );
      lastBulkSync = serializedRuns[0] ?? null;
      syncHealth = summarizeSyncHealth(serializedRuns);
      founders = summary.founders;
      ownerCounts = summary.ownerCounts;
      accounts = summary.accounts.map((a) => ({
        id: a.id,
        ownerUserId: a.ownerUserId,
        ownerName: a.ownerName,
        status: a.status,
        companyName: a.companyName,
        companyDomain: a.companyDomain,
        folkCompanyId: a.folkCompanyId,
        marketingTeamSize: a.marketingTeamSize,
        legacySetupNotes: a.legacySetupNotes,
        holdUntil: a.holdUntil ? a.holdUntil.toISOString() : null,
        holdReason: a.holdReason ?? null,
        fit: a.fit,
        mappedContactsCount: a.mappedContactsCount,
        coverageGapsCount: a.coverageGapsCount,
        formerContactsCount: a.formerContactsCount,
        primaryContact: a.primaryContact,
        dimensionsCovered: a.dimensionsCovered,
        latestSignal: a.latestSignal
          ? {
              ...a.latestSignal,
              signalDate: a.latestSignal.signalDate
                ? a.latestSignal.signalDate.toISOString()
                : null,
            }
          : null,
        openActionsCount: a.openActionsCount,
        needsReviewActionsCount: a.needsReviewActionsCount,
        overdueActionsCount: a.overdueActionsCount,
        upcomingBreakfastCount: a.upcomingBreakfastCount,
        upcomingBreakfastLabel: a.upcomingBreakfastLabel,
        unverifiedContactActivity: a.unverifiedContactActivity
          ? {
              ...a.unverifiedContactActivity,
              occurredAt: a.unverifiedContactActivity.occurredAt.toISOString(),
            }
          : null,
        lastActivityAt: a.lastActivityAt ? a.lastActivityAt.toISOString() : null,
        lastVerifiedAt: a.lastVerifiedAt ? a.lastVerifiedAt.toISOString() : null,
      }));
      dbReady = true;
    } catch {
      dbReady = false;
    }
  }

  const requestedOwner = resolvedParams.owner?.trim();
  const initialOwnerFilter =
    requestedOwner === "all_active" ||
    requestedOwner === "archived" ||
    (requestedOwner && founders.some((f) => f.id === requestedOwner))
      ? requestedOwner
      : founder?.userId && founders.some((f) => f.id === founder.userId)
        ? founder.userId
        : "all_active";

  return (
    <AppShell activePath="/gold-lists" founder={founder}>
      <GoldListsClient
        initialAccounts={accounts}
        founders={founders}
        initialOwnerCounts={ownerCounts}
        currentFounderUserId={founder?.userId ?? null}
        initialOwnerFilter={initialOwnerFilter}
        initialLastBulkSync={lastBulkSync}
        initialSyncHealth={syncHealth}
        dbReady={dbReady}
        nowIso={new Date().toISOString()}
      />
    </AppShell>
  );
}
