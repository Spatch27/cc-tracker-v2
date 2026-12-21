import { and, desc, eq, lt } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";

// Optional calendar access can fail without invalidating past activity.
// Exhausting the sweep budget is different: the next pass must retry.
export function syncDeadlineReached(deadlineMs?: number, error?: unknown) {
  return (deadlineMs !== undefined && Date.now() >= deadlineMs) ||
    (error instanceof Error && /^(?:Folk )?sync deadline reached$/i.test(error.message));
}

export function checkSyncDeadline(deadlineMs?: number) {
  if (syncDeadlineReached(deadlineMs)) throw new Error("Sync deadline reached");
}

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
  triggerMode?: SyncTriggerMode | null;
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
  lastUnknownTriggerRun: SerializedSyncRun | null;
  lastSuccessfulRun: SerializedSyncRun | null;
  lastAnyRun: SerializedSyncRun | null;
  isOverdue: boolean;
  isAutoOverdue: boolean;
  hasIncompleteRun: boolean;
  accountsRemaining: number;
}

/**
 * Classifies a bulk interaction sync run accurately using separate succeeded,
 * failed, and unattempted counts alongside total contact errors.
 */
export function classifyBulkSyncStatus(params: {
  accountsSucceeded?: number;
  accountsFailed?: number;
  accountsUnattempted?: number;
  accountsProcessed?: number;
  remainingCount?: number;
  errorCount: number;
}): Exclude<SyncRunStatus, "running"> {
  const failed = params.accountsFailed ?? 0;
  const succeeded =
    params.accountsSucceeded ??
    Math.max(0, (params.accountsProcessed ?? 0) - failed);
  const unattempted =
    params.accountsUnattempted ?? params.remainingCount ?? 0;

  if ((failed > 0 || params.errorCount > 0) && succeeded === 0) {
    return "failed";
  }
  if (failed > 0 || params.errorCount > 0) {
    return "partial";
  }
  if (unattempted > 0) {
    return "incomplete";
  }
  return "succeeded";
}

function getPostgresErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const record = err as { code?: unknown; cause?: { code?: unknown } };
  if (typeof record.code === "string") return record.code;
  if (record.cause && typeof record.cause.code === "string") {
    return record.cause.code;
  }
  return undefined;
}

/**
 * Acquires an exclusive DB-backed lock row in `sync_runs` for a given (source, scope).
 * Clears stale running locks atomically (`UPDATE ... WHERE started_at < cutoff`), then
 * relies on Postgres partial unique index `sync_runs_active_lock_uidx` via atomic
 * `INSERT ... ON CONFLICT DO NOTHING` so simultaneous callers cannot both acquire.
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
      activeRun: {
        id: string;
        startedAt: Date;
        triggerMode: string | null;
      };
    }
> {
  const now = params.now ?? new Date();
  const staleMinutes = params.staleLockMinutes ?? 5;
  const staleCutoff = new Date(now.getTime() - staleMinutes * 60_000);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    await db
      .update(schema.syncRuns)
      .set({
        status: "failed",
        errorSummary:
          "Previous sync run exceeded timeout before completing (stale lock cleared).",
        finishedAt: now,
      })
      .where(
        and(
          eq(schema.syncRuns.source, params.source),
          eq(schema.syncRuns.scope, params.scope),
          eq(schema.syncRuns.status, "running"),
          lt(schema.syncRuns.startedAt, staleCutoff),
        ),
      );

    let created: Array<{ id: string }> = [];
    try {
      created = await db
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
        .onConflictDoNothing()
        .returning({ id: schema.syncRuns.id });
    } catch (err) {
      if (getPostgresErrorCode(err) !== "23505") {
        throw err;
      }
      created = [];
    }

    if (created[0]?.id) {
      return { acquired: true, runId: created[0].id };
    }

    const activeRows = await db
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

    const currentActive = activeRows[0];
    if (currentActive) {
      // If a stale lock only just became stale, loop once more to clear & retry.
      if (
        attempt === 0 &&
        currentActive.startedAt.getTime() < staleCutoff.getTime()
      ) {
        continue;
      }
      return { acquired: false, activeRun: currentActive };
    }
  }

  return {
    acquired: false,
    activeRun: {
      id: "unknown",
      startedAt: now,
      triggerMode: params.triggerMode,
    },
  };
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
    nonRunning.find((r) => r.triggerMode === "manual") ?? null;
  const lastUnknownTriggerRun =
    nonRunning.find((r) => r.triggerMode == null) ?? null;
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

  const retainsRemaining =
    lastAnyRun?.status === "incomplete" ||
    lastAnyRun?.status === "partial" ||
    lastAnyRun?.status === "failed";
  const accountsRemaining = retainsRemaining
    ? Math.max(0, lastAnyRun?.accountsRemaining ?? 0)
    : 0;
  const hasIncompleteRun =
    lastAnyRun?.status === "incomplete" || accountsRemaining > 0;

  return {
    lastAutoRun,
    lastManualRun,
    lastUnknownTriggerRun,
    lastSuccessfulRun,
    lastAnyRun,
    isOverdue,
    isAutoOverdue,
    hasIncompleteRun,
    accountsRemaining,
  };
}
