import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { ensureAllowlistedFounders } from "@/lib/founders";
import { recordAuditEvent } from "@/lib/governance/audit";
import { parseWarmListCsv } from "@/lib/warm-list/import-parser";
import { normalizeWarmName } from "@/lib/warm-list/rules";

export const dynamic = "force-dynamic";

const importWarmSchema = z.object({
  csvText: z.string().min(1).max(2_000_000),
  mode: z.enum(["preview", "apply"]).default("preview"),
  overwriteExisting: z.boolean().default(false),
});

export async function POST(request: Request) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const body = importWarmSchema.parse(await request.json());
    const db = getDb();

    const [founders, people, existingRows] = await Promise.all([
      ensureAllowlistedFounders(db),
      db
        .select({
          id: schema.folkPeopleLink.id,
          fullName: schema.folkPeopleLink.fullName,
        })
        .from(schema.folkPeopleLink),
      db
        .select({
          id: schema.warmListItems.id,
          fullName: schema.warmListItems.fullName,
        })
        .from(schema.warmListItems),
    ]);

    const personByName = new Map<string, string>();
    for (const p of people) {
      const key = normalizeWarmName(p.fullName);
      if (key && !personByName.has(key)) {
        personByName.set(key, p.id);
      }
    }

    const existingByName = new Map<string, string>();
    for (const row of existingRows) {
      const key = normalizeWarmName(row.fullName);
      if (key && !existingByName.has(key)) {
        existingByName.set(key, row.id);
      }
    }

    const parsed = parseWarmListCsv(body.csvText, founders);

    const previewRows = parsed.rows.map((row) => {
      const key = normalizeWarmName(row.fullName);
      const matchedFolkPersonLinkId = personByName.get(key) ?? null;
      const existingWarmId = existingByName.get(key) ?? null;
      return {
        ...row,
        matchedFolkPersonLinkId,
        alreadyExists: Boolean(existingWarmId),
      };
    });

    const matchedFolkCount = previewRows.filter(
      (r) => r.matchedFolkPersonLinkId !== null,
    ).length;
    const existingCount = previewRows.filter((r) => r.alreadyExists).length;

    if (body.mode === "preview") {
      return Response.json({
        mode: "preview",
        summary: {
          ...parsed.summary,
          matchedFolkCount,
          existingCount,
        },
        rows: previewRows,
      });
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const seenInFile = new Set<string>();
    const now = new Date();

    for (const row of previewRows) {
      const key = normalizeWarmName(row.fullName);
      if (!key || seenInFile.has(key)) {
        skipped += 1;
        continue;
      }
      seenInFile.add(key);

      const existingId = existingByName.get(key);
      const parsedDate = row.nextFollowUpDate
        ? new Date(row.nextFollowUpDate)
        : null;

      if (existingId) {
        if (!body.overwriteExisting) {
          skipped += 1;
          continue;
        }
        await db
          .update(schema.warmListItems)
          .set({
            folkPersonLinkId: row.matchedFolkPersonLinkId,
            companyOrRole: row.companyOrRole,
            ownerUserId: row.sharedWithBothFounders ? null : row.ownerUserId,
            sharedWithBothFounders: row.sharedWithBothFounders,
            relationshipType: row.relationshipType,
            temperature: row.temperature,
            status: row.status,
            nextFollowUpDate: parsedDate,
            nextAction: row.nextAction,
            lastTouchpointSummary: row.lastTouchpointSummary,
            notes: row.notes,
            updatedAt: now,
          })
          .where(eq(schema.warmListItems.id, existingId));
        updated += 1;
        continue;
      }

      await db.insert(schema.warmListItems).values({
        folkPersonLinkId: row.matchedFolkPersonLinkId,
        fullName: row.fullName,
        companyOrRole: row.companyOrRole,
        ownerUserId: row.sharedWithBothFounders ? null : row.ownerUserId,
        sharedWithBothFounders: row.sharedWithBothFounders,
        relationshipType: row.relationshipType,
        temperature: row.temperature,
        status: row.status,
        nextFollowUpDate: parsedDate,
        nextAction: row.nextAction,
        lastTouchpointSummary: row.lastTouchpointSummary,
        notes: row.notes,
        createdAt: now,
        updatedAt: now,
      });
      created += 1;
    }

    await recordAuditEvent({
      actorType: "human",
      actorUserId: founder.userId,
      action: "warm_list_csv_imported",
      entityType: "warm_list",
      newValue: {
        totalParsed: previewRows.length,
        created,
        updated,
        skipped,
        matchedFolkCount,
      },
      outcome: "succeeded",
    });

    return Response.json({
      mode: "apply",
      created,
      updated,
      skipped,
      matchedFolkCount,
      totalParsed: previewRows.length,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
