import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {extractLinkedinUrl, extractPrimaryDomain, resolveFolkPersonFullName} from "@/lib/folk/reconcile";
import type {FolkPerson,FolkCompany} from "@/lib/folk/types";
import { getDb, schema, type AppDatabase } from "@/db";
import { searchFolkPeople } from "@/lib/folk/client";
import type {
  FolkClientInterface,
  FolkCreatePersonInput,
  FolkUpdateCompanyInput,
  FolkUpdatePersonInput,
} from "@/lib/folk/types";
import { canonicalStringify, computeProposalHash } from "./hashing";
import {
  hasRealFolkRecordId,
  isCreatePersonProposalRecord,
} from "./review-diff";

export { hasRealFolkRecordId };

export type ProposalStatus =
  | "pending_review"
  | "approved"
  | "rejected"
  | "conflict"
  | "applied"
  | "failed";

export interface ChangeProposalRecord {
  id: string;
  targetSystem: "folk" | "tracker";
  entityType: "person" | "company" | "gold_account" | "breakfast_event";
  entityId: string;
  folkRecordId: string | null;
  proposedByAgentId: string | null;
  proposedByUserId: string | null;
  summary: string;
  proposedChangesJson: Record<string, unknown>;
  baseSnapshotJson: Record<string, unknown>;
  payloadHash: string;
  sourceUrl: string | null;
  sourceNote: string | null;
  factType: "verified" | "interpretation" | "unknown";
  evidenceDate: Date | null;
  observedAt: Date;
  status: ProposalStatus;
  reviewedByUserId: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  appliedAt: Date | null;
  applyError: string | null;
  idempotencyKey: string | null;
  createdAt: Date;
  updatedAt: Date;
}

type VerifiedUpdate =
  | { kind:"person"; live:FolkPerson; fields:FolkUpdatePersonInput }
  | { kind:"company"; live:FolkCompany; fields:FolkUpdateCompanyInput };
export interface ProposalStore {
  mirrorUpdate?(update:VerifiedUpdate):Promise<void>;
  create(
    input: Omit<
      ChangeProposalRecord,
      | "id"
      | "reviewedByUserId"
      | "reviewedAt"
      | "reviewNote"
      | "appliedAt"
      | "applyError"
      | "createdAt"
      | "updatedAt"
    >,
  ): Promise<ChangeProposalRecord>;
  getById(id: string): Promise<ChangeProposalRecord | null>;
  findByIdempotencyKey(key: string): Promise<ChangeProposalRecord | null>;
  update(
    id: string,
    patch: Partial<ChangeProposalRecord>,
  ): Promise<ChangeProposalRecord>;
}

export class ApprovalRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApprovalRequiredError";
  }
}

export class ApprovalStaleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApprovalStaleError";
  }
}

export class ForbiddenGovernanceActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenGovernanceActionError";
  }
}

export class DisallowedFolkFieldError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DisallowedFolkFieldError";
  }
}

export class UnsupportedTrackerProposalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedTrackerProposalError";
  }
}

export const ALLOWED_FOLK_CREATE_PERSON_FIELDS = [
  "firstName",
  "lastName",
  "fullName",
  "jobTitle",
  "description",
  "emails",
  "urls",
  "companies",
  "groups",
] as const;

export const ALLOWED_FOLK_UPDATE_PERSON_FIELDS = [
  "firstName",
  "lastName",
  "jobTitle",
  "description",
  "emails",
  "urls",
] as const;

export const ALLOWED_FOLK_UPDATE_COMPANY_FIELDS = [
  "name",
  "description",
  "urls",
  "industries",
] as const;

export interface DuplicateFolkMatch {
  folkPersonId: string;
  fullName: string;
  email: string | null;
  jobTitle: string | null;
  folkCompanyId: string | null;
  companyName: string | null;
  linkedinUrl: string | null;
  matchReason: "email" | "fullName";
}

export interface ConflictDetail {
  field: string;
  baseValue: unknown;
  liveFolkValue: unknown;
  proposedValue: unknown;
}

export class ProposalConflictError extends Error {
  readonly conflicts: ConflictDetail[];

  constructor(message: string, conflicts: ConflictDetail[]) {
    super(message);
    this.name = "ProposalConflictError";
    this.conflicts = conflicts;
  }
}

