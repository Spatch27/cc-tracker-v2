import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import {
  applyBreakfastInvitationUpdate,
  syncCarryForwardForInvitation,
} from "@/lib/breakfasts/mutations";
import { loadBreakfastCapacityForEvent } from "@/lib/breakfasts/queries";
import {
  BreakfastRuleError,
  evaluateInvitationAcceptance,
  normalizeCarryForwardLocales,
  type ResponseStatus,
} from "@/lib/breakfasts/rules";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import {
  extractPrimaryDomain,
  inferMarketingRoleCategory,
} from "@/lib/folk/reconcile";
import { recordAuditEvent } from "@/lib/governance/audit";
import {
  ApprovalRequiredError,
  ApprovalStaleError,
  buildFolkUpdateCompanyInput,
  buildFolkUpdatePersonInput,
  createDrizzleProposalStore,
  DisallowedFolkFieldError,
  ForbiddenGovernanceActionError,
  ProposalGovernanceService,
  UnsupportedTrackerProposalError,
  validateFolkProposalChanges,
  type ApplyProposalResult,
  type ChangeProposalRecord,
} from "@/lib/governance/proposals";
import { applyTrackerProposalMutation } from "@/lib/governance/tracker-apply";
import { isLikelySameBrandCompanyMove } from "@/lib/governance/review-diff";

export const dynamic = "force-dynamic";

