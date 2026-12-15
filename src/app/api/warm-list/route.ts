import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { ensureAllowlistedFounders } from "@/lib/founders";
import { createWarmListItem } from "@/lib/warm-list/mutations";
import { listWarmListItems } from "@/lib/warm-list/queries";

export const dynamic = "force-dynamic";

const createWarmSchema = z.object({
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

export async function GET(request: Request) {
  try {
    await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json({ items: [], founders: [], databaseConfigured: false });
    }

    const db = getDb();
    const url = new URL(request.url);
    const ownerUserId = url.searchParams.get("owner") ?? undefined;
    const statusParam = url.searchParams.get("status") ?? undefined;

    const [founders, items] = await Promise.all([
      ensureAllowlistedFounders(db),
      listWarmListItems(db, {
        ownerUserId,
        status: statusParam as
          | "active"
          | "waiting"
          | "parked"
          | "converted"
          | "due"
          | "all"
          | undefined,
      }),
    ]);

    return Response.json({ items, founders, databaseConfigured: true });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const body = createWarmSchema.parse(await request.json());
    const db = getDb();

    const created = await createWarmListItem(db, body, {
      actorType: "human",
      actorUserId: founder.userId,
    });

    return Response.json({ item: created }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
