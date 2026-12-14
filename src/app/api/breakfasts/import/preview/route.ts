import { desc } from "drizzle-orm";
import { z } from "zod";
import { getDb, isDatabaseConfigured, schema } from "@/db";
import { errorResponse } from "@/lib/api-auth";
import { requireFounderSession } from "@/lib/auth";
import { matchBreakfastRowToFolk } from "@/lib/breakfasts/import-parser";
import { normalizeLocale } from "@/lib/breakfasts/rules";
import {
  createFolkClientFromEnv,
  listAllFolkPeople,
  searchFolkPeople,
} from "@/lib/folk/client";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const previewSchema = z.object({
  blocks: z
    .array(
      z.object({
        locale: z.string().min(1),
        headerLabel: z.string(),
        dateLabel: z.string().nullable().optional(),
        stoppedAtMarker: z.string().nullable().optional(),
        rows: z.array(
          z.object({
            rowNumber: z.number().int().positive(),
            rawName: z.string().min(1),
            companyHint: z.string().nullable().optional(),
            roleHint: z.string().nullable().optional(),
            folkPersonIdHint: z.string().nullable().optional(),
            emailHint: z.string().nullable().optional(),
            invitedRaw: z.string().nullable().optional(),
            acceptedRaw: z.string().nullable().optional(),
            suggestedResponseStatus: z
              .enum([
                "provisional",
                "no_response",
                "accepted",
                "maybe",
                "interested_next_time",
                "declined",
              ])
              .optional(),
            suggestedChaseStatus: z.enum(["none", "invited"]).optional(),
            notes: z.string().nullable().optional(),
          }),
        ),
      }),
    )
    .min(1),
});

