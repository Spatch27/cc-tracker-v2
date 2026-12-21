import { timingSafeEqual } from "node:crypto";
import { FolkApiError, listFolkPeopleByCompany } from "@/lib/folk/client";
import type { FolkClientInterface, FolkCompany, FolkPerson } from "@/lib/folk/types";
import { canonicalStringify, computeProposalHash, sha256Hex } from "@/lib/governance/hashing";
import type { ProposalStore } from "@/lib/governance/proposals";

export function isAuthorizedCronRequest(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return false;
  const auth = request.headers.get("authorization");
  if (!auth) return false;
  const expected = `Bearer ${cronSecret}`;
  const authBuf = Buffer.from(auth);
  const expectedBuf = Buffer.from(expected);
  if (authBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(authBuf, expectedBuf);
}

export interface MappedGoldAccountRef {
  goldAccountId: string;
  goldAccountContactId: string;
  folkCompanyId: string;
  companyName: string;
  roleCategory: string;
  isPrimaryDecisionMaker: boolean;
}

export interface LinkedPersonSnapshot {
  id: string;
  folkPersonId: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  linkedinUrl: string | null;
  companyLinkId?: string | null;
  folkCompanyId?: string | null;
  companyName?: string | null;
  mappedGoldAccounts?: MappedGoldAccountRef[];
}

export interface LinkedCompanySnapshot {
  id: string;
  folkCompanyId: string;
  name: string;
  domain: string | null;
}

export interface ActiveGoldAccountSnapshot {
  goldAccountId: string;
  companyLinkId: string;
  folkCompanyId: string;
  companyName: string;
  mappedFolkPersonIds: string[];
  allKnownGoldFolkPersonIds: string[];
}

export interface ReconciliationErrorItem {
  entityType: "person" | "company" | "gold_account";
  folkId: string;
  name: string;
  message: string;
}

export interface FolkReconciliationSummary {
  status: "succeeded" | "partial" | "failed";
  recordsChecked: number;
  conflictsCreated: number;
  conflictsAlreadyOpen: number;
  autoFilledRecords: number;
  autoFilledFieldsCount: number;
  companyMovesCreated: number;
  newGoldContactsCreated: number;
  errors: ReconciliationErrorItem[];
}

export type PersonAutoFillPatch = Partial<
  Pick<LinkedPersonSnapshot, "fullName" | "email" | "jobTitle" | "linkedinUrl">
>;

export type CompanyAutoFillPatch = Partial<
  Pick<LinkedCompanySnapshot, "name" | "domain">
>;

export function extractLinkedinUrl(urls: string[]): string | null {
  const match = urls.find((u) => u.toLowerCase().includes("linkedin.com"));
  return match ?? null;
}

export function extractPrimaryDomain(urls: string[]): string | null {
  for (const raw of urls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
      const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
      if (host && !host.includes("linkedin.com")) {
        return host;
      }
    } catch {
      // Ignore malformed URL entries.
    }
  }
  return null;
}

export function resolveFolkPersonFullName(live: FolkPerson): string {
  const explicit = live.fullName?.trim();
  if (explicit) return explicit;
  const combined = [live.firstName, live.lastName]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(" ")
    .trim();
  return combined || "Unknown";
}

function partitionDiffPairs<TPatch extends Record<string, string | null>>(
  pairs: Array<[keyof TPatch & string, string | null, string | null]>,
): {
  autoFillValues: TPatch;
  autoFilledFields: string[];
  trackerValues: Record<string, unknown>;
  liveFolkValues: Record<string, unknown>;
  changedFields: string[];
} {
  const autoFillValues = {} as TPatch;
  const autoFilledFields: string[] = [];
  const trackerValues: Record<string, unknown> = {};
  const liveFolkValues: Record<string, unknown> = {};
  const changedFields: string[] = [];

  for (const [field, rawLocal, rawLive] of pairs) {
    const localVal = rawLocal ?? null;
    const liveVal = rawLive ?? null;
    if (localVal === liveVal) continue;

    if (localVal === null && liveVal !== null) {
      (autoFillValues as Record<string, string | null>)[field] = liveVal;
      autoFilledFields.push(field);
    } else {
      trackerValues[field] = localVal;
      liveFolkValues[field] = liveVal;
      changedFields.push(field);
    }
  }

  return {
    autoFillValues,
    autoFilledFields,
    trackerValues,
    liveFolkValues,
    changedFields,
  };
}

