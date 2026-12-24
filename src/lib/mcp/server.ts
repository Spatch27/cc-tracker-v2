import { applyAgentUpdate, approvalProperty, approvalSchema, reviewArgs, reviewBreakfastReply } from "./breakfast-review";
import { pendingReplies, replyAnswers, pendingMessage, pauseMessage } from "@/lib/breakfasts/replies";
import { and, desc, eq, gte, inArray, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { weeklyTools, runWeeklyTool } from "./weekly-tools";
import { prospectTools } from "./prospect-tools";
import { runProspectTool } from "@/lib/prospects/intelligence";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { createFolkClientFromEnv } from "@/lib/folk/client";
import {
  flagActionsForInboundReply,
  snoozeFollowUpAction,
} from "@/lib/actions/follow-ups";
import {
  verifyAgentPermissions,
  type AgentIdentityRecord,
} from "@/lib/agent-auth";
import type { AgentScope } from "@/lib/agent-scopes";
import {
  advanceBreakfastInvitationForSentMessage,
} from "@/lib/breakfasts/mutations";
import { buildBreakfastPrereadContext } from "@/lib/breakfasts/preread";
import {
  listBreakfastsSummary,
  loadFullBreakfastWorkspace,
} from "@/lib/breakfasts/queries";
import {
  computeInviteeLastActivityAt,
  deriveChaseCount,
  evaluateBreakfastChaseSchedule,
} from "@/lib/breakfasts/rules";
import {
  getGoldAccountsNextActions,
  listGoldAccountsSummary,
  loadGoldAccountWorkspace,
} from "@/lib/gold-lists/queries";
import {
  mapContactToGoldAccount,
  mutateGoldAccountContact,
  recordGoldAccountIntel,
  recordGoldAccountSignal,
  setGoldAccountHold,
  supersedeGoldAccountSignal,
} from "@/lib/gold-lists/mutations";
import { recordAuditEvent } from "@/lib/governance/audit";
import {
  findBouncedEmailBlock,
  findSuppressedRecipient,
  formatBouncedEmailError,
  formatDoNotContactError,
} from "@/lib/governance/do-not-contact";
import { ensureActivityParticipant } from "@/lib/gold-lists/sync-interactions";
import { inferLoggedActivitySubtype } from "@/lib/gold-lists/rules";
import { isSubstantiveInboundActivity } from "@/lib/relationships/meaningful-activity";
import {
  createDrizzleMessageStore,
  MessageGovernanceService,
} from "@/lib/governance/messages";
import {
  createDrizzleProposalStore,
  ProposalGovernanceService,
} from "@/lib/governance/proposals";
import { ensureAllowlistedFounders } from "@/lib/founders";
import {
  createWarmListItem,
  updateWarmListItem,
} from "@/lib/warm-list/mutations";
import { listWarmListItems } from "@/lib/warm-list/queries";
import { runFullWarmFolkReconciliation } from "@/lib/warm-list/reconcile-folk";
import { normalizeWarmName } from "@/lib/warm-list/rules";
import { loadContactFullHistory } from "@/lib/contacts/queries";
import { loadCompanyRelationshipContext } from "@/lib/relationships/company-profile";
import {
  loadBatchContactRelationshipWarnings,
  loadContactRelationshipWarnings,
  type RelationshipWarning,
} from "@/lib/relationships/warnings";
import { getWeeklyBriefingData } from "@/lib/weekly-briefing";

export type AdvisoryWarningsStatus =
  | "evaluated"
  | "skipped_unlinked"
  | "evaluation_failed";

export interface AdvisoryWarningsEvaluation {
  advisoryWarnings: RelationshipWarning[];
  advisoryWarningsStatus: AdvisoryWarningsStatus;
  advisoryWarningsError: string | null;
}

export async function evaluateMcpAdvisoryWarnings(
  db: ReturnType<typeof getDb>,
  params: {
    folkPersonLinkId: string | null | undefined;
    viewingFounderId: string;
    intendedChannel?: string | null;
    intendedRecipientAddress?: string | null;
    intendedBreakfastEventId?: string | null;
  },
): Promise<AdvisoryWarningsEvaluation> {
  if (!params.folkPersonLinkId) {
    return {
      advisoryWarnings: [],
      advisoryWarningsStatus: "skipped_unlinked",
      advisoryWarningsError: null,
    };
  }
  try {
    const warnRes = await loadContactRelationshipWarnings(db, {
      folkPersonLinkId: params.folkPersonLinkId,
      viewingFounderId: params.viewingFounderId,
      intendedChannel: params.intendedChannel ?? null,
      intendedRecipientAddress: params.intendedRecipientAddress ?? null,
      intendedBreakfastEventId: params.intendedBreakfastEventId ?? null,
    });
    return {
      advisoryWarnings: warnRes.warnings,
      advisoryWarningsStatus: "evaluated",
      advisoryWarningsError: null,
    };
  } catch (err) {
    return {
      advisoryWarnings: [],
      advisoryWarningsStatus: "evaluation_failed",
      advisoryWarningsError:
        err instanceof Error
          ? err.message
          : "Failed to evaluate relationship warnings",
    };
  }
}

export interface McpToolDefinition {
  name: string;
  description: string;
  requiredScope: AgentScope;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {name:"get_agent_access",description:"Check the connected agent name, permission scopes and founder restriction before planning. No token is returned.",requiredScope:"read:context",inputSchema:{type:"object",properties:{}}},
  ...weeklyTools,
  ...prospectTools,
  {
    name: "list_breakfasts",
    description:
      "List CMO Breakfast events with locale, dates, venue, guest capacity metrics, and invitee counts.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        locale: { type: "string", description: "Optional locale filter (e.g. London, Bristol, Exeter)." },
      },
    },
  },
  {
    name: "get_breakfast_preread_context",
    description:
      "Retrieve structured guest, company, host, capacity, timing notes, and formatted markdown context for Ben's Claude breakfast preread workflow (confirmed and waitlisted guests only).",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "string", description: "UUID of the breakfast event." },
      },
      required: ["eventId"],
    },
  },
  {
    name: "list_breakfast_invitees",
    description:
      "List every invitee on a CMO Breakfast event (all statuses: provisional, no_response, accepted, maybe, interested_next_time, declined) with Folk link IDs, chase count, carry-forward reason/locales, last activity date and replyReview.version for founder-instructed reviews.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "string", description: "UUID of the breakfast event." },
      },
      required: ["eventId"],
    },
  },
  {
    name: "list_gold_accounts",
    description:
      "List active and archived Gold List accounts across both founders with owner quotas and open action counts.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        ownerUserId: { type: "string", description: "Optional founder user UUID filter." },
        ownerEmail: { type: "string", description: "Optional founder email filter." },
      },
    },
  },
  {
    name: "get_gold_account_context",
    description:
      "Load full Gold account workspace: linked Folk company, decision-makers, Team/Process/Data/Tech intelligence, buying signals, outreach timeline, and follow-up actions.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        goldAccountId: { type: "string", description: "UUID of the Gold account." },
      },
      required: ["goldAccountId"],
    },
  },
  {
    name: "get_next_actions",
    description:
      "Return ranked Gold List accounts that need attention next (reply reviews, overdue actions, missing contacts, new leaders, stale outreach/verification checks, breakfast fits, and T/P/D/T gaps), automatically excluding held accounts unless includeOnHold is true.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        ownerUserId: { type: "string", description: "Optional founder user UUID filter." },
        ownerEmail: { type: "string", description: "Optional founder email filter." },
        includeOnHold: { type: "boolean", description: "Include held accounts without replies (default false)." },
        onlyStale: { type: "boolean", description: "Only return accounts unverified or verified >= 30 days ago." },
        limit: { type: "integer", description: "Max accounts to return (1-100, default 20)." },
      },
    },
  },
  {
    name: "submit_research_proposal",
    description:
      "Submit proposed Folk CRM identity updates (or new Folk person records) with evidence, source URL/note, and base snapshot into pending_review. Never writes directly to Folk. Keep Folk strictly for identity/CRM fields: person updates (firstName, lastName, jobTitle, emails, urls/LinkedIn, companies), company updates (name, urls, industries), new person creation (firstName, lastName, fullName, jobTitle, emails, urls, companies, groups). Do NOT propose Folk description/note edits for research findings, signals, T/P/D/T intel, or talking points — write those autonomously in the tracker via add_gold_account_signal, batch_add_signals, add_gold_account_intel, batch_add_intel, update_gold_account_contact, update_breakfast_invitee, or upsert_warm_list_item / update_warm_list_item.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        targetSystem: { type: "string", enum: ["folk", "tracker"] },
        entityType: {
          type: "string",
          enum: ["person", "company", "gold_account", "breakfast_event"],
        },
        entityId: { type: "string" },
        folkRecordId: { type: "string" },
        summary: { type: "string" },
        proposedChangesJson: { type: "object" },
        baseSnapshotJson: { type: "object" },
        sourceUrl: { type: "string" },
        sourceNote: { type: "string" },
        factType: { type: "string", enum: ["verified", "interpretation", "unknown"] },
        evidenceDate: { type: "string" },
        idempotencyKey: { type: "string" },
      },
      required: ["targetSystem", "entityType", "entityId", "summary", "proposedChangesJson"],
    },
  },
  {
    name: "review_breakfast_reply",
    description: "Record only the founder’s explicitly requested RSVP for a pending reply. Read list_breakfast_invitees first. manual_review keeps chases paused. Without an instruction use propose_invitee_status_change. No sends or Folk updates.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      required: ["eventId", "invitationId", "decision", "approval"],
      properties: {
        eventId: { type: "string" }, invitationId: { type: "string" },
        decision: { type: "string", enum: reviewArgs.shape.decision.options },
        approval: approvalProperty,
        carryForwardReason: { type: "string" },
        carryForwardLocales: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "update_breakfast_invitee",
    description:
      "Directly update a breakfast invitee's responseStatus, chaseStatus, carryForwardReason, carryForwardLocales, or notes in the tracker. A pending reply requires per-invitation approval and responseStatus only, with optional carry-forward details. Tracker-only: never modifies Folk CRM. Enforces capacity/waitlist and Do Not Contact rules and records history & audit logs.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "string", description: "UUID of the breakfast event." },
        invitationId: { type: "string", description: "UUID of the invitation row." },
        approval: approvalProperty,
        responseStatus: {
          type: "string",
          enum: [
            "provisional",
            "no_response",
            "accepted",
            "maybe",
            "interested_next_time",
            "declined",
          ],
        },
        chaseStatus: {
          type: "string",
          enum: ["none", "invited", "chased_1", "chased_2", "final_chase"],
          description: "Invite/chase stage for this invitee.",
        },
        inviteChannel: {
          type: ["string", "null"],
          enum: ["email", "linkedin", "phone", "in_person", "other", null],
          description: "Channel used for the latest valid invitation.",
        },
        emailBounced: {
          type: "boolean",
          description: "True if email delivery to this contact bounced.",
        },
        recordBouncedAttempt: {
          type: "boolean",
          description:
            "Set true to log a bounced email attempt without counting it as a sent invitation or triggering a chase.",
        },
        invitedAt: {
          type: ["string", "null"],
          description: "Optional ISO timestamp when initial invite was sent.",
        },
        lastChasedAt: {
          type: ["string", "null"],
          description: "Optional ISO timestamp when latest chase was sent.",
        },
        carryForwardReason: {
          type: "string",
          description: "Optional free-text reason when status is interested_next_time.",
        },
        carryForwardLocales: {
          type: "array",
          items: { type: "string" },
          description: "Optional list of cities (e.g. [\"Bristol\", \"London\"]) for carry-forward.",
        },
        notes: {
          type: "string",
          description: "Optional short invitee note shown on the breakfast row.",
        },
        sourceNote: {
          type: "string",
          description: "Optional explanation recorded in the invitee's change history.",
        },
      },
      required: ["eventId", "invitationId"],
    },
  },
  {
    name: "batch_update_breakfast_invitees",
    description:
      "Directly update multiple invitees on a single breakfast event in one call (up to 50). A pending reply requires per-invitation approval and responseStatus only, with optional carry-forward details. Tracker-only: never modifies Folk CRM. Enforces capacity/waitlist and Do Not Contact rules sequentially and records history & audit logs.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "string", description: "UUID of the breakfast event." },
        updates: {
          type: "array",
          maxItems: 50,
          items: {
            type: "object",
            properties: {
              invitationId: { type: "string" },
              approval: approvalProperty,
              responseStatus: {
                type: "string",
                enum: [
                  "provisional",
                  "no_response",
                  "accepted",
                  "maybe",
                  "interested_next_time",
                  "declined",
                ],
              },
              chaseStatus: {
                type: "string",
                enum: ["none", "invited", "chased_1", "chased_2", "final_chase"],
              },
              inviteChannel: {
                type: ["string", "null"],
                enum: ["email", "linkedin", "phone", "in_person", "other", null],
              },
              emailBounced: { type: "boolean" },
              recordBouncedAttempt: { type: "boolean" },
              invitedAt: { type: ["string", "null"] },
              lastChasedAt: { type: ["string", "null"] },
              carryForwardReason: { type: "string" },
              carryForwardLocales: { type: "array", items: { type: "string" } },
              notes: { type: "string" },
              sourceNote: { type: "string" },
            },
            required: ["invitationId"],
          },
        },
      },
      required: ["eventId", "updates"],
    },
  },
  {
    name: "propose_invitee_status_change",
    description:
      "Queue a proposed breakfast invitee response or chase change into the Review Queue (for human approval before applying; pending replies stay paused until the founder approves and applies the outcome in /reviews).",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "string", description: "UUID of the breakfast event." },
        invitationId: { type: "string", description: "UUID of the invitation row." },
        responseStatus: {
          type: "string",
          enum: [
            "provisional",
            "no_response",
            "accepted",
            "maybe",
            "interested_next_time",
            "declined",
          ],
        },
        chaseStatus: {
          type: "string",
          enum: ["none", "invited", "chased_1", "chased_2", "final_chase"],
        },
        carryForwardReason: {
          type: "string",
          description: "Optional free-text reason when status is interested_next_time.",
        },
        carryForwardLocales: {
          type: "array",
          items: { type: "string" },
          description: "Optional list of cities (e.g. [\"Bristol\", \"London\"]) for carry-forward.",
        },
        evidenceDate: { type: "string" },
        sourceNote: { type: "string" },
        sourceUrl: { type: "string" },
        factType: { type: "string", enum: ["verified", "interpretation"] },
        idempotencyKey: { type: "string" },
      },
      required: ["eventId", "invitationId"],
    },
  },
  {
    name: "update_gold_account_contact",
    description:
      "Update a mapped Gold List contact in the tracker (e.g. mark Former when someone has left the company, change roleCategory, or edit notes), add a missing role Gap, or stamp lastVerifiedAt ('verify'). Tracker-only: never modifies Folk CRM. Records full audit logs.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        goldAccountId: { type: "string", description: "UUID of the Gold List account." },
        operation: {
          type: "string",
          enum: ["update", "add_gap", "verify"],
          description: "Defaults to 'update'. Use 'add_gap' for an unmapped role gap, or 'verify' to stamp lastVerifiedAt after confirming details are current.",
        },
        contactId: {
          type: "string",
          description: "UUID of the goldAccountContacts row (from get_gold_account_context.contacts[].id).",
        },
        folkPersonLinkId: {
          type: "string",
          description: "Optional folkPersonLinkId if contactId is not known.",
        },
        coverageStatus: {
          type: "string",
          enum: ["mapped", "gap", "former"],
          description: "Set to 'former' when the person has left this company.",
        },
        roleCategory: {
          type: "string",
          enum: ["cmo", "vp_marketing", "marketing_director", "marketing_ops", "other"],
        },
        isPrimaryDecisionMaker: { type: "boolean" },
        notes: { type: "string", description: "Short role/status note stored on this Gold List contact." },
        sourceNote: { type: "string", description: "Optional source/audit note explaining the change." },
      },
      required: ["goldAccountId"],
    },
  },
  {
    name: "add_gold_account_signal",
    description:
      "Record a buying signal (e.g. leadership_change, funding, consolidation, acquisition) on a Gold List account in the tracker, deduplicating identical titles. Tracker-only: never modifies Folk CRM.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        goldAccountId: { type: "string", description: "UUID of the Gold List account." },
        signalType: {
          type: "string",
          enum: [
            "leadership_change",
            "funding",
            "consolidation",
            "integration",
            "acquisition",
            "other",
          ],
        },
        title: { type: "string", description: "Concise headline (e.g. 'Arfan Sabir left N Brown Group')." },
        details: { type: "string", description: "Optional supporting detail." },
        factType: { type: "string", enum: ["verified", "interpretation", "unknown"] },
        signalDate: { type: "string", description: "Optional ISO date string." },
        sourceUrl: { type: "string" },
        sourceNote: { type: "string" },
      },
      required: ["goldAccountId", "signalType", "title"],
    },
  },
  {
    name: "add_gold_account_intel",
    description:
      "Add Team, Process, Data, or Tech intelligence to a Gold List account picture in the tracker, deduplicating identical summaries. Tracker-only: never modifies Folk CRM.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        goldAccountId: { type: "string", description: "UUID of the Gold List account." },
        dimension: { type: "string", enum: ["team", "process", "data", "tech"] },
        summary: { type: "string", description: "Concise intelligence note." },
        factType: { type: "string", enum: ["verified", "interpretation", "unknown"] },
        evidenceDate: { type: "string", description: "Optional ISO date string." },
        sourceUrl: { type: "string" },
        sourceNote: { type: "string" },
      },
      required: ["goldAccountId", "dimension", "summary"],
    },
  },
  {
    name: "batch_add_signals",
    description:
      "Record up to 50 buying signals across Gold List accounts in one call, deduplicating identical titles per account and returning per-item results and errors. Tracker-only: never modifies Folk CRM.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: 50,
          items: {
            type: "object",
            properties: {
              goldAccountId: { type: "string" },
              signalType: {
                type: "string",
                enum: [
                  "leadership_change",
                  "funding",
                  "consolidation",
                  "integration",
                  "acquisition",
                  "other",
                ],
              },
              title: { type: "string" },
              details: { type: "string" },
              factType: { type: "string", enum: ["verified", "interpretation", "unknown"] },
              signalDate: { type: "string" },
              sourceUrl: { type: "string" },
              sourceNote: { type: "string" },
            },
            required: ["goldAccountId", "signalType", "title"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    name: "batch_add_intel",
    description:
      "Add up to 50 Team, Process, Data, or Tech intelligence notes across Gold List accounts in one call, deduplicating identical summaries per account and returning per-item results and errors. Tracker-only: never modifies Folk CRM.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: 50,
          items: {
            type: "object",
            properties: {
              goldAccountId: { type: "string" },
              dimension: { type: "string", enum: ["team", "process", "data", "tech"] },
              summary: { type: "string" },
              factType: { type: "string", enum: ["verified", "interpretation", "unknown"] },
              evidenceDate: { type: "string" },
              sourceUrl: { type: "string" },
              sourceNote: { type: "string" },
            },
            required: ["goldAccountId", "dimension", "summary"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    name: "map_contact_to_account",
    description:
      "Map an existing Folk contact (by folkPersonId or folkPersonLinkId) onto a Gold List account in the tracker, or reactivate a Former contact to Mapped. Reads Folk read-only if the person isn't linked locally yet; never writes to Folk.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        goldAccountId: { type: "string", description: "UUID of the Gold List account." },
        folkPersonId: { type: "string", description: "Folk person ID (e.g. per_...)." },
        folkPersonLinkId: { type: "string", description: "Optional local folkPeopleLink UUID." },
        roleCategory: {
          type: "string",
          enum: ["cmo", "vp_marketing", "marketing_director", "marketing_ops", "other"],
        },
        isPrimaryDecisionMaker: { type: "boolean" },
        notes: { type: "string" },
        sourceNote: { type: "string" },
      },
      required: ["goldAccountId", "roleCategory"],
    },
  },
  {
    name: "supersede_gold_account_signal",
    description:
      "Mark an outdated or incorrect buying signal on a Gold List account as superseded while keeping its audit trail (optionally attaching a replacement signal). Tracker-only: never modifies Folk CRM.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        goldAccountId: { type: "string", description: "UUID of the Gold List account." },
        signalId: { type: "string", description: "UUID of the buying signal to supersede." },
        reason: { type: "string", description: "Short explanation of why the old signal is superseded." },
        replacementSignalId: { type: "string", description: "Optional existing signal UUID that replaces this one." },
        replacementSignal: {
          type: "object",
          description: "Optional new signal to record atomically as the replacement.",
          properties: {
            signalType: {
              type: "string",
              enum: [
                "leadership_change",
                "funding",
                "consolidation",
                "integration",
                "acquisition",
                "other",
              ],
            },
            title: { type: "string" },
            details: { type: "string" },
            factType: { type: "string", enum: ["verified", "interpretation", "unknown"] },
            signalDate: { type: "string" },
            sourceUrl: { type: "string" },
            sourceNote: { type: "string" },
          },
          required: ["signalType", "title"],
        },
      },
      required: ["goldAccountId", "signalId", "reason"],
    },
  },
  {
    name: "set_gold_account_hold",
    description:
      "Set or clear a structured hold date (holdUntil) and holdReason on a Gold List account so suggested next moves automatically pause proactive outreach until that date. Pass holdUntil: null to clear the hold. Tracker-only: never modifies Folk CRM.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        goldAccountId: { type: "string", description: "UUID of the Gold List account." },
        holdUntil: {
          type: ["string", "null"],
          description: "ISO date string (e.g. '2027-01-31') or null to clear the hold.",
        },
        holdReason: { type: "string", description: "Short reason (e.g. 'Asked to revisit in January')." },
        sourceNote: { type: "string" },
      },
      required: ["goldAccountId", "holdUntil"],
    },
  },
  {
    name: "list_proposals",
    description:
      "List research and sync proposals in the Review Queue filtered by status, targetSystem, entityType, or creation date.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["pending_review", "approved", "rejected", "conflict", "applied", "failed"],
        },
        targetSystem: { type: "string", enum: ["folk", "tracker"] },
        entityType: {
          type: "string",
          enum: ["person", "company", "gold_account", "breakfast_event"],
        },
        since: { type: "string", description: "Optional ISO timestamp filter (createdAt >= since)." },
        limit: { type: "integer", description: "Max proposals to return (1-100, default 50)." },
      },
    },
  },
  {
    name: "get_proposal_status",
    description:
      "Inspect a research proposal's current review/conflict/applied status and payload hash.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        proposalId: { type: "string" },
      },
      required: ["proposalId"],
    },
  },
  {
    name: "submit_message_draft",
    description:
      "Create an individual outgoing message draft in awaiting_approval status bound by exact SHA-256 content hash. Approval is required before sending.",
    requiredScope: "draft:message",
    inputSchema: {
      type: "object",
      properties: {
        goldAccountId: { type: "string" },
        breakfastEventId: { type: "string" },
        folkPersonLinkId: { type: "string" },
        senderUserId: { type: "string" },
        recipientName: { type: "string" },
        recipientAddress: { type: "string" },
        channel: { type: "string", enum: ["email", "linkedin", "other"] },
        subject: { type: "string" },
        body: { type: "string" },
      },
      required: ["senderUserId", "recipientName", "recipientAddress", "channel", "body"],
    },
  },
  {
    name: "get_message_approval_status",
    description:
      "Check approval state and exact approved content for a message draft. Never exposes plaintext approval tokens.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        messageId: { type: "string" },
      },
      required: ["messageId"],
    },
  },
  {
    name: "report_message_execution",
    description:
      "Report external execution outcome (sent, failed, or outcome_unknown) for an approved message using the single-use approval token and idempotency key.",
    requiredScope: "report:execution",
    inputSchema: {
      type: "object",
      properties: {
        messageId: { type: "string" },
        approvalToken: { type: "string" },
        executionIdempotencyKey: { type: "string" },
        outcome: { type: "string", enum: ["sent", "failed", "outcome_unknown"] },
        executionNote: { type: "string" },
        logActivity: { type: "boolean" },
      },
      required: ["messageId", "approvalToken", "executionIdempotencyKey", "outcome"],
    },
  },
  {
    name: "log_outreach_activity",
    description:
      "Record a manual outreach activity or inbound reply in the tracker with idempotency deduplication.",
    requiredScope: "log:activity",
    inputSchema: {
      type: "object",
      properties: {
        goldAccountId: { type: "string" },
        breakfastEventId: { type: "string" },
        folkPersonLinkId: { type: "string" },
        channel: { type: "string", enum: ["email", "linkedin", "postcard", "call", "meeting", "other"] },
        direction: { type: "string", enum: ["outbound", "inbound", "note"] },
        ownerUserId: { type: "string" },
        conversationKey: { type: "string" },
        subject: { type: "string" },
        bodyPreview: { type: "string" },
        occurredAt: { type: "string" },
        idempotencyKey: { type: "string" },
      },
      required: ["channel", "direction"],
    },
  },
  {
    name: "manage_follow_up_action",
    description:
      "Create, snooze, complete, or reopen a founder-owned follow-up action while preserving snooze history.",
    requiredScope: "manage:actions",
    inputSchema: {
      type: "object",
      properties: {
        operation: { type: "string", enum: ["create", "snooze", "complete", "reopen"] },
        actionId: { type: "string" },
        goldAccountId: { type: "string" },
        breakfastEventId: { type: "string" },
        folkPersonLinkId: { type: "string" },
        ownerUserId: { type: "string" },
        title: { type: "string" },
        notes: { type: "string" },
        dueDate: { type: "string" },
        reason: { type: "string" },
      },
      required: ["operation"],
    },
  },
  {
    name: "get_weekly_briefing",
    description:
      "Return the founder weekly task briefing split into 3 sections: upcoming CMO Breakfasts, pending founder reviews (breakfastReplies, never chase these guests) and weekly chase schedule (breakfastChasesDue), Warm List due/overdue this week (with last touchpoint and agent talking points), and Gold List planned outreach (due actions + priority active accounts with LinkedIn URLs), plus pendingReviewItems (Folk identity proposals waiting for 1-click sign-off in /reviews). Tracker-only: never writes to Folk.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        ownerUserId: { type: "string", description: "Optional founder user UUID filter." },
        ownerEmail: { type: "string", description: "Optional founder email filter." },
      },
    },
  },
  {
    name: "list_warm_list",
    description:
      "List Warm List leads and partners with follow-up dates, due bucket (overdue/due_this_week/upcoming), last synced Folk touchpoint, notes, and agent briefing notes.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        ownerUserId: { type: "string" },
        ownerEmail: { type: "string" },
        status: { type: "string", enum: ["active", "waiting", "parked", "converted", "due", "all"] },
        dueWindow: { type: "string", enum: ["overdue", "this_week", "all"] },
        relationshipType: { type: "string", enum: ["lead", "partner", "all"] },
        temperature: { type: "string", enum: ["hot", "warm", "cold", "all"] },
        search: { type: "string" },
        limit: { type: "integer", description: "Max items to return (1-200, default 100)." },
      },
    },
  },
  {
    name: "upsert_warm_list_item",
    description:
      "Create a Warm List lead/partner item or update an existing match (by id or fullName). Use agentBriefingNote to attach a timely talking point for the founder's weekly briefing. Tracker-only: never modifies Folk.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Optional existing Warm List item UUID to update." },
        folkPersonLinkId: { type: ["string", "null"] },
        fullName: { type: "string" },
        companyOrRole: { type: ["string", "null"] },
        ownerUserId: { type: ["string", "null"] },
        sharedWithBothFounders: { type: "boolean" },
        relationshipType: { type: "string", enum: ["lead", "partner"] },
        temperature: { type: "string", enum: ["hot", "warm", "cold"] },
        status: { type: "string", enum: ["active", "waiting", "parked", "converted"] },
        nextFollowUpDate: { type: ["string", "null"], description: "ISO date string or null." },
        nextAction: { type: ["string", "null"] },
        lastTouchpointSummary: { type: ["string", "null"] },
        notes: { type: ["string", "null"] },
        agentBriefingNote: { type: ["string", "null"] },
      },
      required: ["fullName"],
    },
  },
  {
    name: "update_warm_list_item",
    description:
      "Update a Warm List item by id: attach a fresh agentBriefingNote talking point, push nextFollowUpDate (next_week, two_weeks, next_month, or ISO date), markDone, or update status/notes/nextAction.",
    requiredScope: "propose:research",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string", enum: ["active", "waiting", "parked", "converted"] },
        temperature: { type: "string", enum: ["hot", "warm", "cold"] },
        nextFollowUpDate: { type: ["string", "null"] },
        pushKind: { type: "string", enum: ["next_week", "two_weeks", "next_month"] },
        nextAction: { type: ["string", "null"] },
        lastTouchpointSummary: { type: ["string", "null"] },
        notes: { type: ["string", "null"] },
        agentBriefingNote: { type: ["string", "null"] },
        markDone: { type: "boolean" },
        touchpointSummary: { type: ["string", "null"] },
      },
      required: ["id"],
    },
  },
  {
    name: "get_warm_list_reconciliation",
    description:
      "Read-only reconciliation report comparing Warm List contacts against the full accessible Folk CRM directory (with tiered match classifications, Folk candidates, duplicate clusters, and scan completeness state). Never modifies Folk or tracker links.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        classification: {
          type: "string",
          enum: [
            "confirmed",
            "high_confidence",
            "possible",
            "multiple_candidates",
            "needs_investigation",
            "no_match",
            "search_incomplete",
            "all",
          ],
        },
        ownerUserId: { type: "string" },
        ownerEmail: { type: "string" },
        includeParked: { type: "boolean" },
        forceRefresh: { type: "boolean" },
        limit: { type: "integer", description: "Max items to return (1-200, default 100)." },
      },
    },
  },
  {
    name: "get_contact_relationship_context",
    description:
      "Retrieve unified cross-list relationship context for a confirmed Folk contact: summary across Gold Lists, Warm List, and CMO Breakfasts, meaningful interaction dates, cross-founder & cross-list warnings, open actions, chronological timeline, embedded company context, and explicit data freshness/visibility limitations.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        folkPersonLinkId: { type: "string", description: "UUID of the tracker folk_people_link record." },
        folkPersonId: { type: "string", description: "Folk CRM person ID (e.g. per_...), used if folkPersonLinkId is omitted." },
        viewingFounderId: { type: "string", description: "Optional founder user UUID so cross-founder warnings and acknowledgements are scoped correctly." },
        viewingFounderEmail: { type: "string", description: "Optional founder email address (resolved to viewingFounderId if omitted)." },
        includeTimeline: { type: "boolean", description: "Include unified chronological timeline entries (default true)." },
        timelineLimit: { type: "integer", description: "Max timeline entries to return (1-100, default 40)." },
      },
    },
  },
  {
    name: "get_company_relationship_context",
    description:
      "Retrieve organisation-wide relationship intelligence for any Folk company or Gold account: current colleagues vs former contacts separated, confirmed active warm introduction routes, company-scoped communications, open actions, breakfast history, and per-contact warnings.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        folkCompanyLinkId: { type: "string", description: "UUID of folk_companies_link." },
        goldAccountId: { type: "string", description: "UUID of a Gold account (resolved to its folkCompanyLinkId)." },
        folkCompanyId: { type: "string", description: "Folk CRM company ID (e.g. cmp_...)." },
        viewingFounderId: { type: "string", description: "Optional founder user UUID." },
        viewingFounderEmail: { type: "string", description: "Optional founder email address." },
      },
    },
  },
  {
    name: "get_contact_warnings",
    description:
      "Evaluate deterministic Level 1 Block / Level 2 Review / Level 3 Information cross-founder and cross-list warnings for a contact before proposing outreach or creating follow-ups.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        folkPersonLinkId: { type: "string", description: "UUID of folk_people_link." },
        viewingFounderId: { type: "string", description: "Optional founder user UUID." },
        viewingFounderEmail: { type: "string", description: "Optional founder email address." },
        intendedChannel: {
          type: "string",
          enum: ["email", "linkedin", "postcard", "call", "meeting", "other"],
        },
        intendedRecipientAddress: { type: "string" },
        intendedBreakfastEventId: { type: "string" },
        includeDismissed: { type: "boolean", description: "Include warnings previously acknowledged by viewingFounder (default false)." },
      },
      required: ["folkPersonLinkId"],
    },
  },
];

