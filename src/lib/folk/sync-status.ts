import { and, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";

export type SyncTriggerMode = "automatic" | "manual";
export type SyncRunStatus =
  | "running"
  | "succeeded"
  | "partial"
  | "incomplete"
  | "failed";

export interface SerializedSyncRun {
  id?: string;
  status: string;
  triggerMode?: SyncTriggerMode;
  recordsRead: number;
  accountsRemaining?: number;
  startedAt: string;
  finishedAt: string | null;
  visibilityGapNote: string | null;
  errorSummary: string | null;
}

export interface SyncHealthSummary {
  lastAutoRun: SerializedSyncRun | null;
  lastManualRun: SerializedSyncRun | null;
  lastSuccessfulRun: SerializedSyncRun | null;
  lastAnyRun: SerializedSyncRun | null;
  isOverdue: boolean;
  isAutoOverdue: boolean;
  hasIncompleteRun: boolean;
  accountsRemaining: number;
}

/**
 * Classifies a bulk interaction sync run accurately, distinguishing full success,
 * partial contact errors, execution-budget truncation (`incomplete`), and total failure.
 */
export function classifyBulkSyncStatus(params: {
  accountsProcessed: number;
  remainingCount: number;
  errorCount: number;
}): Exclude<SyncRunStatus, "running"> {
  if (params.errorCount > 0 && params.accountsProcessed === 0) {
    return "failed";
  }
  if (params.errorCount > 0) {
    return "partial";
  }
  if (params.remainingCount > 0) {
    return "incomplete";
  }
  return "succeeded";
}

/**
 * Acquires an exclusive DB-backed lock row in `sync_runs` for a given (source, scope).
 * Any stale `running` lock older than `staleLockMinutes` (default 5 min) is marked
 * failed so a crashed serverless invocation never blocks future runs permanently.
 */
export async function acquireSyncLock(
  db: AppDatabase,
  params: {
    source: string;
    scope: string;
    triggerMode: SyncTriggerMode;
    staleLockMinutes?: number;
    now?: Date;
  },
): Promise<
  | { acquired: true; runId: string }
  | {
      acquired: false;
      activeRun: { id: string; startedAt: Date; triggerMode: string };
    }
> {
  const now = params.now ?? new Date();
  const staleMinutes = params.staleLockMinutes ?? 5;
  const staleCutoff = new Date(now.getTime() - staleMinutes * 60_000);

  const runningRows = await db
    .select({
      id: schema.syncRuns.id,
      startedAt: schema.syncRuns.startedAt,
      triggerMode: schema.syncRuns.triggerMode,
    })
    .from(schema.syncRuns)
    .where(
      and(
        eq(schema.syncRuns.source, params.source),
        eq(schema.syncRuns.scope, params.scope),
        eq(schema.syncRuns.status, "running"),
      ),
    )
    .orderBy(desc(schema.syncRuns.startedAt));

  for (const row of runningRows) {
    if (row.startedAt.getTime() < staleCutoff.getTime()) {
      await db
        .update(schema.syncRuns)
        .set({
          status: "failed",
          errorSummary:
            "Previous sync run exceeded timeout before completing (stale lock cleared).",
          finishedAt: now,
        })
        .where(eq(schema.syncRuns.id, row.id));
    } else {
      return { acquired: false, activeRun: row };
    }
  }

  const [created] = await db
    .insert(schema.syncRuns)
    .values({
      source: params.source,
      scope: params.scope,
      triggerMode: params.triggerMode,
      status: "running",
      recordsRead: 0,
      accountsRemaining: 0,
      startedAt: now,
    })
    .returning({ id: schema.syncRuns.id });

  return { acquired: true, runId: created.id };
}

export async function markSyncRunFailed(
  db: AppDatabase,
  runId: string,
  error: unknown,
): Promise<void> {
  const message =
    error instanceof Error ? error.message : "Unexpected sync failure";
  await db
    .update(schema.syncRuns)
    .set({
      status: "failed",
      errorSummary: message.slice(0, 500),
      finishedAt: new Date(),
    })
    .where(eq(schema.syncRuns.id, runId));
}

function getRunTimestampMs(run: SerializedSyncRun | null): number {
  if (!run) return 0;
  const parsed = Date.parse(run.finishedAt ?? run.startedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Summarizes recent `sync_runs` into separate automatic vs manual health indicators,
 * overdue status (>26h without a completed successful run), and remaining accounts.
 */
export function summarizeSyncHealth(
  runs: readonly SerializedSyncRun[],
  options?: { overdueAfterHours?: number; now?: Date },
): SyncHealthSummary {
  const now = options?.now ?? new Date();
  const overdueMs = (options?.overdueAfterHours ?? 26) * 3_600_000;

  const sorted = [...runs].sort(
    (a, b) => getRunTimestampMs(b) - getRunTimestampMs(a),
  );

  const nonRunning = sorted.filter((r) => r.status !== "running");
  const lastAnyRun = nonRunning[0] ?? sorted[0] ?? null;
  const lastAutoRun =
    nonRunning.find((r) => r.triggerMode === "automatic") ?? null;
  const lastManualRun =
    nonRunning.find((r) => (r.triggerMode ?? "manual") === "manual") ?? null;
  const lastSuccessfulRun =
    nonRunning.find((r) => r.status === "succeeded") ?? null;
  const lastSuccessfulAutoRun =
    nonRunning.find(
      (r) => r.triggerMode === "automatic" && r.status === "succeeded",
    ) ?? null;

  const lastSuccessMs = getRunTimestampMs(lastSuccessfulRun);
  const lastAutoSuccessMs = getRunTimestampMs(lastSuccessfulAutoRun);

  const isOverdue =
    !lastSuccessfulRun || now.getTime() - lastSuccessMs > overdueMs;
  const isAutoOverdue =
    !lastSuccessfulAutoRun || now.getTime() - lastAutoSuccessMs > overdueMs;

  const hasIncompleteRun = lastAnyRun?.status === "incomplete";
  const accountsRemaining =
    lastAnyRun?.status === "incomplete"
      ? Math.max(0, lastAnyRun.accountsRemaining ?? 0)
      : 0;

  return {
    lastAutoRun,
    lastManualRun,
    lastSuccessfulRun,
    lastAnyRun,
    isOverdue,
    isAutoOverdue,
    hasIncompleteRun,
    accountsRemaining,
  };
}
