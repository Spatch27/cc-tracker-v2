import { timingSafeEqual } from "node:crypto";
import { FolkApiError } from "@/lib/folk/client";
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

export interface LinkedPersonSnapshot {
  id: string;
  folkPersonId: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  linkedinUrl: string | null;
}

export interface LinkedCompanySnapshot {
  id: string;
  folkCompanyId: string;
  name: string;
  domain: string | null;
}

export interface ReconciliationErrorItem {
  entityType: "person" | "company";
  folkId: string;
  name: string;
  message: string;
}

export interface FolkReconciliationSummary {
  status: "succeeded" | "partial" | "failed";
  recordsChecked: number;
  conflictsCreated: number;
  conflictsAlreadyOpen: number;
  errors: ReconciliationErrorItem[];
}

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

function resolveFolkPersonFullName(live: FolkPerson): string {
  const explicit = live.fullName?.trim();
  if (explicit) return explicit;
  const combined = [live.firstName, live.lastName]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(" ")
    .trim();
  return combined || "Unknown";
}

export function diffPersonLinkVsFolk(
  local: Pick<LinkedPersonSnapshot, "fullName" | "email" | "jobTitle" | "linkedinUrl">,
  live: FolkPerson,
): {
  trackerValues: Record<string, unknown>;
  liveFolkValues: Record<string, unknown>;
  changedFields: string[];
} {
  const pairs: Array<[string, string | null, string | null]> = [
    ["fullName", local.fullName.trim() || null, resolveFolkPersonFullName(live)],
    ["email", local.email?.trim() || null, live.emails?.[0]?.trim() || null],
    ["jobTitle", local.jobTitle?.trim() || null, live.jobTitle?.trim() || null],
    ["linkedinUrl", local.linkedinUrl?.trim() || null, extractLinkedinUrl(live.urls ?? [])],
  ];

  const trackerValues: Record<string, unknown> = {};
  const liveFolkValues: Record<string, unknown> = {};
  const changedFields: string[] = [];

  for (const [field, localVal, liveVal] of pairs) {
    if ((localVal ?? null) !== (liveVal ?? null)) {
      trackerValues[field] = localVal ?? null;
      liveFolkValues[field] = liveVal ?? null;
      changedFields.push(field);
    }
  }

  return { trackerValues, liveFolkValues, changedFields };
}

export function diffCompanyLinkVsFolk(
  local: Pick<LinkedCompanySnapshot, "name" | "domain">,
  live: FolkCompany,
): {
  trackerValues: Record<string, unknown>;
  liveFolkValues: Record<string, unknown>;
  changedFields: string[];
} {
  const pairs: Array<[string, string | null, string | null]> = [
    ["name", local.name.trim(), live.name.trim()],
    ["domain", local.domain?.trim().toLowerCase() || null, extractPrimaryDomain(live.urls ?? [])],
  ];

  const trackerValues: Record<string, unknown> = {};
  const liveFolkValues: Record<string, unknown> = {};
  const changedFields: string[] = [];

  for (const [field, localVal, liveVal] of pairs) {
    if ((localVal ?? null) !== (liveVal ?? null)) {
      trackerValues[field] = localVal ?? null;
      liveFolkValues[field] = liveVal ?? null;
      changedFields.push(field);
    }
  }

  return { trackerValues, liveFolkValues, changedFields };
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

/**
 * Compares linked Tracker people and companies against live Folk records.
 * Every mismatch (or HTTP 404 broken link) creates a `conflict` item in
 * `change_proposals` for human resolution rather than silently overwriting
 * either system.
 */
export async function runFolkReconciliation(deps: {
  peopleLinks: LinkedPersonSnapshot[];
  companyLinks: LinkedCompanySnapshot[];
  folkClient: FolkClientInterface;
  proposalStore: ProposalStore;
  initiatedByUserId?: string | null;
  concurrency?: number;
}): Promise<FolkReconciliationSummary> {
  let recordsChecked = 0;
  let conflictsCreated = 0;
  let conflictsAlreadyOpen = 0;
  const errors: ReconciliationErrorItem[] = [];
  const concurrency = deps.concurrency ?? 6;

  await runWithConcurrency(deps.peopleLinks, concurrency, async (person) => {
    try {
      const live = await deps.folkClient.getPerson(person.folkPersonId);
      recordsChecked += 1;
      const diff = diffPersonLinkVsFolk(person, live);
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

  const totalTargets = deps.peopleLinks.length + deps.companyLinks.length;
  let status: "succeeded" | "partial" | "failed" = "succeeded";
  if (errors.length > 0) {
    status = totalTargets > 0 && errors.length >= totalTargets ? "failed" : "partial";
  }

  return {
    status,
    recordsChecked,
    conflictsCreated,
    conflictsAlreadyOpen,
    errors,
  };
}
