import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import type { FolkClientInterface } from "@/lib/folk/types";
import { recordAuditEvent } from "@/lib/governance/audit";

export class GoldListMutationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "GoldListMutationError";
    this.statusCode = statusCode;
  }
}

export type GoldRoleCategory =
  | "cmo"
  | "vp_marketing"
  | "marketing_director"
  | "marketing_ops"
  | "other";

export type GoldCoverageStatus = "mapped" | "gap" | "former";

export type GoldSignalType =
  | "leadership_change"
  | "funding"
  | "consolidation"
  | "integration"
  | "acquisition"
  | "other";

export type GoldDimension = "team" | "process" | "data" | "tech";

export type GoldFactType = "verified" | "interpretation" | "unknown";

async function assertGoldAccountExists(
  db: AppDatabase,
  goldAccountId: string,
) {
  const [account] = await db
    .select()
    .from(schema.goldAccounts)
    .where(eq(schema.goldAccounts.id, goldAccountId))
    .limit(1);

  if (!account) {
    throw new GoldListMutationError("Gold account not found", 404);
  }
  return account;
}

function parseOptionalTimestamp(
  fieldName: string,
  value: string | null | undefined,
): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new GoldListMutationError(`Invalid ${fieldName}`, 400);
  }
  return parsed;
}

async function touchGoldAccountVerified(
  db: AppDatabase,
  goldAccountId: string,
  now: Date = new Date(),
): Promise<void> {
  try {
    await db
      .update(schema.goldAccounts)
      .set({
        lastVerifiedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.goldAccounts.id, goldAccountId));
  } catch {
    // Non-fatal in minimal test doubles
  }
}