export function diffPersonLinkVsFolk(
  local: Pick<LinkedPersonSnapshot, "fullName" | "email" | "jobTitle" | "linkedinUrl">,
  live: FolkPerson,
) {
  return partitionDiffPairs<PersonAutoFillPatch>([
    ["fullName", local.fullName.trim() || null, resolveFolkPersonFullName(live)],
    ["email", local.email?.trim() || null, live.emails?.[0]?.trim() || null],
    ["jobTitle", local.jobTitle?.trim() || null, live.jobTitle?.trim() || null],
    ["linkedinUrl", local.linkedinUrl?.trim() || null, extractLinkedinUrl(live.urls ?? [])],
  ]);
}

export function diffCompanyLinkVsFolk(
  local: Pick<LinkedCompanySnapshot, "name" | "domain">,
  live: FolkCompany,
) {
  return partitionDiffPairs<CompanyAutoFillPatch>([
    ["name", local.name.trim() || null, live.name.trim() || null],
    ["domain", local.domain?.trim().toLowerCase() || null, extractPrimaryDomain(live.urls ?? [])],
  ]);
}

export function isBlankOnlyDriftConflict(proposal: {
  targetSystem: string;
  status: string;
  sourceNote: string | null;
  baseSnapshotJson: Record<string, unknown>;
  proposedChangesJson: Record<string, unknown>;
}): boolean {
  if (
    proposal.status !== "conflict" ||
    proposal.targetSystem !== "tracker" ||
    proposal.sourceNote !== "Automated Folk reconciliation comparison"
  ) {
    return false;
  }
  const op = proposal.proposedChangesJson._operation;
  if (
    op === "broken_folk_link" ||
    op === "person_company_move" ||
    op === "new_gold_list_contact"
  ) {
    return false;
  }
  const fields = Object.keys(proposal.proposedChangesJson).filter(
    (k) => !k.startsWith("_"),
  );
  if (fields.length === 0) {
    return false;
  }
  return fields.every((field) => {
    const baseVal = proposal.baseSnapshotJson?.[field];
    if (baseVal === null || baseVal === undefined) return true;
    return typeof baseVal === "string" && baseVal.trim() === "";
  });
}

export type InferredMarketingRole =
  | "cmo"
  | "vp_marketing"
  | "marketing_director"
  | "marketing_ops";

/**
 * Identifies marketing/brand/growth leadership titles for Gold List contact
 * discovery so non-marketing employees at large companies aren't flagged.
 */
export function inferMarketingRoleCategory(
  jobTitle: string | null | undefined,
): InferredMarketingRole | null {
  const title = jobTitle?.trim();
  if (!title) return null;

  if (
    /\bcmo\b/i.test(title) ||
    /\bchief\s+(marketing|brand|growth|commercial|customer)\b/i.test(title)
  ) {
    return "cmo";
  }

  if (
    /\b(svp|evp|vp|vice\s+president)\b.*\b(marketing|brand|growth|communications|comms|commercial|customer)\b/i.test(
      title,
    ) ||
    /\b(marketing|brand|growth|communications|comms|commercial|customer)\b.*\b(vp|vice\s+president)\b/i.test(
      title,
    )
  ) {
    return "vp_marketing";
  }

  if (
    /\b(marketing\s+ops|marketing\s+operations|martech|crm\s+director|head\s+of\s+crm|head\s+of\s+martech)\b/i.test(
      title,
    )
  ) {
    return "marketing_ops";
  }

  if (
    /\b(director|head)\b.*\b(marketing|brand|growth|digital|communications|comms|ecommerce|e-commerce|customer)\b/i.test(
      title,
    ) ||
    /\b(marketing|brand|growth|digital|communications|comms|ecommerce|e-commerce|customer)\b.*\b(director|lead)\b/i.test(
      title,
    )
  ) {
    return "marketing_director";
  }

  return null;
}

