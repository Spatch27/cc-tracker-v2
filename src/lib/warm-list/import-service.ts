import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { recordAuditEvent } from "@/lib/governance/audit";
import {
  parseWarmListCsv,
  type WarmImportFounderRef,
} from "@/lib/warm-list/import-parser";
import {
  matchWarmContactToFolk,
  type WarmMatchCandidate,
  type WarmMatchStatus,
} from "@/lib/warm-list/matching";
import { normalizeWarmName } from "@/lib/warm-list/rules";

export interface WarmImportPreviewRow {
  rowIndex: number;
  rowNumber: number;
  fullName: string;
  companyOrRole: string | null;
  email: string | null;
  linkedinUrl: string | null;
  folkPersonId: string | null;
  ownerUserId: string | null;
  ownerLabel: string;
  sharedWithBothFounders: boolean;
  relationshipType: "lead" | "partner";
  temperature: "hot" | "warm" | "cold";
  status: "active" | "waiting" | "parked" | "converted";
  nextFollowUpDate: string | null;
  nextAction: string | null;
  lastTouchpointSummary: string | null;
  notes: string | null;
  matchStatus: WarmMatchStatus;
  matchReason: string;
  matchedFolkPersonLinkId: string | null;
  candidates: WarmMatchCandidate[];
  alreadyExists: boolean;
  existingWarmId: string | null;
  existingHasConfirmedLink: boolean;
}

function buildNameCompanyKey(
  fullName: string,
  companyOrRole: string | null | undefined,
): string {
  return `${normalizeWarmName(fullName)}::${normalizeWarmName(companyOrRole ?? "")}`;
}

