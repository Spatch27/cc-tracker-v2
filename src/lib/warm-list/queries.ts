import { desc, inArray } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import { ensureAllowlistedFounders } from "@/lib/founders";
import {
  classifyWarmFollowUp,
  compareWarmListItems,
  matchesWarmOwner,
  type WarmDueBucket,
  type WarmRelationshipType,
  type WarmStatus,
  type WarmTemperature,
} from "@/lib/warm-list/rules";

export interface SerializedWarmListItem {
  id: string;
  folkPersonLinkId: string | null;
  fullName: string;
  companyOrRole: string | null;
  ownerUserId: string | null;
  ownerName: string;
  sharedWithBothFounders: boolean;
  relationshipType: WarmRelationshipType;
  temperature: WarmTemperature;
  status: WarmStatus;
  dueBucket: WarmDueBucket;
  nextFollowUpDate: string | null;
  nextAction: string | null;
  lastTouchpointSummary: string | null;
  notes: string | null;
  agentBriefingNote: string | null;
  agentBriefingUpdatedAt: string | null;
  lastContactedAt: string | null;
  createdAt: string;
  updatedAt: string;
  folkPerson: {
    id: string;
    folkPersonId: string;
    fullName: string;
    email: string | null;
    jobTitle: string | null;
    linkedinUrl: string | null;
    companyName: string | null;
    contactSuppressed: boolean;
  } | null;
  latestSyncedActivity: {
    id: string;
    occurredAt: string;
    channel: string;
    direction: string;
    subject: string | null;
    bodyPreview: string | null;
  } | null;
}

