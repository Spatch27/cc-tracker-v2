import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import {
  acknowledgeWarning,
  unacknowledgeWarning,
} from "@/lib/relationships/warnings";

export const dynamic = "force-dynamic";

const payloadSchema = z.object({
  scopeKey: z.string().min(1).max(200),
  warningCode: z.string().min(1).max(100),
  fingerprint: z.string().min(1).max(100),
});

export async function POST(request: Request) {
  try {
    const founder = await requireFounderSession();
    if (!founder.userId || !isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const body = payloadSchema.parse(await request.json());
    await acknowledgeWarning(getDb(), {
      userId: founder.userId,
      scopeKey: body.scopeKey,
      warningCode: body.warningCode,
      fingerprint: body.fingerprint,
    });

    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const founder = await requireFounderSession();
    if (!founder.userId || !isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const body = payloadSchema.parse(await request.json());
    await unacknowledgeWarning(getDb(), {
      userId: founder.userId,
      scopeKey: body.scopeKey,
      warningCode: body.warningCode,
      fingerprint: body.fingerprint,
    });

    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
