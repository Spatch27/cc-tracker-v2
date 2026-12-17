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
import {
  normalizeWarmName,
  type WarmRelationshipType,
  type WarmStatus,
  type WarmTemperature,
} from "@/lib/warm-list/rules";

export interface WarmExistingRowCandidate {
  id: string;
  fullName: string;
  companyOrRole: string | null;
  folkPersonLinkId: string | null;
}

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
  relationshipType: WarmRelationshipType;
  temperature: WarmTemperature;
  status: WarmStatus;
  providedRelationshipType: WarmRelationshipType | null;
  providedTemperature: WarmTemperature | null;
  providedStatus: WarmStatus | null;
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
  existingMatchKind: "folk_id" | "name_company" | "ambiguous" | "none";
  requiresResolution: boolean;
  resolutionReason: string | null;
  existingCandidates: WarmExistingRowCandidate[];
  selectedResolution: string | null;
}

interface ExistingWarmRowRecord extends WarmExistingRowCandidate {
  ownerUserId?: string | null;
  sharedWithBothFounders?: boolean;
  relationshipType?: WarmRelationshipType;
  temperature?: WarmTemperature;
  status?: WarmStatus;
  nextFollowUpDate?: Date | null;
  nextAction?: string | null;
  lastTouchpointSummary?: string | null;
  notes?: string | null;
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
    selectedResolutions?: Record<string, string>;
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
        ownerUserId: schema.warmListItems.ownerUserId,
        sharedWithBothFounders: schema.warmListItems.sharedWithBothFounders,
        relationshipType: schema.warmListItems.relationshipType,
        temperature: schema.warmListItems.temperature,
        status: schema.warmListItems.status,
        nextFollowUpDate: schema.warmListItems.nextFollowUpDate,
        nextAction: schema.warmListItems.nextAction,
        lastTouchpointSummary: schema.warmListItems.lastTouchpointSummary,
        notes: schema.warmListItems.notes,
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

  const existingById = new Map<string, ExistingWarmRowRecord>();
  const existingByFolkId = new Map<string, ExistingWarmRowRecord>();
  const existingByNameCompanyList = new Map<string, ExistingWarmRowRecord[]>();
  const existingByNameOnly = new Map<string, ExistingWarmRowRecord[]>();

  for (const row of existingRows as ExistingWarmRowRecord[]) {
    existingById.set(row.id, row);
    if (row.folkPersonLinkId) {
      existingByFolkId.set(row.folkPersonLinkId, row);
    }
    if (row.companyOrRole && normalizeWarmName(row.companyOrRole)) {
      const ncKey = buildNameCompanyKey(row.fullName, row.companyOrRole);
      const ncList = existingByNameCompanyList.get(ncKey) ?? [];
      ncList.push(row);
      existingByNameCompanyList.set(ncKey, ncList);
    }
    const nameKey = normalizeWarmName(row.fullName);
    if (nameKey) {
      const list = existingByNameOnly.get(nameKey) ?? [];
      list.push(row);
      existingByNameOnly.set(nameKey, list);
    }
  }

  const parsed = parseWarmListCsv(params.csvText, params.founders, now);
  const selectedLinks = params.selectedLinks ?? {};
  const selectedResolutions = params.selectedResolutions ?? {};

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

    const chosenResolution = selectedResolutions[String(idx)] ?? null;
    const resolvedUpdateId =
      chosenResolution && chosenResolution.startsWith("update:")
        ? chosenResolution.slice("update:".length)
        : null;

    let existingMatch: ExistingWarmRowRecord | undefined;
    let existingMatchKind: WarmImportPreviewRow["existingMatchKind"] = "none";
    let requiresResolution = false;
    let resolutionReason: string | null = null;
    let existingCandidates: WarmExistingRowCandidate[] = [];

    const byFolkId = chosenPersonId
      ? existingByFolkId.get(chosenPersonId)
      : undefined;