export async function listWarmListItems(
  db: AppDatabase,
  options?: {
    ownerUserId?: string;
    status?: WarmStatus | "all" | "due";
    relationshipType?: WarmRelationshipType | "all";
    temperature?: WarmTemperature | "all";
    search?: string;
    now?: Date;
  },
): Promise<SerializedWarmListItem[]> {
  const now = options?.now ?? new Date();

  let rows: Array<typeof schema.warmListItems.$inferSelect>;
  try {
    rows = await db.select().from(schema.warmListItems);
  } catch {
    // Graceful fallback before 0006 migration is applied on existing environments.
    return [];
  }

  if (rows.length === 0) {
    return [];
  }

  const founders = await ensureAllowlistedFounders(db);
  const founderMap = new Map(founders.map((f) => [f.id, f.name]));

  const folkIds = Array.from(
    new Set(
      rows
        .map((r) => r.folkPersonLinkId)
        .filter((v): v is string => Boolean(v)),
    ),
  );

  const [people, activities] = await Promise.all([
    folkIds.length > 0
      ? db
          .select()
          .from(schema.folkPeopleLink)
          .where(inArray(schema.folkPeopleLink.id, folkIds))
      : Promise.resolve([]),
    folkIds.length > 0
      ? db
          .select()
          .from(schema.outreachActivities)
          .where(inArray(schema.outreachActivities.folkPersonLinkId, folkIds))
          .orderBy(desc(schema.outreachActivities.occurredAt))
      : Promise.resolve([]),
  ]);

  const companyIds = Array.from(
    new Set(
      people
        .map((p) => p.folkCompanyLinkId)
        .filter((v): v is string => Boolean(v)),
    ),
  );
  const companies =
    companyIds.length > 0
      ? await db
          .select({
            id: schema.folkCompaniesLink.id,
            name: schema.folkCompaniesLink.name,
          })
          .from(schema.folkCompaniesLink)
          .where(inArray(schema.folkCompaniesLink.id, companyIds))
      : [];

  const companyNameMap = new Map(companies.map((c) => [c.id, c.name]));
  const personMap = new Map(people.map((p) => [p.id, p]));
  const latestActivityByPerson = new Map<
    string,
    typeof schema.outreachActivities.$inferSelect
  >();
  for (const act of activities) {
    if (!act.folkPersonLinkId) continue;
    if (!latestActivityByPerson.has(act.folkPersonLinkId)) {
      latestActivityByPerson.set(act.folkPersonLinkId, act);
    }
  }

  let items: SerializedWarmListItem[] = rows.map((r) => {
    const folkPerson = r.folkPersonLinkId
      ? personMap.get(r.folkPersonLinkId) ?? null
      : null;
    const latestAct = r.folkPersonLinkId
      ? latestActivityByPerson.get(r.folkPersonLinkId) ?? null
      : null;

    const ownerName = r.sharedWithBothFounders
      ? "Tim & Ben"
      : r.ownerUserId
        ? founderMap.get(r.ownerUserId) ?? "Unassigned"
        : "Unassigned";

    const dueBucket = classifyWarmFollowUp(
      {
        status: r.status,
        nextFollowUpDate: r.nextFollowUpDate,
      },
      now,
    );

    return {
      id: r.id,
      folkPersonLinkId: r.folkPersonLinkId,
      fullName: r.fullName,
      companyOrRole: r.companyOrRole,
      ownerUserId: r.ownerUserId,
      ownerName,
      sharedWithBothFounders: r.sharedWithBothFounders,
      relationshipType: r.relationshipType,
      temperature: r.temperature,
      status: r.status,
      dueBucket,
      nextFollowUpDate: r.nextFollowUpDate
        ? r.nextFollowUpDate.toISOString()
        : null,
      nextAction: r.nextAction,
      lastTouchpointSummary: r.lastTouchpointSummary,
      notes: r.notes,
      agentBriefingNote: r.agentBriefingNote,
      agentBriefingUpdatedAt: r.agentBriefingUpdatedAt
        ? r.agentBriefingUpdatedAt.toISOString()
        : null,
      lastContactedAt: r.lastContactedAt ? r.lastContactedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      folkPerson: folkPerson
        ? {
            id: folkPerson.id,
            folkPersonId: folkPerson.folkPersonId,
            fullName: folkPerson.fullName,
            email: folkPerson.email,
            jobTitle: folkPerson.jobTitle,
            linkedinUrl: folkPerson.linkedinUrl,
            companyName: folkPerson.folkCompanyLinkId
              ? companyNameMap.get(folkPerson.folkCompanyLinkId) ?? null
              : null,
            contactSuppressed: folkPerson.contactSuppressed,
          }
        : null,
      latestSyncedActivity: latestAct
        ? {
            id: latestAct.id,
            occurredAt: latestAct.occurredAt.toISOString(),
            channel: latestAct.channel,
            direction: latestAct.direction,
            subject: latestAct.subject,
            bodyPreview: latestAct.bodyPreview,
          }
        : null,
    };
  });

  if (options?.ownerUserId && options.ownerUserId !== "all") {
    items = items.filter((item) =>
      matchesWarmOwner(item, options.ownerUserId!),
    );
  }
  if (options?.status && options.status !== "all") {
    if (options.status === "due") {
      items = items.filter(
        (item) =>
          item.dueBucket === "overdue" || item.dueBucket === "due_this_week",
      );
    } else {
      items = items.filter((item) => item.status === options.status);
    }
  }
  if (options?.relationshipType && options.relationshipType !== "all") {
    items = items.filter(
      (item) => item.relationshipType === options.relationshipType,
    );
  }
  if (options?.temperature && options.temperature !== "all") {
    items = items.filter((item) => item.temperature === options.temperature);
  }
  if (options?.search && options.search.trim()) {
    const tokens = options.search
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    items = items.filter((item) => {
      const hay = [
        item.fullName,
        item.companyOrRole,
        item.nextAction,
        item.lastTouchpointSummary,
        item.notes,
        item.agentBriefingNote,
        item.folkPerson?.email,
        item.folkPerson?.companyName,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }

  return items.sort((a, b) => compareWarmListItems(a, b, now));
}