export async function mutateGoldAccountContact(
  db: AppDatabase,
  input: {
    goldAccountId: string;
    operation?: "update" | "add_gap" | "verify";
    contactId?: string | null;
    folkPersonLinkId?: string | null;
    coverageStatus?: GoldCoverageStatus;
    roleCategory?: GoldRoleCategory;
    isPrimaryDecisionMaker?: boolean;
    notes?: string | null;
    sourceNote?: string | null;
    actorType: "human" | "agent";
    actorUserId?: string | null;
    actorAgentId?: string | null;
  },
) {
  await assertGoldAccountExists(db, input.goldAccountId);

  const operation = input.operation ?? "update";
  const sourceNote = input.sourceNote?.trim() || null;
  const now = new Date();

  if (operation === "verify") {
    await touchGoldAccountVerified(db, input.goldAccountId, now);

    let updatedContact: typeof schema.goldAccountContacts.$inferSelect | null =
      null;

    if (input.contactId || input.folkPersonLinkId) {
      const lookupCondition = input.contactId
        ? and(
            eq(schema.goldAccountContacts.id, input.contactId),
            eq(schema.goldAccountContacts.goldAccountId, input.goldAccountId),
          )
        : and(
            eq(
              schema.goldAccountContacts.folkPersonLinkId,
              input.folkPersonLinkId!,
            ),
            eq(schema.goldAccountContacts.goldAccountId, input.goldAccountId),
          );

      const [existing] = await db
        .select()
        .from(schema.goldAccountContacts)
        .where(lookupCondition)
        .limit(1);

      if (!existing) {
        throw new GoldListMutationError(
          "Contact not found on this Gold account",
          404,
        );
      }

      const [updated] = await db
        .update(schema.goldAccountContacts)
        .set({
          lastVerifiedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.goldAccountContacts.id, existing.id),
            eq(schema.goldAccountContacts.goldAccountId, input.goldAccountId),
          ),
        )
        .returning();

      updatedContact = updated ?? null;
    }

    await recordAuditEvent({
      actorType: input.actorType,
      actorUserId: input.actorUserId ?? null,
      actorAgentId: input.actorAgentId ?? null,
      action: "gold_account_verified",
      entityType: updatedContact ? "gold_account_contact" : "gold_account",
      entityId: updatedContact?.id ?? input.goldAccountId,
      newValue: {
        goldAccountId: input.goldAccountId,
        contactId: updatedContact?.id ?? null,
        lastVerifiedAt: now.toISOString(),
      },
      metadata: {
        goldAccountId: input.goldAccountId,
        sourceNote,
      },
      outcome: "succeeded",
    });

    return {
      goldAccountId: input.goldAccountId,
      verifiedAt: now.toISOString(),
      contact: updatedContact,
    };
  }

  if (operation === "add_gap") {
    if (!input.roleCategory) {
      throw new GoldListMutationError(
        "roleCategory is required when adding a contact gap.",
        400,
      );
    }

    const [created] = await db
      .insert(schema.goldAccountContacts)
      .values({
        goldAccountId: input.goldAccountId,
        folkPersonLinkId: null,
        roleCategory: input.roleCategory,
        isPrimaryDecisionMaker: false,
        coverageStatus: "gap",
        notes: input.notes?.trim() || null,
      })
      .returning();

    await recordAuditEvent({
      actorType: input.actorType,
      actorUserId: input.actorUserId ?? null,
      actorAgentId: input.actorAgentId ?? null,
      action: "gold_contact_mapped",
      entityType: "gold_account_contact",
      entityId: created.id,
      newValue: {
        roleCategory: created.roleCategory,
        coverageStatus: created.coverageStatus,
        notes: created.notes,
      },
      metadata: {
        goldAccountId: input.goldAccountId,
        sourceNote,
      },
      outcome: "succeeded",
    });

    return { contact: created };
  }

  if (!input.contactId && !input.folkPersonLinkId) {
    throw new GoldListMutationError(
      "Either contactId or folkPersonLinkId is required to update a Gold List contact.",
      400,
    );
  }

  const hasFieldUpdate =
    input.coverageStatus !== undefined ||
    input.roleCategory !== undefined ||
    input.isPrimaryDecisionMaker !== undefined ||
    input.notes !== undefined;

  if (!hasFieldUpdate) {
    throw new GoldListMutationError(
      "Provide at least one field to update (coverageStatus, roleCategory, isPrimaryDecisionMaker, or notes).",
      400,
    );
  }

  const lookupCondition = input.contactId
    ? and(
        eq(schema.goldAccountContacts.id, input.contactId),
        eq(schema.goldAccountContacts.goldAccountId, input.goldAccountId),
      )
    : and(
        eq(
          schema.goldAccountContacts.folkPersonLinkId,
          input.folkPersonLinkId!,
        ),
        eq(schema.goldAccountContacts.goldAccountId, input.goldAccountId),
      );

  const [existing] = await db
    .select()
    .from(schema.goldAccountContacts)
    .where(lookupCondition)
    .limit(1);

  if (!existing) {
    throw new GoldListMutationError(
      "Contact not found on this Gold account",
      404,
    );
  }

  const nextCoverageStatus = input.coverageStatus ?? existing.coverageStatus;
  let nextPrimary = input.isPrimaryDecisionMaker;
  if (
    (nextCoverageStatus === "former" || nextCoverageStatus === "gap") &&
    input.isPrimaryDecisionMaker === undefined
  ) {
    nextPrimary = false;
  }

  const updatePatch: Partial<typeof schema.goldAccountContacts.$inferInsert> = {
    lastVerifiedAt: now,
    updatedAt: now,
  };
  if (input.coverageStatus !== undefined) {
    updatePatch.coverageStatus = input.coverageStatus;
  }
  if (input.roleCategory !== undefined) {
    updatePatch.roleCategory = input.roleCategory;
  }
  if (nextPrimary !== undefined) {
    updatePatch.isPrimaryDecisionMaker = nextPrimary;
  }
  if (input.notes !== undefined) {
    updatePatch.notes = input.notes === null ? null : input.notes.trim() || null;
  }

  const [updated] = await db
    .update(schema.goldAccountContacts)
    .set(updatePatch)
    .where(
      and(
        eq(schema.goldAccountContacts.id, existing.id),
        eq(schema.goldAccountContacts.goldAccountId, input.goldAccountId),
      ),
    )
    .returning();

  await touchGoldAccountVerified(db, input.goldAccountId, now);

  await recordAuditEvent({
    actorType: input.actorType,
    actorUserId: input.actorUserId ?? null,
    actorAgentId: input.actorAgentId ?? null,
    action: "gold_contact_updated",
    entityType: "gold_account_contact",
    entityId: updated.id,
    previousValue: {
      roleCategory: existing.roleCategory,
      isPrimaryDecisionMaker: existing.isPrimaryDecisionMaker,
      coverageStatus: existing.coverageStatus,
      notes: existing.notes,
    },
    newValue: {
      roleCategory: updated.roleCategory,
      isPrimaryDecisionMaker: updated.isPrimaryDecisionMaker,
      coverageStatus: updated.coverageStatus,
      notes: updated.notes,
    },
    metadata: {
      goldAccountId: input.goldAccountId,
      sourceNote,
    },
    outcome: "succeeded",
  });

  return { contact: updated };
}

