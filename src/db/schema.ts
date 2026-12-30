import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export interface SnoozeHistoryEntry {
  previousDueDate: string;
  newDueDate: string;
  snoozedAt: string;
  snoozedByUserId?: string;
  reason?: string;
}

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  clerkUserId: text("clerk_user_id").unique(),
  email: text("email").notNull().unique(),
  name: text("name"),
  role: text("role").notNull().default("admin"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const agentIdentities = pgTable("agent_identities", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  founderUserId: uuid("founder_user_id").references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  tokenPrefix: text("token_prefix").notNull(),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  createdByUserId: uuid("created_by_user_id").references(() => users.id),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorType: text("actor_type").$type<"human" | "agent" | "system">().notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    actorAgentId: uuid("actor_agent_id").references(() => agentIdentities.id),
    initiatingUserId: uuid("initiating_user_id").references(() => users.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    fieldName: text("field_name"),
    previousValueJson: jsonb("previous_value_json"),
    newValueJson: jsonb("new_value_json"),
    source: text("source"),
    evidenceDate: timestamp("evidence_date", { withTimezone: true }),
    outcome: text("outcome")
      .$type<"succeeded" | "denied" | "failed" | "pending">()
      .notNull(),
    metadataJson: jsonb("metadata_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("audit_events_created_at_idx").on(table.createdAt)],
);

export const folkCompaniesLink = pgTable("folk_companies_link", {
  id: uuid("id").defaultRandom().primaryKey(),
  folkCompanyId: text("folk_company_id").notNull().unique(),
  name: text("name").notNull(),
  domain: text("domain"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  syncStatus: text("sync_status").notNull().default("linked"),
  syncError: text("sync_error"),
  snapshotJson: jsonb("snapshot_json").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const folkPeopleLink = pgTable("folk_people_link", {
  id: uuid("id").defaultRandom().primaryKey(),
  folkPersonId: text("folk_person_id").notNull().unique(),
  folkCompanyLinkId: uuid("folk_company_link_id").references(() => folkCompaniesLink.id),
  fullName: text("full_name").notNull(),
  email: text("email"),
  jobTitle: text("job_title"),
  linkedinUrl: text("linkedin_url"),
  folkOwnerId: text("folk_owner_id"),
  strongestConnectionUserId: uuid("strongest_connection_user_id").references(
    () => users.id,
    { onDelete: "set null" },
  ),
  contactSuppressed: boolean("contact_suppressed").notNull().default(false),
  suppressionReason: text("suppression_reason"),
  suppressedAt: timestamp("suppressed_at", { withTimezone: true }),
  bouncedEmailAddress: text("bounced_email_address"),
  emailBouncedAt: timestamp("email_bounced_at", { withTimezone: true }),
  lastInteractionsSyncAt: timestamp("last_interactions_sync_at", {
    withTimezone: true,
  }),
  lastInteractionsSyncNote: text("last_interactions_sync_note"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  syncStatus: text("sync_status").notNull().default("linked"),
  syncError: text("sync_error"),
  snapshotJson: jsonb("snapshot_json").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const syncRuns = pgTable(
  "sync_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    source: text("source").notNull(),
    scope: text("scope").notNull(),
    triggerMode: text("trigger_mode").$type<"automatic" | "manual">(),
    status: text("status")
      .$type<"running" | "succeeded" | "partial" | "incomplete" | "failed">()
      .notNull(),
    recordsRead: integer("records_read").notNull().default(0),
    accountsRemaining: integer("accounts_remaining").notNull().default(0),
    visibilityGapNote: text("visibility_gap_note"),
    errorSummary: text("error_summary"),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("sync_runs_active_lock_uidx")
      .on(table.source, table.scope)
      .where(sql`${table.status} = 'running'`),
  ],
);

export const breakfastEvents = pgTable("breakfast_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  locale: text("locale").notNull(),
  title: text("title").notNull(),
  eventDate: timestamp("event_date", { withTimezone: true }).notNull(),
  venueName: text("venue_name"),
  venueAddress: text("venue_address"),
  totalCapacity: integer("total_capacity").notNull().default(14),
  status: text("status")
    .$type<"planning" | "inviting" | "confirmed" | "completed" | "cancelled">()
    .notNull()
    .default("planning"),
  bookingStatus: text("booking_status").default("unconfirmed"),
  bookingReference: text("booking_reference"),
  venueContact: text("venue_contact"),
  bookingDocsUrl: text("booking_docs_url"),
  depositAmountPence: integer("deposit_amount_pence"),
  depositDueDate: timestamp("deposit_due_date", { withTimezone: true }),
  depositInvoiceRef: text("deposit_invoice_ref"),
  depositPaid: boolean("deposit_paid").notNull().default(false),
  balanceAmountPence: integer("balance_amount_pence"),
  balanceDueDate: timestamp("balance_due_date", { withTimezone: true }),
  balanceInvoiceRef: text("balance_invoice_ref"),
  balancePaid: boolean("balance_paid").notNull().default(false),
  logisticsOwnerUserId: uuid("logistics_owner_user_id").references(() => users.id),
  prereadUrl: text("preread_url"),
  prereadNotes: text("preread_notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const breakfastHosts = pgTable(
  "breakfast_hosts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => breakfastEvents.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    attending: boolean("attending").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("breakfast_hosts_event_user_uidx").on(table.eventId, table.userId),
  ],
);

export const breakfastInvitations = pgTable(
  "breakfast_invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => breakfastEvents.id, { onDelete: "cascade" }),
    folkPersonLinkId: uuid("folk_person_link_id")
      .notNull()
      .references(() => folkPeopleLink.id),
    responseStatus: text("response_status")
      .$type<
        | "provisional"
        | "no_response"
        | "accepted"
        | "maybe"
        | "interested_next_time"
        | "declined"
      >()
      .notNull()
      .default("provisional"),
    attendanceOutcome: text("attendance_outcome")
      .$type<"pending" | "attended" | "cancelled_in_advance" | "no_show">()
      .notNull()
      .default("pending"),
    waitlistStatus: text("waitlist_status")
      .$type<"none" | "waitlisted" | "offered_place" | "confirmed_replacement">()
      .notNull()
      .default("none"),
    chaseStatus: text("chase_status").notNull().default("none"),
    inviteChannel: text("invite_channel").$type<
      "email" | "linkedin" | "phone" | "in_person" | "other"
    >(),
    emailBounced: boolean("email_bounced").notNull().default(false),
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    lastChasedAt: timestamp("last_chased_at", { withTimezone: true }),
    carriedForwardFromEventId: uuid("carried_forward_from_event_id").references(
      () => breakfastEvents.id,
    ),
    carryForwardReason: text("carry_forward_reason"),
    carryForwardLocales: jsonb("carry_forward_locales").$type<string[]>(),
    dietaryNotes: text("dietary_notes"),
    specialRequests: text("special_requests"),
    earlyDepartureNote: text("early_departure_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("breakfast_invitations_event_person_uidx").on(
      table.eventId,
      table.folkPersonLinkId,
    ),
  ],
);

export const breakfastInvitationHistory = pgTable("breakfast_invitation_history", {
  id: uuid("id").defaultRandom().primaryKey(),
  invitationId: uuid("invitation_id")
    .notNull()
    .references(() => breakfastInvitations.id, { onDelete: "cascade" }),
  changedByUserId: uuid("changed_by_user_id").references(() => users.id),
  previousResponseStatus: text("previous_response_status"),
  newResponseStatus: text("new_response_status"),
  previousAttendanceOutcome: text("previous_attendance_outcome"),
  newAttendanceOutcome: text("new_attendance_outcome"),
  previousWaitlistStatus: text("previous_waitlist_status"),
  newWaitlistStatus: text("new_waitlist_status"),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const localeCarryForwardQueue = pgTable(
  "locale_carry_forward_queue",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    locale: text("locale").notNull(),
    folkPersonLinkId: uuid("folk_person_link_id")
      .notNull()
      .references(() => folkPeopleLink.id),
    sourceEventId: uuid("source_event_id")
      .notNull()
      .references(() => breakfastEvents.id, { onDelete: "cascade" }),
    reason: text("reason")
      .$type<"responded_could_not_attend" | "manual_queue">()
      .notNull()
      .default("responded_could_not_attend"),
    consumedByEventId: uuid("consumed_by_event_id").references(
      () => breakfastEvents.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("locale_carry_forward_queue_uidx").on(
      table.locale,
      table.folkPersonLinkId,
      table.sourceEventId,
    ),
  ],
);

export const breakfastFeedback = pgTable("breakfast_feedback", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => breakfastEvents.id, { onDelete: "cascade" }),
  recordedByUserId: uuid("recorded_by_user_id").references(() => users.id),
  category: text("category")
    .$type<"event" | "format" | "venue" | "attendee_mix" | "content">()
    .notNull()
    .default("event"),
  summary: text("summary").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const breakfastReferrals = pgTable("breakfast_referrals", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => breakfastEvents.id, { onDelete: "cascade" }),
  referredByFolkPersonLinkId: uuid("referred_by_folk_person_link_id").references(
    () => folkPeopleLink.id,
  ),
  referredName: text("referred_name").notNull(),
  referredCompany: text("referred_company"),
  referredRole: text("referred_role"),
  referredEmail: text("referred_email"),
  status: text("status")
    .$type<"new" | "researching" | "added_to_folk" | "invited" | "dismissed">()
    .notNull()
    .default("new"),
  notes: text("notes"),
  createdByUserId: uuid("created_by_user_id").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const goldAccounts = pgTable("gold_accounts", {
  id: uuid("id").defaultRandom().primaryKey(),
  folkCompanyLinkId: uuid("folk_company_link_id")
    .notNull()
    .unique()
    .references(() => folkCompaniesLink.id),
  ownerUserId: uuid("owner_user_id")
    .notNull()
    .references(() => users.id),
  status: text("status").$type<"active" | "archived">().notNull().default("active"),
  marketingTeamSize: integer("marketing_team_size"),
  legacySetupNotes: text("legacy_setup_notes"),
  fitNotes: text("fit_notes"),
  holdUntil: timestamp("hold_until", { withTimezone: true }),
  holdReason: text("hold_reason"),
  legacyScoreMetadataJson: jsonb("legacy_score_metadata_json").$type<Record<string, unknown>>(),
  lastInteractionsSyncAt: timestamp("last_interactions_sync_at", { withTimezone: true }),
  lastInteractionsSyncNote: text("last_interactions_sync_note"),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const goldAccountContacts = pgTable("gold_account_contacts", {
  id: uuid("id").defaultRandom().primaryKey(),
  goldAccountId: uuid("gold_account_id")
    .notNull()
    .references(() => goldAccounts.id, { onDelete: "cascade" }),
  folkPersonLinkId: uuid("folk_person_link_id").references(
    () => folkPeopleLink.id,
  ),
  roleCategory: text("role_category")
    .$type<"cmo" | "vp_marketing" | "marketing_director" | "marketing_ops" | "other">()
    .notNull(),
  isPrimaryDecisionMaker: boolean("is_primary_decision_maker")
    .notNull()
    .default(false),
  coverageStatus: text("coverage_status")
    .$type<"mapped" | "gap" | "former">()
    .notNull()
    .default("mapped"),
  notes: text("notes"),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const accountIntelligence = pgTable("account_intelligence", {
  id: uuid("id").defaultRandom().primaryKey(),
  goldAccountId: uuid("gold_account_id")
    .notNull()
    .references(() => goldAccounts.id, { onDelete: "cascade" }),
  dimension: text("dimension")
    .$type<"team" | "process" | "data" | "tech">()
    .notNull(),
  summary: text("summary").notNull(),
  factType: text("fact_type")
    .$type<"verified" | "interpretation" | "unknown">()
    .notNull()
    .default("verified"),
  evidenceDate: timestamp("evidence_date", { withTimezone: true }),
  observedAt: timestamp("observed_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  sourceUrl: text("source_url"),
  sourceNote: text("source_note"),
  recordedByUserId: uuid("recorded_by_user_id").references(() => users.id),
  recordedByAgentId: uuid("recorded_by_agent_id").references(
    () => agentIdentities.id,
  ),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const buyingSignals = pgTable("buying_signals", {
  id: uuid("id").defaultRandom().primaryKey(),
  goldAccountId: uuid("gold_account_id")
    .notNull()
    .references(() => goldAccounts.id, { onDelete: "cascade" }),
  signalType: text("signal_type")
    .$type<
      | "leadership_change"
      | "funding"
      | "consolidation"
      | "integration"
      | "acquisition"
      | "other"
    >()
    .notNull(),
  title: text("title").notNull(),
  details: text("details"),
  factType: text("fact_type")
    .$type<"verified" | "interpretation" | "unknown">()
    .notNull()
    .default("verified"),
  signalDate: timestamp("signal_date", { withTimezone: true }),
  observedAt: timestamp("observed_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  sourceUrl: text("source_url"),
  sourceNote: text("source_note"),
  recordedByUserId: uuid("recorded_by_user_id").references(() => users.id),
  supersededAt: timestamp("superseded_at", { withTimezone: true }),
  supersededReason: text("superseded_reason"),
  supersededBySignalId: uuid("superseded_by_signal_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const outreachActivities = pgTable(
  "outreach_activities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    goldAccountId: uuid("gold_account_id").references(() => goldAccounts.id),
    breakfastEventId: uuid("breakfast_event_id").references(() => breakfastEvents.id),
    warmListItemId: uuid("warm_list_item_id").references(
      (): AnyPgColumn => warmListItems.id,
      { onDelete: "set null" },
    ),
    companyLinkIdAtTime: uuid("company_link_id_at_time").references(
      () => folkCompaniesLink.id,
      { onDelete: "set null" },
    ),
    folkPersonLinkId: uuid("folk_person_link_id").references(() => folkPeopleLink.id),
    channel: text("channel")
      .$type<"email" | "linkedin" | "postcard" | "call" | "meeting" | "other">()
      .notNull(),
    direction: text("direction").$type<"outbound" | "inbound" | "note">().notNull(),
    ownerUserId: uuid("owner_user_id").references(() => users.id),
    actorAgentId: uuid("actor_agent_id").references(() => agentIdentities.id),
    conversationKey: text("conversation_key"),
    replyToActivityId: uuid("reply_to_activity_id"),
    subject: text("subject"),
    bodyPreview: text("body_preview"),
    sourceSystem: text("source_system")
      .$type<"folk_gmail" | "folk_logged" | "tracker_manual" | "agent">()
      .notNull(),
    folkInteractionId: text("folk_interaction_id").unique(),
    idempotencyKey: text("idempotency_key").unique(),
    executionStatus: text("execution_status")
      .$type<"logged" | "sent" | "failed" | "outcome_unknown">()
      .notNull()
      .default("logged"),
    activitySubtype: text("activity_subtype").$type<
      | "genuine"
      | "auto_reply"
      | "bounce"
      | "uncertain"
      | "meeting_invitation"
      | "meeting_scheduled"
      | "meeting_accepted"
      | "meeting_cancelled"
      | "meeting_held"
      | "meeting_attendance_unknown"
    >(),
    visibilityRestricted: boolean("visibility_restricted").notNull().default(false),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("outreach_activities_occurred_at_idx").on(table.occurredAt),
    index("outreach_activities_person_occurred_idx").on(
      table.folkPersonLinkId,
      table.occurredAt,
    ),
  ],
);

export const outreachActivityParticipants = pgTable(
  "outreach_activity_participants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => outreachActivities.id, { onDelete: "cascade" }),
    folkPersonLinkId: uuid("folk_person_link_id")
      .notNull()
      .references(() => folkPeopleLink.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("outreach_activity_participants_uidx").on(
      table.activityId,
      table.folkPersonLinkId,
    ),
    index("outreach_activity_participants_person_idx").on(table.folkPersonLinkId),
  ],
);

export const followUpActions = pgTable(
  "follow_up_actions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    goldAccountId: uuid("gold_account_id").references(() => goldAccounts.id),
    breakfastEventId: uuid("breakfast_event_id").references(() => breakfastEvents.id),
    folkPersonLinkId: uuid("folk_person_link_id").references(() => folkPeopleLink.id),
    activityId: uuid("activity_id").references(() => outreachActivities.id),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id),
    title: text("title").notNull(),
    notes: text("notes"),
    dueDate: timestamp("due_date", { withTimezone: true }).notNull(),
    status: text("status")
      .$type<"open" | "needs_review" | "completed" | "cancelled">()
      .notNull()
      .default("open"),
    flaggedByReplyActivityId: uuid("flagged_by_reply_activity_id").references(
      () => outreachActivities.id,
    ),
    snoozeHistoryJson: jsonb("snooze_history_json")
      .$type<SnoozeHistoryEntry[]>()
      .notNull()
      .default([]),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("follow_up_actions_due_date_idx").on(table.dueDate)],
);

export const changeProposals = pgTable("change_proposals", {
  id: uuid("id").defaultRandom().primaryKey(),
  targetSystem: text("target_system").$type<"folk" | "tracker">().notNull(),
  entityType: text("entity_type")
    .$type<"person" | "company" | "gold_account" | "breakfast_event">()
    .notNull(),
  entityId: text("entity_id").notNull(),
  folkRecordId: text("folk_record_id"),
  proposedByAgentId: uuid("proposed_by_agent_id").references(() => agentIdentities.id),
  proposedByUserId: uuid("proposed_by_user_id").references(() => users.id),
  summary: text("summary").notNull(),
  proposedChangesJson: jsonb("proposed_changes_json")
    .$type<Record<string, unknown>>()
    .notNull(),
  baseSnapshotJson: jsonb("base_snapshot_json")
    .$type<Record<string, unknown>>()
    .notNull(),
  payloadHash: text("payload_hash").notNull(),
  sourceUrl: text("source_url"),
  sourceNote: text("source_note"),
  factType: text("fact_type")
    .$type<"verified" | "interpretation" | "unknown">()
    .notNull()
    .default("verified"),
  evidenceDate: timestamp("evidence_date", { withTimezone: true }),
  observedAt: timestamp("observed_at", { withTimezone: true }).defaultNow().notNull(),
  status: text("status")
    .$type<
      "pending_review" | "approved" | "rejected" | "conflict" | "applied" | "failed"
    >()
    .notNull()
    .default("pending_review"),
  reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewNote: text("review_note"),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  applyError: text("apply_error"),
  idempotencyKey: text("idempotency_key").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const messageApprovals = pgTable("message_approvals", {
  id: uuid("id").defaultRandom().primaryKey(),
  goldAccountId: uuid("gold_account_id").references(() => goldAccounts.id),
  breakfastEventId: uuid("breakfast_event_id").references(() => breakfastEvents.id),
  folkPersonLinkId: uuid("folk_person_link_id").references(() => folkPeopleLink.id),
  senderUserId: uuid("sender_user_id")
    .notNull()
    .references(() => users.id),
  recipientName: text("recipient_name").notNull(),
  recipientAddress: text("recipient_address").notNull(),
  channel: text("channel").$type<"email" | "linkedin" | "other">().notNull(),
  subject: text("subject"),
  body: text("body").notNull(),
  contentHash: text("content_hash").notNull(),
  proposedByAgentId: uuid("proposed_by_agent_id").references(() => agentIdentities.id),
  proposedByUserId: uuid("proposed_by_user_id").references(() => users.id),
  status: text("status")
    .$type<
      | "draft"
      | "awaiting_approval"
      | "approved"
      | "rejected"
      | "sent"
      | "failed"
      | "outcome_unknown"
    >()
    .notNull()
    .default("awaiting_approval"),
  approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvalTokenHash: text("approval_token_hash"),
  executionIdempotencyKey: text("execution_idempotency_key").unique(),
  executedAt: timestamp("executed_at", { withTimezone: true }),
  executionNote: text("execution_note"),
  linkedActivityId: uuid("linked_activity_id").references(() => outreachActivities.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const warmListItems = pgTable(
  "warm_list_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    folkPersonLinkId: uuid("folk_person_link_id").references(
      () => folkPeopleLink.id,
      { onDelete: "set null" },
    ),
    fullName: text("full_name").notNull(),
    companyOrRole: text("company_or_role"),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    sharedWithBothFounders: boolean("shared_with_both_founders")
      .notNull()
      .default(false),
    relationshipType: text("relationship_type")
      .$type<"lead" | "partner">()
      .notNull()
      .default("lead"),
    temperature: text("temperature")
      .$type<"hot" | "warm" | "cold">()
      .notNull()
      .default("warm"),
    status: text("status")
      .$type<"active" | "waiting" | "parked" | "converted">()
      .notNull()
      .default("active"),
    nextFollowUpDate: timestamp("next_follow_up_date", { withTimezone: true }),
    nextAction: text("next_action"),
    lastTouchpointSummary: text("last_touchpoint_summary"),
    notes: text("notes"),
    agentBriefingNote: text("agent_briefing_note"),
    agentBriefingUpdatedAt: timestamp("agent_briefing_updated_at", {
      withTimezone: true,
    }),
    lastContactedAt: timestamp("last_contacted_at", { withTimezone: true }),
    reconciliationKeepUnlinked: boolean("reconciliation_keep_unlinked")
      .notNull()
      .default(false),
    reconciliationDismissedFolkIds: jsonb("reconciliation_dismissed_folk_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("warm_list_owner_idx").on(table.ownerUserId),
    index("warm_list_status_idx").on(table.status),
    index("warm_list_due_idx").on(table.nextFollowUpDate),
    index("warm_list_folk_person_idx").on(table.folkPersonLinkId),
  ],
);

export const warningAcknowledgements = pgTable(
  "warning_acknowledgements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    scopeKey: text("scope_key").notNull(),
    warningCode: text("warning_code").notNull(),
    fingerprint: text("fingerprint").notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("warning_acknowledgements_uidx").on(
      table.userId,
      table.scopeKey,
      table.warningCode,
      table.fingerprint,
    ),
  ],
);

export const weeklyCommitments = pgTable("weekly_commitments", {
  id: uuid("id").defaultRandom().primaryKey(),
  week: text("week").notNull(),
  ownerId: uuid("owner_id").notNull().references(() => users.id),
  source: text("source").notNull(),
  sourceId: uuid("source_id"),
  subject: text("subject").notNull(),
  action: text("action").notNull(),
  outcome: text("outcome").notNull(),
  researchOutcome: text("research_outcome"),
  status: text("status").notNull().default("open"),
  opportunityFingerprint: text("opportunity_fingerprint"),
  reviewOn: text("review_on"),
  evidence: text("evidence").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  uniqueIndex("weekly_source_once").on(t.week, t.source, t.sourceId),
  index("weekly_by_owner").on(t.week, t.ownerId),
]);

export interface ProspectAssessment {
  company?: {
    division: string;
    decisionMakerId?: string;
    remit: "confirmed" | "unverified" | "different_division";
    remitEvidence: string;
  };
  signal?: "job_move" | "reconnection" | "commercial";
  observedAt: string;
  summary: string;
  interpretation?: string;
  themes: string[];
  commentAngle?: string;
}

// The prospect key is a tracker ID with an explicit company:, person: or warm: namespace.
// This keeps provisional Warm records distinct until a founder links them.
export const prospectFindings = pgTable("prospect_findings", {
  id: uuid("id").defaultRandom().primaryKey(),
  prospectId: text("prospect_id").notNull(),
  sourceKey: text("source_key").notNull(),
  sourceUrl: text("source_url").notNull(),
  kind: text("kind").notNull(),
  author: text("author").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
  relevantUntil: timestamp("relevant_until", { withTimezone: true }).notNull(),
  firstAgentId: uuid("first_agent_id").notNull().references(() => agentIdentities.id),
  assessments: jsonb("assessments").$type<Record<string, ProspectAssessment>>().notNull(),
  createdAt: timestamp("created_at", {withTimezone:true}).defaultNow().notNull(),
}, t => [
  uniqueIndex("prospect_source_once").on(t.prospectId,t.sourceKey),
  index("prospect_engagement_window").on(t.relevantUntil),
]);

export const prospectChecks = pgTable("prospect_checks", {
  id: uuid("id").defaultRandom().primaryKey(),
  prospectId: text("prospect_id").notNull(),
  agentId: uuid("agent_id").notNull().references(() => agentIdentities.id),
  channel: text("channel").notNull(),
  runId: text("run_id").notNull(),
  status: text("status").notNull(),
  findingCount: integer("finding_count").notNull(),
  note: text("note"),
  checkedAt: timestamp("checked_at", {withTimezone:true}).notNull(),
  recordedAt: timestamp("recorded_at", {withTimezone:true}).defaultNow().notNull(),
}, t => [
  uniqueIndex("prospect_check_once").on(t.agentId,t.prospectId,t.channel,t.runId),
  index("prospect_last_check").on(t.prospectId,t.channel,t.checkedAt),
]);

export const prospectFindingPreferences = pgTable(
  "prospect_finding_preferences",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    findingId: uuid("finding_id").notNull().references(() => prospectFindings.id, { onDelete: "cascade" }),
    decision: text("decision").$type<"saved" | "dismissed">().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("prospect_preference_once").on(t.userId,t.findingId)],
);

export const opportunityDecisions = pgTable("opportunity_decisions", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fingerprint: text("fingerprint").notNull(),
  decision: text("decision").$type<"review" | "confirmed" | "later" | "dismissed" | "addressed">().notNull(),
  reviewOn: text("review_on"),
  action: text("action"),
  outcome: text("outcome"),
  ownerId: uuid("owner_id").references(() => users.id),
  revision: integer("revision").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("opportunity_founder_evidence").on(t.userId,t.fingerprint)]);

export interface PublicBriefSnapshotCard {
  id: string;
  tag: string;
  title: string;
  responseMode: "reaction" | "open_answer";
  leadText: string;
  hunchText?: string;
}

export interface PublicBriefSnapshotSource {
  marker: string;
  label: string;
  url: string;
}

export interface PublicBriefSnapshot {
  company: string;
  shortCompany: string;
  recipientName: string;
  role: string;
  senderName: string;
  senderEmail: string;
  headline: string;
  openingPrimary: string;
  openingSecondary: string;
  cards: PublicBriefSnapshotCard[];
  sources: PublicBriefSnapshotSource[];
  chatOpeningMessage: string;
  starterChips: Array<{
    intent: "Set us straight" | "Add context" | "Ask a question";
    prompt: string;
  }>;
  proofHeading: string;
  proofBody: string;
  sixWeekSteps: Array<{
    label: string;
    title: string;
    detail: string;
  }>;
  showBreakfastCta: boolean;
  closeNote?: string;
}

export const publicBriefs = pgTable(
  "public_briefs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    opaqueSlug: text("opaque_slug").notNull().unique(),
    previewSlug: text("preview_slug").unique(),
    goldAccountId: uuid("gold_account_id").references(() => goldAccounts.id, {
      onDelete: "set null",
    }),
    warmListItemId: uuid("warm_list_item_id").references(
      () => warmListItems.id,
      { onDelete: "set null" },
    ),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    companyName: text("company_name").notNull(),
    recipientName: text("recipient_name").notNull(),
    status: text("status")
      .$type<"draft" | "published" | "paused">()
      .notNull()
      .default("draft"),
    publishedRevision: integer("published_revision").notNull().default(0),
    publishedSnapshotJson: jsonb("published_snapshot_json").$type<PublicBriefSnapshot | null>(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedByUserId: uuid("published_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    pausedReason: text("paused_reason"),
    staleAfterAt: timestamp("stale_after_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("public_briefs_status_idx").on(table.status),
    index("public_briefs_gold_account_idx").on(table.goldAccountId),
    index("public_briefs_warm_list_idx").on(table.warmListItemId),
  ],
);

export const publicBriefResponses = pgTable(
  "public_brief_responses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    briefId: uuid("brief_id")
      .notNull()
      .references(() => publicBriefs.id, { onDelete: "cascade" }),
    publishedRevision: integer("published_revision").notNull(),
    kind: text("kind")
      .$type<"card_reaction" | "open_answer" | "message" | "breakfast_interest">()
      .notNull(),
    cardId: text("card_id"),
    cardTitle: text("card_title"),
    reaction: text("reaction").$type<
      "spot_on" | "not_quite" | "different_priority"
    >(),
    comment: text("comment"),
    responderName: text("responder_name"),
    responderEmail: text("responder_email"),
    payloadJson: jsonb("payload_json").$type<Record<string, unknown> | null>(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    reviewStatus: text("review_status")
      .$type<"new" | "reviewed" | "dismissed">()
      .notNull()
      .default("new"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("public_brief_responses_review_idx").on(
      table.reviewStatus,
      table.createdAt,
    ),
    index("public_brief_responses_brief_idx").on(table.briefId),
  ],
);
