import { and, desc, eq, ne } from "drizzle-orm";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import {
  isAuthorizedCronRequest,
  isBlankOnlyDriftConflict,
  runFolkReconciliation,
} from "@/lib/folk/reconcile";
import { recordAuditEvent } from "@/lib/governance/audit";
import { createDrizzleProposalStore } from "@/lib/governance/proposals";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json({ lastRun: null, databaseConfigured: false });
    }
    const db = getDb();
    const [lastRun] = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.source, "folk_reconcile"))
      .orderBy(desc(schema.syncRuns.startedAt))
      .limit(1);

    return Response.json({ lastRun: lastRun ?? null });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    let founderUserId: string | null = null;
    if (!isAuthorizedCronRequest(request)) {
      const founder = await requireFounderSession();
      founderUserId = founder.userId;
    }

    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const folkClient = createFolkClientFromEnv();
    if (!folkClient) {
      return Response.json(
        { error: "FOLK_API_KEY is not configured" },
        { status: 503 },
      );
    }

    const db = getDb();
    const [runningRow] = await db
      .insert(schema.syncRuns)
      .values({
        source: "folk_reconcile",
        scope: "linked_entities",
        status: "running",
        recordsRead: 0,
      })
      .returning();

    const [peopleLinks, companyLinks] = await Promise.all([
      db
        .select()
        .from(schema.folkPeopleLink)
        .where(ne(schema.folkPeopleLink.syncStatus, "unlinked")),
      db
        .select()
        .from(schema.folkCompaniesLink)
        .where(ne(schema.folkCompaniesLink.syncStatus, "unlinked")),
    ]);

    const personById = new Map(
      peopleLinks.map((p) => [
        p.id,
        {
          fullName: p.fullName,
          email: p.email,
          jobTitle: p.jobTitle,
          linkedinUrl: p.linkedinUrl,
        },
      ]),
    );
    const companyById = new Map(
      companyLinks.map((c) => [
        c.id,
        {
          name: c.name,
          domain: c.domain,
        },
      ]),
    );

    const summary = await runFolkReconciliation({
      peopleLinks: peopleLinks.map((p) => ({
        id: p.id,
        folkPersonId: p.folkPersonId,
        fullName: p.fullName,
        email: p.email,
        jobTitle: p.jobTitle,
        linkedinUrl: p.linkedinUrl,
      })),
      companyLinks: companyLinks.map((c) => ({
        id: c.id,
        folkCompanyId: c.folkCompanyId,
        name: c.name,
        domain: c.domain,
      })),
      folkClient,
      proposalStore: createDrizzleProposalStore(),
      initiatedByUserId: founderUserId,
      onAutoFillPerson: async (personLinkId, patch) => {
        const now = new Date();
        await db
          .update(schema.folkPeopleLink)
          .set({
            ...patch,
            lastSyncedAt: now,
            updatedAt: now,
          })
          .where(eq(schema.folkPeopleLink.id, personLinkId));
        const existing = personById.get(personLinkId);
        if (existing) {
          personById.set(personLinkId, {
            ...existing,
            ...patch,
          });
        }
      },
      onAutoFillCompany: async (companyLinkId, patch) => {
        const now = new Date();
        await db
          .update(schema.folkCompaniesLink)
          .set({
            ...patch,
            lastSyncedAt: now,
            updatedAt: now,
          })
          .where(eq(schema.folkCompaniesLink.id, companyLinkId));
        const existing = companyById.get(companyLinkId);
        if (existing) {
          companyById.set(companyLinkId, {
            ...existing,
            ...patch,
          });
        }
      },
    });

    // Auto-clear any pre-existing blank-only Folk drift conflicts whose blank fields
    // are now populated in the local Tracker cache from live Folk.
    let autoResolvedConflicts = 0;
    const openTrackerConflicts = await db
      .select()
      .from(schema.changeProposals)
      .where(
        and(
          eq(schema.changeProposals.status, "conflict"),
          eq(schema.changeProposals.targetSystem, "tracker"),
        ),
      );

    for (const row of openTrackerConflicts) {
      if (!isBlankOnlyDriftConflict(row)) continue;
      if (row.entityType !== "person" && row.entityType !== "company") continue;

      const localRecord =
        row.entityType === "person"
          ? personById.get(row.entityId)
          : companyById.get(row.entityId);
      if (!localRecord) continue;

      const fields = Object.keys(row.proposedChangesJson).filter(
        (k) => !k.startsWith("_"),
      );
      const allFieldsNowPopulated = fields.every((field) => {
        const proposedVal = row.proposedChangesJson[field];
        const currentVal = (localRecord as Record<string, unknown>)[field];
        if (typeof currentVal !== "string" || currentVal.trim() === "") {
          return false;
        }
        if (typeof proposedVal === "string" && proposedVal.trim() !== "") {
          if (field === "domain") {
            return currentVal.trim().toLowerCase() === proposedVal.trim().toLowerCase();
          }
          return currentVal.trim() === proposedVal.trim();
        }
        return true;
      });

      if (!allFieldsNowPopulated) continue;

      const now = new Date();
      await db
        .update(schema.changeProposals)
        .set({
          status: "applied",
          appliedAt: now,
          reviewedAt: now,
          reviewedByUserId: founderUserId,
          reviewNote:
            "Auto-filled blank tracker field from live Folk during reconciliation.",
          updatedAt: now,
        })
        .where(eq(schema.changeProposals.id, row.id));
      autoResolvedConflicts += 1;
    }

    const noteParts = [
      `${summary.conflictsCreated} new conflict(s)`,
      `${summary.conflictsAlreadyOpen} already tracked`,
    ];
    if (summary.autoFilledRecords > 0) {
      noteParts.push(
        `${summary.autoFilledRecords} record(s) auto-filled from Folk`,
      );
    }
    if (autoResolvedConflicts > 0) {
      noteParts.push(
        `${autoResolvedConflicts} blank-field conflict(s) auto-cleared`,
      );
    }

    const errorSummary =
      summary.errors.length > 0
        ? summary.errors
            .slice(0, 5)
            .map((e) => `${e.entityType}:${e.name} (${e.message})`)
            .join("; ")
        : null;

    const fullSummary = {
      ...summary,
      autoResolvedConflicts,
    };

    const [finishedRun] = await db
      .update(schema.syncRuns)
      .set({
        status: summary.status,
        recordsRead: summary.recordsChecked,
        visibilityGapNote: `${noteParts.join(", ")}.`,
        errorSummary,
        finishedAt: new Date(),
      })
      .where(eq(schema.syncRuns.id, runningRow.id))
      .returning();

    await recordAuditEvent({
      actorType: founderUserId ? "human" : "system",
      actorUserId: founderUserId,
      action: "folk_reconciliation_run",
      entityType: "sync_run",
      entityId: finishedRun.id,
      newValue: fullSummary,
      outcome: summary.status === "failed" ? "failed" : "succeeded",
    });

    return Response.json({ run: finishedRun, summary: fullSummary });
  } catch (err) {
    return errorResponse(err);
  }
}