export interface DetectedCompanyMove {
  previousFolkCompanyId: string | null;
  previousCompanyName: string;
  newFolkCompanyId: string;
  newCompanyName: string;
  affectedGoldAccounts: MappedGoldAccountRef[];
}

function folkCompanyRefMatches(
  ref: { id: string; name?: string | null },
  targetFolkCompanyId: string,
  targetCompanyName: string | null,
): boolean {
  if (ref.id === targetFolkCompanyId) return true;
  const refName = ref.name?.trim().toLowerCase() ?? "";
  const targetName = targetCompanyName?.trim().toLowerCase() ?? "";
  return Boolean(refName && targetName && refName === targetName);
}

/**
 * Detects when a tracked person's primary company in live Folk no longer includes
 * their cached Tracker company or a Gold List account they are currently mapped to.
 */
export function detectPersonCompanyMove(
  local: Pick<
    LinkedPersonSnapshot,
    "folkCompanyId" | "companyName" | "mappedGoldAccounts"
  >,
  live: FolkPerson,
): DetectedCompanyMove | null {
  const liveCompanies = (live.companies ?? []).filter(
    (c): c is { id: string; name: string } =>
      Boolean(c.id && c.name && c.name.trim().length > 0),
  );
  if (liveCompanies.length === 0) return null;

  const affectedGoldAccounts = (local.mappedGoldAccounts ?? []).filter(
    (ga) =>
      !liveCompanies.some((c) =>
        folkCompanyRefMatches(c, ga.folkCompanyId, ga.companyName),
      ),
  );

  const cachedChanged = Boolean(
    local.folkCompanyId &&
      !liveCompanies.some((c) =>
        folkCompanyRefMatches(
          c,
          local.folkCompanyId!,
          local.companyName ?? null,
        ),
      ),
  );

  if (!cachedChanged && affectedGoldAccounts.length === 0) {
    return null;
  }

  const nextCompany = liveCompanies[0];
  return {
    previousFolkCompanyId:
      local.folkCompanyId ?? affectedGoldAccounts[0]?.folkCompanyId ?? null,
    previousCompanyName:
      local.companyName?.trim() ||
      affectedGoldAccounts[0]?.companyName ||
      "Previous company",
    newFolkCompanyId: nextCompany.id,
    newCompanyName: nextCompany.name.trim(),
    affectedGoldAccounts,
  };
}

async function recordDriftConflict(params: {
  proposalStore: ProposalStore;
  entityType: "person" | "company";
  entityId: string;
  folkRecordId: string;
  displayName: string;
  changedFields: string[];
  trackerValues: Record<string, unknown>;
  liveFolkValues: Record<string, unknown>;
  initiatedByUserId?: string | null;
}): Promise<"created" | "already_open"> {
  const idempotencyKey = `reconcile:${sha256Hex(
    canonicalStringify({
      entityType: params.entityType,
      entityId: params.entityId,
      trackerValues: params.trackerValues,
      liveFolkValues: params.liveFolkValues,
    }),
  )}`;

  const existing = await params.proposalStore.findByIdempotencyKey(idempotencyKey);
  if (existing) {
    return "already_open";
  }

  const payloadHash = computeProposalHash({
    targetSystem: "tracker",
    entityType: params.entityType,
    entityId: params.entityId,
    folkRecordId: params.folkRecordId,
    proposedChangesJson: params.liveFolkValues,
  });

  await params.proposalStore.create({
    targetSystem: "tracker",
    entityType: params.entityType,
    entityId: params.entityId,
    folkRecordId: params.folkRecordId,
    proposedByAgentId: null,
    proposedByUserId: params.initiatedByUserId ?? null,
    summary: `Folk drift detected for ${params.displayName}: ${params.changedFields.join(", ")}`,
    proposedChangesJson: params.liveFolkValues,
    baseSnapshotJson: params.trackerValues,
    payloadHash,
    sourceUrl: null,
    sourceNote: "Automated Folk reconciliation comparison",
    factType: "verified",
    evidenceDate: new Date(),
    observedAt: new Date(),
    status: "conflict",
    idempotencyKey,
  });

  return "created";
}

