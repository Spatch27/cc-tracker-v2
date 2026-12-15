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