export async function recordGoldAccountSignal(
  db: AppDatabase,
  input: {
    goldAccountId: string;
    signalType: GoldSignalType;
    title: string;
    details?: string | null;
    factType?: GoldFactType;
    signalDate?: string | null;
    sourceUrl?: string | null;
    sourceNote?: string | null;
    actorType: "human" | "agent";
    actorUserId?: string | null;
    actorAgentId?: string | null;
    actorLabel?: string | null;
  },
) {
  await assertGoldAccountExists(db, input.goldAccountId);

  const signalDate = parseOptionalTimestamp("signalDate", input.signalDate);
  const trimmedTitle = input.title.trim();
  if (!trimmedTitle) {
    throw new GoldListMutationError("Signal title cannot be empty.", 400);
  }

  const existingRows = await db
    .select()
    .from(schema.buyingSignals)
    .where(
      and(
        eq(schema.buyingSignals.goldAccountId, input.goldAccountId),
        eq(schema.buyingSignals.signalType, input.signalType),
      ),
    );

  const normalizedTitle = trimmedTitle.toLowerCase();
  const duplicate = existingRows.find(
    (row) => !row.supersededAt && row.title.trim().toLowerCase() === normalizedTitle,
  );
  if (duplicate) {
    return { signal: duplicate, deduplicated: true };
  }

  const sourceNote =
    input.sourceNote?.trim() ||
    (input.actorLabel ? `Recorded by ${input.actorLabel}` : null);

  const [created] = await db
    .insert(schema.buyingSignals)
    .values({
      goldAccountId: input.goldAccountId,
      signalType: input.signalType,
      title: trimmedTitle,
      details: input.details?.trim() || null,
      factType: input.factType ?? "verified",
      signalDate,
      observedAt: new Date(),
      sourceUrl: input.sourceUrl?.trim() || null,
      sourceNote,
      recordedByUserId: input.actorUserId ?? null,
    })
    .returning();

  await touchGoldAccountVerified(db, input.goldAccountId);

  await recordAuditEvent({
    actorType: input.actorType,
    actorUserId: input.actorUserId ?? null,
    actorAgentId: input.actorAgentId ?? null,
    action: "gold_buying_signal_recorded",
    entityType: "buying_signal",
    entityId: created.id,
    newValue: {
      goldAccountId: input.goldAccountId,
      signalType: created.signalType,
      title: created.title,
      details: created.details,
      factType: created.factType,
      sourceUrl: created.sourceUrl,
      sourceNote: created.sourceNote,
    },
    evidenceDate: created.signalDate,
    outcome: "succeeded",
  });

  return { signal: created, deduplicated: false };
}