function isFolkNotFoundError(err: unknown): boolean {
  if (err instanceof FolkApiError && err.status === 404) return true;
  if (err instanceof Error && /\bHTTP 404\b/i.test(err.message)) return true;
  return false;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (true) {
        const current = nextIndex;
        nextIndex += 1;
        if (current >= items.length) return;
        await worker(items[current]);
      }
    }),
  );
}

async function recordBrokenLinkConflict(params: {
  proposalStore: ProposalStore;
  entityType: "person" | "company";
  entityId: string;
  folkRecordId: string;
  displayName: string;
  baseSnapshot: Record<string, unknown>;
  initiatedByUserId?: string | null;
}): Promise<"created" | "already_open"> {
  const idempotencyKey = `reconcile_404:${params.entityType}:${params.entityId}:${params.folkRecordId}`;
  const existing = await params.proposalStore.findByIdempotencyKey(idempotencyKey);
  if (existing) {
    return "already_open";
  }

  const proposedChangesJson: Record<string, unknown> = {
    _operation: "broken_folk_link",
    folkRecordId: params.folkRecordId,
    reason: "Folk returned HTTP 404 — this record was likely merged or deleted in Folk.",
  };

  const payloadHash = computeProposalHash({
    targetSystem: "tracker",
    entityType: params.entityType,
    entityId: params.entityId,
    folkRecordId: params.folkRecordId,
    proposedChangesJson,
  });

  await params.proposalStore.create({
    targetSystem: "tracker",
    entityType: params.entityType,
    entityId: params.entityId,
    folkRecordId: params.folkRecordId,
    proposedByAgentId: null,
    proposedByUserId: params.initiatedByUserId ?? null,
    summary: `Broken Folk link (deleted or merged in Folk): ${params.displayName}`,
    proposedChangesJson,
    baseSnapshotJson: params.baseSnapshot,
    payloadHash,
    sourceUrl: null,
    sourceNote:
      "Automated Folk reconciliation could not find this record in Folk (HTTP 404). Relink to its replacement in Folk or ignore/unlink it.",
    factType: "verified",
    evidenceDate: new Date(),
    observedAt: new Date(),
    status: "conflict",
    idempotencyKey,
  });

  return "created";
}

async function recordCompanyMoveConflict(params: {
  proposalStore: ProposalStore;
  person: LinkedPersonSnapshot;
  move: DetectedCompanyMove;
  extraTrackerValues: Record<string, unknown>;
  extraLiveFolkValues: Record<string, unknown>;
  initiatedByUserId?: string | null;
}): Promise<"created" | "already_open"> {
  const idempotencyKey = `reconcile_move:${params.person.id}:${params.move.previousFolkCompanyId ?? params.move.previousCompanyName}:${params.move.newFolkCompanyId}`;
  const existing = await params.proposalStore.findByIdempotencyKey(idempotencyKey);
  if (existing) {
    return "already_open";
  }

  const baseSnapshotJson: Record<string, unknown> = {
    companyName: params.move.previousCompanyName,
    ...params.extraTrackerValues,
  };
  const proposedChangesJson: Record<string, unknown> = {
    _operation: "person_company_move",
    _previousFolkCompanyId: params.move.previousFolkCompanyId,
    _previousCompanyName: params.move.previousCompanyName,
    _newFolkCompanyId: params.move.newFolkCompanyId,
    _newCompanyName: params.move.newCompanyName,
    _affectedGoldAccounts: params.move.affectedGoldAccounts.map((ga) => ({
      goldAccountId: ga.goldAccountId,
      goldAccountContactId: ga.goldAccountContactId,
      companyName: ga.companyName,
      roleCategory: ga.roleCategory,
    })),
    companyName: params.move.newCompanyName,
    ...params.extraLiveFolkValues,
  };

  const payloadHash = computeProposalHash({
    targetSystem: "tracker",
    entityType: "person",
    entityId: params.person.id,
    folkRecordId: params.person.folkPersonId,
    proposedChangesJson,
  });

  await params.proposalStore.create({
    targetSystem: "tracker",
    entityType: "person",
    entityId: params.person.id,
    folkRecordId: params.person.folkPersonId,
    proposedByAgentId: null,
    proposedByUserId: params.initiatedByUserId ?? null,
    summary: `Company move: ${params.person.fullName} (${params.move.previousCompanyName} → ${params.move.newCompanyName})`,
    proposedChangesJson,
    baseSnapshotJson,
    payloadHash,
    sourceUrl: null,
    sourceNote:
      params.move.affectedGoldAccounts.length > 0
        ? `Live Folk shows ${params.person.fullName} moved from ${params.move.previousCompanyName} to ${params.move.newCompanyName}. Review to update their company and mark them Former on ${params.move.affectedGoldAccounts.map((g) => g.companyName).join(", ")}.`
        : `Live Folk shows ${params.person.fullName} moved from ${params.move.previousCompanyName} to ${params.move.newCompanyName}.`,
    factType: "verified",
    evidenceDate: new Date(),
    observedAt: new Date(),
    status: "conflict",
    idempotencyKey,
  });

  return "created";
}

