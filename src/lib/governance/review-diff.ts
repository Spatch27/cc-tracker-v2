const SYSTEM_SNAPSHOT_KEYS = new Set([
  "id",
  "folkPersonId",
  "folkCompanyId",
  "createdAt",
  "updatedAt",
  "lastSyncedAt",
  "syncStatus",
  "eventTitle",
  "personName",
]);

export interface ProposalDiffRow {
  field: string;
  beforeValue: unknown;
  hasProposedValue: boolean;
  proposedValue: unknown;
  isClearingValue: boolean;
}

/**
 * Checks whether a proposal/snapshot value represents an empty or blank state.
 */
export function isEmptyDiffValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) {
    if (value.length === 0) return true;
    return value.every(
      (item) => typeof item === "string" && item.trim().length === 0,
    );
  }
  return false;
}

/**
 * Builds the Review Queue diff rows from a proposal's before snapshot and proposed changes,
 * showing only fields that are actually proposed when present.
 */
export function getProposalDiffRows(proposal: {
  baseSnapshotJson?: Record<string, unknown> | null;
  proposedChangesJson?: Record<string, unknown> | null;
}): { rows: ProposalDiffRow[]; unchangedFieldCount: number } {
  const base = proposal.baseSnapshotJson ?? {};
  const proposed = proposal.proposedChangesJson ?? {};

  const proposedKeys = Object.keys(proposed).filter((k) => !k.startsWith("_"));
  const snapshotKeys = Object.keys(base).filter((k) => !k.startsWith("_"));
  const proposedKeySet = new Set(proposedKeys);

  const unchangedFieldCount = snapshotKeys.filter(
    (k) => !proposedKeySet.has(k) && !SYSTEM_SNAPSHOT_KEYS.has(k),
  ).length;

  const fields = proposedKeys.length > 0 ? proposedKeys : snapshotKeys;

  const rows: ProposalDiffRow[] = fields.map((field) => {
    const beforeValue = base[field];
    const hasProposedValue = Object.prototype.hasOwnProperty.call(
      proposed,
      field,
    );
    const proposedValue = hasProposedValue ? proposed[field] : undefined;
    const isClearingValue =
      hasProposedValue &&
      isEmptyDiffValue(proposedValue) &&
      !isEmptyDiffValue(beforeValue);

    return {
      field,
      beforeValue,
      hasProposedValue,
      proposedValue,
      isClearingValue,
    };
  });

  return { rows, unchangedFieldCount };
}

/**
 * Returns displayable snapshot field keys (excluding internal and timestamp fields).
 */
export function getSnapshotDisplayFields(
  baseSnapshotJson?: Record<string, unknown> | null,
): string[] {
  return Object.keys(baseSnapshotJson ?? {}).filter(
    (k) => !k.startsWith("_") && k !== "updatedAt" && k !== "createdAt",
  );
}

/**
 * Checks whether an entityId or folkRecordId is a placeholder representing a
 * record not yet created in Folk (e.g. "new", "new:slug", "new_1", "create").
 */
export function isNewPlaceholderId(
  value: string | null | undefined,
): boolean {
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized === "new" ||
    normalized === "create" ||
    normalized.startsWith("new:") ||
    normalized.startsWith("new_") ||
    normalized.startsWith("new-") ||
    normalized.startsWith("create:")
  );
}

/**
 * Returns true when folkRecordId holds a real Folk ID rather than empty or a
 * placeholder like "new".
 */
export function hasRealFolkRecordId(
  folkRecordId: string | null | undefined,
): folkRecordId is string {
  if (typeof folkRecordId !== "string") return false;
  const trimmed = folkRecordId.trim();
  return trimmed.length > 0 && !isNewPlaceholderId(trimmed);
}

/**
 * Determines whether a proposal represents creating a new Folk person rather
 * than updating an existing one.
 */
export function isCreatePersonProposalRecord(params: {
  targetSystem?: string;
  entityType: string;
  folkRecordId: string | null | undefined;
  entityId: string;
  proposedChangesJson: Record<string, unknown>;
}): boolean {
  return (
    (params.targetSystem === undefined || params.targetSystem === "folk") &&
    params.entityType === "person" &&
    !hasRealFolkRecordId(params.folkRecordId) &&
    (isNewPlaceholderId(params.entityId) ||
      params.proposedChangesJson._operation === "create_person")
  );
}
