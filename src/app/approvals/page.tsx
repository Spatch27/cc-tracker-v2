import { desc } from "drizzle-orm";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import {
  ApprovalsClient,
  type SerializedMessageApproval,
} from "@/components/approvals/approvals-client";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import { ensureAllowlistedFounders, type FounderOption } from "@/lib/founders";
import {
  getSuppressedPersonSet,
  matchesSuppressedSet,
} from "@/lib/governance/do-not-contact";
import {
  loadBatchContactRelationshipWarnings,
  type RelationshipWarning,
} from "@/lib/relationships/warnings";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");
  const founder = access.status === "authenticated" ? access.founder : null;

  let messages: SerializedMessageApproval[] = [];
  let founders: FounderOption[] = [];
  let dbReady = false;

  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      const [rows, founderRows, suppressedSet] = await Promise.all([
        db
          .select()
          .from(schema.messageApprovals)
          .orderBy(desc(schema.messageApprovals.createdAt))
          .limit(100),
        ensureAllowlistedFounders(db),
        getSuppressedPersonSet(db),
      ]);
      dbReady = true;
      founders = founderRows;

      const warningItems = rows
        .filter(
          (m) =>
            Boolean(m.folkPersonLinkId) &&
            ["draft", "awaiting_approval", "approved"].includes(m.status),
        )
        .map((m) => ({
          key: m.id,
          folkPersonLinkId: m.folkPersonLinkId!,
          intendedChannel: m.channel,
          intendedRecipientAddress: m.recipientAddress,
          intendedBreakfastEventId: m.breakfastEventId,
        }));

      const warningMap =
        warningItems.length > 0
          ? await loadBatchContactRelationshipWarnings(db, {
              items: warningItems,
              viewingFounderId: founder?.userId ?? null,
            })
          : new Map<
              string,
              { warnings: RelationshipWarning[]; dismissedCount: number }
            >();

      messages = rows.map(({ approvalTokenHash: _omitted, ...m }) => {
        void _omitted;
        return {
          ...m,
          recipientDoNotContact: matchesSuppressedSet(suppressedSet, {
            folkPersonLinkId: m.folkPersonLinkId,
            recipientAddress: m.recipientAddress,
          }),
          warnings: warningMap.get(m.id)?.warnings ?? [],
          approvedAt: m.approvedAt ? m.approvedAt.toISOString() : null,
          executedAt: m.executedAt ? m.executedAt.toISOString() : null,
          createdAt: m.createdAt.toISOString(),
          updatedAt: m.updatedAt.toISOString(),
        };
      });
    } catch {
      messages = [];
    }
  }

  return (
    <AppShell activePath="/approvals" founder={founder}>
      <ApprovalsClient
        initialMessages={messages}
        founders={founders}
        dbReady={dbReady}
      />
    </AppShell>
  );
}