export type McpToolName = (typeof MCP_TOOLS)[number]["name"];
export type McpToolHandlers = Record<string, (args: Record<string, unknown>) => Promise<unknown>>;

const proposalArgsSchema = z.object({
  targetSystem: z.enum(["folk", "tracker"]),
  entityType: z.enum(["person", "company", "gold_account", "breakfast_event"]),
  entityId: z.string().min(1),
  folkRecordId: z.string().nullable().optional(),
  summary: z.string().min(1),
  proposedChangesJson: z.record(z.unknown()),
  baseSnapshotJson: z.record(z.unknown()).default({}),
  sourceUrl: z.string().nullable().optional(),
  sourceNote: z.string().nullable().optional(),
  factType: z.enum(["verified", "interpretation", "unknown"]).optional(),
  evidenceDate: z.string().nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
});

const responseStatusEnum = z.enum([
  "provisional",
  "no_response",
  "accepted",
  "maybe",
  "interested_next_time",
  "declined",
]);

const chaseStatusEnum = z.enum([
  "none",
  "invited",
  "chased_1",
  "chased_2",
  "final_chase",
]);

const inviteChannelEnum = z.enum([
  "email",
  "linkedin",
  "phone",
  "in_person",
  "other",
]);

const updateInviteeItemSchema = z
  .object({
    invitationId: z.string().uuid(),
    approval: approvalSchema.optional(),
    responseStatus: responseStatusEnum.optional(),
    chaseStatus: chaseStatusEnum.optional(),
    inviteChannel: inviteChannelEnum.nullable().optional(),
    emailBounced: z.boolean().optional(),
    recordBouncedAttempt: z.boolean().optional(),
    invitedAt: z.string().nullable().optional(),
    lastChasedAt: z.string().nullable().optional(),
    carryForwardReason: z.string().max(500).nullable().optional(),
    carryForwardLocales: z
      .array(z.string().min(1).max(80))
      .max(12)
      .nullable()
      .optional(),
    notes: z.string().max(1000).nullable().optional(),
    sourceNote: z.string().max(500).nullable().optional(),
  })
  .refine(
    (v) =>
      v.responseStatus !== undefined ||
      v.chaseStatus !== undefined ||
      v.inviteChannel !== undefined ||
      v.emailBounced !== undefined ||
      v.recordBouncedAttempt !== undefined ||
      v.invitedAt !== undefined ||
      v.lastChasedAt !== undefined ||
      v.carryForwardReason !== undefined ||
      v.carryForwardLocales !== undefined ||
      v.notes !== undefined,
    {
      message:
        "Provide at least one field to update (responseStatus, chaseStatus, inviteChannel, emailBounced, recordBouncedAttempt, invitedAt, lastChasedAt, carryForwardReason, carryForwardLocales, or notes).",
    },
  );