export async function POST(request: Request) {
  try {
    await requireFounderSession();
    if (!isDatabaseConfigured()) {
      return Response.json(
        { error: "Database is not configured" },
        { status: 503 },
      );
    }

    const folkClient = createFolkClientFromEnv();
    if (!folkClient) {
      return Response.json(
        { error: "FOLK_API_KEY is not configured" },
        { status: 503 },
      );
    }

    const body = previewSchema.parse(await request.json());
    const db = getDb();

    const [{ items: initialPeople, pagesFetched, truncated }, events, personLinks, invitations] =
      await Promise.all([
        listAllFolkPeople(folkClient, 30),
        db
          .select()
          .from(schema.breakfastEvents)
          .orderBy(desc(schema.breakfastEvents.eventDate)),
        db.select().from(schema.folkPeopleLink),
        db.select().from(schema.breakfastInvitations),
      ]);

    const peopleById = new Map(initialPeople.map((p) => [p.id, p]));

    // Directly fetch any explicit Folk person IDs from flat CSV rows if not in the initial pages.
    const missingFolkIds = new Set<string>();
    for (const block of body.blocks) {
      for (const row of block.rows) {
        const fid = row.folkPersonIdHint?.trim();
        if (fid && !peopleById.has(fid)) {
          missingFolkIds.add(fid);
        }
      }
    }
    const idTargets = Array.from(missingFolkIds).slice(0, 60);
    const ID_BATCH_SIZE = 6;
    for (let i = 0; i < idTargets.length; i += ID_BATCH_SIZE) {
      const batch = idTargets.slice(i, i + ID_BATCH_SIZE);
      const fetched = await Promise.all(
        batch.map((id) => folkClient.getPerson(id).catch(() => null)),
      );
      for (const person of fetched) {
        if (person && !peopleById.has(person.id)) {
          peopleById.set(person.id, person);
        }
      }
    }

    // Run targeted server-side Folk searches for any rows still unmatched,
    // so contacts beyond the initial page cap (e.g. >3,000 workspace contacts) are still found.
    const seededPeople = Array.from(peopleById.values());
    const unmatchedNames = new Set<string>();
    for (const block of body.blocks) {
      for (const row of block.rows) {
        const initialMatch = matchBreakfastRowToFolk(
          {
            rowNumber: row.rowNumber,
            rawName: row.rawName,
            companyHint: row.companyHint ?? null,
            roleHint: row.roleHint ?? null,
            folkPersonIdHint: row.folkPersonIdHint ?? null,
            emailHint: row.emailHint ?? null,
            notes: row.notes ?? null,
          },
          seededPeople,
        );
        if (initialMatch.status === "unmatched") {
          const cleaned = row.rawName.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
          if (cleaned) unmatchedNames.add(cleaned);
        }
      }
    }

    const targetedTargets = Array.from(unmatchedNames).slice(0, 45);
    const BATCH_SIZE = 5;
    for (let i = 0; i < targetedTargets.length; i += BATCH_SIZE) {
      const batch = targetedTargets.slice(i, i + BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map((name) =>
          searchFolkPeople(folkClient, name, { skipPaginatedFallback: true }).catch(
            () => ({ items: [], strategy: "server_filter" as const }),
          ),
        ),
      );
      for (const res of batchResults) {
        for (const p of res.items) {
          if (!peopleById.has(p.id)) {
            peopleById.set(p.id, p);
          }
        }
      }
    }

    const folkPeople = Array.from(peopleById.values());

    const folkIdByLinkId = new Map(personLinks.map((p) => [p.id, p.folkPersonId]));
    const suppressedFolkIds = new Set(
      personLinks.filter((p) => p.contactSuppressed).map((p) => p.folkPersonId),
    );

    const eventIdsByFolkPersonId = new Map<string, Set<string>>();
    const existingByFolkAndEvent = new Map<
      string,
      {
        invitationId: string;
        responseStatus: string;
        chaseStatus: string;
        hasNote: boolean;
      }
    >();
    for (const inv of invitations) {
      const folkPersonId = folkIdByLinkId.get(inv.folkPersonLinkId);
      if (!folkPersonId) continue;
      const set = eventIdsByFolkPersonId.get(folkPersonId) ?? new Set<string>();
      set.add(inv.eventId);
      eventIdsByFolkPersonId.set(folkPersonId, set);
      existingByFolkAndEvent.set(`${folkPersonId}:${inv.eventId}`, {
        invitationId: inv.id,
        responseStatus: inv.responseStatus,
        chaseStatus: inv.chaseStatus,
        hasNote: Boolean(inv.specialRequests?.trim()),
      });
    }

    const activeStatuses = new Set(["planning", "inviting", "confirmed"]);
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);

    const previewBlocks = body.blocks.map((block) => {
      const normBlockLocale = normalizeLocale(block.locale);
      const matchingEvents = events.filter(
        (ev) => normalizeLocale(ev.locale) === normBlockLocale,
      );
      const activeEventsAscending = matchingEvents
        .filter((ev) => activeStatuses.has(ev.status))
        .sort((a, b) => a.eventDate.getTime() - b.eventDate.getTime());
      const soonestUpcomingActive =
        activeEventsAscending.find((ev) => ev.eventDate >= startOfToday) ??
        null;
      const suggestedEvent =
        soonestUpcomingActive ??
        activeEventsAscending[0] ??
        matchingEvents[0] ??
        null;

      const rows = block.rows.map((row) => {
        const match = matchBreakfastRowToFolk(
          {
            rowNumber: row.rowNumber,
            rawName: row.rawName,
            companyHint: row.companyHint ?? null,
            roleHint: row.roleHint ?? null,
            folkPersonIdHint: row.folkPersonIdHint ?? null,
            emailHint: row.emailHint ?? null,
            notes: row.notes ?? null,
          },
          folkPeople,
        );

        const bestFolkId = match.bestMatch?.folkPersonId ?? null;
        const alreadyOnEventIds = bestFolkId
          ? Array.from(eventIdsByFolkPersonId.get(bestFolkId) ?? [])
          : [];
        const contactSuppressed = bestFolkId
          ? suppressedFolkIds.has(bestFolkId)
          : false;

        const candidateAnnotations: Record<
          string,
          {
            alreadyOnEventIds: string[];
            contactSuppressed: boolean;
            existingStatusByEventId: Record<
              string,
              {
                invitationId: string;
                responseStatus: string;
                chaseStatus: string;
                hasNote: boolean;
              }
            >;
          }
        > = {};
        for (const c of match.candidates) {
          const eventIdsForCandidate = Array.from(
            eventIdsByFolkPersonId.get(c.folkPersonId) ?? [],
          );
          const existingStatusByEventId: Record<
            string,
            {
              invitationId: string;
              responseStatus: string;
              chaseStatus: string;
              hasNote: boolean;
            }
          > = {};
          for (const evId of eventIdsForCandidate) {
            const info = existingByFolkAndEvent.get(`${c.folkPersonId}:${evId}`);
            if (info) {
              existingStatusByEventId[evId] = info;
            }
          }
          candidateAnnotations[c.folkPersonId] = {
            alreadyOnEventIds: eventIdsForCandidate,
            contactSuppressed: suppressedFolkIds.has(c.folkPersonId),
            existingStatusByEventId,
          };
        }

        return {
          rowNumber: row.rowNumber,
          rawName: row.rawName,
          companyHint: row.companyHint ?? null,
          roleHint: row.roleHint ?? null,
          invitedRaw: row.invitedRaw ?? null,
          acceptedRaw: row.acceptedRaw ?? null,
          suggestedResponseStatus: row.suggestedResponseStatus ?? "provisional",
          suggestedChaseStatus: row.suggestedChaseStatus ?? "none",
          notes: row.notes ?? null,
          match,
          alreadyOnEventIds,
          contactSuppressed,
          candidateAnnotations,
        };
      });

      return {
        locale: block.locale,
        headerLabel: block.headerLabel,
        dateLabel: block.dateLabel ?? null,
        stoppedAtMarker: block.stoppedAtMarker ?? null,
        suggestedEventId: suggestedEvent?.id ?? null,
        rows,
      };
    });

    return Response.json({
      folkPeopleTotal: folkPeople.length,
      folkPagesFetched: pagesFetched,
      folkTruncated: truncated,
      existingEvents: events.map((ev) => ({
        id: ev.id,
        locale: ev.locale,
        title: ev.title,
        eventDate: ev.eventDate.toISOString(),
        status: ev.status,
      })),
      blocks: previewBlocks,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