    if (byFolkId) {
      existingMatch = byFolkId;
      existingMatchKind = "folk_id";
    } else {
      const hasCompany = Boolean(
        row.companyOrRole && normalizeWarmName(row.companyOrRole),
      );
      const ncMatches = hasCompany
        ? existingByNameCompanyList.get(
            buildNameCompanyKey(row.fullName, row.companyOrRole),
          ) ?? []
        : [];
      const nameMatches =
        existingByNameOnly.get(normalizeWarmName(row.fullName)) ?? [];
      const uncompaniedExistingMatches = nameMatches.filter(
        (c) => !c.companyOrRole || !normalizeWarmName(c.companyOrRole),
      );

      if (ncMatches.length > 0) {
        const conflicting = Boolean(chosenPersonId)
          ? ncMatches.filter(
              (c) =>
                c.folkPersonLinkId !== null &&
                c.folkPersonLinkId !== chosenPersonId,
            )
          : [];
        if (conflicting.length > 0) {
          requiresResolution = true;
          existingMatchKind = "ambiguous";
          existingCandidates = ncMatches.map((c) => ({
            id: c.id,
            fullName: c.fullName,
            companyOrRole: c.companyOrRole,
            folkPersonLinkId: c.folkPersonLinkId,
          }));
          resolutionReason =
            "Incoming confirmed Folk identity conflicts with an existing Warm List row at the same company";
        } else if (ncMatches.length === 1) {
          existingMatch = ncMatches[0];
          existingMatchKind = "name_company";
        } else {
          requiresResolution = true;
          existingMatchKind = "ambiguous";
          existingCandidates = ncMatches.map((c) => ({
            id: c.id,
            fullName: c.fullName,
            companyOrRole: c.companyOrRole,
            folkPersonLinkId: c.folkPersonLinkId,
          }));
          resolutionReason =
            "Multiple existing Warm List rows share this name and company";
        }
      } else if (!hasCompany && nameMatches.length > 0) {
        const hasFolkConflict =
          Boolean(chosenPersonId) &&
          nameMatches.some(
            (c) =>
              c.folkPersonLinkId !== null &&
              c.folkPersonLinkId !== chosenPersonId,
          );
        requiresResolution = true;
        existingMatchKind = "ambiguous";
        existingCandidates = nameMatches.map((c) => ({
          id: c.id,
          fullName: c.fullName,
          companyOrRole: c.companyOrRole,
          folkPersonLinkId: c.folkPersonLinkId,
        }));
        resolutionReason = hasFolkConflict
          ? "Company missing and incoming confirmed Folk identity conflicts with existing contact(s) of the same name"
          : "Company missing; cannot automatically match existing contact by name alone";
      } else if (hasCompany && uncompaniedExistingMatches.length > 0) {
        requiresResolution = true;
        existingMatchKind = "ambiguous";
        existingCandidates = uncompaniedExistingMatches.map((c) => ({
          id: c.id,
          fullName: c.fullName,
          companyOrRole: c.companyOrRole,
          folkPersonLinkId: c.folkPersonLinkId,
        }));
        resolutionReason =
          "Existing Warm List contact with this name has no company recorded";
      }
    }

    if (requiresResolution && chosenResolution) {
      if (chosenResolution === "create_new") {
        existingMatch = undefined;
      } else if (resolvedUpdateId && existingById.has(resolvedUpdateId)) {
        existingMatch = existingById.get(resolvedUpdateId);
      }
    }

    const effectiveRelationshipType =
      existingMatch && params.overwriteExisting
        ? row.providedRelationshipType ??
          existingMatch.relationshipType ??
          row.relationshipType
        : row.relationshipType;
    const effectiveTemperature =
      existingMatch && params.overwriteExisting
        ? row.providedTemperature ??
          existingMatch.temperature ??
          row.temperature
        : row.temperature;
    const effectiveStatus =
      existingMatch && params.overwriteExisting
        ? row.providedStatus ?? existingMatch.status ?? row.status
        : row.status;