const updateInviteeArgsSchema = z
  .object({
    eventId: z.string().uuid(),
    invitationId: z.string().uuid(),
    approval: approvalSchema.optional(),
    responseStatus: responseStatusEnum.optional(),
    chaseStatus: chaseStatusEnum.optional(),
    inviteChannel: inviteChannelEnum.nullable().optional(),
    emailBounced: z.boolean().optional(),
    recordBouncedAttempt: z.boolean().optional(),
    invitedAt: z.string().nullable().optional(),
    lastChasedAt: z.string().nullable().optional(),
    carryForwardReason: z.string().max(500).nullable().optional(),
    carryForwardLocales: z
      .array(z.string().min(1).max(80))
      .max(12)
      .nullable()
      .optional(),
    notes: z.string().max(1000).nullable().optional(),
    sourceNote: z.string().max(500).nullable().optional(),
  })
  .refine(
    (v) =>
      v.responseStatus !== undefined ||
      v.chaseStatus !== undefined ||
      v.inviteChannel !== undefined ||
      v.emailBounced !== undefined ||
      v.recordBouncedAttempt !== undefined ||
      v.invitedAt !== undefined ||
      v.lastChasedAt !== undefined ||
      v.carryForwardReason !== undefined ||
      v.carryForwardLocales !== undefined ||
      v.notes !== undefined,
    {
      message:
        "Provide at least one field to update (responseStatus, chaseStatus, inviteChannel, emailBounced, recordBouncedAttempt, invitedAt, lastChasedAt, carryForwardReason, carryForwardLocales, or notes).",
    },
  );