export interface ApplyProposalResult {
  proposal: ChangeProposalRecord;
  outcome: "applied" | "already_applied" | "conflict";
  conflicts?: ConflictDetail[];
  liveRecord?: Record<string, unknown>;
  duplicateMatches?: DuplicateFolkMatch[];
  createdFolkId?: string;
  trackerEffect?: unknown;
}

const CONFLICT_FIELD_LABELS: Record<string, string> = {
  description: "Notes / Description",
  jobTitle: "Job Title",
  emails: "Email",
  urls: "URLs",
  firstName: "First Name",
  lastName: "Last Name",
  name: "Company Name",
  industries: "Industries",
};

function formatConflictFields(conflicts: ConflictDetail[]): string {
  return conflicts
    .map((c) => CONFLICT_FIELD_LABELS[c.field] ?? c.field)
    .join(", ");
}

export function isCreatePersonProposal(params: {
  entityType: string;
  folkRecordId: string | null;
  entityId: string;
  proposedChangesJson: Record<string, unknown>;
}): boolean {
  return isCreatePersonProposalRecord(params);
}

const STRING_OR_NULL_FOLK_FIELDS = new Set([
  "firstName",
  "lastName",
  "fullName",
  "jobTitle",
  "description",
  "name",
]);
const STRING_ARRAY_FOLK_FIELDS = new Set(["emails", "urls", "industries"]);
const OBJECT_ARRAY_FOLK_FIELDS = new Set(["companies", "groups"]);

export function validateFolkProposalChanges(params: {
  entityType: ChangeProposalRecord["entityType"];
  folkRecordId: string | null;
  entityId: string;
  proposedChangesJson: Record<string, unknown>;
}): void {
  if (params.entityType !== "person" && params.entityType !== "company") {
    throw new DisallowedFolkFieldError(
      `Folk proposals only support 'person' or 'company' entities (got '${params.entityType}').`,
    );
  }

  const isCreate = isCreatePersonProposal(params);
  const allowlist: readonly string[] = isCreate
    ? ALLOWED_FOLK_CREATE_PERSON_FIELDS
    : params.entityType === "person"
      ? ALLOWED_FOLK_UPDATE_PERSON_FIELDS
      : ALLOWED_FOLK_UPDATE_COMPANY_FIELDS;
  const allowedSet = new Set(allowlist);

  const publicEntries = Object.entries(params.proposedChangesJson).filter(
    ([key]) => !key.startsWith("_"),
  );

  if (publicEntries.length === 0) {
    throw new DisallowedFolkFieldError(
      `Folk proposal must include at least one allowed field (${allowlist.join(", ")}).`,
    );
  }

  const disallowedKeys = publicEntries
    .map(([key]) => key)
    .filter((key) => !allowedSet.has(key));

  if (disallowedKeys.length > 0) {
    throw new DisallowedFolkFieldError(
      `Folk field(s) not allowed: ${disallowedKeys.join(", ")}. Allowed fields: ${allowlist.join(", ")}.`,
    );
  }

  for (const [key, value] of publicEntries) {
    if (STRING_OR_NULL_FOLK_FIELDS.has(key)) {
      if (value !== null && typeof value !== "string") {
        throw new DisallowedFolkFieldError(
          `Folk field '${key}' must be a string or null.`,
        );
      }
      if (key === "name" && (value === null || value.trim().length === 0)) {
        throw new DisallowedFolkFieldError(
          "Folk company field 'name' must be a non-empty string.",
        );
      }
    } else if (STRING_ARRAY_FOLK_FIELDS.has(key)) {
      if (
        !Array.isArray(value) ||
        !value.every((item) => typeof item === "string")
      ) {
        throw new DisallowedFolkFieldError(
          `Folk field '${key}' must be an array of strings.`,
        );
      }
    } else if (OBJECT_ARRAY_FOLK_FIELDS.has(key)) {
      if (
        !Array.isArray(value) ||
        !value.every(
          (item) =>
            Boolean(item && typeof item === "object" && !Array.isArray(item)),
        )
      ) {
        throw new DisallowedFolkFieldError(
          `Folk field '${key}' must be an array of objects.`,
        );
      }
    }
  }
}