    return {
      ...row,
      relationshipType: effectiveRelationshipType,
      temperature: effectiveTemperature,
      status: effectiveStatus,
      rowIndex: idx,
      matchStatus:
        hasExplicitSelection && chosenPersonId ? "confirmed" : match.status,
      matchReason:
        hasExplicitSelection && chosenPersonId
          ? "Confirmed manually in import preview"
          : match.reason,
      matchedFolkPersonLinkId: chosenPersonId,
      candidates: match.candidates,
      alreadyExists: Boolean(existingMatch) || requiresResolution,
      existingWarmId: existingMatch?.id ?? null,
      existingHasConfirmedLink: Boolean(existingMatch?.folkPersonLinkId),
      existingMatchKind,
      requiresResolution,
      resolutionReason,
      existingCandidates,
      selectedResolution: chosenResolution,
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
  const resolutionRequiredCount = previewRows.filter(
    (r) => r.requiresResolution,
  ).length;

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
        resolutionRequiredCount,
      },
      rows: previewRows,
    };
  }

  let created = 0;
  let updated = 0;
  let skipped = 0;
  let unresolvedSkipped = 0;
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

    if (row.requiresResolution) {
      const resChoice = row.selectedResolution;
      const isCreateNew = resChoice === "create_new";
      const isExplicitUpdate =
        Boolean(resChoice && resChoice.startsWith("update:")) &&
        Boolean(row.existingWarmId);
      if (!isCreateNew && !isExplicitUpdate) {
        skipped += 1;
        unresolvedSkipped += 1;
        continue;
      }
    }

    const parsedDate = row.nextFollowUpDate
      ? new Date(row.nextFollowUpDate)
      : null;
    const hasExplicitSelection = Object.prototype.hasOwnProperty.call(
      selectedLinks,
      String(row.rowIndex),
    );

    if (row.existingWarmId && row.selectedResolution !== "create_new") {
      const explicitlyResolvedUpdate = Boolean(
        row.requiresResolution &&
          row.selectedResolution &&
          row.selectedResolution.startsWith("update:"),
      );
      if (!params.overwriteExisting && !explicitlyResolvedUpdate) {
        skipped += 1;
        continue;
      }

      // Never overwrite an existing confirmed Folk link via name match;
      // only update folkPersonLinkId if the founder explicitly chose a link
      // in preview OR no link existed yet and a confirmed match was resolved.
      const existingRecord = existingById.get(row.existingWarmId);
      const nextFolkLinkId = hasExplicitSelection
        ? row.matchedFolkPersonLinkId
        : existingRecord?.folkPersonLinkId ?? row.matchedFolkPersonLinkId;

      const hasCsvOwnership =
        row.sharedWithBothFounders || row.ownerUserId !== null;
      const preservedOwnerUserId = hasCsvOwnership
        ? row.sharedWithBothFounders
          ? null
          : row.ownerUserId
        : existingRecord?.ownerUserId ?? null;
      const preservedSharedOwner = hasCsvOwnership
        ? row.sharedWithBothFounders
        : existingRecord?.sharedWithBothFounders ?? false;

      await db
        .update(schema.warmListItems)
        .set({
          folkPersonLinkId: nextFolkLinkId,
          companyOrRole: row.companyOrRole ?? existingRecord?.companyOrRole ?? null,
          ownerUserId: preservedOwnerUserId,
          sharedWithBothFounders: preservedSharedOwner,
          relationshipType:
            row.providedRelationshipType ??
            existingRecord?.relationshipType ??
            row.relationshipType,
          temperature:
            row.providedTemperature ??
            existingRecord?.temperature ??
            row.temperature,
          status:
            row.providedStatus ?? existingRecord?.status ?? row.status,
          nextFollowUpDate:
            parsedDate ?? existingRecord?.nextFollowUpDate ?? null,
          nextAction: row.nextAction ?? existingRecord?.nextAction ?? null,
          lastTouchpointSummary:
            row.lastTouchpointSummary ??
            existingRecord?.lastTouchpointSummary ??
            null,
          notes: row.notes ?? existingRecord?.notes ?? null,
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
      unresolvedSkipped,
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
    unresolvedSkipped,
    matchedFolkCount,
    confirmedCount,
    suggestedCount,
    ambiguousCount,
    totalParsed: previewRows.length,
  };
}