const batchUpdateInviteesArgsSchema = z.object({
  eventId: z.string().uuid(),
  updates: z.array(updateInviteeItemSchema).min(1).max(50),
});

function parseInviteeUpdate<T extends z.ZodTypeAny>(validator: T, args: unknown): z.output<T> {
  const parsed = validator.safeParse(args);
  if (parsed.success) return parsed.data;
  if (parsed.error.issues.some(issue => issue.path.includes("approval")))
    throw new Error(pauseMessage + " Check approval fields and use the latest replyReview.version.");
  throw parsed.error;
}

const proposeInviteeStatusArgsSchema = z
  .object({
    eventId: z.string().uuid(),
    invitationId: z.string().uuid(),
    responseStatus: responseStatusEnum.optional(),
    chaseStatus: chaseStatusEnum.optional(),
    carryForwardReason: z.string().max(500).nullable().optional(),
    carryForwardLocales: z
      .array(z.string().min(1).max(80))
      .max(12)
      .nullable()
      .optional(),
    evidenceDate: z.string().nullable().optional(),
    sourceNote: z.string().max(500).nullable().optional(),
    sourceUrl: z.string().max(500).nullable().optional(),
    factType: z.enum(["verified", "interpretation"]).default("verified"),
    idempotencyKey: z.string().max(200).nullable().optional(),
  })
  .refine(
    (v) => v.responseStatus !== undefined || v.chaseStatus !== undefined,
    {
      message: "Provide responseStatus and/or chaseStatus.",
    },
  );

const updateGoldContactArgsSchema = z.object({
  goldAccountId: z.string().uuid(),
  operation: z.enum(["update", "add_gap", "verify"]).optional(),
  contactId: z.string().uuid().nullable().optional(),
  folkPersonLinkId: z.string().uuid().nullable().optional(),
  coverageStatus: z.enum(["mapped", "gap", "former"]).optional(),
  roleCategory: z
    .enum(["cmo", "vp_marketing", "marketing_director", "marketing_ops", "other"])
    .optional(),
  isPrimaryDecisionMaker: z.boolean().optional(),
  notes: z.string().max(1000).nullable().optional(),
  sourceNote: z.string().max(500).nullable().optional(),
});

const addGoldSignalArgsSchema = z.object({
  goldAccountId: z.string().uuid(),
  signalType: z.enum([
    "leadership_change",
    "funding",
    "consolidation",
    "integration",
    "acquisition",
    "other",
  ]),
  title: z.string().min(1).max(240),
  details: z.string().max(2000).nullable().optional(),
  factType: z.enum(["verified", "interpretation", "unknown"]).optional(),
  signalDate: z.string().nullable().optional(),
  sourceUrl: z.string().max(500).nullable().optional(),
  sourceNote: z.string().max(500).nullable().optional(),
});

const addGoldIntelArgsSchema = z.object({
  goldAccountId: z.string().uuid(),
  dimension: z.enum(["team", "process", "data", "tech"]),
  summary: z.string().min(1).max(2000),
  factType: z.enum(["verified", "interpretation", "unknown"]).optional(),
  evidenceDate: z.string().nullable().optional(),
  sourceUrl: z.string().max(500).nullable().optional(),
  sourceNote: z.string().max(500).nullable().optional(),
});

const mapContactToAccountArgsSchema = z
  .object({
    goldAccountId: z.string().uuid(),
    folkPersonId: z.string().min(1).max(200).nullable().optional(),
    folkPersonLinkId: z.string().uuid().nullable().optional(),
    roleCategory: z.enum([
      "cmo",
      "vp_marketing",
      "marketing_director",
      "marketing_ops",
      "other",
    ]),
    isPrimaryDecisionMaker: z.boolean().optional(),
    notes: z.string().max(1000).nullable().optional(),
    sourceNote: z.string().max(500).nullable().optional(),
  })
  .refine((v) => Boolean(v.folkPersonId || v.folkPersonLinkId), {
    message: "Provide folkPersonId or folkPersonLinkId.",
  });

const supersedeSignalArgsSchema = z.object({
  goldAccountId: z.string().uuid(),
  signalId: z.string().uuid(),
  reason: z.string().min(1).max(500),
  replacementSignalId: z.string().uuid().nullable().optional(),
  replacementSignal: z
    .object({
      signalType: z.enum([
        "leadership_change",
        "funding",
        "consolidation",
        "integration",
        "acquisition",
        "other",
      ]),
      title: z.string().min(1).max(240),
      details: z.string().max(2000).nullable().optional(),
      factType: z.enum(["verified", "interpretation", "unknown"]).optional(),
      signalDate: z.string().nullable().optional(),
      sourceUrl: z.string().max(500).nullable().optional(),
      sourceNote: z.string().max(500).nullable().optional(),
    })
    .nullable()
    .optional(),
});

const setGoldHoldArgsSchema = z.object({
  goldAccountId: z.string().uuid(),
  holdUntil: z.string().nullable(),
  holdReason: z.string().max(500).nullable().optional(),
  sourceNote: z.string().max(500).nullable().optional(),
});