export function stripInternalProposalKeys(
  changes: Record<string, unknown>,
): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) {
    if (!key.startsWith("_")) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export function buildFolkCreatePersonInput(
  proposed: Record<string, unknown>,
): FolkCreatePersonInput {
  const input: FolkCreatePersonInput = {};
  if (typeof proposed.firstName === "string" || proposed.firstName === null) {
    input.firstName = proposed.firstName;
  }
  if (typeof proposed.lastName === "string" || proposed.lastName === null) {
    input.lastName = proposed.lastName;
  }
  if (typeof proposed.fullName === "string" || proposed.fullName === null) {
    input.fullName = proposed.fullName;
  }
  if (typeof proposed.jobTitle === "string" || proposed.jobTitle === null) {
    input.jobTitle = proposed.jobTitle;
  }
  if (typeof proposed.description === "string" || proposed.description === null) {
    input.description = proposed.description;
  }
  if (Array.isArray(proposed.emails)) {
    input.emails = proposed.emails.filter((v): v is string => typeof v === "string");
  }
  if (Array.isArray(proposed.urls)) {
    input.urls = proposed.urls.filter((v): v is string => typeof v === "string");
  }
  if (Array.isArray(proposed.companies)) {
    input.companies = proposed.companies
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
      .map((c) => ({
        ...(typeof c.id === "string" ? { id: c.id } : {}),
        ...(typeof c.name === "string" ? { name: c.name } : {}),
      }));
  }
  if (Array.isArray(proposed.groups)) {
    input.groups = proposed.groups
      .filter(
        (g): g is { id: string } =>
          Boolean(g && typeof g === "object" && typeof (g as { id?: unknown }).id === "string"),
      )
      .map((g) => ({ id: g.id }));
  }
  return input;
}

export function buildFolkUpdatePersonInput(
  proposed: Record<string, unknown>,
): FolkUpdatePersonInput {
  validateFolkProposalChanges({
    entityType: "person",
    folkRecordId: "existing",
    entityId: "existing",
    proposedChangesJson: proposed,
  });
  const input: FolkUpdatePersonInput = {};
  if (typeof proposed.firstName === "string" || proposed.firstName === null) {
    input.firstName = proposed.firstName;
  }
  if (typeof proposed.lastName === "string" || proposed.lastName === null) {
    input.lastName = proposed.lastName;
  }
  if (typeof proposed.jobTitle === "string" || proposed.jobTitle === null) {
    input.jobTitle = proposed.jobTitle;
  }
  if (typeof proposed.description === "string" || proposed.description === null) {
    input.description = proposed.description;
  }
  if (Array.isArray(proposed.emails)) {
    input.emails = proposed.emails.filter((v): v is string => typeof v === "string");
  }
  if (Array.isArray(proposed.urls)) {
    input.urls = proposed.urls.filter((v): v is string => typeof v === "string");
  }
  return input;
}

export function buildFolkUpdateCompanyInput(
  proposed: Record<string, unknown>,
): FolkUpdateCompanyInput {
  validateFolkProposalChanges({
    entityType: "company",
    folkRecordId: "existing",
    entityId: "existing",
    proposedChangesJson: proposed,
  });
  const input: FolkUpdateCompanyInput = {};
  if (typeof proposed.name === "string") {
    input.name = proposed.name;
  }
  if (typeof proposed.description === "string" || proposed.description === null) {
    input.description = proposed.description;
  }
  if (Array.isArray(proposed.urls)) {
    input.urls = proposed.urls.filter((v): v is string => typeof v === "string");
  }
  if (Array.isArray(proposed.industries)) {
    input.industries = proposed.industries.filter(
      (v): v is string => typeof v === "string",
    );
  }
  return input;
}

function normalizeFolkMatchName(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export async function findDuplicateFolkPeople(
  folkClient: FolkClientInterface,
  createInput: FolkCreatePersonInput,
): Promise<DuplicateFolkMatch[]> {
  const matchesById = new Map<string, DuplicateFolkMatch>();

  const normalizedEmails = Array.from(
    new Set(
      (createInput.emails ?? [])
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.length > 0),
    ),
  );

  for (const email of normalizedEmails) {
    const res = await searchFolkPeople(folkClient, email, {
      skipPaginatedFallback: true,
    });
    for (const person of res.items) {
      const personEmails = (person.emails ?? []).map((e) =>
        e.trim().toLowerCase(),
      );
      if (personEmails.includes(email) && !matchesById.has(person.id)) {
        const displayName =
          person.fullName?.trim() ||
          [person.firstName, person.lastName].filter(Boolean).join(" ").trim() ||
          email;
        const primaryCompany = person.companies?.[0];
        const linkedinUrl =
          (person.urls ?? []).find((u) =>
            u.toLowerCase().includes("linkedin.com"),
          ) ?? null;
        matchesById.set(person.id, {
          folkPersonId: person.id,
          fullName: displayName,
          email: person.emails?.[0]?.trim() || null,
          jobTitle: person.jobTitle?.trim() || null,
          folkCompanyId: primaryCompany?.id ?? null,
          companyName: primaryCompany?.name?.trim() || null,
          linkedinUrl,
          matchReason: "email",
        });
      }
    }
  }

  const rawName = (
    createInput.fullName?.trim() ||
    [createInput.firstName, createInput.lastName].filter(Boolean).join(" ").trim()
  );
  const nameTokens = rawName.split(/\s+/).filter(Boolean);
  const normalizedTargetName = normalizeFolkMatchName(rawName);

  if (nameTokens.length >= 2 && normalizedTargetName) {
    const res = await searchFolkPeople(folkClient, rawName, {
      skipPaginatedFallback: true,
    });
    for (const person of res.items) {
      if (matchesById.has(person.id)) continue;
      const personName =
        person.fullName?.trim() ||
        [person.firstName, person.lastName].filter(Boolean).join(" ").trim();
      if (normalizeFolkMatchName(personName) === normalizedTargetName) {
        const primaryCompany = person.companies?.[0];
        const linkedinUrl =
          (person.urls ?? []).find((u) =>
            u.toLowerCase().includes("linkedin.com"),
          ) ?? null;
        matchesById.set(person.id, {
          folkPersonId: person.id,
          fullName: personName,
          email: person.emails?.[0]?.trim() || null,
          jobTitle: person.jobTitle?.trim() || null,
          folkCompanyId: primaryCompany?.id ?? null,
          companyName: primaryCompany?.name?.trim() || null,
          linkedinUrl,
          matchReason: "fullName",
        });
      }
    }
  }

  return Array.from(matchesById.values());
}

function normalizeFolkFieldForDrift(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(value)) {
    if (value.every((item) => typeof item === "string")) {
      const cleaned = value
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      return cleaned.length > 0 ? cleaned : null;
    }
    return value.length > 0 ? value : null;
  }
  return value;
}

