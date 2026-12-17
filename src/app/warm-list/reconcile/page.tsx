import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { WarmReconciliationWorkspace } from "@/components/warm-list/reconciliation-workspace";
import { getDb, isDatabaseConfigured } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import { ensureAllowlistedFounders, type FounderOption } from "@/lib/founders";
import {
  runFullWarmFolkReconciliation,
  type WarmFolkReconciliationReport,
} from "@/lib/warm-list/reconcile-folk";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function WarmListReconcilePage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");
  const founder = access.status === "authenticated" ? access.founder : null;

  let dbReady = false;
  let founders: FounderOption[] = [];
  let report: WarmFolkReconciliationReport | null = null;
  const folkClient = createFolkClientFromEnv();

  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      const [loadedFounders, loadedReport] = await Promise.all([
        ensureAllowlistedFounders(db),
        runFullWarmFolkReconciliation(db, folkClient),
      ]);
      founders = loadedFounders;
      report = loadedReport;
      dbReady = true;
    } catch {
      dbReady = false;
    }
  }

  return (
    <AppShell activePath="/warm-list" founder={founder}>
      <WarmReconciliationWorkspace
        initialReport={report}
        founders={founders}
        dbReady={dbReady}
        folkConfigured={Boolean(folkClient)}
      />
    </AppShell>
  );
}
