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

const SAME_BRAND_STOP_TOKENS = new Set([
  "uk",
  "ltd",
  "limited",
  "plc",
  "inc",
  "llc",
  "llp",
  "group",
  "holdings",
  "international",
  "global",
  "europe",
  "london",
  "corp",
  "corporation",
  "co",
]);

function normalizeBrandTokens(name: string | null | undefined): string {
  if (typeof name !== "string") return "";
  const rawTokens = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (rawTokens.length === 0) return "";
  if (rawTokens[0] === "the" && rawTokens.length > 1) {
    rawTokens.shift();
  }
  const core = rawTokens.filter((t) => !SAME_BRAND_STOP_TOKENS.has(t));
  return (core.length > 0 ? core : rawTokens).join(" ");
}

/**
 * Returns true when two company names appear to refer to the same brand or a
 * Folk duplicate/subsidiary variant (e.g. "Hiscox UK" vs "Hiscox", "Just Group PLC" vs "Just").
 */
export function isLikelySameBrandCompanyMove(
  oldName: string | null | undefined,
  newName: string | null | undefined,
): boolean {
  const normOld = normalizeBrandTokens(oldName);
  const normNew = normalizeBrandTokens(newName);
  if (!normOld || !normNew) return false;
  return normOld === normNew;
}

/**
 * Computes whether a Review Queue proposal should default to logging a
 * Leadership Change buying signal when approved.
 * - Mapping an existing Folk contact onto a Gold account defaults to false
 *   so existing staff aren't logged as "New CMO / Marketing Director".
 * - Company moves default to true unless the move looks like a same-brand Folk duplicate.
 */
export function getDefaultLogBuyingSignal(proposal: {
  baseSnapshotJson?: Record<string, unknown> | null;
  proposedChangesJson?: Record<string, unknown> | null;
}): boolean {
  const op = proposal.proposedChangesJson?._operation;
  if (op === "new_gold_list_contact") {
    return false;
  }
  if (op === "person_company_move") {
    const oldCompanyName =
      typeof proposal.baseSnapshotJson?.companyName === "string"
        ? proposal.baseSnapshotJson.companyName
        : null;
    const newCompanyName =
      typeof proposal.proposedChangesJson?.companyName === "string"
        ? proposal.proposedChangesJson.companyName
        : null;
    return !isLikelySameBrandCompanyMove(oldCompanyName, newCompanyName);
  }
  return false;
}