export function detectFolkFieldConflicts(params: {
  proposedChanges: Record<string, unknown>;
  baseSnapshot: Record<string, unknown>;
  liveRecord: Record<string, unknown>;
}): ConflictDetail[] {
  const conflicts: ConflictDetail[] = [];
  for (const [field, proposedValue] of Object.entries(params.proposedChanges)) {
    if (field.startsWith("_")) continue;
    const baseValue = params.baseSnapshot[field];
    const liveFolkValue = params.liveRecord[field];
    if (
      canonicalStringify(normalizeFolkFieldForDrift(baseValue)) !==
      canonicalStringify(normalizeFolkFieldForDrift(liveFolkValue))
    ) {
      conflicts.push({
        field,
        baseValue: baseValue ?? null,
        liveFolkValue: liveFolkValue ?? null,
        proposedValue,
      });
    }
  }
  return conflicts;
}

export function createDrizzleProposalStore(database?:AppDatabase): ProposalStore {
  return {
    // Mirror only fields included in the approved patch. Unrelated changes in
    // Folk must still be surfaced by reconciliation, including employer moves.
    async mirrorUpdate(update) {
      const db=database??getDb();
      const now=new Date();
      const stamps={lastSyncedAt:now,updatedAt:now};
      if(update.kind==="person"){
        const {fields,live}=update;
        const p=schema.folkPeopleLink;
        await db.update(p).set({
          ...stamps,
          ...("jobTitle" in fields?{jobTitle:live.jobTitle?.trim()||null}:{}),
          ...("firstName" in fields||"lastName" in fields?{fullName:resolveFolkPersonFullName(live)}:{}),
          ...(fields.emails?{email:live.emails?.[0]?.trim()||null}:{}),
          ...(fields.urls?{linkedinUrl:extractLinkedinUrl(live.urls??[])}:{}),
        }).where(eq(p.folkPersonId,live.id));
      }else{
        const {fields,live}=update;
        const c=schema.folkCompaniesLink;
        await db.update(c).set({
          ...stamps,
          ...("name" in fields?{name:live.name.trim()}:{}),
          ...(fields.urls?{domain:extractPrimaryDomain(live.urls??[])}:{}),
        }).where(eq(c.folkCompanyId,live.id));
      }
    },
    async create(input) {
      const db = database ?? getDb();
      const [row] = await db
        .insert(schema.changeProposals)
        .values({
          targetSystem: input.targetSystem,
          entityType: input.entityType,
          entityId: input.entityId,
          folkRecordId: input.folkRecordId,
          proposedByAgentId: input.proposedByAgentId,
          proposedByUserId: input.proposedByUserId,
          summary: input.summary,
          proposedChangesJson: input.proposedChangesJson,
          baseSnapshotJson: input.baseSnapshotJson,
          payloadHash: input.payloadHash,
          sourceUrl: input.sourceUrl,
          sourceNote: input.sourceNote,
          factType: input.factType,
          evidenceDate: input.evidenceDate,
          observedAt: input.observedAt,
          status: input.status,
          idempotencyKey: input.idempotencyKey,
        })
        .returning();
      return row;
    },
    async getById(id) {
      const db = database ?? getDb();
      const [row] = await db
        .select()
        .from(schema.changeProposals)
        .where(eq(schema.changeProposals.id, id))
        .limit(1);
      return row ?? null;
    },
    async findByIdempotencyKey(key) {
      const db = database ?? getDb();
      const [row] = await db
        .select()
        .from(schema.changeProposals)
        .where(eq(schema.changeProposals.idempotencyKey, key))
        .limit(1);
      return row ?? null;
    },
    async update(id, patch) {
      const db = database ?? getDb();
      const [row] = await db
        .update(schema.changeProposals)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(schema.changeProposals.id, id))
        .returning();
      return row;
    },
  };
}