async function recordNewGoldContactConflict(params: {
  proposalStore: ProposalStore;
  goldAccount: ActiveGoldAccountSnapshot;
  livePerson: FolkPerson;
  roleCategory: InferredMarketingRole | "other";
  initiatedByUserId?: string | null;
}): Promise<"created" | "already_open"> {
  const idempotencyKey = `reconcile_gold_new:${params.goldAccount.goldAccountId}:${params.livePerson.id}`;
  const existing = await params.proposalStore.findByIdempotencyKey(idempotencyKey);
  if (existing) {
    return "already_open";
  }

  const fullName = resolveFolkPersonFullName(params.livePerson);
  const email = params.livePerson.emails?.[0]?.trim() || null;
  const jobTitle = params.livePerson.jobTitle?.trim() || null;
  const linkedinUrl = extractLinkedinUrl(params.livePerson.urls ?? []);

  const proposedChangesJson: Record<string, unknown> = {
    _operation: "new_gold_list_contact",
    _goldAccountId: params.goldAccount.goldAccountId,
    _companyLinkId: params.goldAccount.companyLinkId,
    _folkCompanyId: params.goldAccount.folkCompanyId,
    _companyName: params.goldAccount.companyName,
    _folkPersonId: params.livePerson.id,
    _inferredRoleCategory: params.roleCategory,
    fullName,
    ...(jobTitle ? { jobTitle } : {}),
    ...(email ? { email } : {}),
    ...(linkedinUrl ? { linkedinUrl } : {}),
    roleCategory: params.roleCategory,
  };

  const payloadHash = computeProposalHash({
    targetSystem: "tracker",
    entityType: "gold_account",
    entityId: params.goldAccount.goldAccountId,
    folkRecordId: params.livePerson.id,
    proposedChangesJson,
  });

  await params.proposalStore.create({
    targetSystem: "tracker",
    entityType: "gold_account",
    entityId: params.goldAccount.goldAccountId,
    folkRecordId: params.livePerson.id,
    proposedByAgentId: null,
    proposedByUserId: params.initiatedByUserId ?? null,
    summary: `New Gold List contact in Folk: ${fullName}${jobTitle ? ` (${jobTitle})` : ""} at ${params.goldAccount.companyName}`,
    proposedChangesJson,
    baseSnapshotJson: {
      companyName: params.goldAccount.companyName,
    },
    payloadHash,
    sourceUrl: null,
    sourceNote: `Found in Folk under ${params.goldAccount.companyName} and not yet mapped on this Gold List account.`,
    factType: "verified",
    evidenceDate: new Date(),
    observedAt: new Date(),
    status: "conflict",
    idempotencyKey,
  });

  return "created";
}

/**
 * Compares linked Tracker people and companies against live Folk records, detects
 * company moves (e.g. leaving a Gold List account), and discovers new marketing
 * leaders added in Folk for active Gold List accounts.
 * Blank Tracker cache fields are auto-filled from live Folk (read-only from Folk),
 * while conflicts and discoveries queue in `change_proposals` for founder review.
 */
