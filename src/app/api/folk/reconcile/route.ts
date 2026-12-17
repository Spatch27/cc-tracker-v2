import { and, desc, eq, ne } from "drizzle-orm";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import {
  type ActiveGoldAccountSnapshot,
  isAuthorizedCronRequest,
  isBlankOnlyDriftConflict,
  type MappedGoldAccountRef,
  runFolkReconciliation,
} from "@/lib/folk/reconcile";
import {
  acquireSyncLock,
  markSyncRunFailed,
  summarizeSyncHealth,
} from "@/lib/folk/sync-status";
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
    const runs = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.source, "folk_reconcile"))
      .orderBy(desc(schema.syncRuns.startedAt))
      .limit(25);

    const lastRun = runs[0] ?? null;
    const syncHealth = summarizeSyncHealth(
      runs.map((r) => ({
        id: r.id,
        status: r.status,
        triggerMode: r.triggerMode,
        recordsRead: r.recordsRead,
        accountsRemaining: r.accountsRemaining,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
        visibilityGapNote: r.visibilityGapNote,
        errorSummary: r.errorSummary,
      })),
    );

    return Response.json({ lastRun, syncHealth });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  let lockRunId: string | null = null;
  const db = isDatabaseConfigured() ? getDb() : null;

  try {
    let founderUserId: string | null = null;
    const isCron = isAuthorizedCronRequest(request);
    if (!isCron) {
      const founder = await requireFounderSession();
      founderUserId = founder.userId;
    }

    if (!db) {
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

    const triggerMode = isCron ? "automatic" : "manual";
    const lock = await acquireSyncLock(db, {
      source: "folk_reconcile",
      scope: "linked_entities",
      triggerMode,
    });
    if (!lock.acquired) {
      if (isCron) {
        return Response.json({
          ok: true,
          skipped: true,
          reason: "already_running",
          activeRunId: lock.activeRun.id,
        });
      }
      return Response.json(
        {
          error:
            "A Folk reconciliation check is already running. Please wait for it to finish.",
        },
        { status: 409 },
      );
    }
    lockRunId = lock.runId;

    const [peopleLinks, companyLinks, goldAccountsRows, goldContactsRows] =
      await Promise.all([
        db
          .select()
          .from(schema.folkPeopleLink)
          .where(ne(schema.folkPeopleLink.syncStatus, "unlinked")),
        db
          .select()
          .from(schema.folkCompaniesLink)
          .where(ne(schema.folkCompaniesLink.syncStatus, "unlinked")),
        db
          .select()
          .from(schema.goldAccounts)
          .where(eq(schema.goldAccounts.status, "active")),
        db.select().from(schema.goldAccountContacts),
      ]);

    const personById = new Map(
      peopleLinks.map((p) => [
        p.id,
        {
          folkPersonId: p.folkPersonId,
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
          folkCompanyId: c.folkCompanyId,
          name: c.name,
          domain: c.domain,
        },
      ]),
    );
    const activeGoldById = new Map(
      goldAccountsRows.map((ga) => [ga.id, ga]),
    );

    const mappedGoldByPersonId = new Map<string, MappedGoldAccountRef[]>();
    const contactsByGoldId = new Map<
      string,
      Array<(typeof goldContactsRows)[number]>
    >();

    for (const gc of goldContactsRows) {
      const ga = activeGoldById.get(gc.goldAccountId);
      if (!ga) continue;
      const list = contactsByGoldId.get(ga.id) ?? [];
      list.push(gc);
      contactsByGoldId.set(ga.id, list);

      if (gc.coverageStatus !== "mapped" || !gc.folkPersonLinkId) continue;
      const comp = companyById.get(ga.folkCompanyLinkId);
      if (!comp) continue;

      const personRefs = mappedGoldByPersonId.get(gc.folkPersonLinkId) ?? [];
      personRefs.push({
        goldAccountId: ga.id,
        goldAccountContactId: gc.id,
        folkCompanyId: comp.folkCompanyId,
        companyName: comp.name,
        roleCategory: gc.roleCategory,
        isPrimaryDecisionMaker: gc.isPrimaryDecisionMaker,
      });
      mappedGoldByPersonId.set(gc.folkPersonLinkId, personRefs);
    }

    const activeGoldAccounts: ActiveGoldAccountSnapshot[] = [];
    for (const ga of goldAccountsRows) {
      const comp = companyById.get(ga.folkCompanyLinkId);
      if (!comp) continue;
      const contacts = contactsByGoldId.get(ga.id) ?? [];
      const mappedFolkPersonIds: string[] = [];
      const allKnownGoldFolkPersonIds: string[] = [];
      for (const gc of contacts) {
        if (!gc.folkPersonLinkId) continue;
        const p = personById.get(gc.folkPersonLinkId);
        if (!p) continue;
        allKnownGoldFolkPersonIds.push(p.folkPersonId);
        if (gc.coverageStatus === "mapped") {
          mappedFolkPersonIds.push(p.folkPersonId);
        }
      }
      activeGoldAccounts.push({
        goldAccountId: ga.id,
        companyLinkId: ga.folkCompanyLinkId,
        folkCompanyId: comp.folkCompanyId,
        companyName: comp.name,
        mappedFolkPersonIds,
        allKnownGoldFolkPersonIds,
      });
    }

    const summary = await runFolkReconciliation({
      peopleLinks: peopleLinks.map((p) => {
        const company = p.folkCompanyLinkId
          ? companyById.get(p.folkCompanyLinkId) ?? null
          : null;
        return {
          id: p.id,
          folkPersonId: p.folkPersonId,
          fullName: p.fullName,
          email: p.email,
          jobTitle: p.jobTitle,
          linkedinUrl: p.linkedinUrl,
          companyLinkId: p.folkCompanyLinkId,
          folkCompanyId: company?.folkCompanyId ?? null,
          companyName: company?.name ?? null,
          mappedGoldAccounts: mappedGoldByPersonId.get(p.id) ?? [],
        };
      }),
      companyLinks: companyLinks.map((c) => ({
        id: c.id,
        folkCompanyId: c.folkCompanyId,
        name: c.name,
        domain: c.domain,
      })),
      goldAccounts: activeGoldAccounts,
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
    if (summary.companyMovesCreated > 0) {
      noteParts.push(`${summary.companyMovesCreated} company move(s)`);
    }
    if (summary.newGoldContactsCreated > 0) {
      noteParts.push(
        `${summary.newGoldContactsCreated} new Gold List contact(s)`,
      );
    }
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
      .where(eq(schema.syncRuns.id, lockRunId))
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
    if (db && lockRunId) {
      try {
        await markSyncRunFailed(db, lockRunId, err);
      } catch {
        // Ignore secondary error while marking failed lock row.
      }
    }
    return errorResponse(err);
  }
}