export class ProposalGovernanceService {
  constructor(private readonly store: ProposalStore) {}

  async createProposal(input: {
    targetSystem: "folk" | "tracker";
    entityType: "person" | "company" | "gold_account" | "breakfast_event";
    entityId: string;
    folkRecordId?: string | null;
    proposedByAgentId?: string | null;
    proposedByUserId?: string | null;
    summary: string;
    proposedChangesJson: Record<string, unknown>;
    baseSnapshotJson: Record<string, unknown>;
    sourceUrl?: string | null;
    sourceNote?: string | null;
    factType?: "verified" | "interpretation" | "unknown";
    evidenceDate?: Date | null;
    observedAt?: Date;
    idempotencyKey?: string | null;
  }): Promise<ChangeProposalRecord> {
    const normalizedFolkRecordId = hasRealFolkRecordId(input.folkRecordId)
      ? input.folkRecordId!.trim()
      : null;

    if (input.targetSystem === "folk") {
      validateFolkProposalChanges({
        entityType: input.entityType,
        folkRecordId: normalizedFolkRecordId,
        entityId: input.entityId,
        proposedChangesJson: input.proposedChangesJson,
      });
    }

    if (input.idempotencyKey) {
      const existing = await this.store.findByIdempotencyKey(input.idempotencyKey);
      if (existing) return existing;
    }

    const payloadHash = computeProposalHash({
      targetSystem: input.targetSystem,
      entityType: input.entityType,
      entityId: input.entityId,
      folkRecordId: normalizedFolkRecordId,
      proposedChangesJson: input.proposedChangesJson,
    });

    return this.store.create({
      targetSystem: input.targetSystem,
      entityType: input.entityType,
      entityId: input.entityId,
      folkRecordId: normalizedFolkRecordId,
      proposedByAgentId: input.proposedByAgentId ?? null,
      proposedByUserId: input.proposedByUserId ?? null,
      summary: input.summary,
      proposedChangesJson: input.proposedChangesJson,
      baseSnapshotJson: input.baseSnapshotJson,
      payloadHash,
      sourceUrl: input.sourceUrl ?? null,
      sourceNote: input.sourceNote ?? null,
      factType: input.factType ?? "verified",
      evidenceDate: input.evidenceDate ?? null,
      observedAt: input.observedAt ?? new Date(),
      status: "pending_review",
      idempotencyKey: input.idempotencyKey ?? null,
    });
  }

