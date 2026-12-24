import { withReplyTransaction } from "@/lib/breakfasts/reply-transaction";
import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { applyBreakfastInvitationUpdate } from "@/lib/breakfasts/mutations";
import {
  BreakfastRuleError,
  formatLocaleLabel,
  type ResponseStatus,
} from "@/lib/breakfasts/rules";
import { recordAuditEvent } from "@/lib/governance/audit";
import {
  ProposalConflictError,
  stripInternalProposalKeys,
  UnsupportedTrackerProposalError,
  type ChangeProposalRecord,
} from "@/lib/governance/proposals";
import { extractPrimaryDomain } from "@/lib/folk/reconcile";
import type { FolkClientInterface } from "@/lib/folk/types";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const ALLOWED_TRACKER_BREAKFAST_EVENT_FIELDS = [
  "title",
  "locale",
  "eventDate",
  "totalCapacity",
  "status",
  "venueName",
  "venueAddress",
  "bookingStatus",
  "bookingReference",
  "venueContact",
  "bookingDocsUrl",
  "depositAmountPence",
  "depositDueDate",
  "depositInvoiceRef",
  "depositPaid",
  "balanceAmountPence",
  "balanceDueDate",
  "balanceInvoiceRef",
  "balancePaid",
  "logisticsOwnerUserId",
  "prereadUrl",
  "prereadNotes",
] as const;

export const ALLOWED_TRACKER_GOLD_ACCOUNT_FIELDS = [
  "status",
  "marketingTeamSize",
  "fitNotes",
  "legacySetupNotes",
  "folkCompanyLinkId",
] as const;

export const ALLOWED_TRACKER_PERSON_LINK_FIELDS = [
  "fullName",
  "email",
  "jobTitle",
  "linkedinUrl",
] as const;

export const ALLOWED_TRACKER_COMPANY_LINK_FIELDS = [
  "name",
  "domain",
] as const;

const VALID_BREAKFAST_STATUSES = new Set([
  "planning",
  "inviting",
  "confirmed",
  "completed",
  "cancelled",
]);

function assertAllowedKeys(
  changes: Record<string, unknown>,
  allowlist: readonly string[],
  entityLabel: string,
): Record<string, unknown> {
  const publicChanges = stripInternalProposalKeys(changes);
  const keys = Object.keys(publicChanges);
  if (keys.length === 0) {
    throw new UnsupportedTrackerProposalError(
      `Tracker ${entityLabel} proposal must include at least one allowed field (${allowlist.join(", ")}).`,
    );
  }
  const allowedSet = new Set(allowlist);
  const disallowed = keys.filter((k) => !allowedSet.has(k));
  if (disallowed.length > 0) {
    throw new UnsupportedTrackerProposalError(
      `Unsupported tracker ${entityLabel} field(s): ${disallowed.join(", ")}. Allowed fields: ${allowlist.join(", ")}.`,
    );
  }
  return publicChanges;
}

function parseOptionalStringOrNull(
  key: string,
  val: unknown,
  maxLength: number,
): string | null {
  if (val === null) return null;
  if (typeof val !== "string") {
    throw new UnsupportedTrackerProposalError(
      `Field '${key}' must be a string or null.`,
    );
  }
  const trimmed = val.trim();
  if (trimmed.length > maxLength) {
    throw new UnsupportedTrackerProposalError(
      `Field '${key}' exceeds maximum length of ${maxLength}.`,
    );
  }
  return trimmed || null;
}

function parseOptionalDateOrNull(key: string, val: unknown): Date | null {
  if (val === null) return null;
  if (typeof val !== "string") {
    throw new UnsupportedTrackerProposalError(
      `Field '${key}' must be an ISO date string or null.`,
    );
  }
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) {
    throw new UnsupportedTrackerProposalError(
      `Field '${key}' is not a valid date string.`,
    );
  }
  return d;
}

function parseOptionalNonNegIntOrNull(
  key: string,
  val: unknown,
): number | null {
  if (val === null) return null;
  if (typeof val !== "number" || !Number.isInteger(val) || val < 0) {
    throw new UnsupportedTrackerProposalError(
      `Field '${key}' must be a non-negative integer or null.`,
    );
  }
  return val;
}