export async function recordGoldAccountIntel(
  db: AppDatabase,
  input: {
    goldAccountId: string;
    dimension: GoldDimension;
    summary: string;
    factType?: GoldFactType;
    evidenceDate?: string | null;
    sourceUrl?: string | null;
    sourceNote?: string | null;
    actorType: "human" | "agent";
    actorUserId?: string | null;
    actorAgentId?: string | null;
    actorLabel?: string | null;
  },
) {
  await assertGoldAccountExists(db, input.goldAccountId);

  const evidenceDate = parseOptionalTimestamp("evidenceDate", input.evidenceDate);
  const trimmedSummary = input.summary.trim();
  if (!trimmedSummary) {
    throw new GoldListMutationError("Intelligence summary cannot be empty.", 400);
  }

  const existingRows = await db
    .select()
    .from(schema.accountIntelligence)
    .where(
      and(
        eq(schema.accountIntelligence.goldAccountId, input.goldAccountId),
        eq(schema.accountIntelligence.dimension, input.dimension),
      ),
    );

  const normalizedSummary = trimmedSummary.toLowerCase();
  const duplicate = existingRows.find(
    (row) => row.summary.trim().toLowerCase() === normalizedSummary,
  );
  if (duplicate) {
    return { intelligence: duplicate, deduplicated: true };
  }

  const sourceNote =
    input.sourceNote?.trim() ||
    (input.actorLabel ? `Recorded by ${input.actorLabel}` : null);

  const [created] = await db
    .insert(schema.accountIntelligence)
    .values({
      goldAccountId: input.goldAccountId,
      dimension: input.dimension,
      summary: trimmedSummary,
      factType: input.factType ?? "verified",
      evidenceDate,
      observedAt: new Date(),
      sourceUrl: input.sourceUrl?.trim() || null,
      sourceNote,
      recordedByUserId: input.actorUserId ?? null,
      recordedByAgentId: input.actorAgentId ?? null,
    })
    .returning();

  await touchGoldAccountVerified(db, input.goldAccountId);

  await recordAuditEvent({
    actorType: input.actorType,
    actorUserId: input.actorUserId ?? null,
    actorAgentId: input.actorAgentId ?? null,
    action: "gold_intelligence_recorded",
    entityType: "account_intelligence",
    entityId: created.id,
    newValue: {
      goldAccountId: input.goldAccountId,
      dimension: created.dimension,
      summary: created.summary,
      factType: created.factType,
      sourceUrl: created.sourceUrl,
      sourceNote: created.sourceNote,
    },
    evidenceDate: created.evidenceDate,
    outcome: "succeeded",
  });

  return { intelligence: created, deduplicated: false };
}