export async function runWarmListImport(
  db: AppDatabase,
  params: {
    csvText: string;
    mode: "preview" | "apply";
    overwriteExisting: boolean;
    founders: WarmImportFounderRef[];
    founderUserId: string | null;
    selectedLinks?: Record<string, string | null>;
    now?: Date;
  },
) {
  const now = params.now ?? new Date();
  const [people, companies, existingRows] = await Promise.all([
    db
      .select({
        id: schema.folkPeopleLink.id,
        folkPersonId: schema.folkPeopleLink.folkPersonId,
        fullName: schema.folkPeopleLink.fullName,
        email: schema.folkPeopleLink.email,
        linkedinUrl: schema.folkPeopleLink.linkedinUrl,
        jobTitle: schema.folkPeopleLink.jobTitle,
        folkCompanyLinkId: schema.folkPeopleLink.folkCompanyLinkId,
      })
      .from(schema.folkPeopleLink),
    db
      .select({
        id: schema.folkCompaniesLink.id,
        name: schema.folkCompaniesLink.name,
      })
      .from(schema.folkCompaniesLink),
    db
      .select({
        id: schema.warmListItems.id,
        fullName: schema.warmListItems.fullName,
        companyOrRole: schema.warmListItems.companyOrRole,
        folkPersonLinkId: schema.warmListItems.folkPersonLinkId,
      })
      .from(schema.warmListItems),
  ]);

  const companyById = new Map(companies.map((c) => [c.id, c.name]));
  const matchCandidates: WarmMatchCandidate[] = people.map((p) => ({
    folkPersonLinkId: p.id,
    folkPersonId: p.folkPersonId,
    fullName: p.fullName,
    email: p.email,
    linkedinUrl: p.linkedinUrl,
    jobTitle: p.jobTitle,
    companyName: p.folkCompanyLinkId
      ? companyById.get(p.folkCompanyLinkId) ?? null
      : null,
  }));

  const existingByFolkId = new Map<
    string,
    { id: string; folkPersonLinkId: string | null }
  >();
  const existingByNameCompany = new Map<
    string,
    { id: string; folkPersonLinkId: string | null }
  >();
  const existingByNameOnly = new Map<
    string,
    Array<{ id: string; folkPersonLinkId: string | null }>
  >();

  for (const row of existingRows) {
    if (row.folkPersonLinkId) {
      existingByFolkId.set(row.folkPersonLinkId, {
        id: row.id,
        folkPersonLinkId: row.folkPersonLinkId,
      });
    }
    const ncKey = buildNameCompanyKey(row.fullName, row.companyOrRole);
    if (!existingByNameCompany.has(ncKey)) {
      existingByNameCompany.set(ncKey, {
        id: row.id,
        folkPersonLinkId: row.folkPersonLinkId,
      });
    }
    const nameKey = normalizeWarmName(row.fullName);
    if (nameKey) {
      const list = existingByNameOnly.get(nameKey) ?? [];
      list.push({ id: row.id, folkPersonLinkId: row.folkPersonLinkId });
      existingByNameOnly.set(nameKey, list);
    }
  }

  const parsed = parseWarmListCsv(params.csvText, params.founders, now);
  const selectedLinks = params.selectedLinks ?? {};

  const previewRows: WarmImportPreviewRow[] = parsed.rows.map((row, idx) => {
    const match = matchWarmContactToFolk(
      {
        folkPersonId: row.folkPersonId,
        fullName: row.fullName,
        companyOrRole: row.companyOrRole,
        email: row.email,
        linkedinUrl: row.linkedinUrl,
      },
      matchCandidates,
    );

    const hasExplicitSelection = Object.prototype.hasOwnProperty.call(
      selectedLinks,
      String(idx),
    );
    const chosenPersonId = hasExplicitSelection
      ? selectedLinks[String(idx)] ?? null
      : match.autoLinkPersonId;

    let existingMatch =
      (chosenPersonId ? existingByFolkId.get(chosenPersonId) : undefined) ??
      existingByNameCompany.get(
        buildNameCompanyKey(row.fullName, row.companyOrRole),
      );

    if (!existingMatch && !row.companyOrRole) {
      const nameCandidates =
        existingByNameOnly.get(normalizeWarmName(row.fullName)) ?? [];
      if (nameCandidates.length === 1) {
        existingMatch = nameCandidates[0];
      }
    }

    return {
      ...row,
      rowIndex: idx,
      matchStatus: hasExplicitSelection && chosenPersonId ? "confirmed" : match.status,
      matchReason:
        hasExplicitSelection && chosenPersonId
          ? "Confirmed manually in import preview"
          : match.reason,
      matchedFolkPersonLinkId: chosenPersonId,
      candidates: match.candidates,
      alreadyExists: Boolean(existingMatch),
      existingWarmId: existingMatch?.id ?? null,
      existingHasConfirmedLink: Boolean(existingMatch?.folkPersonLinkId),
    };
  });

  const confirmedCount = previewRows.filter(
    (r) => r.matchStatus === "confirmed",
  ).length;
  const suggestedCount = previewRows.filter(
    (r) => r.matchStatus === "suggested",
  ).length;
  const ambiguousCount = previewRows.filter(
    (r) => r.matchStatus === "ambiguous",
  ).length;
  const unmatchedCount = previewRows.filter(
    (r) => r.matchStatus === "unmatched",
  ).length;
  const matchedFolkCount = previewRows.filter(
    (r) => r.matchedFolkPersonLinkId !== null,
  ).length;
  const existingCount = previewRows.filter((r) => r.alreadyExists).length;

  if (params.mode === "preview") {
    return {
      mode: "preview" as const,
      summary: {
        ...parsed.summary,
        matchedFolkCount,
        confirmedCount,
        suggestedCount,
        ambiguousCount,
        unmatchedCount,
        existingCount,
      },
      rows: previewRows,
    };
  }

  let created = 0;
  let updated = 0;
  let skipped = 0;
  const seenKeys = new Set<string>();

  for (const row of previewRows) {
    const dedupeKey = row.matchedFolkPersonLinkId
      ? `folk:${row.matchedFolkPersonLinkId}`
      : `nc:${buildNameCompanyKey(row.fullName, row.companyOrRole)}`;
    if (!normalizeWarmName(row.fullName) || seenKeys.has(dedupeKey)) {
      skipped += 1;
      continue;
    }
    seenKeys.add(dedupeKey);

    const parsedDate = row.nextFollowUpDate
      ? new Date(row.nextFollowUpDate)
      : null;
    const hasExplicitSelection = Object.prototype.hasOwnProperty.call(
      selectedLinks,
      String(row.rowIndex),
    );

    if (row.existingWarmId) {
      if (!params.overwriteExisting) {
        skipped += 1;
        continue;
      }

      // Never overwrite an existing confirmed Folk link via name match;
      // only update folkPersonLinkId if the founder explicitly chose a link
      // in preview OR no link existed yet and a confirmed match was resolved.
      const existingRecord = existingRows.find(
        (er) => er.id === row.existingWarmId,
      );
      const nextFolkLinkId = hasExplicitSelection
        ? row.matchedFolkPersonLinkId
        : existingRecord?.folkPersonLinkId ?? row.matchedFolkPersonLinkId;

      await db
        .update(schema.warmListItems)
        .set({
          folkPersonLinkId: nextFolkLinkId,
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
        .where(eq(schema.warmListItems.id, row.existingWarmId));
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
    actorUserId: params.founderUserId,
    action: "warm_list_csv_imported",
    entityType: "warm_list",
    newValue: {
      totalParsed: previewRows.length,
      created,
      updated,
      skipped,
      matchedFolkCount,
      confirmedCount,
      suggestedCount,
      ambiguousCount,
    },
    outcome: "succeeded",
  });

  return {
    mode: "apply" as const,
    created,
    updated,
    skipped,
    matchedFolkCount,
    confirmedCount,
    suggestedCount,
    ambiguousCount,
    totalParsed: previewRows.length,
  };
}
