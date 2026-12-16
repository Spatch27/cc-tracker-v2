import { eq, inArray, or } from "drizzle-orm";
import { type AppDatabase, schema } from "@/db";

export interface ProposalContextLink {
  label: string;
  href: string;
  kind: "breakfast" | "gold_account";
}

export interface ProposalContext {
  entityLabel: "Contact" | "Company" | "Breakfast" | "Gold Account";
  relatedContactNames: string[];
  links: ProposalContextLink[];
  ownerUserIds: string[];
}

export interface ProposalContextInput {
  id: string;
  entityType: "person" | "company" | "gold_account" | "breakfast_event";
  entityId: string;
  folkRecordId: string | null;
  proposedByUserId?: string | null;
  proposedChangesJson: Record<string, unknown>;
}

/**
 * Matches a proposal against a founder owner filter (`"all"` or a founder userId).
 * Shared or non-Gold proposals with no resolved Gold owner (`ownerUserIds` empty)
 * remain visible to both founders so shared items aren't hidden.
 */
export function matchesProposalOwnerFilter(
  ownerUserIds: readonly string[] | undefined,
  ownerFilter: string,
): boolean {
  if (!ownerFilter || ownerFilter === "all") return true;
  if (!ownerUserIds || ownerUserIds.length === 0) return true;
  return ownerUserIds.includes(ownerFilter);
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string | null | undefined): boolean {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function getDefaultEntityLabel(
  entityType: ProposalContextInput["entityType"],
): ProposalContext["entityLabel"] {
  switch (entityType) {
    case "person":
      return "Contact";
    case "company":
      return "Company";
    case "breakfast_event":
      return "Breakfast";
    case "gold_account":
      return "Gold Account";
  }
}

function addUniqueLink(
  map: Map<string, ProposalContextLink>,
  link: ProposalContextLink,
) {
  if (!map.has(link.href)) {
    map.set(link.href, link);
  }
}

/**
 * Loads lightweight tracker context (linked Breakfast events, Gold List accounts,
 * and linked contact names) for every proposal shown in the Review Queue so
 * founders can verify company vs. contact drift and jump straight to records.
 */
export async function buildProposalContextMap(
  db: AppDatabase,
  proposals: readonly ProposalContextInput[],
): Promise<Record<string, ProposalContext>> {
  const result: Record<string, ProposalContext> = {};
  if (proposals.length === 0) return result;

  const personLinkUuids = new Set<string>();
  const folkPersonIds = new Set<string>();
  const companyLinkUuids = new Set<string>();
  const folkCompanyIds = new Set<string>();
  const breakfastEventUuids = new Set<string>();
  const invitationUuids = new Set<string>();
  const goldAccountUuids = new Set<string>();

  for (const p of proposals) {
    if (p.entityType === "person") {
      if (isUuid(p.entityId)) personLinkUuids.add(p.entityId.trim());
      else if (p.entityId.startsWith("per_")) folkPersonIds.add(p.entityId);
      if (p.folkRecordId?.trim()) folkPersonIds.add(p.folkRecordId.trim());
    } else if (p.entityType === "company") {
      if (isUuid(p.entityId)) companyLinkUuids.add(p.entityId.trim());
      else if (p.entityId.startsWith("cmp_")) folkCompanyIds.add(p.entityId);
      if (p.folkRecordId?.trim()) folkCompanyIds.add(p.folkRecordId.trim());
    } else if (p.entityType === "breakfast_event") {
      const eventIdRaw =
        typeof p.proposedChangesJson._eventId === "string"
          ? p.proposedChangesJson._eventId
          : p.entityId;
      if (isUuid(eventIdRaw)) breakfastEventUuids.add(eventIdRaw.trim());
      const invIdRaw = p.proposedChangesJson._invitationId;
      if (typeof invIdRaw === "string" && isUuid(invIdRaw)) {
        invitationUuids.add(invIdRaw.trim());
      }
    } else if (p.entityType === "gold_account") {
      if (isUuid(p.entityId)) goldAccountUuids.add(p.entityId.trim());
    }
    if (typeof p.proposedChangesJson._goldAccountId === "string" && isUuid(p.proposedChangesJson._goldAccountId)) {
      goldAccountUuids.add(p.proposedChangesJson._goldAccountId.trim());
    }
    if (Array.isArray(p.proposedChangesJson._affectedGoldAccounts)) {
      for (const ga of p.proposedChangesJson._affectedGoldAccounts) {
        if (
          ga &&
          typeof ga === "object" &&
          typeof (ga as { goldAccountId?: unknown }).goldAccountId === "string" &&
          isUuid((ga as { goldAccountId: string }).goldAccountId)
        ) {
          goldAccountUuids.add((ga as { goldAccountId: string }).goldAccountId.trim());
        }
      }
    }
  }

  // Round 1: direct entity lookups referenced by proposals.
  const [
    directPeopleRows,
    directCompanyRows,
    directBreakfastRows,
    directInvitationRows,
    directGoldAccountRows,
  ] = await Promise.all([
    personLinkUuids.size > 0 || folkPersonIds.size > 0
      ? db
          .select({
            id: schema.folkPeopleLink.id,
            folkPersonId: schema.folkPeopleLink.folkPersonId,
            folkCompanyLinkId: schema.folkPeopleLink.folkCompanyLinkId,
            fullName: schema.folkPeopleLink.fullName,
          })
          .from(schema.folkPeopleLink)
          .where(
            personLinkUuids.size > 0 && folkPersonIds.size > 0
              ? or(
                  inArray(schema.folkPeopleLink.id, Array.from(personLinkUuids)),
                  inArray(
                    schema.folkPeopleLink.folkPersonId,
                    Array.from(folkPersonIds),
                  ),
                )
              : personLinkUuids.size > 0
                ? inArray(schema.folkPeopleLink.id, Array.from(personLinkUuids))
                : inArray(
                    schema.folkPeopleLink.folkPersonId,
                    Array.from(folkPersonIds),
                  ),
          )
      : Promise.resolve([]),
    companyLinkUuids.size > 0 || folkCompanyIds.size > 0
      ? db
          .select({
            id: schema.folkCompaniesLink.id,
            folkCompanyId: schema.folkCompaniesLink.folkCompanyId,
            name: schema.folkCompaniesLink.name,
          })
          .from(schema.folkCompaniesLink)
          .where(
            companyLinkUuids.size > 0 && folkCompanyIds.size > 0
              ? or(
                  inArray(
                    schema.folkCompaniesLink.id,
                    Array.from(companyLinkUuids),
                  ),
                  inArray(
                    schema.folkCompaniesLink.folkCompanyId,
                    Array.from(folkCompanyIds),
                  ),
                )
              : companyLinkUuids.size > 0
                ? inArray(
                    schema.folkCompaniesLink.id,
                    Array.from(companyLinkUuids),
                  )
                : inArray(
                    schema.folkCompaniesLink.folkCompanyId,
                    Array.from(folkCompanyIds),
                  ),
          )
      : Promise.resolve([]),
    breakfastEventUuids.size > 0
      ? db
          .select({
            id: schema.breakfastEvents.id,
            title: schema.breakfastEvents.title,
          })
          .from(schema.breakfastEvents)
          .where(
            inArray(schema.breakfastEvents.id, Array.from(breakfastEventUuids)),
          )
      : Promise.resolve([]),
    invitationUuids.size > 0
      ? db
          .select({
            id: schema.breakfastInvitations.id,
            eventId: schema.breakfastInvitations.eventId,
            folkPersonLinkId: schema.breakfastInvitations.folkPersonLinkId,
            personName: schema.folkPeopleLink.fullName,
          })
          .from(schema.breakfastInvitations)
          .innerJoin(
            schema.folkPeopleLink,
            eq(
              schema.breakfastInvitations.folkPersonLinkId,
              schema.folkPeopleLink.id,
            ),
          )
          .where(
            inArray(
              schema.breakfastInvitations.id,
              Array.from(invitationUuids),
            ),
          )
      : Promise.resolve([]),
    goldAccountUuids.size > 0
      ? db
          .select({
            id: schema.goldAccounts.id,
            companyName: schema.folkCompaniesLink.name,
            ownerUserId: schema.goldAccounts.ownerUserId,
          })
          .from(schema.goldAccounts)
          .innerJoin(
            schema.folkCompaniesLink,
            eq(
              schema.goldAccounts.folkCompanyLinkId,
              schema.folkCompaniesLink.id,
            ),
          )
          .where(inArray(schema.goldAccounts.id, Array.from(goldAccountUuids)))
      : Promise.resolve([]),
  ]);

  const personByUuid = new Map<string, (typeof directPeopleRows)[number]>();
  const personByFolkId = new Map<string, (typeof directPeopleRows)[number]>();
  for (const row of directPeopleRows) {
    personByUuid.set(row.id, row);
    personByFolkId.set(row.folkPersonId, row);
  }

  const companyByUuid = new Map<string, (typeof directCompanyRows)[number]>();
  const companyByFolkId = new Map<string, (typeof directCompanyRows)[number]>();
  for (const row of directCompanyRows) {
    companyByUuid.set(row.id, row);
    companyByFolkId.set(row.folkCompanyId, row);
  }

  const breakfastById = new Map(directBreakfastRows.map((b) => [b.id, b]));
  const invitationById = new Map(directInvitationRows.map((i) => [i.id, i]));
  const goldById = new Map(directGoldAccountRows.map((g) => [g.id, g]));

  const directCompanyIds = directCompanyRows.map((c) => c.id);
  const allCompanyIds = new Set<string>(directCompanyIds);
  for (const person of directPeopleRows) {
    if (person.folkCompanyLinkId) {
      allCompanyIds.add(person.folkCompanyLinkId);
    }
  }

  // Round 2: contacts belonging to flagged companies, plus Gold List accounts by company link.
  const [companyPeopleRows, goldAccountsByCompanyRows] = await Promise.all([
    directCompanyIds.length > 0
      ? db
          .select({
            id: schema.folkPeopleLink.id,
            folkPersonId: schema.folkPeopleLink.folkPersonId,
            folkCompanyLinkId: schema.folkPeopleLink.folkCompanyLinkId,
            fullName: schema.folkPeopleLink.fullName,
          })
          .from(schema.folkPeopleLink)
          .where(
            inArray(schema.folkPeopleLink.folkCompanyLinkId, directCompanyIds),
          )
      : Promise.resolve([]),
    allCompanyIds.size > 0
      ? db
          .select({
            id: schema.goldAccounts.id,
            folkCompanyLinkId: schema.goldAccounts.folkCompanyLinkId,
            companyName: schema.folkCompaniesLink.name,
            ownerUserId: schema.goldAccounts.ownerUserId,
          })
          .from(schema.goldAccounts)
          .innerJoin(
            schema.folkCompaniesLink,
            eq(
              schema.goldAccounts.folkCompanyLinkId,
              schema.folkCompaniesLink.id,
            ),
          )
          .where(
            inArray(
              schema.goldAccounts.folkCompanyLinkId,
              Array.from(allCompanyIds),
            ),
          )
      : Promise.resolve([]),
  ]);

  const peopleByCompanyUuid = new Map<
    string,
    Array<{ id: string; fullName: string }>
  >();
  for (const row of companyPeopleRows) {
    personByUuid.set(row.id, row);
    personByFolkId.set(row.folkPersonId, row);
    if (row.folkCompanyLinkId) {
      const list = peopleByCompanyUuid.get(row.folkCompanyLinkId) ?? [];
      list.push({ id: row.id, fullName: row.fullName });
      peopleByCompanyUuid.set(row.folkCompanyLinkId, list);
    }
  }

  const goldByCompanyUuid = new Map<
    string,
    { id: string; companyName: string; ownerUserId: string }
  >();
  for (const g of goldAccountsByCompanyRows) {
    goldByCompanyUuid.set(g.folkCompanyLinkId, {
      id: g.id,
      companyName: g.companyName,
      ownerUserId: g.ownerUserId,
    });
  }

  // Round 3: breakfast invitations + Gold List contact links for all resolved people.
  const allPersonIds = new Set<string>(personByUuid.keys());
  for (const inv of directInvitationRows) {
    allPersonIds.add(inv.folkPersonLinkId);
  }

  const [invitationsForPeople, goldContactsForPeople] = await Promise.all([
    allPersonIds.size > 0
      ? db
          .select({
            folkPersonLinkId: schema.breakfastInvitations.folkPersonLinkId,
            eventId: schema.breakfastEvents.id,
            eventTitle: schema.breakfastEvents.title,
          })
          .from(schema.breakfastInvitations)
          .innerJoin(
            schema.breakfastEvents,
            eq(schema.breakfastInvitations.eventId, schema.breakfastEvents.id),
          )
          .where(
            inArray(
              schema.breakfastInvitations.folkPersonLinkId,
              Array.from(allPersonIds),
            ),
          )
      : Promise.resolve([]),
    allPersonIds.size > 0
      ? db
          .select({
            folkPersonLinkId: schema.goldAccountContacts.folkPersonLinkId,
            goldAccountId: schema.goldAccounts.id,
            companyName: schema.folkCompaniesLink.name,
            ownerUserId: schema.goldAccounts.ownerUserId,
          })
          .from(schema.goldAccountContacts)
          .innerJoin(
            schema.goldAccounts,
            eq(schema.goldAccountContacts.goldAccountId, schema.goldAccounts.id),
          )
          .innerJoin(
            schema.folkCompaniesLink,
            eq(
              schema.goldAccounts.folkCompanyLinkId,
              schema.folkCompaniesLink.id,
            ),
          )
          .where(
            inArray(
              schema.goldAccountContacts.folkPersonLinkId,
              Array.from(allPersonIds),
            ),
          )
      : Promise.resolve([]),
  ]);

  const breakfastsByPersonUuid = new Map<
    string,
    Array<{ eventId: string; eventTitle: string }>
  >();
  for (const row of invitationsForPeople) {
    const list = breakfastsByPersonUuid.get(row.folkPersonLinkId) ?? [];
    list.push({ eventId: row.eventId, eventTitle: row.eventTitle });
    breakfastsByPersonUuid.set(row.folkPersonLinkId, list);
  }

  const goldLinksByPersonUuid = new Map<
    string,
    Array<{ goldAccountId: string; companyName: string; ownerUserId: string }>
  >();
  for (const row of goldContactsForPeople) {
    if (!row.folkPersonLinkId) continue;
    const list = goldLinksByPersonUuid.get(row.folkPersonLinkId) ?? [];
    list.push({
      goldAccountId: row.goldAccountId,
      companyName: row.companyName,
      ownerUserId: row.ownerUserId,
    });
    goldLinksByPersonUuid.set(row.folkPersonLinkId, list);
  }

  for (const p of proposals) {
    const entityLabel = getDefaultEntityLabel(p.entityType);
    const contactNames = new Set<string>();
    const linkMap = new Map<string, ProposalContextLink>();
    const ownerIds = new Set<string>();
    if (p.proposedByUserId) {
      ownerIds.add(p.proposedByUserId);
    }

    if (p.entityType === "person") {
      const person =
        personByUuid.get(p.entityId) ??
        (p.folkRecordId ? personByFolkId.get(p.folkRecordId) : undefined) ??
        personByFolkId.get(p.entityId);

      if (person) {
        for (const b of breakfastsByPersonUuid.get(person.id) ?? []) {
          addUniqueLink(linkMap, {
            kind: "breakfast",
            label: b.eventTitle,
            href: `/breakfasts/${b.eventId}`,
          });
        }
        for (const g of goldLinksByPersonUuid.get(person.id) ?? []) {
          ownerIds.add(g.ownerUserId);
          addUniqueLink(linkMap, {
            kind: "gold_account",
            label: `Gold List: ${g.companyName}`,
            href: `/gold-lists/${g.goldAccountId}`,
          });
        }
        if (person.folkCompanyLinkId) {
          const g = goldByCompanyUuid.get(person.folkCompanyLinkId);
          if (g) {
            ownerIds.add(g.ownerUserId);
            addUniqueLink(linkMap, {
              kind: "gold_account",
              label: `Gold List: ${g.companyName}`,
              href: `/gold-lists/${g.id}`,
            });
          }
        }
      }
      if (Array.isArray(p.proposedChangesJson._affectedGoldAccounts)) {
        for (const ga of p.proposedChangesJson._affectedGoldAccounts) {
          if (
            ga &&
            typeof ga === "object" &&
            typeof (ga as { goldAccountId?: unknown }).goldAccountId === "string" &&
            typeof (ga as { companyName?: unknown }).companyName === "string"
          ) {
            const ref = ga as { goldAccountId: string; companyName: string };
            const resolvedGold = goldById.get(ref.goldAccountId);
            if (resolvedGold?.ownerUserId) {
              ownerIds.add(resolvedGold.ownerUserId);
            }
            addUniqueLink(linkMap, {
              kind: "gold_account",
              label: `Gold List: ${ref.companyName}`,
              href: `/gold-lists/${ref.goldAccountId}`,
            });
          }
        }
      }
    } else if (p.entityType === "company") {
      const company =
        companyByUuid.get(p.entityId) ??
        (p.folkRecordId ? companyByFolkId.get(p.folkRecordId) : undefined) ??
        companyByFolkId.get(p.entityId);

      if (company) {
        const gold = goldByCompanyUuid.get(company.id);
        if (gold) {
          ownerIds.add(gold.ownerUserId);
          addUniqueLink(linkMap, {
            kind: "gold_account",
            label: `Gold List: ${gold.companyName}`,
            href: `/gold-lists/${gold.id}`,
          });
        }
        for (const contact of peopleByCompanyUuid.get(company.id) ?? []) {
          contactNames.add(contact.fullName);
          for (const b of breakfastsByPersonUuid.get(contact.id) ?? []) {
            addUniqueLink(linkMap, {
              kind: "breakfast",
              label: b.eventTitle,
              href: `/breakfasts/${b.eventId}`,
            });
          }
        }
      }
    } else if (p.entityType === "breakfast_event") {
      const eventIdRaw =
        typeof p.proposedChangesJson._eventId === "string"
          ? p.proposedChangesJson._eventId
          : p.entityId;
      const breakfast = breakfastById.get(eventIdRaw);
      if (breakfast) {
        addUniqueLink(linkMap, {
          kind: "breakfast",
          label: breakfast.title,
          href: `/breakfasts/${breakfast.id}`,
        });
      }
      const invIdRaw = p.proposedChangesJson._invitationId;
      if (typeof invIdRaw === "string") {
        const inv = invitationById.get(invIdRaw);
        if (inv) {
          contactNames.add(inv.personName);
          for (const g of goldLinksByPersonUuid.get(inv.folkPersonLinkId) ?? []) {
            ownerIds.add(g.ownerUserId);
            addUniqueLink(linkMap, {
              kind: "gold_account",
              label: `Gold List: ${g.companyName}`,
              href: `/gold-lists/${g.goldAccountId}`,
            });
          }
        }
      }
    } else if (p.entityType === "gold_account") {
      const gold = goldById.get(p.entityId);
      if (gold) {
        ownerIds.add(gold.ownerUserId);
        addUniqueLink(linkMap, {
          kind: "gold_account",
          label: `Gold List: ${gold.companyName}`,
          href: `/gold-lists/${gold.id}`,
        });
      }
    }

    result[p.id] = {
      entityLabel,
      relatedContactNames: Array.from(contactNames),
      links: Array.from(linkMap.values()),
      ownerUserIds: Array.from(ownerIds),
    };
  }

  return result;
}