export async function applyTrackerProposalMutation(
  db: AppDatabase,
  params: {
    proposal: ChangeProposalRecord;
    founderUserId: string;
    skipStaleCheck?: boolean;
    folkClient?: FolkClientInterface | null;
  },
) {
  if (params.proposal.targetSystem !== "tracker") {
    throw new UnsupportedTrackerProposalError(
      `Expected targetSystem 'tracker' (got '${params.proposal.targetSystem}').`,
    );
  }

  const changes = params.proposal.proposedChangesJson;
  const op =
    typeof changes._operation === "string" ? changes._operation : undefined;

  if (params.proposal.entityType === "breakfast_event") {
    if (op === "update_breakfast_invitation_status") {
      const eventId =
        typeof changes._eventId === "string" && UUID_REGEX.test(changes._eventId)
          ? changes._eventId
          : null;
      const invitationId =
        typeof changes._invitationId === "string" &&
        UUID_REGEX.test(changes._invitationId)
          ? changes._invitationId
          : UUID_REGEX.test(params.proposal.entityId)
            ? params.proposal.entityId
            : null;

      if (!eventId || !invitationId) {
        throw new BreakfastRuleError(
          "Breakfast status proposal is missing a valid eventId or invitationId",
          400,
        );
      }

      const responseStatus =
        typeof changes.responseStatus === "string"
          ? (changes.responseStatus as ResponseStatus)
          : undefined;
      const chaseStatus =
        typeof changes.chaseStatus === "string" ? changes.chaseStatus : undefined;
      const carryForwardReason =
        "carryForwardReason" in changes
          ? typeof changes.carryForwardReason === "string"
            ? changes.carryForwardReason
            : null
          : undefined;
      const carryForwardLocales =
        "carryForwardLocales" in changes
          ? Array.isArray(changes.carryForwardLocales)
            ? changes.carryForwardLocales.filter(
                (v): v is string => typeof v === "string",
              )
            : null
          : undefined;

      if (!params.skipStaleCheck) {
        const [currentInv] = await db
          .select({
            id: schema.breakfastInvitations.id,
            responseStatus: schema.breakfastInvitations.responseStatus,
            chaseStatus: schema.breakfastInvitations.chaseStatus,
          })
          .from(schema.breakfastInvitations)
          .where(
            and(
              eq(schema.breakfastInvitations.id, invitationId),
              eq(schema.breakfastInvitations.eventId, eventId),
            ),
          )
          .limit(1);

        if (!currentInv) {
          throw new BreakfastRuleError("Invitation not found for this event", 404);
        }

        const expectedStatus =
          typeof params.proposal.baseSnapshotJson?.responseStatus === "string"
            ? params.proposal.baseSnapshotJson.responseStatus
            : null;

        if (expectedStatus && currentInv.responseStatus !== expectedStatus) {
          throw new ProposalConflictError(
            `Invitee changed since proposed (was ${expectedStatus}, now ${currentInv.responseStatus})`,
            [
              {
                field: "responseStatus",
                baseValue: expectedStatus,
                liveFolkValue: currentInv.responseStatus,
                proposedValue: responseStatus ?? null,
              },
            ],
          );
        }

        const expectedChase =
          typeof params.proposal.baseSnapshotJson?.chaseStatus === "string"
            ? params.proposal.baseSnapshotJson.chaseStatus
            : null;

        if (
          chaseStatus !== undefined &&
          expectedChase &&
          currentInv.chaseStatus !== expectedChase
        ) {
          throw new ProposalConflictError(
            `Invitee chase status changed since proposed (was ${expectedChase}, now ${currentInv.chaseStatus})`,
            [
              {
                field: "chaseStatus",
                baseValue: expectedChase,
                liveFolkValue: currentInv.chaseStatus,
                proposedValue: chaseStatus,
              },
            ],
          );
        }
      }

      const apply = (tx: AppDatabase) => applyBreakfastInvitationUpdate(tx, {
        eventId,
        invitationId,
        actorUserId: params.founderUserId,
        actorType: "human",
        responseStatus,
        chaseStatus,
        carryForwardReason,
        carryForwardLocales,
        proposalReview: {
          id: params.proposal.id,
          version: typeof changes._replyVersion === "string" ? changes._replyVersion : null,
        },
        note: "Applied from approved Review Queue proposal",
      });
      return changes._replyVersion ? withReplyTransaction(db, eventId, apply) : apply(db);
    }

    if (op !== undefined && op !== "update_breakfast_event") {
      throw new UnsupportedTrackerProposalError(
        `Unsupported breakfast_event operation '${op}'.`,
      );
    }

    const eventId =
      typeof changes._eventId === "string" && UUID_REGEX.test(changes._eventId)
        ? changes._eventId
        : UUID_REGEX.test(params.proposal.entityId)
          ? params.proposal.entityId
          : null;

    if (!eventId) {
      throw new UnsupportedTrackerProposalError(
        "Breakfast event proposal is missing a valid UUID eventId.",
      );
    }

    const publicChanges = assertAllowedKeys(
      changes,
      ALLOWED_TRACKER_BREAKFAST_EVENT_FIELDS,
      "breakfast_event",
    );

    const patch: Partial<typeof schema.breakfastEvents.$inferInsert> = {
      updatedAt: new Date(),
    };
    const updatedFields: string[] = [];

    if ("title" in publicChanges) {
      if (
        typeof publicChanges.title !== "string" ||
        publicChanges.title.trim().length === 0 ||
        publicChanges.title.trim().length > 160
      ) {
        throw new UnsupportedTrackerProposalError(
          "Field 'title' must be a non-empty string up to 160 characters.",
        );
      }
      patch.title = publicChanges.title.trim();
      updatedFields.push("title");
    }
    if ("locale" in publicChanges) {
      if (
        typeof publicChanges.locale !== "string" ||
        publicChanges.locale.trim().length === 0 ||
        publicChanges.locale.trim().length > 80
      ) {
        throw new UnsupportedTrackerProposalError(
          "Field 'locale' must be a non-empty string up to 80 characters.",
        );
      }
      patch.locale = formatLocaleLabel(publicChanges.locale);
      updatedFields.push("locale");
    }
    if ("eventDate" in publicChanges) {
      const parsed = parseOptionalDateOrNull("eventDate", publicChanges.eventDate);
      if (!parsed) {
        throw new UnsupportedTrackerProposalError(
          "Field 'eventDate' cannot be null.",
        );
      }
      patch.eventDate = parsed;
      updatedFields.push("eventDate");
    }
    if ("totalCapacity" in publicChanges) {
      const cap = publicChanges.totalCapacity;
      if (typeof cap !== "number" || !Number.isInteger(cap) || cap < 2 || cap > 100) {
        throw new UnsupportedTrackerProposalError(
          "Field 'totalCapacity' must be an integer between 2 and 100.",
        );
      }
      patch.totalCapacity = cap;
      updatedFields.push("totalCapacity");
    }
    if ("status" in publicChanges) {
      if (
        typeof publicChanges.status !== "string" ||
        !VALID_BREAKFAST_STATUSES.has(publicChanges.status)
      ) {
        throw new UnsupportedTrackerProposalError(
          "Field 'status' must be one of planning, inviting, confirmed, completed, cancelled.",
        );
      }
      patch.status = publicChanges.status as typeof schema.breakfastEvents.$inferInsert.status;
      updatedFields.push("status");
    }
    if ("venueName" in publicChanges) {
      patch.venueName = parseOptionalStringOrNull("venueName", publicChanges.venueName, 160);
      updatedFields.push("venueName");
    }
    if ("venueAddress" in publicChanges) {
      patch.venueAddress = parseOptionalStringOrNull("venueAddress", publicChanges.venueAddress, 300);
      updatedFields.push("venueAddress");
    }
    if ("bookingStatus" in publicChanges) {
      if (
        publicChanges.bookingStatus !== null &&
        (typeof publicChanges.bookingStatus !== "string" ||
          publicChanges.bookingStatus.length > 80)
      ) {
        throw new UnsupportedTrackerProposalError(
          "Field 'bookingStatus' must be a string up to 80 characters or null.",
        );
      }
      patch.bookingStatus = publicChanges.bookingStatus;
      updatedFields.push("bookingStatus");
    }
    if ("bookingReference" in publicChanges) {
      patch.bookingReference = parseOptionalStringOrNull("bookingReference", publicChanges.bookingReference, 160);
      updatedFields.push("bookingReference");
    }
    if ("venueContact" in publicChanges) {
      patch.venueContact = parseOptionalStringOrNull("venueContact", publicChanges.venueContact, 200);
      updatedFields.push("venueContact");
    }
    if ("bookingDocsUrl" in publicChanges) {
      patch.bookingDocsUrl = parseOptionalStringOrNull("bookingDocsUrl", publicChanges.bookingDocsUrl, 500);
      updatedFields.push("bookingDocsUrl");
    }
    if ("depositAmountPence" in publicChanges) {
      patch.depositAmountPence = parseOptionalNonNegIntOrNull("depositAmountPence", publicChanges.depositAmountPence);
      updatedFields.push("depositAmountPence");
    }
    if ("depositDueDate" in publicChanges) {
      patch.depositDueDate = parseOptionalDateOrNull("depositDueDate", publicChanges.depositDueDate);
      updatedFields.push("depositDueDate");
    }
    if ("depositInvoiceRef" in publicChanges) {
      patch.depositInvoiceRef = parseOptionalStringOrNull("depositInvoiceRef", publicChanges.depositInvoiceRef, 160);
      updatedFields.push("depositInvoiceRef");
    }
    if ("depositPaid" in publicChanges) {
      if (typeof publicChanges.depositPaid !== "boolean") {
        throw new UnsupportedTrackerProposalError(
          "Field 'depositPaid' must be a boolean.",
        );
      }
      patch.depositPaid = publicChanges.depositPaid;
      updatedFields.push("depositPaid");
    }
    if ("balanceAmountPence" in publicChanges) {
      patch.balanceAmountPence = parseOptionalNonNegIntOrNull("balanceAmountPence", publicChanges.balanceAmountPence);
      updatedFields.push("balanceAmountPence");
    }
    if ("balanceDueDate" in publicChanges) {
      patch.balanceDueDate = parseOptionalDateOrNull("balanceDueDate", publicChanges.balanceDueDate);
      updatedFields.push("balanceDueDate");
    }
    if ("balanceInvoiceRef" in publicChanges) {
      patch.balanceInvoiceRef = parseOptionalStringOrNull("balanceInvoiceRef", publicChanges.balanceInvoiceRef, 160);
      updatedFields.push("balanceInvoiceRef");
    }
    if ("balancePaid" in publicChanges) {
      if (typeof publicChanges.balancePaid !== "boolean") {
        throw new UnsupportedTrackerProposalError(
          "Field 'balancePaid' must be a boolean.",
        );
      }
      patch.balancePaid = publicChanges.balancePaid;
      updatedFields.push("balancePaid");
    }
    if ("logisticsOwnerUserId" in publicChanges) {
      if (
        publicChanges.logisticsOwnerUserId !== null &&
        (typeof publicChanges.logisticsOwnerUserId !== "string" ||
          !UUID_REGEX.test(publicChanges.logisticsOwnerUserId))
      ) {
        throw new UnsupportedTrackerProposalError(
          "Field 'logisticsOwnerUserId' must be a valid UUID or null.",
        );
      }
      patch.logisticsOwnerUserId = publicChanges.logisticsOwnerUserId;
      updatedFields.push("logisticsOwnerUserId");
    }
    if ("prereadUrl" in publicChanges) {
      patch.prereadUrl = parseOptionalStringOrNull("prereadUrl", publicChanges.prereadUrl, 500);
      updatedFields.push("prereadUrl");
    }
    if ("prereadNotes" in publicChanges) {
      patch.prereadNotes = parseOptionalStringOrNull("prereadNotes", publicChanges.prereadNotes, 4000);
      updatedFields.push("prereadNotes");
    }

    const [existingEvent] = await db
      .select({ id: schema.breakfastEvents.id })
      .from(schema.breakfastEvents)
      .where(eq(schema.breakfastEvents.id, eventId))
      .limit(1);

    if (!existingEvent) {
      throw new BreakfastRuleError("Breakfast event not found", 404);
    }

    await db
      .update(schema.breakfastEvents)
      .set(patch)
      .where(eq(schema.breakfastEvents.id, eventId));

    await recordAuditEvent({
      actorType: "human",
      actorUserId: params.founderUserId,
      action: "breakfast_event_updated",
      entityType: "breakfast_event",
      entityId: eventId,
      newValue: publicChanges,
      outcome: "succeeded",
      metadata: { proposalId: params.proposal.id },
    });

    return {
      entityType: "breakfast_event",
      eventId,
      updatedFields,
    };
  }

  if (params.proposal.entityType === "gold_account") {
    const goldAccountId = UUID_REGEX.test(params.proposal.entityId)
      ? params.proposal.entityId
      : null;
    if (!goldAccountId) {
      throw new UnsupportedTrackerProposalError(
        "Gold account proposal is missing a valid UUID entityId.",
      );
    }

    const publicChanges = assertAllowedKeys(
      changes,
      ALLOWED_TRACKER_GOLD_ACCOUNT_FIELDS,
      "gold_account",
    );

    const patch: Partial<typeof schema.goldAccounts.$inferInsert> = {
      updatedAt: new Date(),
    };
    const updatedFields: string[] = [];

    if ("status" in publicChanges) {
      if (
        publicChanges.status !== "active" &&
        publicChanges.status !== "archived"
      ) {
        throw new UnsupportedTrackerProposalError(
          "Field 'status' must be 'active' or 'archived'.",
        );
      }
      patch.status = publicChanges.status;
      updatedFields.push("status");
    }
    if ("marketingTeamSize" in publicChanges) {
      patch.marketingTeamSize = parseOptionalNonNegIntOrNull(
        "marketingTeamSize",
        publicChanges.marketingTeamSize,
      );
      updatedFields.push("marketingTeamSize");
    }
    if ("fitNotes" in publicChanges) {
      patch.fitNotes = parseOptionalStringOrNull("fitNotes", publicChanges.fitNotes, 4000);
      updatedFields.push("fitNotes");
    }
    if ("legacySetupNotes" in publicChanges) {
      patch.legacySetupNotes = parseOptionalStringOrNull(
        "legacySetupNotes",
        publicChanges.legacySetupNotes,
        4000,
      );
      updatedFields.push("legacySetupNotes");
    }

    const [existingAccount] = await db
      .select({
        id: schema.goldAccounts.id,
        folkCompanyLinkId: schema.goldAccounts.folkCompanyLinkId,
      })
      .from(schema.goldAccounts)
      .where(eq(schema.goldAccounts.id, goldAccountId))
      .limit(1);

    if (!existingAccount) {
      throw new BreakfastRuleError("Gold account not found", 404);
    }

    let resolvedTargetCompany: {
      id: string;
      name: string;
      folkCompanyId: string;
    } | null = null;

    if ("folkCompanyLinkId" in publicChanges) {
      if (
        typeof publicChanges.folkCompanyLinkId !== "string" ||
        publicChanges.folkCompanyLinkId.trim().length === 0
      ) {
        throw new UnsupportedTrackerProposalError(
          "Field 'folkCompanyLinkId' must be a non-empty UUID or Folk company ID.",
        );
      }

      const rawCompanyId = publicChanges.folkCompanyLinkId.trim();
      const isLocalUuid = UUID_REGEX.test(rawCompanyId);

      const [existingCompany] = await db
        .select({
          id: schema.folkCompaniesLink.id,
          name: schema.folkCompaniesLink.name,
          folkCompanyId: schema.folkCompaniesLink.folkCompanyId,
        })
        .from(schema.folkCompaniesLink)
        .where(
          isLocalUuid
            ? eq(schema.folkCompaniesLink.id, rawCompanyId)
            : eq(schema.folkCompaniesLink.folkCompanyId, rawCompanyId),
        )
        .limit(1);

      let targetCompany = existingCompany ?? null;

      if (!targetCompany && !isLocalUuid && params.folkClient) {
        let live;
        try {
          live = await params.folkClient.getCompany(rawCompanyId);
        } catch (err) {
          throw new UnsupportedTrackerProposalError(
            `Target Folk company '${rawCompanyId}' could not be fetched from Folk: ${
              err instanceof Error ? err.message : "Unknown error"
            }`,
          );
        }
        const now = new Date();
        const domain = extractPrimaryDomain(live.urls ?? []);
        const [upserted] = await db
          .insert(schema.folkCompaniesLink)
          .values({
            folkCompanyId: live.id,
            name: live.name,
            domain,
            lastSyncedAt: now,
            syncStatus: "linked",
            syncError: null,
          })
          .onConflictDoUpdate({
            target: schema.folkCompaniesLink.folkCompanyId,
            set: {
              name: live.name,
              domain,
              lastSyncedAt: now,
              syncStatus: "linked",
              syncError: null,
              updatedAt: now,
            },
          })
          .returning({
            id: schema.folkCompaniesLink.id,
            name: schema.folkCompaniesLink.name,
            folkCompanyId: schema.folkCompaniesLink.folkCompanyId,
          });
        targetCompany = upserted ?? null;
      }

      if (!targetCompany) {
        throw new UnsupportedTrackerProposalError(
          `Target Folk company link '${rawCompanyId}' was not found in the tracker.`,
        );
      }

      const [conflictingAccount] = await db
        .select({ id: schema.goldAccounts.id })
        .from(schema.goldAccounts)
        .where(eq(schema.goldAccounts.folkCompanyLinkId, targetCompany.id))
        .limit(1);

      if (conflictingAccount && conflictingAccount.id !== goldAccountId) {
        throw new ProposalConflictError(
          `Cannot switch company record to '${targetCompany.name}': another Gold List account is already linked to that company.`,
          [
            {
              field: "folkCompanyLinkId",
              baseValue: existingAccount.folkCompanyLinkId,
              liveFolkValue: conflictingAccount.id,
              proposedValue: targetCompany.id,
            },
          ],
        );
      }

      resolvedTargetCompany = targetCompany;
      patch.folkCompanyLinkId = targetCompany.id;
      updatedFields.push("folkCompanyLinkId");
    }

    await db
      .update(schema.goldAccounts)
      .set(patch)
      .where(eq(schema.goldAccounts.id, goldAccountId));

    await recordAuditEvent({
      actorType: "human",
      actorUserId: params.founderUserId,
      action: "gold_account_updated",
      entityType: "gold_account",
      entityId: goldAccountId,
      previousValue: resolvedTargetCompany
        ? { folkCompanyLinkId: existingAccount.folkCompanyLinkId }
        : undefined,
      newValue: resolvedTargetCompany
        ? {
            ...publicChanges,
            folkCompanyLinkId: resolvedTargetCompany.id,
            companyName: resolvedTargetCompany.name,
          }
        : publicChanges,
      outcome: "succeeded",
      metadata: { proposalId: params.proposal.id },
    });

    return {
      entityType: "gold_account",
      goldAccountId,
      updatedFields,
    };
  }

  if (params.proposal.entityType === "person") {
    const publicChanges = assertAllowedKeys(
      changes,
      ALLOWED_TRACKER_PERSON_LINK_FIELDS,
      "person",
    );
    const patch: Partial<typeof schema.folkPeopleLink.$inferInsert> = {
      updatedAt: new Date(),
    };
    const updatedFields: string[] = [];

    if ("fullName" in publicChanges) {
      if (
        typeof publicChanges.fullName !== "string" ||
        publicChanges.fullName.trim().length === 0
      ) {
        throw new UnsupportedTrackerProposalError(
          "Field 'fullName' must be a non-empty string.",
        );
      }
      patch.fullName = publicChanges.fullName.trim();
      updatedFields.push("fullName");
    }
    if ("email" in publicChanges) {
      patch.email = parseOptionalStringOrNull("email", publicChanges.email, 320);
      updatedFields.push("email");
    }
    if ("jobTitle" in publicChanges) {
      patch.jobTitle = parseOptionalStringOrNull("jobTitle", publicChanges.jobTitle, 300);
      updatedFields.push("jobTitle");
    }
    if ("linkedinUrl" in publicChanges) {
      patch.linkedinUrl = parseOptionalStringOrNull(
        "linkedinUrl",
        publicChanges.linkedinUrl,
        500,
      );
      updatedFields.push("linkedinUrl");
    }

    const whereClause = UUID_REGEX.test(params.proposal.entityId)
      ? eq(schema.folkPeopleLink.id, params.proposal.entityId)
      : eq(
          schema.folkPeopleLink.folkPersonId,
          params.proposal.folkRecordId ?? params.proposal.entityId,
        );

    const [existingPerson] = await db
      .select({ id: schema.folkPeopleLink.id })
      .from(schema.folkPeopleLink)
      .where(whereClause)
      .limit(1);

    if (!existingPerson) {
      throw new BreakfastRuleError("Linked person not found in tracker", 404);
    }

    await db
      .update(schema.folkPeopleLink)
      .set(patch)
      .where(eq(schema.folkPeopleLink.id, existingPerson.id));

    await recordAuditEvent({
      actorType: "human",
      actorUserId: params.founderUserId,
      action: "tracker_link_updated_from_proposal",
      entityType: "folk_person_link",
      entityId: existingPerson.id,
      newValue: publicChanges,
      outcome: "succeeded",
      metadata: { proposalId: params.proposal.id },
    });

    return {
      entityType: "person",
      personLinkId: existingPerson.id,
      updatedFields,
    };
  }

  if (params.proposal.entityType === "company") {
    const publicChanges = assertAllowedKeys(
      changes,
      ALLOWED_TRACKER_COMPANY_LINK_FIELDS,
      "company",
    );
    const patch: Partial<typeof schema.folkCompaniesLink.$inferInsert> = {
      updatedAt: new Date(),
    };
    const updatedFields: string[] = [];

    if ("name" in publicChanges) {
      if (
        typeof publicChanges.name !== "string" ||
        publicChanges.name.trim().length === 0
      ) {
        throw new UnsupportedTrackerProposalError(
          "Field 'name' must be a non-empty string.",
        );
      }
      patch.name = publicChanges.name.trim();
      updatedFields.push("name");
    }
    if ("domain" in publicChanges) {
      patch.domain = parseOptionalStringOrNull("domain", publicChanges.domain, 255);
      updatedFields.push("domain");
    }

    const whereClause = UUID_REGEX.test(params.proposal.entityId)
      ? eq(schema.folkCompaniesLink.id, params.proposal.entityId)
      : eq(
          schema.folkCompaniesLink.folkCompanyId,
          params.proposal.folkRecordId ?? params.proposal.entityId,
        );

    const [existingCompany] = await db
      .select({ id: schema.folkCompaniesLink.id })
      .from(schema.folkCompaniesLink)
      .where(whereClause)
      .limit(1);

    if (!existingCompany) {
      throw new BreakfastRuleError("Linked company not found in tracker", 404);
    }

    await db
      .update(schema.folkCompaniesLink)
      .set(patch)
      .where(eq(schema.folkCompaniesLink.id, existingCompany.id));

    await recordAuditEvent({
      actorType: "human",
      actorUserId: params.founderUserId,
      action: "tracker_link_updated_from_proposal",
      entityType: "folk_company_link",
      entityId: existingCompany.id,
      newValue: publicChanges,
      outcome: "succeeded",
      metadata: { proposalId: params.proposal.id },
    });

    return {
      entityType: "company",
      companyLinkId: existingCompany.id,
      updatedFields,
    };
  }

  throw new UnsupportedTrackerProposalError(
    `Unsupported tracker proposal entityType '${params.proposal.entityType}'.`,
  );
}
