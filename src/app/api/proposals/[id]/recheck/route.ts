import { isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { createFolkClientFromEnv, FolkApiError } from "@/lib/folk/client";
import {
  buildFolkCreatePersonInput,
  createDrizzleProposalStore,
  detectFolkFieldConflicts,
  findDuplicateFolkPeople,
  hasRealFolkRecordId,
  isCreatePersonProposal,
  stripInternalProposalKeys,
} from "@/lib/governance/proposals";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id } = await context.params;
    const store = createDrizzleProposalStore();
    const proposal = await store.getById(id);
    if (!proposal) {
      return Response.json({ error: "Proposal not found" }, { status: 404 });
    }

    const folkClient = createFolkClientFromEnv();
    if (!folkClient) {
      return Response.json(
        { error: "FOLK_API_KEY is not configured" },
        { status: 503 },
      );
    }

    if (!hasRealFolkRecordId(proposal.folkRecordId)) {
      if (
        proposal.targetSystem === "folk" &&
        isCreatePersonProposal(proposal)
      ) {
        const duplicateMatches = await findDuplicateFolkPeople(
          folkClient,
          buildFolkCreatePersonInput(proposal.proposedChangesJson),
        );
        return Response.json({
          liveRecord: null,
          baseSnapshot: proposal.baseSnapshotJson,
          proposedChanges: proposal.proposedChangesJson,
          conflicts: [],
          duplicateMatches,
          note:
            duplicateMatches.length > 0
              ? `Found ${duplicateMatches.length} possible existing Folk match(es) by email or full name.`
              : "No existing Folk contact matched this email or full name.",
        });
      }
      return Response.json({
        liveRecord: null,
        baseSnapshot: proposal.baseSnapshotJson,
        proposedChanges: proposal.proposedChangesJson,
        conflicts: [],
        duplicateMatches: [],
        note: "No existing folkRecordId attached (new Folk record proposal).",
      });
    }

    let liveRecord: Record<string, unknown>;
    try {
      if (proposal.entityType === "company") {
        liveRecord = (await folkClient.getCompany(
          proposal.folkRecordId,
        )) as unknown as Record<string, unknown>;
      } else {
        liveRecord = (await folkClient.getPerson(
          proposal.folkRecordId,
        )) as unknown as Record<string, unknown>;
      }
    } catch (fetchErr) {
      if (
        (fetchErr instanceof FolkApiError && fetchErr.status === 404) ||
        (fetchErr instanceof Error && /\bHTTP 404\b/i.test(fetchErr.message))
      ) {
        return Response.json({
          liveRecord: null,
          notFoundInFolk: true,
          baseSnapshot: proposal.baseSnapshotJson,
          proposedChanges: proposal.proposedChangesJson,
          conflicts: [],
          note: "Record no longer exists in Folk (HTTP 404). Relink to its replacement in Folk or ignore/unlink it.",
        });
      }
      throw fetchErr;
    }

    const conflicts = detectFolkFieldConflicts({
      proposedChanges: stripInternalProposalKeys(proposal.proposedChangesJson),
      baseSnapshot: proposal.baseSnapshotJson,
      liveRecord,
    });

    return Response.json({
      liveRecord,
      baseSnapshot: proposal.baseSnapshotJson,
      proposedChanges: proposal.proposedChangesJson,
      conflicts,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