const listProposalsArgsSchema = z.object({
  status: z
    .enum([
      "pending_review",
      "approved",
      "rejected",
      "conflict",
      "applied",
      "failed",
    ])
    .optional(),
  targetSystem: z.enum(["folk", "tracker"]).optional(),
  entityType: z
    .enum(["person", "company", "gold_account", "breakfast_event"])
    .optional(),
  since: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const getNextActionsArgsSchema = z.object({
  ownerUserId: z.string().uuid().nullable().optional(),
  ownerEmail: z.string().nullable().optional(),
  includeOnHold: z.boolean().optional(),
  onlyStale: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const batchAddSignalsArgsSchema = z.object({
  items: z.array(addGoldSignalArgsSchema).min(1).max(50),
});

const batchAddIntelArgsSchema = z.object({
  items: z.array(addGoldIntelArgsSchema).min(1).max(50),
});

function buildAgentHistoryNote(
  agentName: string,
  sourceNote?: string | null,
  chaseStatus?: string,
): string {
  const details: string[] = [];
  if (chaseStatus) details.push(`chase=${chaseStatus}`);
  if (sourceNote?.trim()) details.push(sourceNote.trim());
  return details.length > 0
    ? `Updated by ${agentName} (${details.join(" · ")})`
    : `Updated by ${agentName}`;
}

const draftArgsSchema = z.object({
  goldAccountId: z.string().uuid().nullable().optional(),
  breakfastEventId: z.string().uuid().nullable().optional(),
  folkPersonLinkId: z.string().uuid().nullable().optional(),
  senderUserId: z.string().uuid(),
  recipientName: z.string().min(1),
  recipientAddress: z.string().min(1),
  channel: z.enum(["email", "linkedin", "other"]),
  subject: z.string().nullable().optional(),
  body: z.string().min(1),
});

const reportExecArgsSchema = z.object({
  messageId: z.string().uuid(),
  approvalToken: z.string().min(1),
  executionIdempotencyKey: z.string().min(1),
  outcome: z.enum(["sent", "failed", "outcome_unknown"]),
  executionNote: z.string().nullable().optional(),
  logActivity: z.boolean().default(true),
});

const logActivityArgsSchema = z.object({
  goldAccountId: z.string().uuid().nullable().optional(),
  breakfastEventId: z.string().uuid().nullable().optional(),
  folkPersonLinkId: z.string().uuid().nullable().optional(),
  channel: z.enum(["email", "linkedin", "postcard", "call", "meeting", "other"]),
  direction: z.enum(["outbound", "inbound", "note"]),
  ownerUserId: z.string().uuid().nullable().optional(),
  conversationKey: z.string().nullable().optional(),
  subject: z.string().nullable().optional(),
  bodyPreview: z.string().nullable().optional(),
  occurredAt: z.string().nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
});

const manageActionArgsSchema = z.object({
  operation: z.enum(["create", "snooze", "complete", "reopen"]),
  actionId: z.string().uuid().optional(),
  goldAccountId: z.string().uuid().nullable().optional(),
  breakfastEventId: z.string().uuid().nullable().optional(),
  folkPersonLinkId: z.string().uuid().nullable().optional(),
  ownerUserId: z.string().uuid().optional(),
  title: z.string().optional(),
  notes: z.string().nullable().optional(),
  dueDate: z.string().optional(),
  reason: z.string().optional(),
});

const getWeeklyBriefingArgsSchema = z.object({
  ownerUserId: z.string().optional(),
  ownerEmail: z.string().optional(),
});

const listWarmListArgsSchema = z.object({
  ownerUserId: z.string().optional(),
  ownerEmail: z.string().optional(),
  status: z
    .enum(["active", "waiting", "parked", "converted", "due", "all"])
    .optional(),
  dueWindow: z.enum(["overdue", "this_week", "all"]).optional(),
  relationshipType: z.enum(["lead", "partner", "all"]).optional(),
  temperature: z.enum(["hot", "warm", "cold", "all"]).optional(),
  search: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

const upsertWarmListArgsSchema = z.object({
  id: z.string().uuid().optional(),
  folkPersonLinkId: z.string().uuid().nullable().optional(),
  fullName: z.string().trim().min(1).max(200),
  companyOrRole: z.string().max(300).nullable().optional(),
  ownerUserId: z.string().uuid().nullable().optional(),
  sharedWithBothFounders: z.boolean().optional(),
  relationshipType: z.enum(["lead", "partner"]).optional(),
  temperature: z.enum(["hot", "warm", "cold"]).optional(),
  status: z.enum(["active", "waiting", "parked", "converted"]).optional(),
  nextFollowUpDate: z.string().nullable().optional(),
  nextAction: z.string().max(300).nullable().optional(),
  lastTouchpointSummary: z.string().max(500).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  agentBriefingNote: z.string().max(2000).nullable().optional(),
});

const updateWarmListArgsSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["active", "waiting", "parked", "converted"]).optional(),
  temperature: z.enum(["hot", "warm", "cold"]).optional(),
  nextFollowUpDate: z.string().nullable().optional(),
  pushKind: z.enum(["next_week", "two_weeks", "next_month"]).optional(),
  nextAction: z.string().max(300).nullable().optional(),
  lastTouchpointSummary: z.string().max(500).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  agentBriefingNote: z.string().max(2000).nullable().optional(),
  markDone: z.boolean().optional(),
  touchpointSummary: z.string().max(500).nullable().optional(),
});

const getWarmReconciliationArgsSchema = z.object({
  classification: z
    .enum([
      "confirmed",
      "high_confidence",
      "possible",
      "multiple_candidates",
      "needs_investigation",
      "no_match",
      "search_incomplete",
      "all",
    ])
    .optional(),
  ownerUserId: z.string().optional(),
  ownerEmail: z.string().optional(),
  includeParked: z.boolean().optional(),
  forceRefresh: z.boolean().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

const getContactRelationshipContextArgsSchema = z
  .object({
    folkPersonLinkId: z.string().uuid().optional(),
    folkPersonId: z.string().min(1).optional(),
    viewingFounderId: z.string().uuid().optional(),
    viewingFounderEmail: z.string().email().optional(),
    includeTimeline: z.boolean().default(true),
    timelineLimit: z.number().int().min(1).max(100).default(40),
  })
  .refine((v) => Boolean(v.folkPersonLinkId || v.folkPersonId), {
    message: "Provide folkPersonLinkId or folkPersonId.",
  });

const getCompanyRelationshipContextArgsSchema = z
  .object({
    folkCompanyLinkId: z.string().uuid().optional(),
    goldAccountId: z.string().uuid().optional(),
    folkCompanyId: z.string().min(1).optional(),
    viewingFounderId: z.string().uuid().optional(),
    viewingFounderEmail: z.string().email().optional(),
  })
  .refine(
    (v) => Boolean(v.folkCompanyLinkId || v.goldAccountId || v.folkCompanyId),
    {
      message: "Provide folkCompanyLinkId, goldAccountId, or folkCompanyId.",
    },
  );

const getContactWarningsArgsSchema = z.object({
  folkPersonLinkId: z.string().uuid(),
  viewingFounderId: z.string().uuid().optional(),
  viewingFounderEmail: z.string().email().optional(),
  intendedChannel: z
    .enum(["email", "linkedin", "postcard", "call", "meeting", "other"])
    .optional(),
  intendedRecipientAddress: z.string().optional(),
  intendedBreakfastEventId: z.string().uuid().optional(),
  includeDismissed: z.boolean().default(false),
});

async function resolveOptionalFounderId(
  db: ReturnType<typeof getDb>,
  input: { viewingFounderId?: string; viewingFounderEmail?: string },
): Promise<string | null> {
  if (input.viewingFounderId?.trim()) return input.viewingFounderId.trim();
  if (!input.viewingFounderEmail?.trim()) return null;
  const founders = await ensureAllowlistedFounders(db);
  const wanted = input.viewingFounderEmail.trim().toLowerCase();
  return (
    founders.find(
      (f) =>
        f.email.toLowerCase() === wanted ||
        f.id === input.viewingFounderEmail?.trim(),
    )?.id ?? null
  );
}

function summarizeCalendarCoverageStatus(syncNote: string | null | undefined) {
  if (!syncNote) return "unknown";
  if (syncNote.includes("upcoming calendar coverage unavailable")) {
    return "unavailable";
  }
  if (syncNote.includes("truncated at 20-item limit")) {
    return "truncated_at_20";
  }
  if (syncNote.includes("upcoming calendar")) {
    return "checked";
  }
  return "not_checked";
}

const sharedLookups=new Set(["get_contact_relationship_context","get_company_relationship_context","get_contact_warnings"]);
function toolPermission(agent:AgentIdentityRecord,tool:McpToolDefinition){
  const grant=verifyAgentPermissions(agent,tool.requiredScope);
  if(!grant.allowed)return grant;
  if(!agent.founderUserId && tool.requiredScope==="write:intelligence")
    return {allowed:false as const,reason:"Research writes require a founder-linked connection."};
  return grant;
}
export function createDefaultMcpHandlers(agent: AgentIdentityRecord): McpToolHandlers {
  return {
    async get_agent_access(){
      return {connectionName:agent.name,connectionId:agent.id,mode:agent.founderUserId?"personal":"workspace",founderUserId:agent.founderUserId??null,founderEmail:agent.founderEmail??null,scopes:agent.scopes};
    },
    ...Object.fromEntries(weeklyTools.map(({ name }) => [
      name,
      (args: Record<string, unknown>) => {
        if (!isDatabaseConfigured()) throw new Error("Database is not configured");
        return runWeeklyTool(getDb(), name, args,new Date(),agent.founderUserId??undefined);
      },
    ])),
    ...Object.fromEntries(prospectTools.map(({ name }) => [
      name,
      (args: Record<string, unknown>) => {
        if (!isDatabaseConfigured()) throw new Error("Database is not configured");
        return runProspectTool(getDb(), agent.id, name, args,new Date(),agent.founderUserId??undefined);
      },
    ])),
    async list_breakfasts(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const db = getDb();
      const summary = await listBreakfastsSummary(db);
      const localeFilter =
        typeof args.locale === "string" ? args.locale.trim().toLowerCase() : null;
      const events = localeFilter
        ? summary.events.filter((e) => e.locale.toLowerCase() === localeFilter)
        : summary.events;
      return { events };
    },

    async get_breakfast_preread_context(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const eventId = z.string().uuid().parse(args.eventId);
      const db = getDb();
      return buildBreakfastPrereadContext(db, eventId);
    },

    async list_breakfast_invitees(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const eventId = z.string().uuid().parse(args.eventId);
      const db = getDb();
      const ws = await loadFullBreakfastWorkspace(db, eventId);
      const personIds = Array.from(
        new Set(ws.invitations.map((i) => i.folkPersonLinkId)),
      );

      const activityRows =
        personIds.length > 0
          ? await db
              .select({
                folkPersonLinkId: schema.outreachActivities.folkPersonLinkId,
                breakfastEventId: schema.outreachActivities.breakfastEventId,
                occurredAt: schema.outreachActivities.occurredAt,
              })
              .from(schema.outreachActivities)
              .where(
                or(
                  eq(schema.outreachActivities.breakfastEventId, eventId),
                  inArray(schema.outreachActivities.folkPersonLinkId, personIds),
                ),
              )
              .orderBy(desc(schema.outreachActivities.occurredAt))
          : [];

      const latestActByPerson = new Map<string, Date>();
      for (const a of activityRows) {
        if (!a.folkPersonLinkId) continue;
        if (!latestActByPerson.has(a.folkPersonLinkId)) {
          latestActByPerson.set(a.folkPersonLinkId, a.occurredAt);
        }
      }

      const now = new Date();
      const invitees = ws.invitations.map((inv) => {
        const latestOutreach = latestActByPerson.get(inv.folkPersonLinkId) ?? null;
        const latestHistory = inv.history[0]?.createdAt ?? null;
        const lastActivityAt = computeInviteeLastActivityAt({
          outreachOccurredAt: [latestOutreach],
          historyCreatedAt: [latestHistory],
        });
        const invitedAtRaw = (inv as { invitedAt?: Date | string | null }).invitedAt ?? null;
        const lastChasedAtRaw =
          (inv as { lastChasedAt?: Date | string | null }).lastChasedAt ?? null;
        const inviteChannelRaw =
          (inv as { inviteChannel?: string | null }).inviteChannel ?? null;
        const emailBouncedVal = Boolean(
          (inv as { emailBounced?: boolean }).emailBounced,
        );
        const chaseSchedule = evaluateBreakfastChaseSchedule(
          {
            replyPending: !!inv.pendingReply,
            responseStatus: inv.responseStatus,
            chaseStatus: inv.chaseStatus,
            invitedAt: invitedAtRaw,
            lastChasedAt: lastChasedAtRaw,
            updatedAt: inv.updatedAt,
            eventDate: ws.event.eventDate,
            eventStatus: ws.event.status,
            contactSuppressed: inv.person?.contactSuppressed ?? false,
            inviteChannel: inviteChannelRaw,
            emailBounced: emailBouncedVal,
          },
          now,
        );

        return {
          invitationId: inv.id,
          folkPersonLinkId: inv.folkPersonLinkId,
          folkPersonId: inv.person?.folkPersonId ?? null,
          name: inv.person?.fullName ?? "Unknown",
          email: inv.person?.email ?? null,
          company: inv.person?.companyName ?? null,
          jobTitle: inv.person?.jobTitle ?? null,
          responseStatus: inv.responseStatus,
          attendanceOutcome: inv.attendanceOutcome,
          waitlistStatus: inv.waitlistStatus,
          replyReview: inv.pendingReply ? {version:inv.pendingReply.version,basis:inv.pendingReply.basis,received:inv.pendingReply.received,suggestion:inv.pendingReply.suggestion,chasesPaused:true} : null,
          chaseStatus: inv.chaseStatus,
          inviteChannel: inviteChannelRaw,
          emailBounced: emailBouncedVal,
          chaseCount: deriveChaseCount(inv.chaseStatus),
          invitedAt:
            invitedAtRaw instanceof Date
              ? invitedAtRaw.toISOString()
              : invitedAtRaw,
          lastChasedAt:
            lastChasedAtRaw instanceof Date
              ? lastChasedAtRaw.toISOString()
              : lastChasedAtRaw,
          chaseSchedule,
          carryForwardReason: inv.carryForwardReason ?? null,
          carryForwardLocales: inv.carryForwardLocales ?? null,
          contactSuppressed: inv.person?.contactSuppressed ?? false,
          lastActivityAt,
        };
      });

      return {
        eventId: ws.event.id,
        eventTitle: ws.event.title,
        locale: ws.event.locale,
        eventDate: ws.event.eventDate.toISOString(),
        capacity: ws.capacity,
        inviteeCount: invitees.length,
        invitees,
      };
    },

    async list_gold_accounts(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const db = getDb();
      const summary = await listGoldAccountsSummary(db);
      const ownerUserId =
        typeof args.ownerUserId === "string" ? args.ownerUserId.trim() : null;
      const ownerEmail =
        typeof args.ownerEmail === "string" ? args.ownerEmail.trim().toLowerCase() : null;
      if (!ownerUserId && !ownerEmail) return summary;
      const matchingFounder = ownerUserId
        ? summary.founders.find((f) => f.id === ownerUserId)
        : summary.founders.find(
            (f) => f.email.toLowerCase() === ownerEmail || f.id === ownerEmail,
          );
      return {
        ...summary,
        accounts: matchingFounder
          ? summary.accounts.filter((a) => a.ownerUserId === matchingFounder.id)
          : [],
      };
    },

    async get_gold_account_context(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const goldAccountId = z.string().uuid().parse(args.goldAccountId);
      const db = getDb();
      return loadGoldAccountWorkspace(db, goldAccountId);
    },

    async get_next_actions(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = getNextActionsArgsSchema.parse(args);
      return getGoldAccountsNextActions(getDb(), input);
    },

    async submit_research_proposal(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = proposalArgsSchema.parse(args);
      const service = new ProposalGovernanceService(createDrizzleProposalStore());
      const proposal = await service.createProposal({
        targetSystem: input.targetSystem,
        entityType: input.entityType,
        entityId: input.entityId,
        folkRecordId: input.folkRecordId ?? null,
        proposedByAgentId: agent.id,
        summary: input.summary,
        proposedChangesJson: input.proposedChangesJson,
        baseSnapshotJson: input.baseSnapshotJson,
        sourceUrl: input.sourceUrl ?? null,
        sourceNote: input.sourceNote ?? null,
        factType: input.factType ?? "verified",
        evidenceDate: input.evidenceDate ? new Date(input.evidenceDate) : null,
        idempotencyKey: input.idempotencyKey ?? null,
      });
      await recordAuditEvent({
        actorType: "agent",
        actorAgentId: agent.id,
        action: "mcp_proposal_submitted",
        entityType: "change_proposal",
        entityId: proposal.id,
        newValue: proposal.proposedChangesJson,
        outcome: "succeeded",
      });
      return { proposal };
    },

    async review_breakfast_reply(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      return reviewBreakfastReply(getDb(), agent, args);
    },

    async update_breakfast_invitee(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = parseInviteeUpdate(updateInviteeArgsSchema, args);
      const db = getDb();
      const res = await applyAgentUpdate(db, agent, {
        eventId: input.eventId,
        invitationId: input.invitationId,
        actorUserId: null,
        actorAgentId: agent.id,
        actorType: "agent",
        responseStatus: input.responseStatus,
        chaseStatus: input.chaseStatus,
        inviteChannel: input.inviteChannel,
        emailBounced: input.emailBounced,
        recordBouncedAttempt: input.recordBouncedAttempt,
        invitedAt: input.invitedAt,
        lastChasedAt: input.lastChasedAt,
        carryForwardReason: input.carryForwardReason,
        carryForwardLocales: input.carryForwardLocales,
        specialRequests: input.notes,
        note: buildAgentHistoryNote(
          agent.name,
          input.sourceNote,
          input.chaseStatus,
        ),
      }, input.approval);
      return {
        invitation: res.invitation,
        capacity: res.capacity,
        wasAutoWaitlisted: res.wasAutoWaitlisted,
        carryForwardAction: res.carryForwardAction,
        carryForward: res.carryForward,
      };
    },

    async batch_update_breakfast_invitees(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = parseInviteeUpdate(batchUpdateInviteesArgsSchema, args);
      const db = getDb();
      const results: Array<{
        invitationId: string;
        responseStatus: string;
        chaseStatus: string;
        waitlistStatus: string;
        wasAutoWaitlisted: boolean;
        carryForwardAction: string | null;
      }> = [];
      const errors: Array<{ invitationId: string; error: string }> = [];
      let latestCapacity: unknown = null;

      for (const item of input.updates) {
        try {
          const res = await applyAgentUpdate(db, agent, {
            eventId: input.eventId,
            invitationId: item.invitationId,
            actorUserId: null,
            actorAgentId: agent.id,
            actorType: "agent",
            responseStatus: item.responseStatus,
            chaseStatus: item.chaseStatus,
            inviteChannel: item.inviteChannel,
            emailBounced: item.emailBounced,
            recordBouncedAttempt: item.recordBouncedAttempt,
            invitedAt: item.invitedAt,
            lastChasedAt: item.lastChasedAt,
            carryForwardReason: item.carryForwardReason,
            carryForwardLocales: item.carryForwardLocales,
            specialRequests: item.notes,
            note: buildAgentHistoryNote(
              agent.name,
              item.sourceNote,
              item.chaseStatus,
            ),
          }, item.approval);
          latestCapacity = res.capacity;
          results.push({
            invitationId: item.invitationId,
            responseStatus: res.invitation.responseStatus,
            chaseStatus: res.invitation.chaseStatus,
            waitlistStatus: res.invitation.waitlistStatus,
            wasAutoWaitlisted: res.wasAutoWaitlisted,
            carryForwardAction: res.carryForwardAction,
          });
        } catch (err) {
          errors.push({
            invitationId: item.invitationId,
            error: err instanceof Error ? err.message : "Update failed",
          });
        }
      }

      return {
        eventId: input.eventId,
        succeededCount: results.length,
        failedCount: errors.length,
        capacity: latestCapacity,
        results,
        errors,
      };
    },

    async propose_invitee_status_change(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = proposeInviteeStatusArgsSchema.parse(args);
      const db = getDb();

      const [[event], [invitation]] = await Promise.all([
        db
          .select()
          .from(schema.breakfastEvents)
          .where(eq(schema.breakfastEvents.id, input.eventId))
          .limit(1),
        db
          .select()
          .from(schema.breakfastInvitations)
          .where(
            and(
              eq(schema.breakfastInvitations.id, input.invitationId),
              eq(schema.breakfastInvitations.eventId, input.eventId),
            ),
          )
          .limit(1),
      ]);

      if (!event) throw new Error(`Breakfast event ${input.eventId} not found`);
      if (!invitation) {
        throw new Error(
          `Invitation ${input.invitationId} not found on event ${input.eventId}`,
        );
      }

      const [person] = await db
        .select()
        .from(schema.folkPeopleLink)
        .where(eq(schema.folkPeopleLink.id, invitation.folkPersonLinkId))
        .limit(1);

      const reply = (await pendingReplies(db, [invitation], [event])).get(invitation.id);
      if (reply && (input.chaseStatus !== undefined ||
          !replyAnswers.some(answer => answer === input.responseStatus))) throw new Error(pauseMessage);
      const personName = person?.fullName ?? "Unknown invitee";
      const proposedChangesJson: Record<string, unknown> = {
        _operation: "update_breakfast_invitation_status",
        ...(reply ? { _replyVersion: reply.version } : {}),
        _eventId: event.id,
        _invitationId: invitation.id,
        ...(input.responseStatus !== undefined
          ? { responseStatus: input.responseStatus }
          : {}),
        ...(input.chaseStatus !== undefined
          ? { chaseStatus: input.chaseStatus }
          : {}),
        ...(input.carryForwardReason !== undefined
          ? { carryForwardReason: input.carryForwardReason }
          : {}),
        ...(input.carryForwardLocales !== undefined
          ? { carryForwardLocales: input.carryForwardLocales }
          : {}),
      };

      const summaryParts: string[] = [];
      if (input.responseStatus !== undefined) {
        summaryParts.push(
          `${invitation.responseStatus} -> ${input.responseStatus}`,
        );
      }
      if (input.chaseStatus !== undefined) {
        summaryParts.push(`chase ${invitation.chaseStatus} -> ${input.chaseStatus}`);
      }

      const service = new ProposalGovernanceService(createDrizzleProposalStore());
      const proposal = await service.createProposal({
        targetSystem: "tracker",
        entityType: "breakfast_event",
        entityId: invitation.id,
        folkRecordId: person?.folkPersonId ?? null,
        proposedByAgentId: agent.id,
        summary: `Update ${personName} on ${event.title}: ${summaryParts.join(", ")}`,
        proposedChangesJson,
        baseSnapshotJson: {
          eventTitle: event.title,
          personName,
          responseStatus: invitation.responseStatus,
          chaseStatus: invitation.chaseStatus,
          carryForwardReason: invitation.carryForwardReason ?? null,
          carryForwardLocales: invitation.carryForwardLocales ?? null,
        },
        sourceUrl: input.sourceUrl ?? null,
        sourceNote: input.sourceNote ?? null,
        factType: input.factType,
        evidenceDate: input.evidenceDate ? new Date(input.evidenceDate) : null,
        idempotencyKey: input.idempotencyKey ?? null,
      });

      await recordAuditEvent({
        actorType: "agent",
        actorAgentId: agent.id,
        action: "mcp_invitee_status_proposed",
        entityType: "change_proposal",
        entityId: proposal.id,
        newValue: proposal.proposedChangesJson,
        evidenceDate: proposal.evidenceDate,
        outcome: "succeeded",
      });

      return { proposal };
    },

    async update_gold_account_contact(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = updateGoldContactArgsSchema.parse(args);
      return mutateGoldAccountContact(getDb(), {
        ...input,
        actorType: "agent",
        actorUserId: null,
        actorAgentId: agent.id,
      });
    },

    async add_gold_account_signal(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = addGoldSignalArgsSchema.parse(args);
      return recordGoldAccountSignal(getDb(), {
        ...input,
        actorType: "agent",
        actorUserId: null,
        actorAgentId: agent.id,
        actorLabel: agent.name,
      });
    },

    async add_gold_account_intel(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = addGoldIntelArgsSchema.parse(args);
      return recordGoldAccountIntel(getDb(), {
        ...input,
        actorType: "agent",
        actorUserId: null,
        actorAgentId: agent.id,
        actorLabel: agent.name,
      });
    },

    async batch_add_signals(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = batchAddSignalsArgsSchema.parse(args);
      const db = getDb();
      const results: Array<{
        index: number;
        goldAccountId: string;
        signalId: string;
        deduplicated: boolean;
      }> = [];
      const errors: Array<{ index: number; goldAccountId: string; error: string }> =
        [];
      let deduplicatedCount = 0;

      for (let idx = 0; idx < input.items.length; idx += 1) {
        const item = input.items[idx];
        try {
          const res = await recordGoldAccountSignal(db, {
            ...item,
            actorType: "agent",
            actorUserId: null,
            actorAgentId: agent.id,
            actorLabel: agent.name,
          });
          if (res.deduplicated) deduplicatedCount += 1;
          results.push({
            index: idx,
            goldAccountId: item.goldAccountId,
            signalId: res.signal.id,
            deduplicated: res.deduplicated,
          });
        } catch (err) {
          errors.push({
            index: idx,
            goldAccountId: item.goldAccountId,
            error: err instanceof Error ? err.message : "Failed to record signal",
          });
        }
      }

      return {
        succeededCount: results.length,
        deduplicatedCount,
        failedCount: errors.length,
        results,
        errors,
      };
    },

    async batch_add_intel(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = batchAddIntelArgsSchema.parse(args);
      const db = getDb();
      const results: Array<{
        index: number;
        goldAccountId: string;
        intelligenceId: string;
        deduplicated: boolean;
      }> = [];
      const errors: Array<{ index: number; goldAccountId: string; error: string }> =
        [];
      let deduplicatedCount = 0;

      for (let idx = 0; idx < input.items.length; idx += 1) {
        const item = input.items[idx];
        try {
          const res = await recordGoldAccountIntel(db, {
            ...item,
            actorType: "agent",
            actorUserId: null,
            actorAgentId: agent.id,
            actorLabel: agent.name,
          });
          if (res.deduplicated) deduplicatedCount += 1;
          results.push({
            index: idx,
            goldAccountId: item.goldAccountId,
            intelligenceId: res.intelligence.id,
            deduplicated: res.deduplicated,
          });
        } catch (err) {
          errors.push({
            index: idx,
            goldAccountId: item.goldAccountId,
            error: err instanceof Error ? err.message : "Failed to record intel",
          });
        }
      }

      return {
        succeededCount: results.length,
        deduplicatedCount,
        failedCount: errors.length,
        results,
        errors,
      };
    },

    async map_contact_to_account(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = mapContactToAccountArgsSchema.parse(args);
      return mapContactToGoldAccount(getDb(), {
        ...input,
        folkClient: createFolkClientFromEnv() ?? undefined,
        actorType: "agent",
        actorUserId: null,
        actorAgentId: agent.id,
      });
    },

    async supersede_gold_account_signal(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = supersedeSignalArgsSchema.parse(args);
      return supersedeGoldAccountSignal(getDb(), {
        ...input,
        actorType: "agent",
        actorUserId: null,
        actorAgentId: agent.id,
        actorLabel: agent.name,
      });
    },

    async set_gold_account_hold(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = setGoldHoldArgsSchema.parse(args);
      return setGoldAccountHold(getDb(), {
        ...input,
        actorType: "agent",
        actorUserId: null,
        actorAgentId: agent.id,
      });
    },

    async list_proposals(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = listProposalsArgsSchema.parse(args);
      const conditions: SQL[] = [];
      if (input.status) {
        conditions.push(eq(schema.changeProposals.status, input.status));
      }
      if (input.targetSystem) {
        conditions.push(eq(schema.changeProposals.targetSystem, input.targetSystem));
      }
      if (input.entityType) {
        conditions.push(eq(schema.changeProposals.entityType, input.entityType));
      }
      if (input.since) {
        const sinceDate = new Date(input.since);
        if (Number.isNaN(sinceDate.getTime())) {
          throw new Error("Invalid 'since' ISO date string.");
        }
        conditions.push(gte(schema.changeProposals.createdAt, sinceDate));
      }

      const db = getDb();
      const baseQuery = db
        .select()
        .from(schema.changeProposals)
        .orderBy(desc(schema.changeProposals.createdAt))
        .limit(input.limit ?? 50);

      const proposals =
        conditions.length > 0
          ? await db
              .select()
              .from(schema.changeProposals)
              .where(and(...conditions))
              .orderBy(desc(schema.changeProposals.createdAt))
              .limit(input.limit ?? 50)
          : await baseQuery;

      return { count: proposals.length, proposals };
    },

    async get_proposal_status(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const proposalId = z.string().uuid().parse(args.proposalId);
      const proposal = await createDrizzleProposalStore().getById(proposalId);
      if (!proposal) throw new Error(`Proposal ${proposalId} not found`);
      return { proposal };
    },

    async submit_message_draft(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = draftArgsSchema.parse(args);
      if(await pendingMessage(getDb(),input)) throw new Error(pauseMessage);
      const suppressed = await findSuppressedRecipient(getDb(), {
        folkPersonLinkId: input.folkPersonLinkId ?? null,
        recipientAddress: input.recipientAddress,
      });
      if (suppressed) {
        throw new Error(formatDoNotContactError(suppressed.fullName, "draft"));
      }
      const bounced = await findBouncedEmailBlock(getDb(), {
        folkPersonLinkId: input.folkPersonLinkId ?? null,
        recipientAddress: input.recipientAddress,
        channel: input.channel,
      });
      if (bounced) {
        throw new Error(
          formatBouncedEmailError(bounced.fullName, bounced.bouncedEmail),
        );
      }
      const service = new MessageGovernanceService(createDrizzleMessageStore());
      const message = await service.createDraft({
        goldAccountId: input.goldAccountId ?? null,
        breakfastEventId: input.breakfastEventId ?? null,
        folkPersonLinkId: input.folkPersonLinkId ?? null,
        senderUserId: input.senderUserId,
        recipientName: input.recipientName,
        recipientAddress: input.recipientAddress,
        channel: input.channel,
        subject: input.subject ?? null,
        body: input.body,
        proposedByAgentId: agent.id,
        initialStatus: "awaiting_approval",
      });
      await recordAuditEvent({
        actorType: "agent",
        actorAgentId: agent.id,
        action: "mcp_message_draft_created",
        entityType: "message_approval",
        entityId: message.id,
        outcome: "succeeded",
      });
      const { approvalTokenHash: _omitted, ...safe } = message;
      void _omitted;

      const warningEval = await evaluateMcpAdvisoryWarnings(getDb(), {
        folkPersonLinkId: input.folkPersonLinkId,
        viewingFounderId: input.senderUserId,
        intendedChannel: input.channel,
        intendedRecipientAddress: input.recipientAddress,
        intendedBreakfastEventId: input.breakfastEventId ?? null,
      });
      return {
        message: safe,
        advisoryWarnings: warningEval.advisoryWarnings,
        advisoryWarningsStatus: warningEval.advisoryWarningsStatus,
        advisoryWarningsError: warningEval.advisoryWarningsError,
      };
    },

    async get_message_approval_status(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const messageId = z.string().uuid().parse(args.messageId);
      const message = await createDrizzleMessageStore().getById(messageId);
      if (!message) throw new Error(`Message ${messageId} not found`);
      const { approvalTokenHash: _omitted, ...safe } = message;
      void _omitted;
      return { message: safe };
    },

    async report_message_execution(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = reportExecArgsSchema.parse(args);
      const store = createDrizzleMessageStore();
      const service = new MessageGovernanceService(store);
      const result = await service.recordExecutionOutcome({
        messageId: input.messageId,
        approvalToken: input.approvalToken,
        executionIdempotencyKey: input.executionIdempotencyKey,
        outcome: input.outcome,
        executionNote: input.executionNote ?? null,
      });

      let linkedActivityId: string | null = result.message.linkedActivityId;
      if (!result.replayed && input.outcome === "sent" && input.logActivity) {
        const db = getDb();
        const [activity] = await db
          .insert(schema.outreachActivities)
          .values({
            goldAccountId: result.message.goldAccountId,
            breakfastEventId: result.message.breakfastEventId,
            folkPersonLinkId: result.message.folkPersonLinkId,
            channel: result.message.channel,
            direction: "outbound",
            ownerUserId: result.message.senderUserId,
            actorAgentId: agent.id,
            subject: result.message.subject,
            bodyPreview: result.message.body.slice(0, 500),
            sourceSystem: "agent",
            idempotencyKey: `msg_exec:${input.executionIdempotencyKey}`,
            executionStatus: "sent",
            visibilityRestricted: false,
            occurredAt: result.message.executedAt ?? new Date(),
          })
          .onConflictDoNothing({ target: schema.outreachActivities.idempotencyKey })
          .returning({ id: schema.outreachActivities.id });

        if (activity) {
          linkedActivityId = activity.id;
          if (result.message.folkPersonLinkId) {
            await ensureActivityParticipant(
              db,
              activity.id,
              result.message.folkPersonLinkId,
            );
          }
          await store.update(result.message.id, { linkedActivityId });
        }
      }

      const invitationUpdated =
        !result.replayed && input.outcome === "sent"
          ? await advanceBreakfastInvitationForSentMessage(getDb(), {
              breakfastEventId: result.message.breakfastEventId,
              folkPersonLinkId: result.message.folkPersonLinkId,
              subject: result.message.subject,
              createdAt: result.message.createdAt,
              actorUserId: null,
              note: "Invite reported as sent by agent",
            })
          : null;

      const { approvalTokenHash: _omitted, ...safe } = result.message;
      void _omitted;
      return {
        message: { ...safe, linkedActivityId },
        replayed: result.replayed,
        invitationUpdated,
      };
    },

    async log_outreach_activity(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = logActivityArgsSchema.parse(args);
      const db = getDb();

      if (input.idempotencyKey) {
        const [existing] = await db
          .select()
          .from(schema.outreachActivities)
          .where(eq(schema.outreachActivities.idempotencyKey, input.idempotencyKey))
          .limit(1);
        if (existing) return { activity: existing, replayed: true };
      }

      const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
      let companyLinkIdAtTime: string | null = null;
      if (input.goldAccountId) {
        const [accountRow] = await db
          .select({ folkCompanyLinkId: schema.goldAccounts.folkCompanyLinkId })
          .from(schema.goldAccounts)
          .where(eq(schema.goldAccounts.id, input.goldAccountId))
          .limit(1);
        companyLinkIdAtTime = accountRow?.folkCompanyLinkId ?? null;
      }

      const activitySubtype = inferLoggedActivitySubtype({
        channel: input.channel,
        direction: input.direction,
        subject: input.subject ?? null,
        bodyPreview: input.bodyPreview ?? null,
        sourceSystem: "agent",
        occurredAt,
      });

      const [created] = await db
        .insert(schema.outreachActivities)
        .values({
          goldAccountId: input.goldAccountId ?? null,
          companyLinkIdAtTime,
          breakfastEventId: input.breakfastEventId ?? null,
          folkPersonLinkId: input.folkPersonLinkId ?? null,
          channel: input.channel,
          direction: input.direction,
          ownerUserId: input.ownerUserId ?? null,
          actorAgentId: agent.id,
          conversationKey: input.conversationKey ?? null,
          subject: input.subject ?? null,
          bodyPreview: input.bodyPreview ?? null,
          sourceSystem: "agent",
          idempotencyKey: input.idempotencyKey ?? null,
          executionStatus: "logged",
          activitySubtype,
          visibilityRestricted: false,
          occurredAt,
        })
        .returning();

      const flaggedActionIds: string[] = [];
      const substantiveInbound = isSubstantiveInboundActivity(created);
      if (substantiveInbound && input.goldAccountId) {
        const openActions = await db
          .select()
          .from(schema.followUpActions)
          .where(
            and(
              eq(schema.followUpActions.goldAccountId, input.goldAccountId),
              eq(schema.followUpActions.status, "open"),
            ),
          );
        const actIds = openActions
          .map((a) => a.activityId)
          .filter(Boolean) as string[];
        const linkedActs =
          actIds.length > 0
            ? await db
                .select({
                  id: schema.outreachActivities.id,
                  conversationKey: schema.outreachActivities.conversationKey,
                })
                .from(schema.outreachActivities)
                .where(inArray(schema.outreachActivities.id, actIds))
            : [];
        const convMap = new Map(linkedActs.map((a) => [a.id, a.conversationKey]));
        const evaluated = flagActionsForInboundReply(
          openActions.map((a) => ({
            ...a,
            conversationKey: a.activityId ? convMap.get(a.activityId) ?? null : null,
          })),
          {
            id: created.id,
            folkPersonLinkId: created.folkPersonLinkId,
            goldAccountId: created.goldAccountId,
            conversationKey: created.conversationKey,
            occurredAt: created.occurredAt,
            isSubstantive: substantiveInbound,
          },
        );
        for (const next of evaluated) {
          if (next.status === "needs_review") {
            await db
              .update(schema.followUpActions)
              .set({
                status: "needs_review",
                flaggedByReplyActivityId: created.id,
                updatedAt: new Date(),
              })
              .where(eq(schema.followUpActions.id, next.id));
            flaggedActionIds.push(next.id);
          }
        }
      }

      return { activity: created, flaggedActionIds };
    },

    async manage_follow_up_action(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = manageActionArgsSchema.parse(args);
      const db = getDb();

      if (input.operation === "create") {
        if (!input.ownerUserId || !input.title || !input.dueDate) {
          throw new Error("create requires ownerUserId, title, and dueDate");
        }
        const [created] = await db
          .insert(schema.followUpActions)
          .values({
            goldAccountId: input.goldAccountId ?? null,
            breakfastEventId: input.breakfastEventId ?? null,
            folkPersonLinkId: input.folkPersonLinkId ?? null,
            ownerUserId: input.ownerUserId,
            title: input.title,
            notes: input.notes ?? null,
            dueDate: new Date(input.dueDate),
            status: "open",
            snoozeHistoryJson: [],
          })
          .returning();
        const warningEval = await evaluateMcpAdvisoryWarnings(db, {
          folkPersonLinkId: input.folkPersonLinkId,
          viewingFounderId: input.ownerUserId,
          intendedBreakfastEventId: input.breakfastEventId ?? null,
        });
        return {
          action: created,
          advisoryWarnings: warningEval.advisoryWarnings,
          advisoryWarningsStatus: warningEval.advisoryWarningsStatus,
          advisoryWarningsError: warningEval.advisoryWarningsError,
        };
      }

      if (!input.actionId) {
        throw new Error(`operation '${input.operation}' requires actionId`);
      }

      const [existing] = await db
        .select()
        .from(schema.followUpActions)
        .where(eq(schema.followUpActions.id, input.actionId))
        .limit(1);
      if (!existing) throw new Error(`Action ${input.actionId} not found`);

      if (input.operation === "complete") {
        const [updated] = await db
          .update(schema.followUpActions)
          .set({ status: "completed", completedAt: new Date(), updatedAt: new Date() })
          .where(eq(schema.followUpActions.id, existing.id))
          .returning();
        return { action: updated };
      }

      if (input.operation === "reopen") {
        const [updated] = await db
          .update(schema.followUpActions)
          .set({ status: "open", completedAt: null, updatedAt: new Date() })
          .where(eq(schema.followUpActions.id, existing.id))
          .returning();
        return { action: updated };
      }

      if (!input.dueDate) {
        throw new Error("snooze requires dueDate");
      }
      const snoozed = snoozeFollowUpAction(
        { ...existing, snoozeHistoryJson: existing.snoozeHistoryJson ?? [] },
        new Date(input.dueDate),
        { reason: input.reason },
      );
      const [updated] = await db
        .update(schema.followUpActions)
        .set({
          dueDate: snoozed.dueDate,
          snoozeHistoryJson: snoozed.snoozeHistoryJson,
          updatedAt: new Date(),
        })
        .where(eq(schema.followUpActions.id, existing.id))
        .returning();
      return { action: updated };
    },

    async get_weekly_briefing(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = getWeeklyBriefingArgsSchema.parse(args);
      const db = getDb();
      let ownerUserId = "all";
      if (input.ownerUserId?.trim()) {
        ownerUserId = input.ownerUserId.trim();
      } else if (input.ownerEmail?.trim()) {
        const founders = await ensureAllowlistedFounders(db);
        const wanted = input.ownerEmail.trim().toLowerCase();
        const match = founders.find(
          (f) => f.email.toLowerCase() === wanted || f.id === input.ownerEmail?.trim(),
        );
        if (!match) {
          throw new Error(`No founder found matching ${input.ownerEmail}`);
        }
        ownerUserId = match.id;
      }
      return getWeeklyBriefingData(db, { ownerUserId });
    },

    async list_warm_list(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = listWarmListArgsSchema.parse(args);
      const db = getDb();
      let ownerUserId = input.ownerUserId?.trim() || undefined;
      if (!ownerUserId && input.ownerEmail?.trim()) {
        const founders = await ensureAllowlistedFounders(db);
        const wanted = input.ownerEmail.trim().toLowerCase();
        const match = founders.find(
          (f) => f.email.toLowerCase() === wanted || f.id === input.ownerEmail?.trim(),
        );
        if (!match) {
          return { totalCount: 0, items: [] };
        }
        ownerUserId = match.id;
      }

      let items = await listWarmListItems(db, {
        ownerUserId,
        status: input.status,
        relationshipType: input.relationshipType,
        temperature: input.temperature,
        search: input.search,
      });

      if (input.dueWindow === "overdue") {
        items = items.filter((i) => i.dueBucket === "overdue");
      } else if (input.dueWindow === "this_week") {
        items = items.filter(
          (i) => i.dueBucket === "overdue" || i.dueBucket === "due_this_week",
        );
      }

      const limit = input.limit ?? 100;
      return {
        totalCount: items.length,
        items: items.slice(0, limit),
      };
    },

    async get_warm_list_reconciliation(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = getWarmReconciliationArgsSchema.parse(args);
      const db = getDb();
      const folkClient = createFolkClientFromEnv();
      const report = await runFullWarmFolkReconciliation(db, folkClient, {
        forceRefresh: input.forceRefresh ?? false,
      });

      let ownerUserId = input.ownerUserId?.trim() || undefined;
      if (!ownerUserId && input.ownerEmail?.trim()) {
        const founders = await ensureAllowlistedFounders(db);
        const wanted = input.ownerEmail.trim().toLowerCase();
        const match = founders.find(
          (f) => f.email.toLowerCase() === wanted || f.id === input.ownerEmail?.trim(),
        );
        if (!match) {
          return {
            ...report,
            items: [],
            filteredCount: 0,
          };
        }
        ownerUserId = match.id;
      }

      let filtered = report.items;
      if (!input.includeParked) {
        filtered = filtered.filter((i) => i.status !== "parked");
      }
      if (ownerUserId) {
        filtered = filtered.filter(
          (i) => i.ownerUserId === ownerUserId || i.sharedWithBothFounders,
        );
      }
      if (input.classification && input.classification !== "all") {
        filtered = filtered.filter(
          (i) => i.classification === input.classification,
        );
      }

      const limit = input.limit ?? 100;
      return {
        generatedAt: report.generatedAt,
        searchComplete: report.searchComplete,
        pagesFetched: report.pagesFetched,
        totalFolkPeopleScanned: report.totalFolkPeopleScanned,
        cacheHit: report.cacheHit,
        error: report.error,
        summary: report.summary,
        duplicateFolkPeople: report.duplicateFolkPeople,
        duplicateFolkCompanies: report.duplicateFolkCompanies,
        filteredCount: filtered.length,
        items: filtered.slice(0, limit),
      };
    },

    async upsert_warm_list_item(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = upsertWarmListArgsSchema.parse(args);
      const db = getDb();

      let targetId = input.id;
      if (!targetId) {
        const existingRows = await db
          .select({
            id: schema.warmListItems.id,
            fullName: schema.warmListItems.fullName,
            companyOrRole: schema.warmListItems.companyOrRole,
            folkPersonLinkId: schema.warmListItems.folkPersonLinkId,
          })
          .from(schema.warmListItems);
        if (input.folkPersonLinkId) {
          targetId = existingRows.find(
            (r) => r.folkPersonLinkId === input.folkPersonLinkId,
          )?.id;
        }
        if (!targetId) {
          const wanted = normalizeWarmName(input.fullName);
          const nameMatches = existingRows.filter(
            (r) => normalizeWarmName(r.fullName) === wanted,
          );
          if (nameMatches.length === 1) {
            targetId = nameMatches[0].id;
          } else if (nameMatches.length > 1 && input.companyOrRole) {
            const wantedComp = normalizeWarmName(input.companyOrRole);
            const compMatches = nameMatches.filter(
              (r) =>
                r.companyOrRole &&
                normalizeWarmName(r.companyOrRole) === wantedComp,
            );
            if (compMatches.length === 1) {
              targetId = compMatches[0].id;
            }
          }
        }
      }

      if (targetId) {
        const updated = await updateWarmListItem(db, targetId, input, {
          actorType: "agent",
          actorAgentId: agent.id,
        });
        return { operation: "updated", item: updated };
      }

      const created = await createWarmListItem(db, input, {
        actorType: "agent",
        actorAgentId: agent.id,
      });
      return { operation: "created", item: created };
    },

    async update_warm_list_item(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = updateWarmListArgsSchema.parse(args);
      const { id, ...rest } = input;
      const updated = await updateWarmListItem(getDb(), id, rest, {
        actorType: "agent",
        actorAgentId: agent.id,
      });
      return { item: updated };
    },

    async get_contact_relationship_context(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = getContactRelationshipContextArgsSchema.parse(args);
      const db = getDb();

      let folkPersonLinkId = input.folkPersonLinkId?.trim() ?? null;
      if (!folkPersonLinkId && input.folkPersonId?.trim()) {
        const [personRow] = await db
          .select({ id: schema.folkPeopleLink.id })
          .from(schema.folkPeopleLink)
          .where(eq(schema.folkPeopleLink.folkPersonId, input.folkPersonId.trim()))
          .limit(1);
        folkPersonLinkId = personRow?.id ?? null;
      }
      if (!folkPersonLinkId) {
        throw new Error("Confirmed Folk contact not found in tracker");
      }

      const viewingFounderId = await resolveOptionalFounderId(db, input);
      const history = await loadContactFullHistory(db, folkPersonLinkId, {
        viewingFounderId,
      });
      if (!history) {
        throw new Error(`Contact ${folkPersonLinkId} not found`);
      }

      const privacyRestrictedCount = history.unifiedTimeline.filter(
        (e) => e.visibilityRestricted,
      ).length;

      return {
        person: history.person,
        memberships: {
          goldMemberships: history.goldMemberships,
          warmListEntries: history.warmListEntries ?? [],
          breakfastSummary: history.summary,
          activeQueues: history.activeQueues,
        },
        meaningfulSummary: history.meaningfulSummary,
        warnings: history.warnings,
        dismissedWarningCount: history.dismissedWarningCount,
        openFollowUpActions: history.followUpActions.filter(
          (a) => a.status === "open" || a.status === "needs_review",
        ),
        companyContext: history.companyContext,
        timeline: input.includeTimeline
          ? history.unifiedTimeline.slice(0, input.timelineLimit)
          : [],
        timelineTotalCount: history.unifiedTimeline.length,
        limitations: {
          lastInteractionsSyncAt: history.person.lastInteractionsSyncAt,
          lastInteractionsSyncNote: history.person.lastInteractionsSyncNote,
          lastSyncedAt: history.person.lastSyncedAt,
          upcomingCalendarCoverage: summarizeCalendarCoverageStatus(
            history.person.lastInteractionsSyncNote,
          ),
          privacyRestrictedCount,
          hasUnverifiedMeetings: history.meaningfulSummary.hasUnverifiedMeetings,
          hasUncertainDirection: history.meaningfulSummary.hasUncertainDirection,
        },
      };
    },

    async get_company_relationship_context(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = getCompanyRelationshipContextArgsSchema.parse(args);
      const db = getDb();

      let companyLinkId = input.folkCompanyLinkId?.trim() ?? null;
      if (!companyLinkId && input.goldAccountId?.trim()) {
        const [ga] = await db
          .select({ folkCompanyLinkId: schema.goldAccounts.folkCompanyLinkId })
          .from(schema.goldAccounts)
          .where(eq(schema.goldAccounts.id, input.goldAccountId.trim()))
          .limit(1);
        companyLinkId = ga?.folkCompanyLinkId ?? null;
      }
      if (!companyLinkId && input.folkCompanyId?.trim()) {
        const [co] = await db
          .select({ id: schema.folkCompaniesLink.id })
          .from(schema.folkCompaniesLink)
          .where(
            eq(schema.folkCompaniesLink.folkCompanyId, input.folkCompanyId.trim()),
          )
          .limit(1);
        companyLinkId = co?.id ?? null;
      }
      if (!companyLinkId) {
        throw new Error("Confirmed Folk company or Gold account not found");
      }

      const [viewingFounderId, companyContext] = await Promise.all([
        resolveOptionalFounderId(db, input),
        loadCompanyRelationshipContext(db, companyLinkId),
      ]);
      if (!companyContext) {
        throw new Error(`Company ${companyLinkId} not found`);
      }

      const currentIds = companyContext.currentContacts.map(
        (c) => c.personLinkId,
      );
      const batchWarnings =
        currentIds.length > 0
          ? await loadBatchContactRelationshipWarnings(db, {
              folkPersonLinkIds: currentIds,
              viewingFounderId,
            })
          : new Map<
              string,
              { warnings: RelationshipWarning[]; dismissedCount: number }
            >();

      const warningsByPersonId: Record<string, RelationshipWarning[]> = {};
      const dedupedWarnings = new Map<string, RelationshipWarning>();
      for (const pid of currentIds) {
        const entry = batchWarnings.get(pid);
        if (!entry) continue;
        warningsByPersonId[pid] = entry.warnings;
        for (const w of entry.warnings) {
          const k = `${w.code}:${w.fingerprint}`;
          if (!dedupedWarnings.has(k)) dedupedWarnings.set(k, w);
        }
      }

      const privacyRestrictedCount =
        companyContext.recentCompanyActivities.filter(
          (a) => a.visibilityRestricted,
        ).length;

      return {
        ...companyContext,
        warnings: Array.from(dedupedWarnings.values()),
        warningsByPersonId,
        limitations: {
          privacyRestrictedCount,
          historicalAttributionRule:
            "Company timeline includes only communications corroborated for this company via companyLinkIdAtTime or direct Gold Account manual/agent records; uncorroborated prior-employer history remains on individual contact profiles.",
        },
      };
    },

    async get_contact_warnings(args) {
      if (!isDatabaseConfigured()) throw new Error("Database is not configured");
      const input = getContactWarningsArgsSchema.parse(args);
      const db = getDb();
      const viewingFounderId = await resolveOptionalFounderId(db, input);

      const res = await loadContactRelationshipWarnings(db, {
        folkPersonLinkId: input.folkPersonLinkId,
        viewingFounderId,
        intendedChannel: input.intendedChannel ?? null,
        intendedRecipientAddress: input.intendedRecipientAddress ?? null,
        intendedBreakfastEventId: input.intendedBreakfastEventId ?? null,
        includeDismissed: input.includeDismissed,
      });

      const blockCount = res.warnings.filter((w) => w.level === "block").length;
      const reviewCount = res.warnings.filter(
        (w) => w.level === "review",
      ).length;
      const infoCount = res.warnings.filter((w) => w.level === "info").length;

      return {
        folkPersonLinkId: input.folkPersonLinkId,
        hasBlockingWarnings: blockCount > 0,
        blockCount,
        reviewCount,
        infoCount,
        warnings: res.warnings,
        dismissedCount: res.dismissedCount,
      };
    },
  };
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export async function handleMcpJsonRpc(
  rawBody: unknown,
  context: {
    agent: AgentIdentityRecord;
    handlers?: Partial<McpToolHandlers>;
    recordAudit?: typeof recordAuditEvent;
  },
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const req = (rawBody && typeof rawBody === "object" ? rawBody : {}) as JsonRpcRequest;
  const id = req.id !== undefined ? req.id : null;
  const auditFn = context.recordAudit ?? recordAuditEvent;

  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return {
      status: 400,
      body: {
        jsonrpc: "2.0",
        id,
        error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
      },
    };
  }

  if (req.method === "initialize") {
    return {
      status: 200,
      body: {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: {
            name: "committed-citizens-opportunity-tracker",
            version: "1.0.0",
          },
        },
      },
    };
  }

  if (req.method === "notifications/initialized") {
    return { status: 202, body: null };
  }

  if (req.method === "ping") {
    return {
      status: 200,
      body: { jsonrpc: "2.0", id, result: {} },
    };
  }

  if (req.method === "tools/list") {
    const allowedTools = MCP_TOOLS.filter((tool) =>
      toolPermission(context.agent,tool).allowed,
    ).map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));

    return {
      status: 200,
      body: {
        jsonrpc: "2.0",
        id,
        result: { tools: allowedTools },
      },
    };
  }

  if (req.method === "tools/call") {
    const params = req.params ?? {};
    const toolName = typeof params.name === "string" ? params.name : "";
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};

    const toolDef = MCP_TOOLS.find((t) => t.name === toolName);
    if (!toolDef) {
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown MCP tool: ${toolName}` },
        },
      };
    }

    const perm = toolPermission(context.agent,toolDef);
    if (!perm.allowed) {
      await auditFn({
        actorType: "agent",
        actorAgentId: context.agent.id,
        action: "mcp_tool_denied",
        entityType: "mcp_tool",
        entityId: toolName,
        outcome: "denied",
        metadata: { requiredScope: toolDef.requiredScope, reason: perm.reason, founderUserId: context.agent.founderUserId ?? null },
      });
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32003,
            message: perm.reason,
          },
        },
      };
    }

    const defaultHandlers = createDefaultMcpHandlers(context.agent);
    const handler = context.handlers?.[toolName] ?? defaultHandlers[toolName];
    if (!handler) {
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Handler missing for ${toolName}` },
        },
      };
    }

    try {
      const founder=context.agent.founderUserId;
      let scopedArgs=args;
      if(founder && sharedLookups.has(toolName)){
        if((args.viewingFounderId!==undefined && args.viewingFounderId!==founder)||
           (args.viewingFounderEmail!==undefined && String(args.viewingFounderEmail).toLowerCase()!==context.agent.founderEmail?.toLowerCase()))
          throw Error("This connection is restricted to its founder.");
        scopedArgs={...args,viewingFounderId:founder};
      }
      const result = await handler(scopedArgs);
      await auditFn({
        actorType: "agent",
        actorAgentId: context.agent.id,
        action: "mcp_tool_called",
        entityType: "mcp_tool",
        entityId: toolName,
        outcome: "succeeded",
        ...(founder ? {metadata:{founderUserId:founder}} : {}),
      });
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(result, null, 2),
              },
            ],
          },
        },
      };
    } catch (err) {
      await auditFn({
        actorType: "agent",
        actorAgentId: context.agent.id,
        action: "mcp_tool_failed",
        entityType: "mcp_tool",
        entityId: toolName,
        outcome: "failed",
        metadata: {
          message: err instanceof Error ? err.message : "Tool execution failed",
        },
      });
      return {
        status: 200,
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: err instanceof Error ? err.message : "MCP tool execution failed",
              },
            ],
          },
        },
      };
    }
  }

  return {
    status: 200,
    body: {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    },
  };
}