export async function mapContactToGoldAccount(
  db: AppDatabase,
  input: {
    goldAccountId: string;
    folkPersonLinkId?: string | null;
    folkPersonId?: string | null;
    roleCategory: GoldRoleCategory;
    isPrimaryDecisionMaker?: boolean;
    notes?: string | null;
    sourceNote?: string | null;
    folkClient?: FolkClientInterface | null;
    actorType: "human" | "agent";
    actorUserId?: string | null;
    actorAgentId?: string | null;
  },
) {
  const account = await assertGoldAccountExists(db, input.goldAccountId);

  if (!input.folkPersonLinkId && !input.folkPersonId) {
    throw new GoldListMutationError(
      "Provide folkPersonLinkId or folkPersonId to map a contact.",
      400,
    );
  }

  let personLink: typeof schema.folkPeopleLink.$inferSelect | undefined;

  if (input.folkPersonLinkId) {
    const [found] = await db
      .select()
      .from(schema.folkPeopleLink)
      .where(eq(schema.folkPeopleLink.id, input.folkPersonLinkId))
      .limit(1);
    if (!found) {
      throw new GoldListMutationError("Linked Folk contact not found", 404);
    }
    personLink = found;
  } else if (input.folkPersonId) {
    const trimmedFolkId = input.folkPersonId.trim();
    const [foundByFolkId] = await db
      .select()
      .from(schema.folkPeopleLink)
      .where(eq(schema.folkPeopleLink.folkPersonId, trimmedFolkId))
      .limit(1);

    if (foundByFolkId) {
      personLink = foundByFolkId;
    } else if (input.folkClient) {
      const livePerson = await input.folkClient.getPerson(trimmedFolkId);
      const fullName =
        livePerson.fullName?.trim() ||
        [livePerson.firstName, livePerson.lastName]
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .join(" ")
          .trim() ||
        livePerson.emails?.[0] ||
        "Unknown";
      const email = livePerson.emails?.[0]?.trim() || null;
      const jobTitle = livePerson.jobTitle?.trim() || null;
      const linkedinUrl =
        livePerson.urls?.find((u) => u.toLowerCase().includes("linkedin.com")) ??
        null;

      const [upserted] = await db
        .insert(schema.folkPeopleLink)
        .values({
          folkPersonId: livePerson.id,
          folkCompanyLinkId: account.folkCompanyLinkId,
          fullName,
          email,
          jobTitle,
          linkedinUrl,
          lastSyncedAt: new Date(),
          syncStatus: "linked",
        })
        .onConflictDoUpdate({
          target: schema.folkPeopleLink.folkPersonId,
          set: {
            fullName,
            email,
            jobTitle,
            linkedinUrl,
            lastSyncedAt: new Date(),
            updatedAt: new Date(),
          },
        })
        .returning();
      personLink = upserted;
    } else {
      throw new GoldListMutationError(
        `No Folk contact link found for folkPersonId '${trimmedFolkId}'.`,
        404,
      );
    }
  }

  if (!personLink) {
    throw new GoldListMutationError("Linked Folk contact not found", 404);
  }

  const [existingContact] = await db
    .select()
    .from(schema.goldAccountContacts)
    .where(
      and(
        eq(schema.goldAccountContacts.goldAccountId, input.goldAccountId),
        eq(schema.goldAccountContacts.folkPersonLinkId, personLink.id),
      ),
    )
    .limit(1);

  if (existingContact && existingContact.coverageStatus === "mapped") {
    return {
      contact: existingContact,
      person: {
        id: personLink.id,
        folkPersonId: personLink.folkPersonId,
        fullName: personLink.fullName,
        email: personLink.email,
        jobTitle: personLink.jobTitle,
      },
      alreadyMapped: true,
    };
  }

  const trimmedNotes =
    input.notes === undefined
      ? undefined
      : input.notes === null
        ? null
        : input.notes.trim() || null;
  const sourceNote = input.sourceNote?.trim() || null;

  const [savedContact] = existingContact
    ? await db
        .update(schema.goldAccountContacts)
        .set({
          coverageStatus: "mapped",
          roleCategory: input.roleCategory,
          isPrimaryDecisionMaker: input.isPrimaryDecisionMaker ?? false,
          ...(trimmedNotes !== undefined ? { notes: trimmedNotes } : {}),
          lastVerifiedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(schema.goldAccountContacts.id, existingContact.id))
        .returning()
    : await db
        .insert(schema.goldAccountContacts)
        .values({
          goldAccountId: input.goldAccountId,
          folkPersonLinkId: personLink.id,
          roleCategory: input.roleCategory,
          isPrimaryDecisionMaker: Boolean(input.isPrimaryDecisionMaker),
          coverageStatus: "mapped",
          notes: trimmedNotes ?? null,
          lastVerifiedAt: new Date(),
        })
        .returning();

  await touchGoldAccountVerified(db, input.goldAccountId);

  await recordAuditEvent({
    actorType: input.actorType,
    actorUserId: input.actorUserId ?? null,
    actorAgentId: input.actorAgentId ?? null,
    action: "gold_contact_mapped",
    entityType: "gold_account_contact",
    entityId: savedContact.id,
    newValue: {
      goldAccountId: input.goldAccountId,
      folkPersonLinkId: personLink.id,
      folkPersonId: personLink.folkPersonId,
      fullName: personLink.fullName,
      roleCategory: savedContact.roleCategory,
      isPrimaryDecisionMaker: savedContact.isPrimaryDecisionMaker,
      coverageStatus: savedContact.coverageStatus,
    },
    metadata: {
      goldAccountId: input.goldAccountId,
      sourceNote,
    },
    outcome: "succeeded",
  });

  return {
    contact: savedContact,
    person: {
      id: personLink.id,
      folkPersonId: personLink.folkPersonId,
      fullName: personLink.fullName,
      email: personLink.email,
      jobTitle: personLink.jobTitle,
    },
    alreadyMapped: false,
  };
}

export async function supersedeGoldAccountSignal(
  db: AppDatabase,
  input: {
    goldAccountId: string;
    signalId: string;
    reason: string;
    replacementSignalId?: string | null;
    replacementSignal?: {
      signalType: GoldSignalType;
      title: string;
      details?: string | null;
      factType?: GoldFactType;
      signalDate?: string | null;
      sourceUrl?: string | null;
      sourceNote?: string | null;
    } | null;
    actorType: "human" | "agent";
    actorUserId?: string | null;
    actorAgentId?: string | null;
    actorLabel?: string | null;
  },
) {
  await assertGoldAccountExists(db, input.goldAccountId);

  const [existing] = await db
    .select()
    .from(schema.buyingSignals)
    .where(
      and(
        eq(schema.buyingSignals.id, input.signalId),
        eq(schema.buyingSignals.goldAccountId, input.goldAccountId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new GoldListMutationError("Buying signal not found", 404);
  }

  if (existing.supersededAt) {
    return {
      signal: existing,
      replacementSignal: null,
      alreadySuperseded: true,
    };
  }

  const reason = input.reason.trim();
  if (!reason) {
    throw new GoldListMutationError(
      "A non-empty reason is required to supersede a buying signal.",
      400,
    );
  }

  let createdReplacement: typeof schema.buyingSignals.$inferSelect | null = null;
  if (input.replacementSignal) {
    const res = await recordGoldAccountSignal(db, {
      goldAccountId: input.goldAccountId,
      ...input.replacementSignal,
      actorType: input.actorType,
      actorUserId: input.actorUserId,
      actorAgentId: input.actorAgentId,
      actorLabel: input.actorLabel,
    });
    createdReplacement = res.signal;
  }

  const supersededBySignalId =
    createdReplacement?.id ?? input.replacementSignalId ?? null;

  const [updated] = await db
    .update(schema.buyingSignals)
    .set({
      supersededAt: new Date(),
      supersededReason: reason,
      supersededBySignalId,
    })
    .where(
      and(
        eq(schema.buyingSignals.id, existing.id),
        eq(schema.buyingSignals.goldAccountId, input.goldAccountId),
      ),
    )
    .returning();

  await touchGoldAccountVerified(db, input.goldAccountId);

  await recordAuditEvent({
    actorType: input.actorType,
    actorUserId: input.actorUserId ?? null,
    actorAgentId: input.actorAgentId ?? null,
    action: "gold_buying_signal_superseded",
    entityType: "buying_signal",
    entityId: updated.id,
    previousValue: {
      signalType: existing.signalType,
      title: existing.title,
    },
    newValue: {
      supersededAt: updated.supersededAt?.toISOString() ?? null,
      supersededReason: updated.supersededReason,
      supersededBySignalId: updated.supersededBySignalId,
    },
    metadata: {
      goldAccountId: input.goldAccountId,
    },
    outcome: "succeeded",
  });

  return {
    signal: updated,
    replacementSignal: createdReplacement,
    alreadySuperseded: false,
  };
}

export async function setGoldAccountHold(
  db: AppDatabase,
  input: {
    goldAccountId: string;
    holdUntil: string | null;
    holdReason?: string | null;
    sourceNote?: string | null;
    actorType: "human" | "agent";
    actorUserId?: string | null;
    actorAgentId?: string | null;
  },
) {
  const existing = await assertGoldAccountExists(db, input.goldAccountId);

  const parsedHoldUntil = input.holdUntil
    ? parseOptionalTimestamp("holdUntil", input.holdUntil)
    : null;
  const nextHoldReason =
    parsedHoldUntil === null ? null : input.holdReason?.trim() || null;

  const [updated] = await db
    .update(schema.goldAccounts)
    .set({
      holdUntil: parsedHoldUntil,
      holdReason: nextHoldReason,
      lastVerifiedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(schema.goldAccounts.id, input.goldAccountId))
    .returning();

  await recordAuditEvent({
    actorType: input.actorType,
    actorUserId: input.actorUserId ?? null,
    actorAgentId: input.actorAgentId ?? null,
    action: "gold_account_hold_updated",
    entityType: "gold_account",
    entityId: input.goldAccountId,
    previousValue: {
      holdUntil: existing.holdUntil?.toISOString() ?? null,
      holdReason: existing.holdReason ?? null,
    },
    newValue: {
      holdUntil: updated.holdUntil?.toISOString() ?? null,
      holdReason: updated.holdReason ?? null,
    },
    metadata: {
      sourceNote: input.sourceNote?.trim() || null,
    },
    outcome: "succeeded",
  });

  return { account: updated };
}
