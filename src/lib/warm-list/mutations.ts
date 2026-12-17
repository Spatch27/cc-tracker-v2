import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { recordAuditEvent } from "@/lib/governance/audit";
import { matchWarmContactToFolk } from "@/lib/warm-list/matching";
import {
  computePushDate,
  type WarmRelationshipType,
  type WarmStatus,
  type WarmTemperature,
} from "@/lib/warm-list/rules";

export interface CreateWarmListInput {
  folkPersonLinkId?: string | null;
  folkPersonId?: string | null;
  email?: string | null;
  linkedinUrl?: string | null;
  fullName: string;
  companyOrRole?: string | null;
  ownerUserId?: string | null;
  sharedWithBothFounders?: boolean;
  relationshipType?: WarmRelationshipType;
  temperature?: WarmTemperature;
  status?: WarmStatus;
  nextFollowUpDate?: Date | string | null;
  nextAction?: string | null;
  lastTouchpointSummary?: string | null;
  notes?: string | null;
  agentBriefingNote?: string | null;
  lastContactedAt?: Date | string | null;
}

export interface UpdateWarmListInput {
  folkPersonLinkId?: string | null;
  fullName?: string;
  companyOrRole?: string | null;
  ownerUserId?: string | null;
  sharedWithBothFounders?: boolean;
  relationshipType?: WarmRelationshipType;
  temperature?: WarmTemperature;
  status?: WarmStatus;
  nextFollowUpDate?: Date | string | null;
  nextAction?: string | null;
  lastTouchpointSummary?: string | null;
  notes?: string | null;
  agentBriefingNote?: string | null;
  lastContactedAt?: Date | string | null;
  pushKind?: "next_week" | "two_weeks" | "next_month";
  markDone?: boolean;
  touchpointSummary?: string | null;
}

function parseOptionalDate(val: Date | string | null | undefined): Date | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) {
    throw new Error("Invalid follow-up date");
  }
  return d;
}

async function resolveSafeConfirmedFolkPersonLinkId(
  db: AppDatabase,
  input: Pick<
    CreateWarmListInput,
    "fullName" | "companyOrRole" | "folkPersonId" | "email" | "linkedinUrl"
  >,
): Promise<string | null> {
  // Name alone never auto-links: only invoke DB matching when strong unique
  // identifiers (Folk person ID, email, or LinkedIn URL) were provided.
  if (!input.folkPersonId && !input.email && !input.linkedinUrl) {
    return null;
  }

  const [people, companies] = await Promise.all([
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
  ]);

  const companyNameById = new Map(companies.map((c) => [c.id, c.name]));
  const result = matchWarmContactToFolk(
    {
      folkPersonId: input.folkPersonId,
      fullName: input.fullName,
      companyOrRole: input.companyOrRole,
      email: input.email,
      linkedinUrl: input.linkedinUrl,
    },
    people.map((p) => ({
      folkPersonLinkId: p.id,
      folkPersonId: p.folkPersonId,
      fullName: p.fullName,
      email: p.email,
      linkedinUrl: p.linkedinUrl,
      jobTitle: p.jobTitle,
      companyName: p.folkCompanyLinkId
        ? companyNameById.get(p.folkCompanyLinkId) ?? null
        : null,
    })),
  );

  return result.autoLinkPersonId;
}