  async editProposal(
    proposalId: string,
    updates: {
      summary?: string;
      proposedChangesJson?: Record<string, unknown>;
      sourceUrl?: string | null;
      sourceNote?: string | null;
    },
  ): Promise<ChangeProposalRecord> {
    const existing = await this.store.getById(proposalId);
    if (!existing) {
      throw new Error(`Proposal ${proposalId} not found`);
    }

    const nextChanges = updates.proposedChangesJson ?? existing.proposedChangesJson;
    if (existing.targetSystem === "folk") {
      validateFolkProposalChanges({
        entityType: existing.entityType,
        folkRecordId: existing.folkRecordId,
        entityId: existing.entityId,
        proposedChangesJson: nextChanges,
      });
    }
    const nextHash = computeProposalHash({
      targetSystem: existing.targetSystem,
      entityType: existing.entityType,
      entityId: existing.entityId,
      folkRecordId: existing.folkRecordId,
      proposedChangesJson: nextChanges,
    });

    const hashChanged = nextHash !== existing.payloadHash;
    return this.store.update(proposalId, {
      summary: updates.summary ?? existing.summary,
      proposedChangesJson: nextChanges,
      sourceUrl: updates.sourceUrl !== undefined ? updates.sourceUrl : existing.sourceUrl,
      sourceNote: updates.sourceNote !== undefined ? updates.sourceNote : existing.sourceNote,
      payloadHash: nextHash,
      status: hashChanged ? "pending_review" : existing.status,
      reviewedByUserId: hashChanged ? null : existing.reviewedByUserId,
      reviewedAt: hashChanged ? null : existing.reviewedAt,
    });
  }

  async approveProposal(params: {
    proposalId: string;
    approverUserId: string;
    actorType: "human" | "agent";
    expectedPayloadHash?: string;
    reviewNote?: string | null;
  }): Promise<ChangeProposalRecord> {
    if (params.actorType !== "human") {
      throw new ForbiddenGovernanceActionError("Only an approved founder can approve a proposal");
    }

    const existing = await this.store.getById(params.proposalId);
    if (!existing) {
      throw new Error(`Proposal ${params.proposalId} not found`);
    }
    if (existing.status !== "pending_review" && existing.status !== "conflict") {
      throw new ApprovalRequiredError(
        `Proposal cannot be approved from status '${existing.status}'`,
      );
    }
    if (params.expectedPayloadHash && params.expectedPayloadHash !== existing.payloadHash) {
      throw new ApprovalStaleError(
        "Proposal payload changed since review started; reload and review the latest version",
      );
    }

    return this.store.update(params.proposalId, {
      status: "approved",
      reviewedByUserId: params.approverUserId,
      reviewedAt: new Date(),
      reviewNote: params.reviewNote ?? null,
    });
  }

  async rejectProposal(params: {
    proposalId: string;
    reviewerUserId: string;
    actorType: "human" | "agent";
    reviewNote?: string | null;
  }): Promise<ChangeProposalRecord> {
    if (params.actorType !== "human") {
      throw new ForbiddenGovernanceActionError("Only an approved founder can reject a proposal");
    }
    const existing = await this.store.getById(params.proposalId);
    if (!existing) {
      throw new Error(`Proposal ${params.proposalId} not found`);
    }
    return this.store.update(params.proposalId, {
      status: "rejected",
      reviewedByUserId: params.reviewerUserId,
      reviewedAt: new Date(),
      reviewNote: params.reviewNote ?? null,
    });
  }