const reviewSchema = z.object({
  decision: z.enum([
    "approve",
    "reject",
    "approve_and_apply",
    "apply",
    "resolve_conflict_apply",
    "accept_live_folk_to_tracker",
    "link_existing_folk_person",
    "fix_in_folk",
    "mark_resolved",
    "relink_broken_folk_link",
    "unlink_broken_folk_link",
    "apply_company_move",
    "add_gold_list_contact",
  ]),
  expectedPayloadHash: z.string().optional(),
  reviewNote: z.string().nullable().optional(),
  idempotencyKey: z.string().optional(),
  resolvedChangesJson: z.record(z.unknown()).optional(),
  refreshedBaseSnapshotJson: z.record(z.unknown()).optional(),
  allowDuplicateCreate: z.boolean().optional(),
  folkPatch: z.record(z.unknown()).optional(),
  logBuyingSignal: z.boolean().optional(),
  roleCategory: z
    .enum(["cmo", "vp_marketing", "marketing_director", "marketing_ops", "other"])
    .optional(),
  isPrimaryDecisionMaker: z.boolean().optional(),
  existingFolkPerson: z
    .object({
      folkPersonId: z.string().min(1),
      fullName: z.string().min(1),
      email: z.string().nullable().optional(),
      jobTitle: z.string().nullable().optional(),
      folkCompanyId: z.string().nullable().optional(),
      companyName: z.string().nullable().optional(),
      linkedinUrl: z.string().nullable().optional(),
    })
    .optional(),
  existingFolkCompany: z
    .object({
      folkCompanyId: z.string().min(1),
      name: z.string().min(1),
      domain: z.string().nullable().optional(),
    })
    .optional(),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const VALID_PROPOSAL_RESPONSES = new Set<ResponseStatus>([
  "provisional",
  "no_response",
  "accepted",
  "maybe",
  "interested_next_time",
  "declined",
]);

async function upsertInvitationFromProposal(params: {
  targetEventId: string;
  personLinkId: string;
  proposedChangesJson: Record<string, unknown>;
  founderUserId: string;
  historyNote: string;
}) {
  const db = getDb();
  const changes = params.proposedChangesJson;
  const rawResp =
    typeof changes._initialResponseStatus === "string"
      ? (changes._initialResponseStatus as ResponseStatus)
      : "provisional";
  const initialResponse: ResponseStatus = VALID_PROPOSAL_RESPONSES.has(rawResp)
    ? rawResp
    : "provisional";
  const initialChase =
    typeof changes._initialChaseStatus === "string"
      ? changes._initialChaseStatus
      : initialResponse !== "provisional"
        ? "invited"
        : "none";
  const initialNotes =
    typeof changes._initialNotes === "string" && changes._initialNotes.trim()
      ? changes._initialNotes.trim()
      : null;

  const [existingInvite] = await db
    .select()
    .from(schema.breakfastInvitations)
    .where(
      and(
        eq(schema.breakfastInvitations.eventId, params.targetEventId),
        eq(schema.breakfastInvitations.folkPersonLinkId, params.personLinkId),
      ),
    )
    .limit(1);

  if (existingInvite) {
    const canBackfillStatus =
      existingInvite.responseStatus === "provisional" &&
      initialResponse !== "provisional";
    const canBackfillNote =
      Boolean(initialNotes) && !(existingInvite.specialRequests?.trim());
    if (canBackfillStatus || canBackfillNote) {
      await applyBreakfastInvitationUpdate(db, {
        eventId: params.targetEventId,
        invitationId: existingInvite.id,
        actorUserId: params.founderUserId,
        actorType: "human",
        ...(canBackfillStatus
          ? { responseStatus: initialResponse, chaseStatus: initialChase }
          : {}),
        ...(canBackfillNote ? { specialRequests: initialNotes } : {}),
        note: params.historyNote,
      });
    }
    return;
  }

  let responseToSave: ResponseStatus = initialResponse;
  let waitlistStatus: "none" | "waitlisted" = "none";
  const { event, capacity } = await loadBreakfastCapacityForEvent(
    db,
    params.targetEventId,
  );
  if (responseToSave === "accepted") {
    const evalRes = evaluateInvitationAcceptance(capacity, null);
    responseToSave = evalRes.responseStatus;
    waitlistStatus =
      evalRes.waitlistStatus === "waitlisted" ? "waitlisted" : "none";
  }

  const carryForwardLocales =
    responseToSave === "interested_next_time"
      ? normalizeCarryForwardLocales([event.locale], event.locale)
      : null;

  const [insertedInvite] = await db
    .insert(schema.breakfastInvitations)
    .values({
      eventId: params.targetEventId,
      folkPersonLinkId: params.personLinkId,
      responseStatus: responseToSave,
      attendanceOutcome: "pending",
      waitlistStatus,
      chaseStatus: initialChase,
      specialRequests: initialNotes,
      carryForwardReason:
        responseToSave === "interested_next_time" ? initialNotes : null,
      carryForwardLocales,
    })
    .onConflictDoNothing()
    .returning();

  if (insertedInvite) {
    await db.insert(schema.breakfastInvitationHistory).values({
      invitationId: insertedInvite.id,
      changedByUserId: params.founderUserId,
      previousResponseStatus: null,
      newResponseStatus: insertedInvite.responseStatus,
      previousAttendanceOutcome: null,
      newAttendanceOutcome: insertedInvite.attendanceOutcome,
      previousWaitlistStatus: null,
      newWaitlistStatus: insertedInvite.waitlistStatus,
      note: params.historyNote,
    });

    if (insertedInvite.responseStatus === "interested_next_time") {
      await syncCarryForwardForInvitation(db, {
        event,
        folkPersonLinkId: params.personLinkId,
        actorUserId: params.founderUserId,
        wasInterested: false,
        isNowInterested: true,
        previousLocales: null,
        nextLocales: carryForwardLocales,
        attendanceOutcome: insertedInvite.attendanceOutcome,
        contactSuppressed: false,
        carryForwardReason: initialNotes,
      });
    }
  }
}

async function syncCreatedFolkPersonToTracker(params: {
  proposal: ChangeProposalRecord;
  createdFolkId: string;
  founderUserId: string;
}) {
  const db = getDb();
  const changes = params.proposal.proposedChangesJson;
  const fullName =
    typeof changes.fullName === "string" && changes.fullName.trim()
      ? changes.fullName.trim()
      : [changes.firstName, changes.lastName]
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .join(" ")
          .trim() || "Unknown";

  const email =
    Array.isArray(changes.emails) && typeof changes.emails[0] === "string"
      ? changes.emails[0]
      : null;
  const jobTitle =
    typeof changes.jobTitle === "string" ? changes.jobTitle : null;
  const linkedinUrl = Array.isArray(changes.urls)
    ? changes.urls.find(
        (u): u is string =>
          typeof u === "string" && u.toLowerCase().includes("linkedin.com"),
      ) ?? null
    : null;

  const VALID_GOLD_ROLES = new Set([
    "cmo",
    "vp_marketing",
    "marketing_director",
    "marketing_ops",
    "other",
  ]);

  let targetGoldAccount:
    | { id: string; folkCompanyLinkId: string }
    | null = null;

  if (
    typeof changes._goldAccountId === "string" &&
    UUID_REGEX.test(changes._goldAccountId)
  ) {
    const [matchedAccount] = await db
      .select({
        id: schema.goldAccounts.id,
        folkCompanyLinkId: schema.goldAccounts.folkCompanyLinkId,
      })
      .from(schema.goldAccounts)
      .where(eq(schema.goldAccounts.id, changes._goldAccountId))
      .limit(1);
    if (matchedAccount) {
      targetGoldAccount = matchedAccount;
    }
  }

  let matchedCompanyLinkId: string | null =
    targetGoldAccount?.folkCompanyLinkId ?? null;

  if (!matchedCompanyLinkId && Array.isArray(changes.companies)) {
    for (const entry of changes.companies) {
      if (!entry || typeof entry !== "object") continue;
      const compObj = entry as Record<string, unknown>;
      if (typeof compObj.id === "string" && compObj.id.trim()) {
        const [byFolkId] = await db
          .select({ id: schema.folkCompaniesLink.id })
          .from(schema.folkCompaniesLink)
          .where(eq(schema.folkCompaniesLink.folkCompanyId, compObj.id.trim()))
          .limit(1);
        if (byFolkId) {
          matchedCompanyLinkId = byFolkId.id;
          break;
        }
      }
      if (typeof compObj.name === "string" && compObj.name.trim()) {
        const wanted = compObj.name.trim().toLowerCase();
        const allCompanies = await db
          .select({
            id: schema.folkCompaniesLink.id,
            name: schema.folkCompaniesLink.name,
          })
          .from(schema.folkCompaniesLink);
        const byName = allCompanies.find(
          (c) => c.name.trim().toLowerCase() === wanted,
        );
        if (byName) {
          matchedCompanyLinkId = byName.id;
          break;
        }
      }
    }
  }

  if (!targetGoldAccount && matchedCompanyLinkId) {
    const [byCompany] = await db
      .select({
        id: schema.goldAccounts.id,
        folkCompanyLinkId: schema.goldAccounts.folkCompanyLinkId,
      })
      .from(schema.goldAccounts)
      .where(eq(schema.goldAccounts.folkCompanyLinkId, matchedCompanyLinkId))
      .limit(1);
    if (byCompany) {
      targetGoldAccount = byCompany;
    }
  }

  const [personLink] = await db
    .insert(schema.folkPeopleLink)
    .values({
      folkPersonId: params.createdFolkId,
      folkCompanyLinkId: matchedCompanyLinkId,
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
        ...(matchedCompanyLinkId
          ? { folkCompanyLinkId: matchedCompanyLinkId }
          : {}),
        fullName,
        email,
        jobTitle,
        linkedinUrl,
        lastSyncedAt: new Date(),
        updatedAt: new Date(),
      },
    })
    .returning();

  if (targetGoldAccount && personLink) {
    const [existingGoldContact] = await db
      .select({ id: schema.goldAccountContacts.id })
      .from(schema.goldAccountContacts)
      .where(
        and(
          eq(schema.goldAccountContacts.goldAccountId, targetGoldAccount.id),
          eq(schema.goldAccountContacts.folkPersonLinkId, personLink.id),
        ),
      )
      .limit(1);

    if (!existingGoldContact) {
      const requestedRole =
        typeof changes._roleCategory === "string" &&
        VALID_GOLD_ROLES.has(changes._roleCategory)
          ? (changes._roleCategory as
              | "cmo"
              | "vp_marketing"
              | "marketing_director"
              | "marketing_ops"
              | "other")
          : typeof changes.roleCategory === "string" &&
              VALID_GOLD_ROLES.has(changes.roleCategory)
            ? (changes.roleCategory as
                | "cmo"
                | "vp_marketing"
                | "marketing_director"
                | "marketing_ops"
                | "other")
            : (inferMarketingRoleCategory(jobTitle) as
                | "cmo"
                | "vp_marketing"
                | "marketing_director"
                | "marketing_ops"
                | "other");

      const [mappedContact] = await db
        .insert(schema.goldAccountContacts)
        .values({
          goldAccountId: targetGoldAccount.id,
          folkPersonLinkId: personLink.id,
          roleCategory: requestedRole,
          isPrimaryDecisionMaker: false,
          coverageStatus: "mapped",
          notes: "Auto-mapped from approved Folk contact creation proposal",
        })
        .returning();

      if (mappedContact) {
        await recordAuditEvent({
          actorType: "human",
          actorUserId: params.founderUserId,
          action: "gold_contact_mapped",
          entityType: "gold_account_contact",
          entityId: mappedContact.id,
          newValue: {
            goldAccountId: targetGoldAccount.id,
            folkPersonLinkId: personLink.id,
            folkPersonId: params.createdFolkId,
            fullName,
            roleCategory: requestedRole,
          },
          outcome: "succeeded",
        });
      }
    }
  }

  const targetEventId =
    typeof changes._targetBreakfastEventId === "string" &&
    UUID_REGEX.test(changes._targetBreakfastEventId)
      ? changes._targetBreakfastEventId
      : null;

  if (targetEventId && personLink && !personLink.contactSuppressed) {
    await upsertInvitationFromProposal({
      targetEventId,
      personLinkId: personLink.id,
      proposedChangesJson: changes,
      founderUserId: params.founderUserId,
      historyNote: "Added from approved Folk contact creation proposal",
    });
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const founder = await requireFounderSession();
    if (!founder.userId || !isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id } = await context.params;
    const body = reviewSchema.parse(await request.json());
    const store = createDrizzleProposalStore();
    const service = new ProposalGovernanceService(store);

    if (body.decision === "reject") {
      const proposal = await service.rejectProposal({
        proposalId: id,
        reviewerUserId: founder.userId,
        actorType: "human",
        reviewNote: body.reviewNote ?? null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "proposal_rejected",
        entityType: "change_proposal",
        entityId: proposal.id,
        outcome: "succeeded",
      });

      return Response.json({ proposal });
    }

    if (body.decision === "mark_resolved") {
      const existing = await store.getById(id);
      if (!existing) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      if (
        existing.status !== "pending_review" &&
        existing.status !== "conflict" &&
        existing.status !== "approved"
      ) {
        return Response.json(
          { error: `Cannot resolve item from status '${existing.status}'` },
          { status: 409 },
        );
      }

      const now = new Date();
      const applied = await store.update(existing.id, {
        status: "applied",
        reviewedByUserId: founder.userId,
        reviewedAt: now,
        appliedAt: now,
        reviewNote: body.reviewNote || "Marked resolved by founder",
        applyError: null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "proposal_marked_resolved",
        entityType: "change_proposal",
        entityId: applied.id,
        outcome: "succeeded",
      });

      return Response.json({ proposal: applied, outcome: "applied" });
    }

    if (body.decision === "apply_company_move") {
      const existing = await store.getById(id);
      if (!existing) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      if (
        existing.status !== "pending_review" &&
        existing.status !== "conflict" &&
        existing.status !== "approved"
      ) {
        return Response.json(
          { error: `Cannot apply move from status '${existing.status}'` },
          { status: 409 },
        );
      }

      const changes = existing.proposedChangesJson ?? {};
      const newFolkCompanyId =
        typeof changes._newFolkCompanyId === "string"
          ? changes._newFolkCompanyId.trim()
          : "";
      const newCompanyName =
        typeof changes._newCompanyName === "string"
          ? changes._newCompanyName.trim()
          : typeof changes.companyName === "string"
            ? changes.companyName.trim()
            : "";
      const oldCompanyName =
        typeof changes._previousCompanyName === "string"
          ? changes._previousCompanyName.trim()
          : typeof existing.baseSnapshotJson?.companyName === "string"
            ? existing.baseSnapshotJson.companyName.trim()
            : "Previous company";

      if (
        changes._operation !== "person_company_move" ||
        !newFolkCompanyId ||
        !newCompanyName
      ) {
        return Response.json(
          { error: "Proposal is not a valid company move record." },
          { status: 400 },
        );
      }

      const db = getDb();
      const now = new Date();

      const personWhere = UUID_REGEX.test(existing.entityId)
        ? eq(schema.folkPeopleLink.id, existing.entityId)
        : eq(
            schema.folkPeopleLink.folkPersonId,
            existing.folkRecordId ?? existing.entityId,
          );
      const [personLink] = await db
        .select()
        .from(schema.folkPeopleLink)
        .where(personWhere)
        .limit(1);

      if (!personLink) {
        return Response.json(
          { error: "Linked person was not found in the tracker." },
          { status: 404 },
        );
      }

      const [newCompanyLink] = await db
        .insert(schema.folkCompaniesLink)
        .values({
          folkCompanyId: newFolkCompanyId,
          name: newCompanyName,
          lastSyncedAt: now,
          syncStatus: "linked",
        })
        .onConflictDoUpdate({
          target: schema.folkCompaniesLink.folkCompanyId,
          set: {
            name: newCompanyName,
            lastSyncedAt: now,
            syncStatus: "linked",
            syncError: null,
            updatedAt: now,
          },
        })
        .returning();

      const personPatch: Partial<typeof schema.folkPeopleLink.$inferInsert> = {
        folkCompanyLinkId: newCompanyLink.id,
        lastSyncedAt: now,
        updatedAt: now,
      };
      if ("email" in changes) {
        personPatch.email =
          typeof changes.email === "string" ? changes.email.trim() || null : null;
      }
      if ("jobTitle" in changes) {
        personPatch.jobTitle =
          typeof changes.jobTitle === "string"
            ? changes.jobTitle.trim() || null
            : null;
      }

      await db
        .update(schema.folkPeopleLink)
        .set(personPatch)
        .where(eq(schema.folkPeopleLink.id, personLink.id));

      const activeGoldContacts = await db
        .select({
          contactId: schema.goldAccountContacts.id,
          goldAccountId: schema.goldAccounts.id,
          folkCompanyLinkId: schema.goldAccounts.folkCompanyLinkId,
          coverageStatus: schema.goldAccountContacts.coverageStatus,
          companyName: schema.folkCompaniesLink.name,
        })
        .from(schema.goldAccountContacts)
        .innerJoin(
          schema.goldAccounts,
          eq(schema.goldAccountContacts.goldAccountId, schema.goldAccounts.id),
        )
        .innerJoin(
          schema.folkCompaniesLink,
          eq(schema.goldAccounts.folkCompanyLinkId, schema.folkCompaniesLink.id),
        )
        .where(eq(schema.goldAccountContacts.folkPersonLinkId, personLink.id));

      let markedFormerCount = 0;
      let signalsLogged = 0;
      const loggedSignalGoldIds = new Set<string>();

      for (const gc of activeGoldContacts) {
        if (gc.folkCompanyLinkId === newCompanyLink.id) continue;
        if (gc.coverageStatus === "mapped") {
          await db
            .update(schema.goldAccountContacts)
            .set({
              coverageStatus: "former",
              isPrimaryDecisionMaker: false,
              updatedAt: now,
            })
            .where(eq(schema.goldAccountContacts.id, gc.contactId));
          markedFormerCount += 1;

          const shouldLogMoveSignal =
            body.logBuyingSignal ??
            !isLikelySameBrandCompanyMove(oldCompanyName, newCompanyName);
          if (
            shouldLogMoveSignal &&
            !loggedSignalGoldIds.has(gc.goldAccountId)
          ) {
            loggedSignalGoldIds.add(gc.goldAccountId);
            await db.insert(schema.buyingSignals).values({
              goldAccountId: gc.goldAccountId,
              signalType: "leadership_change",
              title: `${personLink.fullName} left ${gc.companyName} for ${newCompanyName}`,
              details:
                "Confirmed from live Folk CRM company move in Review Queue.",
              factType: "verified",
              signalDate: now,
              observedAt: now,
              recordedByUserId: founder.userId,
            });
            signalsLogged += 1;
          }
        }
      }

      const applied = await store.update(existing.id, {
        status: "applied",
        reviewedByUserId: founder.userId,
        reviewedAt: now,
        appliedAt: now,
        reviewNote:
          body.reviewNote ||
          `Updated company to ${newCompanyName}${markedFormerCount > 0 ? ` and marked Former on ${markedFormerCount} Gold List account(s)` : ""}.`,
        applyError: null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "person_company_move_applied",
        entityType: "change_proposal",
        entityId: applied.id,
        previousValue: { companyName: oldCompanyName },
        newValue: {
          companyName: newCompanyName,
          markedFormerCount,
          signalsLogged,
        },
        outcome: "succeeded",
      });

      return Response.json({
        proposal: applied,
        outcome: "applied",
        trackerEffect: {
          movedToCompany: newCompanyName,
          markedFormerCount,
          signalsLogged,
        },
      });
    }

    if (body.decision === "add_gold_list_contact") {
      const existing = await store.getById(id);
      if (!existing) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      if (
        existing.status !== "pending_review" &&
        existing.status !== "conflict" &&
        existing.status !== "approved"
      ) {
        return Response.json(
          { error: `Cannot add contact from status '${existing.status}'` },
          { status: 409 },
        );
      }

      const changes = existing.proposedChangesJson ?? {};
      const goldAccountId =
        typeof changes._goldAccountId === "string" &&
        UUID_REGEX.test(changes._goldAccountId)
          ? changes._goldAccountId
          : UUID_REGEX.test(existing.entityId)
            ? existing.entityId
            : "";
      const companyLinkId =
        typeof changes._companyLinkId === "string" &&
        UUID_REGEX.test(changes._companyLinkId)
          ? changes._companyLinkId
          : null;
      const folkPersonId =
        typeof changes._folkPersonId === "string"
          ? changes._folkPersonId.trim()
          : existing.folkRecordId?.trim() ?? "";
      const fullName =
        typeof changes.fullName === "string" && changes.fullName.trim()
          ? changes.fullName.trim()
          : "";
      const companyName =
        typeof changes._companyName === "string"
          ? changes._companyName.trim()
          : "Gold Account";

      if (
        changes._operation !== "new_gold_list_contact" ||
        !goldAccountId ||
        !folkPersonId ||
        !fullName
      ) {
        return Response.json(
          { error: "Proposal is not a valid Gold List contact discovery." },
          { status: 400 },
        );
      }

      const db = getDb();
      const [goldAccount] = await db
        .select()
        .from(schema.goldAccounts)
        .where(eq(schema.goldAccounts.id, goldAccountId))
        .limit(1);

      if (!goldAccount) {
        return Response.json(
          { error: "Target Gold List account no longer exists." },
          { status: 404 },
        );
      }

      const resolvedCompanyLinkId = companyLinkId ?? goldAccount.folkCompanyLinkId;
      const email =
        typeof changes.email === "string" ? changes.email.trim() || null : null;
      const jobTitle =
        typeof changes.jobTitle === "string"
          ? changes.jobTitle.trim() || null
          : null;
      const linkedinUrl =
        typeof changes.linkedinUrl === "string"
          ? changes.linkedinUrl.trim() || null
          : null;
      const rawRole =
        body.roleCategory ??
        (typeof changes.roleCategory === "string"
          ? changes.roleCategory
          : typeof changes._inferredRoleCategory === "string"
            ? changes._inferredRoleCategory
            : "other");
      const validRoles = new Set([
        "cmo",
        "vp_marketing",
        "marketing_director",
        "marketing_ops",
        "other",
      ]);
      const roleCategory = (
        validRoles.has(rawRole) ? rawRole : "other"
      ) as "cmo" | "vp_marketing" | "marketing_director" | "marketing_ops" | "other";

      const now = new Date();
      const [personLink] = await db
        .insert(schema.folkPeopleLink)
        .values({
          folkPersonId,
          folkCompanyLinkId: resolvedCompanyLinkId,
          fullName,
          email,
          jobTitle,
          linkedinUrl,
          lastSyncedAt: now,
          syncStatus: "linked",
        })
        .onConflictDoUpdate({
          target: schema.folkPeopleLink.folkPersonId,
          set: {
            folkCompanyLinkId: resolvedCompanyLinkId,
            fullName,
            ...(email !== null ? { email } : {}),
            ...(jobTitle !== null ? { jobTitle } : {}),
            ...(linkedinUrl !== null ? { linkedinUrl } : {}),
            lastSyncedAt: now,
            syncStatus: "linked",
            syncError: null,
            updatedAt: now,
          },
        })
        .returning();

      const [existingGoldContact] = await db
        .select()
        .from(schema.goldAccountContacts)
        .where(
          and(
            eq(schema.goldAccountContacts.goldAccountId, goldAccount.id),
            eq(schema.goldAccountContacts.folkPersonLinkId, personLink.id),
          ),
        )
        .limit(1);

      const isPrimary =
        body.isPrimaryDecisionMaker ??
        (existingGoldContact
          ? existingGoldContact.isPrimaryDecisionMaker
          : roleCategory === "cmo");

      if (existingGoldContact) {
        await db
          .update(schema.goldAccountContacts)
          .set({
            roleCategory,
            isPrimaryDecisionMaker: isPrimary,
            coverageStatus: "mapped",
            updatedAt: now,
          })
          .where(eq(schema.goldAccountContacts.id, existingGoldContact.id));
      } else {
        await db.insert(schema.goldAccountContacts).values({
          goldAccountId: goldAccount.id,
          folkPersonLinkId: personLink.id,
          roleCategory,
          isPrimaryDecisionMaker: isPrimary,
          coverageStatus: "mapped",
        });
      }

      let signalLogged = false;
      if (body.logBuyingSignal) {
        const roleLabels: Record<string, string> = {
          cmo: "CMO",
          vp_marketing: "VP Marketing",
          marketing_director: "Marketing Director",
          marketing_ops: "Marketing Ops",
          other: "Marketing Contact",
        };
        await db.insert(schema.buyingSignals).values({
          goldAccountId: goldAccount.id,
          signalType: "leadership_change",
          title: `New ${roleLabels[roleCategory] ?? "Leader"} at ${companyName}: ${fullName}`,
          details: `${jobTitle ? `${jobTitle} · ` : ""}Added from Folk CRM via Review Queue.`,
          factType: "verified",
          signalDate: now,
          observedAt: now,
          recordedByUserId: founder.userId,
        });
        signalLogged = true;
      }

      const applied = await store.update(existing.id, {
        status: "applied",
        reviewedByUserId: founder.userId,
        reviewedAt: now,
        appliedAt: now,
        reviewNote:
          body.reviewNote ||
          `Added ${fullName} to ${companyName} Gold List (${roleCategory}).`,
        applyError: null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "gold_list_contact_added_from_folk",
        entityType: "gold_account",
        entityId: goldAccount.id,
        newValue: {
          personLinkId: personLink.id,
          folkPersonId,
          fullName,
          roleCategory,
          signalLogged,
        },
        outcome: "succeeded",
      });

      return Response.json({
        proposal: applied,
        outcome: "applied",
        trackerEffect: {
          goldAccountId: goldAccount.id,
          companyName,
          fullName,
          roleCategory,
          signalLogged,
        },
      });
    }


    if (body.decision === "fix_in_folk") {
      const existing = await store.getById(id);
      if (!existing) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      if (
        existing.status !== "pending_review" &&
        existing.status !== "conflict" &&
        existing.status !== "approved"
      ) {
        return Response.json(
          { error: `Cannot fix Folk record from status '${existing.status}'` },
          { status: 409 },
        );
      }
      if (!existing.folkRecordId) {
        return Response.json(
          { error: "This item does not have a linked Folk record ID." },
          { status: 400 },
        );
      }
      if (!body.folkPatch || Object.keys(body.folkPatch).length === 0) {
        return Response.json(
          { error: "At least one updated Folk field is required." },
          { status: 400 },
        );
      }

      const folkClient = createFolkClientFromEnv();
      if (!folkClient) {
        return Response.json(
          { error: "FOLK_API_KEY is not configured" },
          { status: 503 },
        );
      }

      validateFolkProposalChanges({
        entityType: existing.entityType,
        folkRecordId: existing.folkRecordId,
        entityId: existing.entityId,
        proposedChangesJson: body.folkPatch,
      });

      const db = getDb();
      const now = new Date();
      if (existing.entityType === "person") {
        const updateInput = buildFolkUpdatePersonInput(body.folkPatch);
        await folkClient.updatePerson(existing.folkRecordId, updateInput);
        const live = await folkClient.getPerson(existing.folkRecordId);
        const liveFullName =
          live.fullName?.trim() ||
          [live.firstName, live.lastName].filter(Boolean).join(" ").trim();
        const liveEmail = live.emails?.[0]?.trim() || null;
        const liveJobTitle = live.jobTitle?.trim() || null;
        const liveLinkedin =
          (live.urls ?? []).find((u) => u.toLowerCase().includes("linkedin.com")) ??
          null;

        await db
          .update(schema.folkPeopleLink)
          .set({
            ...(liveFullName ? { fullName: liveFullName } : {}),
            email: liveEmail,
            jobTitle: liveJobTitle,
            linkedinUrl: liveLinkedin,
            lastSyncedAt: now,
            syncStatus: "linked",
            syncError: null,
            updatedAt: now,
          })
          .where(eq(schema.folkPeopleLink.folkPersonId, existing.folkRecordId));
      } else if (existing.entityType === "company") {
        const updateInput = buildFolkUpdateCompanyInput(body.folkPatch);
        await folkClient.updateCompany(existing.folkRecordId, updateInput);
        const live = await folkClient.getCompany(existing.folkRecordId);
        await db
          .update(schema.folkCompaniesLink)
          .set({
            name: live.name.trim(),
            domain: extractPrimaryDomain(live.urls ?? []),
            lastSyncedAt: now,
            syncStatus: "linked",
            syncError: null,
            updatedAt: now,
          })
          .where(eq(schema.folkCompaniesLink.folkCompanyId, existing.folkRecordId));
      } else {
        return Response.json(
          { error: "Unsupported entityType for Folk update" },
          { status: 400 },
        );
      }

      const applied = await store.update(existing.id, {
        status: "applied",
        reviewedByUserId: founder.userId,
        reviewedAt: now,
        appliedAt: now,
        reviewNote: body.reviewNote || "Updated directly in Folk by founder",
        applyError: null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "proposal_fixed_in_folk",
        entityType: "change_proposal",
        entityId: applied.id,
        newValue: body.folkPatch,
        outcome: "succeeded",
      });

      return Response.json({ proposal: applied, outcome: "applied" });
    }


    if (body.decision === "unlink_broken_folk_link") {
      const existing = await store.getById(id);
      if (!existing) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      if (
        existing.status !== "conflict" &&
        existing.status !== "pending_review" &&
        existing.status !== "approved"
      ) {
        return Response.json(
          { error: `Cannot unlink from status '${existing.status}'` },
          { status: 409 },
        );
      }

      const db = getDb();
      const now = new Date();
      if (existing.entityType === "person") {
        await db
          .update(schema.folkPeopleLink)
          .set({
            syncStatus: "unlinked",
            syncError: "Unlinked by founder (not found in Folk)",
            updatedAt: now,
          })
          .where(
            UUID_REGEX.test(existing.entityId)
              ? eq(schema.folkPeopleLink.id, existing.entityId)
              : eq(
                  schema.folkPeopleLink.folkPersonId,
                  existing.folkRecordId ?? existing.entityId,
                ),
          );
      } else if (existing.entityType === "company") {
        await db
          .update(schema.folkCompaniesLink)
          .set({
            syncStatus: "unlinked",
            syncError: "Unlinked by founder (not found in Folk)",
            updatedAt: now,
          })
          .where(
            UUID_REGEX.test(existing.entityId)
              ? eq(schema.folkCompaniesLink.id, existing.entityId)
              : eq(
                  schema.folkCompaniesLink.folkCompanyId,
                  existing.folkRecordId ?? existing.entityId,
                ),
          );
      }

      const applied = await store.update(existing.id, {
        status: "applied",
        reviewedByUserId: founder.userId,
        reviewedAt: now,
        appliedAt: now,
        reviewNote:
          body.reviewNote || "Marked unlinked (deleted or merged in Folk)",
        applyError: null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "broken_folk_link_unlinked",
        entityType: "change_proposal",
        entityId: applied.id,
        outcome: "succeeded",
      });

      return Response.json({ proposal: applied, outcome: "applied" });
    }


    if (body.decision === "relink_broken_folk_link") {
      const existing = await store.getById(id);
      if (!existing) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      if (
        existing.status !== "conflict" &&
        existing.status !== "pending_review" &&
        existing.status !== "approved"
      ) {
        return Response.json(
          { error: `Cannot relink from status '${existing.status}'` },
          { status: 409 },
        );
      }

      const db = getDb();
      const now = new Date();
      let newFolkRecordId: string;

      if (existing.entityType === "person") {
        if (!body.existingFolkPerson) {
          return Response.json(
            { error: "Replacement Folk contact selection is required" },
            { status: 400 },
          );
        }
        const picked = body.existingFolkPerson;
        newFolkRecordId = picked.folkPersonId;

        let folkCompanyLinkId: string | null = null;
        if (picked.folkCompanyId && picked.companyName) {
          const [companyRow] = await db
            .insert(schema.folkCompaniesLink)
            .values({
              folkCompanyId: picked.folkCompanyId,
              name: picked.companyName,
              lastSyncedAt: now,
              syncStatus: "linked",
            })
            .onConflictDoUpdate({
              target: schema.folkCompaniesLink.folkCompanyId,
              set: {
                name: picked.companyName,
                lastSyncedAt: now,
                syncStatus: "linked",
                syncError: null,
                updatedAt: now,
              },
            })
            .returning({ id: schema.folkCompaniesLink.id });
          folkCompanyLinkId = companyRow?.id ?? null;
        }

        const [brokenRow] = await db
          .select()
          .from(schema.folkPeopleLink)
          .where(
            UUID_REGEX.test(existing.entityId)
              ? eq(schema.folkPeopleLink.id, existing.entityId)
              : eq(
                  schema.folkPeopleLink.folkPersonId,
                  existing.folkRecordId ?? existing.entityId,
                ),
          )
          .limit(1);

        const [existingTarget] = await db
          .select()
          .from(schema.folkPeopleLink)
          .where(eq(schema.folkPeopleLink.folkPersonId, picked.folkPersonId))
          .limit(1);

        if (brokenRow && (!existingTarget || existingTarget.id === brokenRow.id)) {
          await db
            .update(schema.folkPeopleLink)
            .set({
              folkPersonId: picked.folkPersonId,
              ...(folkCompanyLinkId ? { folkCompanyLinkId } : {}),
              fullName: picked.fullName,
              email: picked.email ?? null,
              jobTitle: picked.jobTitle ?? null,
              linkedinUrl: picked.linkedinUrl ?? null,
              lastSyncedAt: now,
              syncStatus: "linked",
              syncError: null,
              updatedAt: now,
            })
            .where(eq(schema.folkPeopleLink.id, brokenRow.id));
        } else {
          const [targetRow] = existingTarget
            ? await db
                .update(schema.folkPeopleLink)
                .set({
                  ...(folkCompanyLinkId ? { folkCompanyLinkId } : {}),
                  fullName: picked.fullName,
                  email: picked.email ?? null,
                  jobTitle: picked.jobTitle ?? null,
                  linkedinUrl: picked.linkedinUrl ?? null,
                  lastSyncedAt: now,
                  syncStatus: "linked",
                  syncError: null,
                  updatedAt: now,
                })
                .where(eq(schema.folkPeopleLink.id, existingTarget.id))
                .returning()
            : await db
                .insert(schema.folkPeopleLink)
                .values({
                  folkPersonId: picked.folkPersonId,
                  folkCompanyLinkId,
                  fullName: picked.fullName,
                  email: picked.email ?? null,
                  jobTitle: picked.jobTitle ?? null,
                  linkedinUrl: picked.linkedinUrl ?? null,
                  lastSyncedAt: now,
                  syncStatus: "linked",
                })
                .returning();

          if (brokenRow && targetRow && brokenRow.id !== targetRow.id) {
            const oldInvites = await db
              .select({
                id: schema.breakfastInvitations.id,
                eventId: schema.breakfastInvitations.eventId,
                responseStatus: schema.breakfastInvitations.responseStatus,
              })
              .from(schema.breakfastInvitations)
              .where(eq(schema.breakfastInvitations.folkPersonLinkId, brokenRow.id));

            for (const inv of oldInvites) {
              const [alreadyOnEvent] = await db
                .select({ id: schema.breakfastInvitations.id })
                .from(schema.breakfastInvitations)
                .where(
                  and(
                    eq(schema.breakfastInvitations.eventId, inv.eventId),
                    eq(schema.breakfastInvitations.folkPersonLinkId, targetRow.id),
                  ),
                )
                .limit(1);

              if (alreadyOnEvent) {
                if (inv.responseStatus === "provisional") {
                  await db
                    .delete(schema.breakfastInvitations)
                    .where(eq(schema.breakfastInvitations.id, inv.id));
                }
              } else {
                await db
                  .update(schema.breakfastInvitations)
                  .set({ folkPersonLinkId: targetRow.id, updatedAt: now })
                  .where(eq(schema.breakfastInvitations.id, inv.id));
              }
            }

            const oldQueue = await db
              .select()
              .from(schema.localeCarryForwardQueue)
              .where(eq(schema.localeCarryForwardQueue.folkPersonLinkId, brokenRow.id));

            for (const qRow of oldQueue) {
              const [dupQueue] = await db
                .select({ id: schema.localeCarryForwardQueue.id })
                .from(schema.localeCarryForwardQueue)
                .where(
                  and(
                    eq(schema.localeCarryForwardQueue.locale, qRow.locale),
                    eq(schema.localeCarryForwardQueue.folkPersonLinkId, targetRow.id),
                    eq(schema.localeCarryForwardQueue.sourceEventId, qRow.sourceEventId),
                  ),
                )
                .limit(1);

              if (dupQueue) {
                await db
                  .delete(schema.localeCarryForwardQueue)
                  .where(eq(schema.localeCarryForwardQueue.id, qRow.id));
              } else {
                await db
                  .update(schema.localeCarryForwardQueue)
                  .set({ folkPersonLinkId: targetRow.id })
                  .where(eq(schema.localeCarryForwardQueue.id, qRow.id));
              }
            }

            const oldContacts = await db
              .select()
              .from(schema.goldAccountContacts)
              .where(eq(schema.goldAccountContacts.folkPersonLinkId, brokenRow.id));

            for (const gc of oldContacts) {
              const [dupContact] = await db
                .select({ id: schema.goldAccountContacts.id })
                .from(schema.goldAccountContacts)
                .where(
                  and(
                    eq(schema.goldAccountContacts.goldAccountId, gc.goldAccountId),
                    eq(schema.goldAccountContacts.folkPersonLinkId, targetRow.id),
                  ),
                )
                .limit(1);

              if (dupContact) {
                await db
                  .delete(schema.goldAccountContacts)
                  .where(eq(schema.goldAccountContacts.id, gc.id));
              } else {
                await db
                  .update(schema.goldAccountContacts)
                  .set({ folkPersonLinkId: targetRow.id, updatedAt: now })
                  .where(eq(schema.goldAccountContacts.id, gc.id));
              }
            }

            await Promise.all([
              db
                .update(schema.outreachActivities)
                .set({ folkPersonLinkId: targetRow.id })
                .where(eq(schema.outreachActivities.folkPersonLinkId, brokenRow.id)),
              db
                .update(schema.followUpActions)
                .set({ folkPersonLinkId: targetRow.id, updatedAt: now })
                .where(eq(schema.followUpActions.folkPersonLinkId, brokenRow.id)),
              db
                .update(schema.messageApprovals)
                .set({ folkPersonLinkId: targetRow.id, updatedAt: now })
                .where(eq(schema.messageApprovals.folkPersonLinkId, brokenRow.id)),
              db
                .update(schema.breakfastReferrals)
                .set({ referredByFolkPersonLinkId: targetRow.id, updatedAt: now })
                .where(
                  eq(schema.breakfastReferrals.referredByFolkPersonLinkId, brokenRow.id),
                ),
            ]);

            await db
              .update(schema.folkPeopleLink)
              .set({
                syncStatus: "unlinked",
                syncError: `Merged into ${picked.folkPersonId}`,
                updatedAt: now,
              })
              .where(eq(schema.folkPeopleLink.id, brokenRow.id));
          }
        }
      } else if (existing.entityType === "company") {
        if (!body.existingFolkCompany) {
          return Response.json(
            { error: "Replacement Folk company selection is required" },
            { status: 400 },
          );
        }
        const picked = body.existingFolkCompany;
        newFolkRecordId = picked.folkCompanyId;

        const [brokenCompany] = await db
          .select()
          .from(schema.folkCompaniesLink)
          .where(
            UUID_REGEX.test(existing.entityId)
              ? eq(schema.folkCompaniesLink.id, existing.entityId)
              : eq(
                  schema.folkCompaniesLink.folkCompanyId,
                  existing.folkRecordId ?? existing.entityId,
                ),
          )
          .limit(1);

        const [existingTarget] = await db
          .select()
          .from(schema.folkCompaniesLink)
          .where(eq(schema.folkCompaniesLink.folkCompanyId, picked.folkCompanyId))
          .limit(1);

        if (
          brokenCompany &&
          (!existingTarget || existingTarget.id === brokenCompany.id)
        ) {
          await db
            .update(schema.folkCompaniesLink)
            .set({
              folkCompanyId: picked.folkCompanyId,
              name: picked.name,
              domain: picked.domain ?? null,
              lastSyncedAt: now,
              syncStatus: "linked",
              syncError: null,
              updatedAt: now,
            })
            .where(eq(schema.folkCompaniesLink.id, brokenCompany.id));
        } else {
          const [targetCompany] = existingTarget
            ? await db
                .update(schema.folkCompaniesLink)
                .set({
                  name: picked.name,
                  domain: picked.domain ?? null,
                  lastSyncedAt: now,
                  syncStatus: "linked",
                  syncError: null,
                  updatedAt: now,
                })
                .where(eq(schema.folkCompaniesLink.id, existingTarget.id))
                .returning()
            : await db
                .insert(schema.folkCompaniesLink)
                .values({
                  folkCompanyId: picked.folkCompanyId,
                  name: picked.name,
                  domain: picked.domain ?? null,
                  lastSyncedAt: now,
                  syncStatus: "linked",
                })
                .returning();

          if (brokenCompany && targetCompany && brokenCompany.id !== targetCompany.id) {
            await db
              .update(schema.folkPeopleLink)
              .set({ folkCompanyLinkId: targetCompany.id, updatedAt: now })
              .where(eq(schema.folkPeopleLink.folkCompanyLinkId, brokenCompany.id));

            const [brokenGa] = await db
              .select()
              .from(schema.goldAccounts)
              .where(eq(schema.goldAccounts.folkCompanyLinkId, brokenCompany.id))
              .limit(1);

            if (brokenGa) {
              const [targetGa] = await db
                .select()
                .from(schema.goldAccounts)
                .where(eq(schema.goldAccounts.folkCompanyLinkId, targetCompany.id))
                .limit(1);

              if (!targetGa) {
                await db
                  .update(schema.goldAccounts)
                  .set({ folkCompanyLinkId: targetCompany.id, updatedAt: now })
                  .where(eq(schema.goldAccounts.id, brokenGa.id));
              } else {
                await Promise.all([
                  db
                    .update(schema.goldAccountContacts)
                    .set({ goldAccountId: targetGa.id, updatedAt: now })
                    .where(eq(schema.goldAccountContacts.goldAccountId, brokenGa.id)),
                  db
                    .update(schema.accountIntelligence)
                    .set({ goldAccountId: targetGa.id })
                    .where(eq(schema.accountIntelligence.goldAccountId, brokenGa.id)),
                  db
                    .update(schema.buyingSignals)
                    .set({ goldAccountId: targetGa.id })
                    .where(eq(schema.buyingSignals.goldAccountId, brokenGa.id)),
                  db
                    .update(schema.outreachActivities)
                    .set({ goldAccountId: targetGa.id })
                    .where(eq(schema.outreachActivities.goldAccountId, brokenGa.id)),
                  db
                    .update(schema.followUpActions)
                    .set({ goldAccountId: targetGa.id, updatedAt: now })
                    .where(eq(schema.followUpActions.goldAccountId, brokenGa.id)),
                  db
                    .update(schema.messageApprovals)
                    .set({ goldAccountId: targetGa.id, updatedAt: now })
                    .where(eq(schema.messageApprovals.goldAccountId, brokenGa.id)),
                ]);
                await db
                  .delete(schema.goldAccounts)
                  .where(eq(schema.goldAccounts.id, brokenGa.id));
              }
            }

            await db
              .update(schema.folkCompaniesLink)
              .set({
                syncStatus: "unlinked",
                syncError: `Merged into ${picked.folkCompanyId}`,
                updatedAt: now,
              })
              .where(eq(schema.folkCompaniesLink.id, brokenCompany.id));
          }
        }
      } else {
        return Response.json(
          { error: "Unsupported entityType for broken Folk relink" },
          { status: 400 },
        );
      }

      const applied = await store.update(existing.id, {
        status: "applied",
        folkRecordId: newFolkRecordId,
        reviewedByUserId: founder.userId,
        reviewedAt: now,
        appliedAt: now,
        reviewNote:
          body.reviewNote || `Relinked broken Folk record to ${newFolkRecordId}`,
        applyError: null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "broken_folk_link_relinked",
        entityType: "change_proposal",
        entityId: applied.id,
        newValue: { folkRecordId: newFolkRecordId },
        outcome: "succeeded",
      });

      return Response.json({
        proposal: applied,
        outcome: "applied",
        linkedFolkId: newFolkRecordId,
      });
    }

    if (body.decision === "link_existing_folk_person") {
      if (!body.existingFolkPerson) {
        return Response.json(
          { error: "existingFolkPerson details are required to link an existing Folk record" },
          { status: 400 },
        );
      }

      const existing = await store.getById(id);
      if (!existing) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      if (
        existing.status !== "pending_review" &&
        existing.status !== "approved" &&
        existing.status !== "conflict"
      ) {
        return Response.json(
          { error: `Cannot link existing Folk record from status '${existing.status}'` },
          { status: 409 },
        );
      }

      const db = getDb();
      const picked = body.existingFolkPerson;

      let folkCompanyLinkId: string | null = null;
      if (picked.folkCompanyId && picked.companyName) {
        const [companyRow] = await db
          .insert(schema.folkCompaniesLink)
          .values({
            folkCompanyId: picked.folkCompanyId,
            name: picked.companyName,
            lastSyncedAt: new Date(),
            syncStatus: "linked",
          })
          .onConflictDoUpdate({
            target: schema.folkCompaniesLink.folkCompanyId,
            set: {
              name: picked.companyName,
              lastSyncedAt: new Date(),
              updatedAt: new Date(),
            },
          })
          .returning({ id: schema.folkCompaniesLink.id });
        folkCompanyLinkId = companyRow?.id ?? null;
      }

      const [personLink] = await db
        .insert(schema.folkPeopleLink)
        .values({
          folkPersonId: picked.folkPersonId,
          folkCompanyLinkId,
          fullName: picked.fullName,
          email: picked.email ?? null,
          jobTitle: picked.jobTitle ?? null,
          linkedinUrl: picked.linkedinUrl ?? null,
          lastSyncedAt: new Date(),
          syncStatus: "linked",
        })
        .onConflictDoUpdate({
          target: schema.folkPeopleLink.folkPersonId,
          set: {
            ...(folkCompanyLinkId ? { folkCompanyLinkId } : {}),
            fullName: picked.fullName,
            email: picked.email ?? null,
            jobTitle: picked.jobTitle ?? null,
            linkedinUrl: picked.linkedinUrl ?? null,
            lastSyncedAt: new Date(),
            updatedAt: new Date(),
          },
        })
        .returning();

      if (personLink.contactSuppressed) {
        return Response.json(
          {
            error: `${personLink.fullName} is marked Do Not Contact and cannot be added to an invite list.`,
          },
          { status: 409 },
        );
      }

      const targetEventId =
        typeof existing.proposedChangesJson._targetBreakfastEventId === "string" &&
        UUID_REGEX.test(existing.proposedChangesJson._targetBreakfastEventId)
          ? existing.proposedChangesJson._targetBreakfastEventId
          : null;

      if (targetEventId) {
        await upsertInvitationFromProposal({
          targetEventId,
          personLinkId: personLink.id,
          proposedChangesJson: existing.proposedChangesJson,
          founderUserId: founder.userId,
          historyNote: "Linked to existing Folk record from Review Queue",
        });
      }

      const applied = await store.update(existing.id, {
        status: "applied",
        folkRecordId: picked.folkPersonId,
        reviewedByUserId: founder.userId,
        reviewedAt: new Date(),
        appliedAt: new Date(),
        reviewNote:
          body.reviewNote || `Linked to existing Folk record: ${picked.fullName}`,
        applyError: null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "proposal_linked_existing_folk",
        entityType: "change_proposal",
        entityId: applied.id,
        newValue: {
          folkPersonId: picked.folkPersonId,
          fullName: picked.fullName,
          targetEventId,
        },
        outcome: "succeeded",
      });

      return Response.json({
        proposal: applied,
        outcome: "applied",
        linkedFolkId: picked.folkPersonId,
      });
    }

    if (body.decision === "accept_live_folk_to_tracker") {
      const existing = await store.getById(id);
      if (!existing) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      if (existing.targetSystem !== "tracker") {
        return Response.json(
          { error: "Only tracker reconciliation proposals can update Tracker links directly" },
          { status: 400 },
        );
      }

      const approved = await service.approveProposal({
        proposalId: id,
        approverUserId: founder.userId,
        actorType: "human",
        expectedPayloadHash: body.expectedPayloadHash,
        reviewNote: body.reviewNote ?? "Accepted live Folk values into Tracker",
      });

      const db = getDb();
      const changes = approved.proposedChangesJson;
      if (approved.entityType === "person") {
        const updateSet: Partial<typeof schema.folkPeopleLink.$inferInsert> = {
          lastSyncedAt: new Date(),
          syncStatus: "linked",
          updatedAt: new Date(),
        };
        if (typeof changes.fullName === "string") updateSet.fullName = changes.fullName;
        if ("email" in changes) updateSet.email = typeof changes.email === "string" ? changes.email : null;
        if ("jobTitle" in changes) updateSet.jobTitle = typeof changes.jobTitle === "string" ? changes.jobTitle : null;
        if ("linkedinUrl" in changes) {
          updateSet.linkedinUrl = typeof changes.linkedinUrl === "string" ? changes.linkedinUrl : null;
        }
        await db
          .update(schema.folkPeopleLink)
          .set(updateSet)
          .where(
            UUID_REGEX.test(approved.entityId)
              ? eq(schema.folkPeopleLink.id, approved.entityId)
              : eq(schema.folkPeopleLink.folkPersonId, approved.folkRecordId ?? approved.entityId),
          );
      } else if (approved.entityType === "company") {
        const updateSet: Partial<typeof schema.folkCompaniesLink.$inferInsert> = {
          lastSyncedAt: new Date(),
          syncStatus: "linked",
          updatedAt: new Date(),
        };
        if (typeof changes.name === "string") updateSet.name = changes.name;
        if ("domain" in changes) updateSet.domain = typeof changes.domain === "string" ? changes.domain : null;
        await db
          .update(schema.folkCompaniesLink)
          .set(updateSet)
          .where(
            UUID_REGEX.test(approved.entityId)
              ? eq(schema.folkCompaniesLink.id, approved.entityId)
              : eq(schema.folkCompaniesLink.folkCompanyId, approved.folkRecordId ?? approved.entityId),
          );
      }

      const applied = await store.update(approved.id, {
        status: "applied",
        appliedAt: new Date(),
        applyError: null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "reconciliation_conflict_accepted_to_tracker",
        entityType: "change_proposal",
        entityId: applied.id,
        previousValue: approved.baseSnapshotJson,
        newValue: approved.proposedChangesJson,
        outcome: "succeeded",
      });

      return Response.json({ proposal: applied, outcome: "applied" });
    }


    if (body.decision === "resolve_conflict_apply") {
      const folkClient = createFolkClientFromEnv();
      const target = await store.getById(id);
      if (!target) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      if (!folkClient && target.targetSystem === "folk") {
        return Response.json(
          { error: "FOLK_API_KEY is not configured to apply conflict resolution" },
          { status: 503 },
        );
      }

      const resolvedChanges =
        body.resolvedChangesJson ?? target.proposedChangesJson;
      const refreshedBase =
        body.refreshedBaseSnapshotJson ?? target.baseSnapshotJson;

      const result = await service.resolveConflictAndApply({
        proposalId: id,
        approverUserId: founder.userId,
        actorType: "human",
        resolvedChangesJson: resolvedChanges,
        refreshedBaseSnapshotJson: refreshedBase,
        folkClient: folkClient!,
        reviewNote: body.reviewNote ?? null,
        idempotencyKey: body.idempotencyKey,
        allowDuplicateCreate: body.allowDuplicateCreate,
        applyTrackerChange: (proposal) =>
          applyTrackerProposalMutation(getDb(), {
            proposal,
            founderUserId: founder.userId!,
            skipStaleCheck: true,
            folkClient,
          }),
      });

      if (result.outcome === "applied" && result.createdFolkId) {
        await syncCreatedFolkPersonToTracker({
          proposal: result.proposal,
          createdFolkId: result.createdFolkId,
          founderUserId: founder.userId,
        });
      }

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action:
          result.outcome === "conflict"
            ? "proposal_conflict_persisted"
            : "proposal_conflict_resolved_applied",
        entityType: "change_proposal",
        entityId: result.proposal.id,
        newValue: result.proposal.proposedChangesJson,
        outcome: result.outcome === "conflict" ? "failed" : "succeeded",
        metadata: result.conflicts ? { conflicts: result.conflicts } : null,
      });

      return Response.json(result, {
        status: result.outcome === "conflict" ? 409 : 200,
      });
    }

    let approved: ChangeProposalRecord;
    if (body.decision === "apply") {
      const existing = await store.getById(id);
      if (!existing) {
        return Response.json({ error: "Proposal not found" }, { status: 404 });
      }
      approved = existing;
    } else {
      approved = await service.approveProposal({
        proposalId: id,
        approverUserId: founder.userId,
        actorType: "human",
        expectedPayloadHash: body.expectedPayloadHash,
        reviewNote: body.reviewNote ?? null,
      });

      await recordAuditEvent({
        actorType: "human",
        actorUserId: founder.userId,
        action: "proposal_approved",
        entityType: "change_proposal",
        entityId: approved.id,
        outcome: "succeeded",
      });

      if (body.decision === "approve") {
        return Response.json({ proposal: approved });
      }
    }

    const folkClient = createFolkClientFromEnv();
    if (!folkClient && approved.targetSystem === "folk") {
      return Response.json(
        {
          proposal: approved,
          error: "Proposal approved, but FOLK_API_KEY is not configured to apply",
        },
        { status: 503 },
      );
    }

    let result: ApplyProposalResult;
    try {
      result = await service.applyApprovedProposal({
        proposalId: approved.id,
        folkClient: folkClient!,
        idempotencyKey: body.idempotencyKey,
        applyTrackerChange: (proposal) =>
          applyTrackerProposalMutation(getDb(), {
            proposal,
            founderUserId: founder.userId!,
            folkClient,
          }),
      });
    } catch (applyErr) {
      const latestProposal = await store.getById(approved.id);
      const statusCode =
        applyErr instanceof BreakfastRuleError
          ? applyErr.status
          : applyErr instanceof DisallowedFolkFieldError ||
              applyErr instanceof UnsupportedTrackerProposalError
            ? 400
            : 409;
      return Response.json(
        {
          proposal: latestProposal ?? approved,
          error:
            applyErr instanceof Error
              ? applyErr.message
              : "Failed to apply proposal",
        },
        { status: statusCode },
      );
    }

    if (result.outcome === "applied" && result.createdFolkId) {
      await syncCreatedFolkPersonToTracker({
        proposal: result.proposal,
        createdFolkId: result.createdFolkId,
        founderUserId: founder.userId,
      });
    }

    await recordAuditEvent({
      actorType: "human",
      actorUserId: founder.userId,
      action:
        result.outcome === "conflict"
          ? "proposal_apply_conflict"
          : "proposal_applied",
      entityType: "change_proposal",
      entityId: result.proposal.id,
      outcome: result.outcome === "conflict" ? "failed" : "succeeded",
      metadata: {
        ...(result.conflicts ? { conflicts: result.conflicts } : {}),
        ...(result.duplicateMatches?.length
          ? { duplicateMatches: result.duplicateMatches }
          : {}),
        ...(result.createdFolkId ? { createdFolkId: result.createdFolkId } : {}),
      },
    });

    return Response.json(result, {
      status: result.outcome === "conflict" ? 409 : 200,
    });
  } catch (err) {
    if (
      err instanceof DisallowedFolkFieldError ||
      err instanceof UnsupportedTrackerProposalError
    ) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof BreakfastRuleError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    if (
      err instanceof ApprovalRequiredError ||
      err instanceof ApprovalStaleError
    ) {
      return Response.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof ForbiddenGovernanceActionError) {
      return Response.json({ error: err.message }, { status: 403 });
    }
    return errorResponse(err);
  }
}