export async function createWarmListItem(
  db: AppDatabase,
  input: CreateWarmListInput,
  actor: {
    actorType: "human" | "agent" | "system";
    actorUserId?: string | null;
    actorAgentId?: string | null;
  },
) {
  const fullName = input.fullName.trim();
  if (!fullName) {
    throw new Error("fullName is required");
  }

  const folkPersonLinkId =
    input.folkPersonLinkId !== undefined
      ? input.folkPersonLinkId
      : await resolveSafeConfirmedFolkPersonLinkId(db, {
          fullName,
          companyOrRole: input.companyOrRole,
          folkPersonId: input.folkPersonId,
          email: input.email,
          linkedinUrl: input.linkedinUrl,
        });

  const now = new Date();
  const agentNote = input.agentBriefingNote?.trim() || null;

  const [created] = await db
    .insert(schema.warmListItems)
    .values({
      folkPersonLinkId,
      fullName,
      companyOrRole: input.companyOrRole?.trim() || null,
      ownerUserId: input.sharedWithBothFounders
        ? null
        : (input.ownerUserId ?? null),
      sharedWithBothFounders: Boolean(input.sharedWithBothFounders),
      relationshipType: input.relationshipType ?? "lead",
      temperature: input.temperature ?? "warm",
      status: input.status ?? "active",
      nextFollowUpDate: parseOptionalDate(input.nextFollowUpDate),
      nextAction: input.nextAction?.trim() || null,
      lastTouchpointSummary: input.lastTouchpointSummary?.trim() || null,
      notes: input.notes?.trim() || null,
      agentBriefingNote: agentNote,
      agentBriefingUpdatedAt: agentNote ? now : null,
      lastContactedAt: parseOptionalDate(input.lastContactedAt),
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordAuditEvent({
    actorType: actor.actorType,
    actorUserId: actor.actorUserId ?? null,
    actorAgentId: actor.actorAgentId ?? null,
    action: "warm_list_item_created",
    entityType: "warm_list_item",
    entityId: created.id,
    newValue: {
      fullName: created.fullName,
      companyOrRole: created.companyOrRole,
      status: created.status,
      nextFollowUpDate: created.nextFollowUpDate,
    },
    outcome: "succeeded",
  });

  return created;
}

export async function updateWarmListItem(
  db: AppDatabase,
  id: string,
  input: UpdateWarmListInput,
  actor: {
    actorType: "human" | "agent" | "system";
    actorUserId?: string | null;
    actorAgentId?: string | null;
  },
) {
  const [existing] = await db
    .select()
    .from(schema.warmListItems)
    .where(eq(schema.warmListItems.id, id))
    .limit(1);

  if (!existing) {
    throw new Error("Warm list item not found");
  }

  const now = new Date();
  const patch: Partial<typeof schema.warmListItems.$inferInsert> = {
    updatedAt: now,
  };

  if (input.folkPersonLinkId !== undefined) {
    patch.folkPersonLinkId = input.folkPersonLinkId;
  }
  if (input.fullName !== undefined) {
    const trimmed = input.fullName.trim();
    if (!trimmed) throw new Error("fullName cannot be empty");
    patch.fullName = trimmed;
  }
  if (input.companyOrRole !== undefined) {
    patch.companyOrRole = input.companyOrRole?.trim() || null;
  }
  if (input.sharedWithBothFounders !== undefined) {
    patch.sharedWithBothFounders = input.sharedWithBothFounders;
    if (input.sharedWithBothFounders) {
      patch.ownerUserId = null;
    }
  }
  if (input.ownerUserId !== undefined && !input.sharedWithBothFounders) {
    patch.ownerUserId = input.ownerUserId;
    if (input.ownerUserId) {
      patch.sharedWithBothFounders = false;
    }
  }
  if (input.relationshipType !== undefined) {
    patch.relationshipType = input.relationshipType;
  }
  if (input.temperature !== undefined) {
    patch.temperature = input.temperature;
  }
  if (input.status !== undefined) {
    patch.status = input.status;
  }
  if (input.nextAction !== undefined) {
    patch.nextAction = input.nextAction?.trim() || null;
  }
  if (input.lastTouchpointSummary !== undefined) {
    patch.lastTouchpointSummary = input.lastTouchpointSummary?.trim() || null;
  }
  if (input.notes !== undefined) {
    patch.notes = input.notes?.trim() || null;
  }
  if (input.agentBriefingNote !== undefined) {
    const trimmedNote = input.agentBriefingNote?.trim() || null;
    patch.agentBriefingNote = trimmedNote;
    patch.agentBriefingUpdatedAt = trimmedNote ? now : null;
  }
  if (input.lastContactedAt !== undefined) {
    patch.lastContactedAt = parseOptionalDate(input.lastContactedAt);
  }

  if (input.pushKind) {
    patch.nextFollowUpDate = computePushDate(input.pushKind, now);
    if (existing.status === "parked") {
      patch.status = "active";
    }
  } else if (input.nextFollowUpDate !== undefined) {
    patch.nextFollowUpDate = parseOptionalDate(input.nextFollowUpDate);
  }

  if (input.markDone) {
    patch.lastContactedAt = now;
    if (input.touchpointSummary?.trim()) {
      patch.lastTouchpointSummary = input.touchpointSummary.trim();
    }
    if (input.status === undefined && existing.status === "parked") {
      patch.status = "active";
    }
  }

  const [updated] = await db
    .update(schema.warmListItems)
    .set(patch)
    .where(eq(schema.warmListItems.id, id))
    .returning();

  await recordAuditEvent({
    actorType: actor.actorType,
    actorUserId: actor.actorUserId ?? null,
    actorAgentId: actor.actorAgentId ?? null,
    action: "warm_list_item_updated",
    entityType: "warm_list_item",
    entityId: id,
    previousValue: {
      status: existing.status,
      nextFollowUpDate: existing.nextFollowUpDate,
      nextAction: existing.nextAction,
      temperature: existing.temperature,
    },
    newValue: input,
    outcome: "succeeded",
  });

  return updated;
}

export async function deleteWarmListItem(
  db: AppDatabase,
  id: string,
  actor: {
    actorType: "human" | "agent" | "system";
    actorUserId?: string | null;
  },
) {
  const [deleted] = await db
    .delete(schema.warmListItems)
    .where(eq(schema.warmListItems.id, id))
    .returning();

  if (!deleted) {
    throw new Error("Warm list item not found");
  }

  await recordAuditEvent({
    actorType: actor.actorType,
    actorUserId: actor.actorUserId ?? null,
    action: "warm_list_item_deleted",
    entityType: "warm_list_item",
    entityId: id,
    previousValue: {
      fullName: deleted.fullName,
      companyOrRole: deleted.companyOrRole,
    },
    outcome: "succeeded",
  });

  return deleted;
}
