import { loadReplyQueue } from "@/lib/breakfasts/replies";
import { and, desc, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import {
  ReviewsClient,
  type SerializedProposal,
  type SerializedSyncRun,
} from "@/components/reviews/reviews-client";
import { getDb, schema } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import { getIntegrationStatus } from "@/lib/env";
import {
  summarizeSyncHealth,
  type SyncHealthSummary,
} from "@/lib/folk/sync-status";
import { ensureAllowlistedFounders, type FounderOption } from "@/lib/founders";
import {
  buildProposalContextMap,
  type ProposalContext,
} from "@/lib/governance/review-context";
import {
  listBriefResponseQueue,
  type SerializedBriefResponse,
} from "@/lib/public-briefs";

export const dynamic = "force-dynamic";

export default async function ReviewsPage({
  searchParams,
}: {
  searchParams?: Promise<{ owner?: string }>;
}) {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");
  const founder = access.status === "authenticated" ? access.founder : null;
  const envStatus = getIntegrationStatus();
  const resolvedParams = searchParams ? await searchParams : {};

  let proposals: SerializedProposal[] = [];
  let contextById: Record<string, ProposalContext> = {};
  let founders: FounderOption[] = [];
  let lastReconcileRun: SerializedSyncRun | null = null;
  let syncHealth: SyncHealthSummary | null = null;
  let dbReady = false;
  let breakfastReplies: Awaited<ReturnType<typeof loadReplyQueue>> | null = null;
  let briefResponses: SerializedBriefResponse[] = [];

  if (envStatus.databaseConfigured) {
    try {
      const db = getDb();
      const [
        loadedFounders,
        activeRows,
        historyRows,
        reconcileRows,
        replies,
        loadedBriefResponses,
      ] = await Promise.all([
        ensureAllowlistedFounders(db),
        db
          .select()
          .from(schema.changeProposals)
          .where(
            inArray(schema.changeProposals.status, [
              "pending_review",
              "conflict",
              "approved",
            ]),
          )
          .orderBy(desc(schema.changeProposals.createdAt)),
        db
          .select()
          .from(schema.changeProposals)
          .where(
            inArray(schema.changeProposals.status, [
              "applied",
              "rejected",
              "failed",
            ]),
          )
          .orderBy(desc(schema.changeProposals.createdAt))
          .limit(100),
        db
          .select()
          .from(schema.syncRuns)
          .where(and(eq(schema.syncRuns.source, "folk_reconcile")))
          .orderBy(desc(schema.syncRuns.startedAt))
          .limit(25),
        loadReplyQueue(db).catch(() => null),
        listBriefResponseQueue(db).catch(() => []),
      ]);
      founders = loadedFounders;
      breakfastReplies = replies;
      briefResponses = loadedBriefResponses;
      const proposalRows = [...activeRows, ...historyRows].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      );
      contextById = await buildProposalContextMap(db, proposalRows);
      dbReady = true;
      proposals = proposalRows.map((p) => ({
        ...p,
        evidenceDate: p.evidenceDate ? p.evidenceDate.toISOString() : null,
        observedAt: p.observedAt.toISOString(),
        reviewedAt: p.reviewedAt ? p.reviewedAt.toISOString() : null,
        appliedAt: p.appliedAt ? p.appliedAt.toISOString() : null,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      }));
      const serializedRuns: SerializedSyncRun[] = reconcileRows.map((row) => ({
        id: row.id,
        status: row.status,
        triggerMode: row.triggerMode,
        recordsRead: row.recordsRead,
        accountsRemaining: row.accountsRemaining,
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
        visibilityGapNote: row.visibilityGapNote,
        errorSummary: row.errorSummary,
      }));
      lastReconcileRun = serializedRuns[0] ?? null;
      syncHealth = summarizeSyncHealth(serializedRuns);
    } catch {
      proposals = [];
      contextById = {};
      lastReconcileRun = null;
      syncHealth = null;
    }
  }

  const requestedOwner = resolvedParams.owner?.trim();
  const initialOwnerFilter =
    requestedOwner === "all" ||
    (requestedOwner && founders.some((f) => f.id === requestedOwner))
      ? requestedOwner
      : founder?.userId && founders.some((f) => f.id === founder.userId)
        ? founder.userId
        : "all";

  return (
    <AppShell activePath="/reviews" founder={founder}>
      <ReviewsClient
        breakfastReplies={breakfastReplies}
        briefResponses={briefResponses}
        initialProposals={proposals}
        initialContextById={contextById}
        initialLastReconcileRun={lastReconcileRun}
        initialSyncHealth={syncHealth}
        founders={founders}
        currentFounderUserId={founder?.userId ?? null}
        initialOwnerFilter={initialOwnerFilter}
        dbReady={dbReady}
        folkConfigured={envStatus.folkConfigured}
      />
    </AppShell>
  );
}