  async applyApprovedProposal(params: {
    proposalId: string;
    folkClient: FolkClientInterface;
    idempotencyKey?: string;
    allowDuplicateCreate?: boolean;
    applyTrackerChange?: (proposal: ChangeProposalRecord) => Promise<unknown>;
  }): Promise<ApplyProposalResult> {
    const existing = await this.store.getById(params.proposalId);
    if (!existing) {
      throw new Error(`Proposal ${params.proposalId} not found`);
    }

    if (
      existing.status === "applied" &&
      (!params.idempotencyKey || existing.idempotencyKey === params.idempotencyKey)
    ) {
      return { proposal: existing, outcome: "already_applied" };
    }

    if (existing.status !== "approved") {
      throw new ApprovalRequiredError(
        `Cannot apply proposal in status '${existing.status}'; explicit human approval is required`,
      );
    }

    const expectedHash = computeProposalHash({
      targetSystem: existing.targetSystem,
      entityType: existing.entityType,
      entityId: existing.entityId,
      folkRecordId: existing.folkRecordId,
      proposedChangesJson: existing.proposedChangesJson,
    });
    if (expectedHash !== existing.payloadHash) {
      throw new ApprovalStaleError(
        "Proposal payload hash mismatch; re-approval is required before applying",
      );
    }

    let createdFolkId: string | undefined;
    let refresh: (()=>Promise<VerifiedUpdate>) | undefined;

    if (existing.targetSystem === "folk") {
      try {
        validateFolkProposalChanges({
          entityType: existing.entityType,
          folkRecordId: existing.folkRecordId,
          entityId: existing.entityId,
          proposedChangesJson: existing.proposedChangesJson,
        });
      } catch (err) {
        if (err instanceof DisallowedFolkFieldError) {
          await this.store.update(existing.id, {
            status: "approved",
            applyError: err.message,
          });
        }
        throw err;
      }

      const isCreatePerson = isCreatePersonProposal(existing);

      if (isCreatePerson) {
        const createInput = buildFolkCreatePersonInput(existing.proposedChangesJson);

        if (!params.allowDuplicateCreate) {
          const duplicates = await findDuplicateFolkPeople(
            params.folkClient,
            createInput,
          );
          if (duplicates.length > 0) {
            const summaryNames = duplicates
              .map((d) =>
                d.email
                  ? `${d.fullName} (${d.email}, matched by ${d.matchReason})`
                  : `${d.fullName} (matched by ${d.matchReason})`,
              )
              .join("; ");
            const conflicted = await this.store.update(existing.id, {
              status: "conflict",
              applyError: `Possible existing Folk match found before create: ${summaryNames}`,
            });
            return {
              proposal: conflicted,
              outcome: "conflict",
              conflicts: [
                {
                  field: "duplicateCheck",
                  baseValue: null,
                  liveFolkValue: duplicates.map((d) => ({
                    folkPersonId: d.folkPersonId,
                    fullName: d.fullName,
                    email: d.email,
                    matchReason: d.matchReason,
                  })),
                  proposedValue: createInput.fullName ?? createInput.emails ?? null,
                },
              ],
              duplicateMatches: duplicates,
            };
          }
        }

        const created = await params.folkClient.createPerson(createInput);
        await params.folkClient.getPerson(created.id);
        createdFolkId = created.id;

        const applied = await this.store.update(existing.id, {
          status: "applied",
          folkRecordId: created.id,
          appliedAt: new Date(),
          applyError: null,
          idempotencyKey: params.idempotencyKey ?? existing.idempotencyKey ?? randomUUID(),
        });

        return { proposal: applied, outcome: "applied", createdFolkId };
      }

      const folkId = hasRealFolkRecordId(existing.folkRecordId)
        ? existing.folkRecordId!.trim()
        : existing.entityId.trim();
      const sanitizedChanges = stripInternalProposalKeys(existing.proposedChangesJson);

      if (existing.entityType === "person") {
        const updateInput = buildFolkUpdatePersonInput(sanitizedChanges);
        const livePerson = await params.folkClient.getPerson(folkId);
        const liveRecord = livePerson as unknown as Record<string, unknown>;
        const conflicts = detectFolkFieldConflicts({
          proposedChanges: sanitizedChanges,
          baseSnapshot: existing.baseSnapshotJson,
          liveRecord,
        });
        if (conflicts.length > 0) {
          const conflicted = await this.store.update(existing.id, {
            status: "conflict",
            applyError: `Live Folk already has a different ${formatConflictFields(conflicts)} — review Live Folk Now to append, overwrite, or edit.`,
          });
          return { proposal: conflicted, outcome: "conflict", conflicts, liveRecord };
        }

        await params.folkClient.updatePerson(folkId, updateInput);
        refresh=async()=>({kind:"person",live:await params.folkClient.getPerson(folkId),fields:updateInput});
      } else if (existing.entityType === "company") {
        const updateInput = buildFolkUpdateCompanyInput(sanitizedChanges);
        const liveCompany = await params.folkClient.getCompany(folkId);
        const liveRecord = liveCompany as unknown as Record<string, unknown>;
        const conflicts = detectFolkFieldConflicts({
          proposedChanges: sanitizedChanges,
          baseSnapshot: existing.baseSnapshotJson,
          liveRecord,
        });
        if (conflicts.length > 0) {
          const conflicted = await this.store.update(existing.id, {
            status: "conflict",
            applyError: `Live Folk already has a different ${formatConflictFields(conflicts)} — review Live Folk Now to append, overwrite, or edit.`,
          });
          return { proposal: conflicted, outcome: "conflict", conflicts, liveRecord };
        }

        await params.folkClient.updateCompany(folkId, updateInput);
        refresh=async()=>({kind:"company",live:await params.folkClient.getCompany(folkId),fields:updateInput});
      }
    }

    let trackerEffect: unknown;
    if (existing.targetSystem === "tracker") {
      if (!params.applyTrackerChange) {
        const message =
          "No tracker apply handler was provided; refusing to mark proposal as applied.";
        await this.store.update(existing.id, {
          status: "approved",
          applyError: message,
        });
        throw new UnsupportedTrackerProposalError(message);
      }
      try {
        trackerEffect = await params.applyTrackerChange(existing);
        if (trackerEffect === null || trackerEffect === undefined) {
          throw new UnsupportedTrackerProposalError(
            "Tracker proposal made no database changes; refusing to mark as applied.",
          );
        }
      } catch (err) {
        if (err instanceof ProposalConflictError) {
          const conflicted = await this.store.update(existing.id, {
            status: "conflict",
            applyError: err.message,
          });
          return {
            proposal: conflicted,
            outcome: "conflict",
            conflicts: err.conflicts,
          };
        }
        const message =
          err instanceof Error ? err.message : "Failed to apply tracker change";
        await this.store.update(existing.id, {
          status: "approved",
          applyError: message,
        });
        throw err;
      }
    }

    // The remote PATCH has succeeded. A failed read-back must never invite
    // another PATCH of a change already accepted by Folk.
    let refreshError:string|null=null;
    if(refresh){
      try{
        const verified=await refresh();
        const expected=hasRealFolkRecordId(existing.folkRecordId)?existing.folkRecordId!.trim():existing.entityId.trim();
        if(verified.live.id!==expected)throw new Error("Unexpected Folk identity");
        await this.store.mirrorUpdate?.(verified);
      }catch{
        refreshError="Applied in Folk. Tracker refresh failed. Recheck the record before relying on it.";
      }
    }
    const applied = await this.store.update(existing.id, {
      status: "applied",
      appliedAt: new Date(),
      applyError: refreshError,
      idempotencyKey: params.idempotencyKey ?? existing.idempotencyKey ?? randomUUID(),
    });

    return {
      proposal: applied,
      outcome: "applied",
      createdFolkId,
      ...(trackerEffect !== undefined ? { trackerEffect } : {}),
    };
  }

