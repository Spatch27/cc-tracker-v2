import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import {
  BreakfastsListClient,
  type BreakfastSummaryItem,
  type SerializedQueuedItem,
} from "@/components/breakfasts/breakfasts-list-client";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import { listBreakfastsSummary } from "@/lib/breakfasts/queries";
import type { FounderOption } from "@/lib/founders";

export const dynamic = "force-dynamic";

export default async function BreakfastsPage({ searchParams }: { searchParams: Promise<{ invitation?: string }> }) {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");
  const founder = access.status === "authenticated" ? access.founder : null;

  const { invitation } = await searchParams;
  if (founder && invitation && z.string().uuid().safeParse(invitation).success && isDatabaseConfigured()) {
    const invitations = schema.breakfastInvitations;
    const [match] = await getDb().select({ eventId: invitations.eventId })
      .from(invitations).where(eq(invitations.id, invitation)).limit(1);
    if (match) redirect("/breakfasts/" + match.eventId + "?focus=" + invitation);
  }

  let dbReady = false;
  let founders: FounderOption[] = [];
  let events: BreakfastSummaryItem[] = [];
  let queueCountsByLocale: Record<string, number> = {};
  let queuedItems: SerializedQueuedItem[] = [];

  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      const summary = await listBreakfastsSummary(db);
      founders = summary.founders;
      queueCountsByLocale = summary.queueCountsByLocale;
      queuedItems = summary.queuedItems.map((q) => ({
        ...q,
        createdAt: q.createdAt.toISOString(),
      }));
      events = summary.events.map((ev) => ({
        id: ev.id,
        locale: ev.locale,
        title: ev.title,
        eventDate: ev.eventDate.toISOString(),
        venueName: ev.venueName,
        totalCapacity: ev.totalCapacity,
        status: ev.status,
        bookingStatus: ev.bookingStatus,
        depositPaid: ev.depositPaid,
        balancePaid: ev.balancePaid,
        inviteeCount: ev.inviteeCount,
        invitedCount: ev.invitedCount,
        notInvitedCount: ev.notInvitedCount,
        capacity: ev.capacity,
      }));
      dbReady = true;
    } catch {
      dbReady = false;
    }
  }

  return (
    <AppShell activePath="/breakfasts" founder={founder}>
      {invitation && <p role="status" className="mb-4 text-sm text-warning">This invitation is unavailable. Check the original commitment.</p>}
      <BreakfastsListClient
        initialEvents={events}
        founders={founders}
        queueCountsByLocale={queueCountsByLocale}
        initialQueuedItems={queuedItems}
        dbReady={dbReady}
      />
    </AppShell>
  );
}
