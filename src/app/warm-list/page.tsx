import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { WarmListClient } from "@/components/warm-list/warm-list-client";
import { getDb, isDatabaseConfigured } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import { ensureAllowlistedFounders, type FounderOption } from "@/lib/founders";
import { listWarmListItems, type SerializedWarmListItem } from "@/lib/warm-list/queries";

export const dynamic = "force-dynamic";

export default async function WarmListPage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");
  const founder = access.status === "authenticated" ? access.founder : null;

  let dbReady = false;
  let founders: FounderOption[] = [];
  let items: SerializedWarmListItem[] = [];

  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      const [loadedFounders, loadedItems] = await Promise.all([
        ensureAllowlistedFounders(db),
        listWarmListItems(db),
      ]);
      founders = loadedFounders;
      items = loadedItems;
      dbReady = true;
    } catch {
      dbReady = false;
    }
  }

  return (
    <AppShell activePath="/warm-list" founder={founder}>
      <WarmListClient
        initialItems={items}
        founders={founders}
        currentFounderUserId={founder?.userId ?? null}
        dbReady={dbReady}
        nowIso={new Date().toISOString()}
      />
    </AppShell>
  );
}
