import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import {
  auditWarmListLinks,
  type WarmMatchCandidate,
} from "@/lib/warm-list/matching";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json({ error: "Database is not configured" }, { status: 503 });
    }

    const db = getDb();
    const [warmItems, people, companies] = await Promise.all([
      db
        .select({
          id: schema.warmListItems.id,
          fullName: schema.warmListItems.fullName,
          companyOrRole: schema.warmListItems.companyOrRole,
          folkPersonLinkId: schema.warmListItems.folkPersonLinkId,
        })
        .from(schema.warmListItems),
      db
        .select({
          id: schema.folkPeopleLink.id,
          folkPersonId: schema.folkPeopleLink.folkPersonId,
          fullName: schema.folkPeopleLink.fullName,
          email: schema.folkPeopleLink.email,
          linkedinUrl: schema.folkPeopleLink.linkedinUrl,
          jobTitle: schema.folkPeopleLink.jobTitle,
          folkCompanyLinkId: schema.folkPeopleLink.folkCompanyLinkId,
        })
        .from(schema.folkPeopleLink),
      db
        .select({
          id: schema.folkCompaniesLink.id,
          name: schema.folkCompaniesLink.name,
        })
        .from(schema.folkCompaniesLink),
    ]);

    const companyById = new Map(companies.map((c) => [c.id, c.name]));
    const candidates: WarmMatchCandidate[] = people.map((p) => ({
      folkPersonLinkId: p.id,
      folkPersonId: p.folkPersonId,
      fullName: p.fullName,
      email: p.email,
      linkedinUrl: p.linkedinUrl,
      jobTitle: p.jobTitle,
      companyName: p.folkCompanyLinkId
        ? companyById.get(p.folkCompanyLinkId) ?? null
        : null,
    }));

    const report = auditWarmListLinks(warmItems, candidates);
    return Response.json({ report });
  } catch (err) {
    return errorResponse(err);
  }
}