  /**
   * Resolves a conflicted or pending proposal with founder-chosen values and a
   * refreshed live Folk snapshot, marks it approved by the founder, and applies
   * through the standard pre-write verification path.
   */
  async resolveConflictAndApply(params: {
    proposalId: string;
    approverUserId: string;
    actorType: "human" | "agent";
    resolvedChangesJson: Record<string, unknown>;
    refreshedBaseSnapshotJson: Record<string, unknown>;
    folkClient: FolkClientInterface;
    reviewNote?: string | null;
    idempotencyKey?: string;
    allowDuplicateCreate?: boolean;
    applyTrackerChange?: (proposal: ChangeProposalRecord) => Promise<unknown>;
  }): Promise<ApplyProposalResult> {
    if (params.actorType !== "human") {
      throw new ForbiddenGovernanceActionError("Only an approved founder can resolve conflicts");
    }

    const existing = await this.store.getById(params.proposalId);
    if (!existing) {
      throw new Error(`Proposal ${params.proposalId} not found`);
    }
    if (
      existing.status !== "conflict" &&
      existing.status !== "pending_review" &&
      existing.status !== "approved"
    ) {
      throw new ApprovalRequiredError(
        `Proposal cannot be resolved from status '${existing.status}'`,
      );
    }

    if (existing.targetSystem === "folk") {
      validateFolkProposalChanges({
        entityType: existing.entityType,
        folkRecordId: existing.folkRecordId,
        entityId: existing.entityId,
        proposedChangesJson: params.resolvedChangesJson,
      });
    }

    const nextHash = computeProposalHash({
      targetSystem: existing.targetSystem,
      entityType: existing.entityType,
      entityId: existing.entityId,
      folkRecordId: existing.folkRecordId,
      proposedChangesJson: params.resolvedChangesJson,
    });

    await this.store.update(existing.id, {
      proposedChangesJson: params.resolvedChangesJson,
      baseSnapshotJson: params.refreshedBaseSnapshotJson,
      payloadHash: nextHash,
      status: "approved",
      reviewedByUserId: params.approverUserId,
      reviewedAt: new Date(),
      reviewNote: params.reviewNote ?? existing.reviewNote,
      applyError: null,
    });

    return this.applyApprovedProposal({
      proposalId: existing.id,
      folkClient: params.folkClient,
      idempotencyKey: params.idempotencyKey,
      allowDuplicateCreate: params.allowDuplicateCreate,
      applyTrackerChange: params.applyTrackerChange,
    });
  }
}
