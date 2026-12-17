import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { proposeNewFolkContactFromWarm } from "@/lib/warm-list/reconcile-folk";

export const dynamic = "force-dynamic";

const proposeFolkSchema = z.object({
  warmItemId: z.string().uuid(),
  fullName: z.string().trim().min(1).max(200),
  companyName: z.string().trim().max(200).nullable().optional(),
  jobTitle: z.string().trim().max(200).nullable().optional(),
  email: z.string().trim().email().nullable().optional().or(z.literal("")),
  linkedinUrl: z.string().trim().max(400).nullable().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
});

export async function POST(request: Request) {
  try {
    const founder = await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const body = proposeFolkSchema.parse(await request.json());
    const db = getDb();
    const proposal = await proposeNewFolkContactFromWarm(db, {
      warmItemId: body.warmItemId,
      fullName: body.fullName,
      companyName: body.companyName || null,
      jobTitle: body.jobTitle || null,
      email: body.email || null,
      linkedinUrl: body.linkedinUrl || null,
      note: body.note || null,
      actorUserId: founder.userId,
    });

    return Response.json({ proposal });
  } catch (err) {
    return errorResponse(err);
  }
}