export async function runFolkReconciliation(deps: {
  peopleLinks: LinkedPersonSnapshot[];
  companyLinks: LinkedCompanySnapshot[];
  goldAccounts?: ActiveGoldAccountSnapshot[];
  folkClient: FolkClientInterface;
  proposalStore: ProposalStore;
  initiatedByUserId?: string | null;
  concurrency?: number;
  onAutoFillPerson?: (
    personLinkId: string,
    patch: PersonAutoFillPatch,
  ) => Promise<void>;
  onAutoFillCompany?: (
    companyLinkId: string,
    patch: CompanyAutoFillPatch,
  ) => Promise<void>;
}): Promise<FolkReconciliationSummary> {
  let recordsChecked = 0;
  let conflictsCreated = 0;
  let conflictsAlreadyOpen = 0;
  let autoFilledRecords = 0;
  let autoFilledFieldsCount = 0;
  let companyMovesCreated = 0;
  let newGoldContactsCreated = 0;
  const errors: ReconciliationErrorItem[] = [];
  const concurrency = deps.concurrency ?? 6;
  const goldAccounts = deps.goldAccounts ?? [];

  await runWithConcurrency(deps.peopleLinks, concurrency, async (person) => {
    try {
      const live = await deps.folkClient.getPerson(person.folkPersonId);
      recordsChecked += 1;
      const diff = diffPersonLinkVsFolk(person, live);
      if (diff.autoFilledFields.length > 0) {
        if (deps.onAutoFillPerson) {
          await deps.onAutoFillPerson(person.id, diff.autoFillValues);
        }
        autoFilledRecords += 1;
        autoFilledFieldsCount += diff.autoFilledFields.length;
      }

      const move = detectPersonCompanyMove(person, live);
      if (move) {
        const extraTrackerValues: Record<string, unknown> = {};
        const extraLiveFolkValues: Record<string, unknown> = {};
        for (const field of ["email", "jobTitle"] as const) {
          if (diff.changedFields.includes(field)) {
            extraTrackerValues[field] = diff.trackerValues[field];
            extraLiveFolkValues[field] = diff.liveFolkValues[field];
            delete diff.trackerValues[field];
            delete diff.liveFolkValues[field];
            const idx = diff.changedFields.indexOf(field);
            if (idx !== -1) diff.changedFields.splice(idx, 1);
          }
        }
        const moveOutcome = await recordCompanyMoveConflict({
          proposalStore: deps.proposalStore,
          person,
          move,
          extraTrackerValues,
          extraLiveFolkValues,
          initiatedByUserId: deps.initiatedByUserId,
        });
        if (moveOutcome === "created") {
          conflictsCreated += 1;
          companyMovesCreated += 1;
        } else {
          conflictsAlreadyOpen += 1;
        }
      }

      if (diff.changedFields.length === 0) return;

      const outcome = await recordDriftConflict({
        proposalStore: deps.proposalStore,
        entityType: "person",
        entityId: person.id,
        folkRecordId: person.folkPersonId,
        displayName: person.fullName,
        changedFields: diff.changedFields,
        trackerValues: diff.trackerValues,
        liveFolkValues: diff.liveFolkValues,
        initiatedByUserId: deps.initiatedByUserId,
      });
      if (outcome === "created") conflictsCreated += 1;
      else conflictsAlreadyOpen += 1;
    } catch (err) {
      if (isFolkNotFoundError(err)) {
        const outcome = await recordBrokenLinkConflict({
          proposalStore: deps.proposalStore,
          entityType: "person",
          entityId: person.id,
          folkRecordId: person.folkPersonId,
          displayName: person.fullName,
          baseSnapshot: {
            fullName: person.fullName,
            email: person.email,
            jobTitle: person.jobTitle,
            linkedinUrl: person.linkedinUrl,
          },
          initiatedByUserId: deps.initiatedByUserId,
        });
        if (outcome === "created") conflictsCreated += 1;
        else conflictsAlreadyOpen += 1;
      }
      errors.push({
        entityType: "person",
        folkId: person.folkPersonId,
        name: person.fullName,
        message: err instanceof Error ? err.message : "Failed to fetch Folk person",
      });
    }
  });

  await runWithConcurrency(deps.companyLinks, concurrency, async (company) => {
    try {
      const live = await deps.folkClient.getCompany(company.folkCompanyId);
      recordsChecked += 1;
      const diff = diffCompanyLinkVsFolk(company, live);
      if (diff.autoFilledFields.length > 0) {
        if (deps.onAutoFillCompany) {
          await deps.onAutoFillCompany(company.id, diff.autoFillValues);
        }
        autoFilledRecords += 1;
        autoFilledFieldsCount += diff.autoFilledFields.length;
      }
      if (diff.changedFields.length === 0) return;

      const outcome = await recordDriftConflict({
        proposalStore: deps.proposalStore,
        entityType: "company",
        entityId: company.id,
        folkRecordId: company.folkCompanyId,
        displayName: company.name,
        changedFields: diff.changedFields,
        trackerValues: diff.trackerValues,
        liveFolkValues: diff.liveFolkValues,
        initiatedByUserId: deps.initiatedByUserId,
      });
      if (outcome === "created") conflictsCreated += 1;
      else conflictsAlreadyOpen += 1;
    } catch (err) {
      if (isFolkNotFoundError(err)) {
        const outcome = await recordBrokenLinkConflict({
          proposalStore: deps.proposalStore,
          entityType: "company",
          entityId: company.id,
          folkRecordId: company.folkCompanyId,
          displayName: company.name,
          baseSnapshot: {
            name: company.name,
            domain: company.domain,
          },
          initiatedByUserId: deps.initiatedByUserId,
        });
        if (outcome === "created") conflictsCreated += 1;
        else conflictsAlreadyOpen += 1;
      }
      errors.push({
        entityType: "company",
        folkId: company.folkCompanyId,
        name: company.name,
        message: err instanceof Error ? err.message : "Failed to fetch Folk company",
      });
    }
  });

  await runWithConcurrency(goldAccounts, concurrency, async (ga) => {
    try {
      const folkPeople = await listFolkPeopleByCompany(
        deps.folkClient,
        ga.folkCompanyId,
        ga.companyName,
      );
      recordsChecked += 1;
      const knownSet = new Set(ga.allKnownGoldFolkPersonIds);
      const unmapped = folkPeople.filter((p) => !knownSet.has(p.id));
      if (unmapped.length === 0) return;

      const marketingLeaders = unmapped
        .map((person) => ({
          person,
          role: inferMarketingRoleCategory(person.jobTitle),
        }))
        .filter(
          (entry): entry is { person: FolkPerson; role: InferredMarketingRole } =>
            entry.role !== null,
        );

      const candidates: Array<{
        person: FolkPerson;
        role: InferredMarketingRole | "other";
      }> =
        marketingLeaders.length > 0
          ? marketingLeaders
          : ga.mappedFolkPersonIds.length === 0
            ? unmapped
                .filter((p) => Boolean(p.jobTitle?.trim()))
                .slice(0, 3)
                .map((person) => ({ person, role: "other" as const }))
            : [];

      for (const candidate of candidates) {
        const outcome = await recordNewGoldContactConflict({
          proposalStore: deps.proposalStore,
          goldAccount: ga,
          livePerson: candidate.person,
          roleCategory: candidate.role,
          initiatedByUserId: deps.initiatedByUserId,
        });
        if (outcome === "created") {
          conflictsCreated += 1;
          newGoldContactsCreated += 1;
        } else {
          conflictsAlreadyOpen += 1;
        }
      }
    } catch (err) {
      errors.push({
        entityType: "gold_account",
        folkId: ga.folkCompanyId,
        name: ga.companyName,
        message:
          err instanceof Error
            ? err.message
            : "Failed to check Folk contacts for Gold account",
      });
    }
  });

  const totalTargets =
    deps.peopleLinks.length + deps.companyLinks.length + goldAccounts.length;
  let status: "succeeded" | "partial" | "failed" = "succeeded";
  if (errors.length > 0) {
    status = totalTargets > 0 && errors.length >= totalTargets ? "failed" : "partial";
  }

  return {
    status,
    recordsChecked,
    conflictsCreated,
    conflictsAlreadyOpen,
    autoFilledRecords,
    autoFilledFieldsCount,
    companyMovesCreated,
    newGoldContactsCreated,
    errors,
  };
}
