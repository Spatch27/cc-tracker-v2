import { and, desc, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import {
  ReviewsClient,
  type SerializedProposal,
  type SerializedSyncRun,
} from "@/components/reviews/reviews-client";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import { getIntegrationStatus } from "@/lib/env";
import {
  buildProposalContextMap,
  type ProposalContext,
} from "@/lib/governance/review-context";

export const dynamic = "force-dynamic";

export default async function ReviewsPage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");
  const founder = access.status === "authenticated" ? access.founder : null;
  const envStatus = getIntegrationStatus();

  let proposals: SerializedProposal[] = [];
  let contextById: Record<string, ProposalContext> = {};
  let lastReconcileRun: SerializedSyncRun | null = null;
  let dbReady = false;

  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      const [activeRows, historyRows, [reconcileRow]] = await Promise.all([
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
          .limit(1),
      ]);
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
      if (reconcileRow) {
        lastReconcileRun = {
          ...reconcileRow,
          startedAt: reconcileRow.startedAt.toISOString(),
          finishedAt: reconcileRow.finishedAt
            ? reconcileRow.finishedAt.toISOString()
            : null,
        };
      }
    } catch {
      proposals = [];
      contextById = {};
      lastReconcileRun = null;
    }
  }

  return (
    <AppShell activePath="/reviews" founder={founder}>
      <ReviewsClient
        initialProposals={proposals}
        initialContextById={contextById}
        initialLastReconcileRun={lastReconcileRun}
        dbReady={dbReady}
        folkConfigured={envStatus.folkConfigured}
      />
    </AppShell>
  );
}
