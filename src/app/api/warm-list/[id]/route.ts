import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import {
  deleteWarmListItem,
  updateWarmListItem,
} from "@/lib/warm-list/mutations";

export const dynamic = "force-dynamic";

const patchWarmSchema = z.object({
  folkPersonLinkId: z.string().uuid().nullable().optional(),
  fullName: z.string().trim().min(1).max(200).optional(),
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
  pushKind: z.enum(["next_week", "two_weeks", "next_month"]).optional(),
  markDone: z.boolean().optional(),
  touchpointSummary: z.string().max(500).nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id } = await context.params;
    const body = patchWarmSchema.parse(await request.json());
    const db = getDb();

    const updated = await updateWarmListItem(db, id, body, {
      actorType: "human",
      actorUserId: founder.userId,
    });

    return Response.json({ item: updated });
  } catch (err) {
    if (err instanceof Error && err.message === "Warm list item not found") {
      return Response.json({ error: err.message }, { status: 404 });
    }
    return errorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const { id } = await context.params;
    const deleted = await deleteWarmListItem(getDb(), id, {
      actorType: "human",
      actorUserId: founder.userId,
    });

    return Response.json({ ok: true, id: deleted.id });
  } catch (err) {
    if (err instanceof Error && err.message === "Warm list item not found") {
      return Response.json({ error: err.message }, { status: 404 });
    }
    return errorResponse(err);
  }
}
