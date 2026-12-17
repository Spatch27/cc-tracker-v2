import { eq, inArray } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { schema } from "@/db";
import type { FolkClientInterface, FolkPerson } from "@/lib/folk/types";
import { recordAuditEvent } from "@/lib/governance/audit";
import {
  ProposalGovernanceService,
  type ChangeProposalRecord,
  type ProposalStore,
} from "@/lib/governance/proposals";
import { normalizeExternalUrl, normalizeLinkedinUrl } from "@/lib/urls";
import {
  classifyWarmReconciliationRow,
  extractSignificantCompanyTokens,
  type FullFolkDirectoryPerson,
  type TrackerMembershipSummary,
  type WarmReconciliationCandidate,
  type WarmReconciliationClassification,
  type WarmReconciliationMatchTier,
} from "@/lib/warm-list/matching";
import { normalizeWarmName } from "@/lib/warm-list/rules";

export interface FolkDirectoryScanSnapshot {
  people: FolkPerson[];
  pagesFetched: number;
  truncated: boolean;
  durationMs: number;
  fetchedAtMs: number;
  error: string | null;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60_000;
let cachedSnapshot: FolkDirectoryScanSnapshot | null = null;

export function clearWarmReconciliationCache(): void {
  cachedSnapshot = null;
}

function getPersonFullName(person: FolkPerson): string {
  return (
    person.fullName?.trim() ||
    [person.firstName, person.lastName].filter(Boolean).join(" ").trim() ||
    person.emails?.[0] ||
    person.id
  );
}

function getPersonLinkedinUrl(person: FolkPerson): string | null {
  const urls = person.urls ?? [];
  const raw =
    urls.find((u) => u.toLowerCase().includes("linkedin.com")) ?? null;
  if (!raw) return null;
  return normalizeLinkedinUrl(raw).href ?? raw.trim();
}

/**
 * Paginates the full accessible Folk CRM `/people` directory with cursor loop
 * protection and a configurable page/time budget. Strictly read-only (`GET`).
 */
export async function listFullFolkDirectoryForReconciliation(
  folkClient: FolkClientInterface | null,
  options?: {
    maxPages?: number;
    timeBudgetMs?: number;
    forceRefresh?: boolean;
    cacheTtlMs?: number;
  },
): Promise<{ snapshot: FolkDirectoryScanSnapshot; cacheHit: boolean }> {
  const nowMs = Date.now();
  const ttlMs = options?.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  if (
    !options?.forceRefresh &&
    cachedSnapshot &&
    !cachedSnapshot.error &&
    !cachedSnapshot.truncated &&
    nowMs - cachedSnapshot.fetchedAtMs < ttlMs
  ) {
    return { snapshot: cachedSnapshot, cacheHit: true };
  }

  if (!folkClient) {
    return {
      snapshot: {
        people: [],
        pagesFetched: 0,
        truncated: true,
        durationMs: 0,
        fetchedAtMs: nowMs,
        error: "FOLK_API_KEY is not configured; full Folk directory search unavailable.",
      },
      cacheHit: false,
    };
  }

  const maxPages = Math.max(1, Math.min(200, options?.maxPages ?? 60));
  const timeBudgetMs = Math.max(1_000, options?.timeBudgetMs ?? 40_000);
  const startedMs = Date.now();
  const byId = new Map<string, FolkPerson>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let pagesFetched = 0;
  let truncated = false;
  let error: string | null = null;

  try {
    while (pagesFetched < maxPages) {
      if (pagesFetched > 0 && Date.now() - startedMs >= timeBudgetMs) {
        truncated = true;
        break;
      }

      const page = await folkClient.listPeople({ limit: 100, cursor });
      for (const item of page.items) {
        if (!byId.has(item.id)) {
          byId.set(item.id, item);
        }
      }
      pagesFetched += 1;

      const nextCursor = page.pagination?.nextCursor ?? undefined;
      if (!nextCursor) {
        break;
      }
      if (seenCursors.has(nextCursor)) {
        truncated = true;
        error =
          "Folk pagination returned a repeated cursor before reaching the end of the directory";
        break;
      }
      if (pagesFetched >= maxPages) {
        truncated = true;
        break;
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
  } catch (err) {
    truncated = true;
    error = err instanceof Error ? err.message : "Failed to scan Folk people directory";
  }

  const snapshot: FolkDirectoryScanSnapshot = {
    people: Array.from(byId.values()),
    pagesFetched,
    truncated,
    durationMs: Date.now() - startedMs,
    fetchedAtMs: Date.now(),
    error,
  };

  // Only cache complete scans so a partial failure or truncation never masks missing matches.
  if (!snapshot.error && !snapshot.truncated) {
    cachedSnapshot = snapshot;
  }

  return { snapshot, cacheHit: false };
}

export interface WarmReconciliationDuplicatePersonCluster {
  normalizedName: string;
  displayName: string;
  people: Array<{
    folkPersonId: string;
    fullName: string;
    companyName: string | null;
    email: string | null;
    jobTitle: string | null;
  }>;
}

export interface WarmReconciliationDuplicateCompanyCluster {
  companyKey: string;
  names: string[];
  folkCompanyIds: string[];
}

export interface WarmReconciliationItemReport {
  warmItemId: string;
  fullName: string;
  companyOrRole: string | null;
  ownerUserId: string | null;
  ownerName: string;
  sharedWithBothFounders: boolean;
  relationshipType: "lead" | "partner";
  temperature: "hot" | "warm" | "cold";
  status: "active" | "waiting" | "parked" | "converted";
  folkPersonLinkId: string | null;
  reconciliationKeepUnlinked: boolean;
  reconciliationDismissedFolkIds: string[];
  classification: WarmReconciliationClassification;
  tier: WarmReconciliationMatchTier;
  reason: string;
  linkedPerson: WarmReconciliationCandidate | null;
  candidates: WarmReconciliationCandidate[];
  dismissedCount: number;
}

export interface WarmFolkReconciliationReport {
  generatedAt: string;
  searchComplete: boolean;
  pagesFetched: number;
  totalFolkPeopleScanned: number;
  durationMs: number;
  cacheHit: boolean;
  error: string | null;
  summary: {
    totalWarmItems: number;
    linkedCount: number;
    unlinkedCount: number;
    keptUnlinkedCount: number;
    confirmedCount: number;
    highConfidenceCount: number;
    possibleCount: number;
    multipleCandidatesCount: number;
    needsInvestigationCount: number;
    noMatchCount: number;
    searchIncompleteCount: number;
  };
  duplicateFolkPeople: WarmReconciliationDuplicatePersonCluster[];
  duplicateFolkCompanies: WarmReconciliationDuplicateCompanyCluster[];
  items: WarmReconciliationItemReport[];
}

function emptyMemberships(): TrackerMembershipSummary {
  return {
    goldAccounts: [],
    breakfasts: [],
    otherWarmItems: [],
  };
}

/**
 * Runs a strictly read-only reconciliation comparing all Warm List contacts against
 * the full accessible Folk CRM directory plus existing tracker Gold/Breakfast memberships.
 */
export async function runFullWarmFolkReconciliation(
  db: AppDatabase,
  folkClient: FolkClientInterface | null,
  options?: {
    maxPages?: number;
    timeBudgetMs?: number;
    forceRefresh?: boolean;
  },
): Promise<WarmFolkReconciliationReport> {
  const [
    { snapshot, cacheHit },
    warmRows,
    userRows,
    localPeople,
    localCompanies,
    goldContactRows,
    goldAccountRows,
    breakfastInviteRows,
    breakfastEventRows,
  ] = await Promise.all([
    listFullFolkDirectoryForReconciliation(folkClient, options),
    db
      .select({
        id: schema.warmListItems.id,
        fullName: schema.warmListItems.fullName,
        companyOrRole: schema.warmListItems.companyOrRole,
        ownerUserId: schema.warmListItems.ownerUserId,
        sharedWithBothFounders: schema.warmListItems.sharedWithBothFounders,
        relationshipType: schema.warmListItems.relationshipType,
        temperature: schema.warmListItems.temperature,
        status: schema.warmListItems.status,
        folkPersonLinkId: schema.warmListItems.folkPersonLinkId,
        reconciliationKeepUnlinked: schema.warmListItems.reconciliationKeepUnlinked,
        reconciliationDismissedFolkIds:
          schema.warmListItems.reconciliationDismissedFolkIds,
      })
      .from(schema.warmListItems),
    db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
      })
      .from(schema.users),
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
        folkCompanyId: schema.folkCompaniesLink.folkCompanyId,
        name: schema.folkCompaniesLink.name,
      })
      .from(schema.folkCompaniesLink),
    db
      .select({
        folkPersonLinkId: schema.goldAccountContacts.folkPersonLinkId,
        goldAccountId: schema.goldAccountContacts.goldAccountId,
      })
      .from(schema.goldAccountContacts),
    db
      .select({
        id: schema.goldAccounts.id,
        status: schema.goldAccounts.status,
        ownerUserId: schema.goldAccounts.ownerUserId,
        folkCompanyLinkId: schema.goldAccounts.folkCompanyLinkId,
      })
      .from(schema.goldAccounts),
    db
      .select({
        folkPersonLinkId: schema.breakfastInvitations.folkPersonLinkId,
        eventId: schema.breakfastInvitations.eventId,
        responseStatus: schema.breakfastInvitations.responseStatus,
      })
      .from(schema.breakfastInvitations),
    db
      .select({
        id: schema.breakfastEvents.id,
        title: schema.breakfastEvents.title,
      })
      .from(schema.breakfastEvents),
  ]);

  const userNameById = new Map(
    userRows.map((u) => [u.id, u.name ?? u.email]),
  );
  const localCompanyById = new Map(localCompanies.map((c) => [c.id, c]));
  const localPersonByFolkId = new Map(
    localPeople.map((p) => [p.folkPersonId, p]),
  );
  const eventById = new Map(breakfastEventRows.map((e) => [e.id, e]));
  const goldById = new Map(goldAccountRows.map((g) => [g.id, g]));

  // Index existing tracker memberships by local folkPersonLinkId
  const membershipsByLinkId = new Map<string, TrackerMembershipSummary>();
  const ensureMembership = (linkId: string): TrackerMembershipSummary => {
    let entry = membershipsByLinkId.get(linkId);
    if (!entry) {
      entry = emptyMemberships();
      membershipsByLinkId.set(linkId, entry);
    }
    return entry;
  };

  for (const gc of goldContactRows) {
    if (!gc.folkPersonLinkId) continue;
    const ga = goldById.get(gc.goldAccountId);
    if (!ga) continue;
    const comp = localCompanyById.get(ga.folkCompanyLinkId);
    const entry = ensureMembership(gc.folkPersonLinkId);
    entry.goldAccounts.push({
      id: ga.id,
      companyName: comp?.name ?? "Gold account",
      ownerName: ga.ownerUserId ? userNameById.get(ga.ownerUserId) ?? null : null,
    });
  }

  for (const bi of breakfastInviteRows) {
    const ev = eventById.get(bi.eventId);
    if (!ev) continue;
    const entry = ensureMembership(bi.folkPersonLinkId);
    entry.breakfasts.push({
      eventId: ev.id,
      title: ev.title,
      responseStatus: bi.responseStatus,
    });
  }

  // Merge full Folk directory with locally cached folk_people_link rows (in case
  // scan was partial or Folk API is offline, locally cached rows still resolve)
  const directoryByFolkId = new Map<string, FullFolkDirectoryPerson>();
  const companyBucketsByCore = new Map<
    string,
    { names: Set<string>; folkCompanyIds: Set<string> }
  >();

  const recordCompanyCluster = (
    folkCompanyId: string | null,
    companyName: string | null,
  ) => {
    if (!folkCompanyId || !companyName) return;
    const tokens = extractSignificantCompanyTokens(companyName);
    if (tokens.length === 0) return;
    const key = tokens.join(" ");
    let bucket = companyBucketsByCore.get(key);
    if (!bucket) {
      bucket = { names: new Set(), folkCompanyIds: new Set() };
      companyBucketsByCore.set(key, bucket);
    }
    bucket.names.add(companyName.trim());
    bucket.folkCompanyIds.add(folkCompanyId);
  };

  for (const fp of snapshot.people) {
    const localMatch = localPersonByFolkId.get(fp.id);
    const primaryCompany = fp.companies?.[0] ?? null;
    const allCompanyNames = (fp.companies ?? [])
      .map((c) => c.name?.trim() ?? "")
      .filter(Boolean);
    for (const c of fp.companies ?? []) {
      recordCompanyCluster(c.id ?? null, c.name ?? null);
    }

    const linkId = localMatch?.id ?? null;
    directoryByFolkId.set(fp.id, {
      folkPersonId: fp.id,
      folkPersonLinkId: linkId,
      fullName: getPersonFullName(fp),
      email: fp.emails?.[0] ?? localMatch?.email ?? null,
      allEmails:
        fp.emails && fp.emails.length > 0
          ? fp.emails
          : localMatch?.email
            ? [localMatch.email]
            : [],
      linkedinUrl: getPersonLinkedinUrl(fp) ?? localMatch?.linkedinUrl ?? null,
      jobTitle: fp.jobTitle?.trim() || localMatch?.jobTitle || null,
      companyName:
        primaryCompany?.name?.trim() ??
        (localMatch?.folkCompanyLinkId
          ? localCompanyById.get(localMatch.folkCompanyLinkId)?.name ?? null
          : null),
      folkCompanyId: primaryCompany?.id ?? null,
      allCompanyNames,
      description: fp.description ?? null,
      trackerMemberships: linkId
        ? membershipsByLinkId.get(linkId) ?? emptyMemberships()
        : emptyMemberships(),
    });
  }

  for (const lp of localPeople) {
    if (directoryByFolkId.has(lp.folkPersonId)) continue;
    const localComp = lp.folkCompanyLinkId
      ? localCompanyById.get(lp.folkCompanyLinkId) ?? null
      : null;
    if (localComp) {
      recordCompanyCluster(localComp.folkCompanyId, localComp.name);
    }
    directoryByFolkId.set(lp.folkPersonId, {
      folkPersonId: lp.folkPersonId,
      folkPersonLinkId: lp.id,
      fullName: lp.fullName,
      email: lp.email,
      allEmails: lp.email ? [lp.email] : [],
      linkedinUrl: lp.linkedinUrl,
      jobTitle: lp.jobTitle,
      companyName: localComp?.name ?? null,
      folkCompanyId: localComp?.folkCompanyId ?? null,
      allCompanyNames: localComp?.name ? [localComp.name] : [],
      description: null,
      trackerMemberships:
        membershipsByLinkId.get(lp.id) ?? emptyMemberships(),
    });
  }

  const directoryPeople = Array.from(directoryByFolkId.values());

  // Build duplicate person and company lookups
  const folkByName = new Map<string, FullFolkDirectoryPerson[]>();
  const folkCountByName = new Map<string, number>();
  for (const p of directoryPeople) {
    const norm = normalizeWarmName(p.fullName);
    if (!norm) continue;
    const bucket = folkByName.get(norm) ?? [];
    bucket.push(p);
    folkByName.set(norm, bucket);
    folkCountByName.set(norm, bucket.length);
  }

  const duplicateFolkCompanies: WarmReconciliationDuplicateCompanyCluster[] = [];
  const duplicateCompanyNames = new Set<string>();
  for (const [companyKey, bucket] of companyBucketsByCore.entries()) {
    if (bucket.folkCompanyIds.size > 1) {
      const names = Array.from(bucket.names);
      for (const n of names) duplicateCompanyNames.add(n.toLowerCase());
      duplicateFolkCompanies.push({
        companyKey,
        names,
        folkCompanyIds: Array.from(bucket.folkCompanyIds),
      });
    }
  }

  const searchIncomplete = snapshot.truncated || Boolean(snapshot.error);
  const warmNamesTouchingDuplicates = new Set<string>();

  const items: WarmReconciliationItemReport[] = warmRows.map((row) => {
    const dismissedIds = Array.isArray(row.reconciliationDismissedFolkIds)
      ? row.reconciliationDismissedFolkIds
      : [];
    const res = classifyWarmReconciliationRow({
      warmItem: {
        id: row.id,
        fullName: row.fullName,
        companyOrRole: row.companyOrRole,
        folkPersonLinkId: row.folkPersonLinkId,
        reconciliationKeepUnlinked: row.reconciliationKeepUnlinked ?? false,
        reconciliationDismissedFolkIds: dismissedIds,
      },
      directoryPeople,
      folkCountByName,
      duplicateCompanyNames,
      searchIncomplete,
    });

    const norm = normalizeWarmName(row.fullName);
    if (norm && (folkCountByName.get(norm) ?? 0) > 1) {
      warmNamesTouchingDuplicates.add(norm);
    }

    const ownerName = row.sharedWithBothFounders
      ? "Tim & Ben"
      : row.ownerUserId
        ? userNameById.get(row.ownerUserId) ?? "Unassigned"
        : "Unassigned";

    return {
      warmItemId: row.id,
      fullName: row.fullName,
      companyOrRole: row.companyOrRole,
      ownerUserId: row.ownerUserId,
      ownerName,
      sharedWithBothFounders: row.sharedWithBothFounders,
      relationshipType: row.relationshipType,
      temperature: row.temperature,
      status: row.status,
      folkPersonLinkId: row.folkPersonLinkId,
      reconciliationKeepUnlinked: row.reconciliationKeepUnlinked ?? false,
      reconciliationDismissedFolkIds: dismissedIds,
      classification: res.classification,
      tier: res.tier,
      reason: res.reason,
      linkedPerson: res.linkedPerson,
      candidates: res.candidates,
      dismissedCount: res.dismissedCount,
    };
  });

  // Sort unresolved actionable rows first: high_confidence -> multiple_candidates -> possible -> needs_investigation -> no_match -> search_incomplete -> confirmed
  const priorityOrder: Record<WarmReconciliationClassification, number> = {
    high_confidence: 1,
    needs_investigation: 2,
    multiple_candidates: 3,
    possible: 4,
    search_incomplete: 5,
    no_match: 6,
    confirmed: 7,
  };
  items.sort((a, b) => {
    const pDiff = priorityOrder[a.classification] - priorityOrder[b.classification];
    if (pDiff !== 0) return pDiff;
    return a.fullName.localeCompare(b.fullName);
  });

  const duplicateFolkPeople: WarmReconciliationDuplicatePersonCluster[] = Array.from(
    warmNamesTouchingDuplicates,
  )
    .map((normName) => {
      const cluster = folkByName.get(normName) ?? [];
      return {
        normalizedName: normName,
        displayName: cluster[0]?.fullName ?? normName,
        people: cluster.map((p) => ({
          folkPersonId: p.folkPersonId,
          fullName: p.fullName,
          companyName: p.companyName,
          email: p.email,
          jobTitle: p.jobTitle,
        })),
      };
    })
    .filter((c) => c.people.length > 1);

  return {
    generatedAt: new Date().toISOString(),
    searchComplete: !searchIncomplete,
    pagesFetched: snapshot.pagesFetched,
    totalFolkPeopleScanned: directoryPeople.length,
    durationMs: snapshot.durationMs,
    cacheHit,
    error: snapshot.error,
    summary: {
      totalWarmItems: items.length,
      linkedCount: items.filter((i) => Boolean(i.folkPersonLinkId)).length,
      unlinkedCount: items.filter((i) => !i.folkPersonLinkId).length,
      keptUnlinkedCount: items.filter(
        (i) => !i.folkPersonLinkId && i.reconciliationKeepUnlinked,
      ).length,
      confirmedCount: items.filter((i) => i.classification === "confirmed")
        .length,
      highConfidenceCount: items.filter(
        (i) => i.classification === "high_confidence" && !i.reconciliationKeepUnlinked,
      ).length,
      possibleCount: items.filter(
        (i) => i.classification === "possible" && !i.reconciliationKeepUnlinked,
      ).length,
      multipleCandidatesCount: items.filter(
        (i) =>
          i.classification === "multiple_candidates" &&
          !i.reconciliationKeepUnlinked,
      ).length,
      needsInvestigationCount: items.filter(
        (i) => i.classification === "needs_investigation",
      ).length,
      noMatchCount: items.filter(
        (i) => i.classification === "no_match" && !i.reconciliationKeepUnlinked,
      ).length,
      searchIncompleteCount: items.filter(
        (i) =>
          i.classification === "search_incomplete" &&
          !i.reconciliationKeepUnlinked,
      ).length,
    },
    duplicateFolkPeople,
    duplicateFolkCompanies: duplicateFolkCompanies.slice(0, 50),
    items,
  };
}

/**
 * Resolves a Folk person into the local `folk_people_link` cache (read-only against
 * Folk CRM — never writes to Folk) so local Warm List rows can reference it.
 */
async function ensureLocalFolkPersonLink(
  db: AppDatabase,
  folkClient: FolkClientInterface | null,
  folkPersonId: string,
): Promise<{ localPersonId: string; fullName: string }> {
  const existing = await db
    .select({
      id: schema.folkPeopleLink.id,
      fullName: schema.folkPeopleLink.fullName,
    })
    .from(schema.folkPeopleLink)
    .where(eq(schema.folkPeopleLink.folkPersonId, folkPersonId))
    .limit(1);

  if (existing[0]) {
    return { localPersonId: existing[0].id, fullName: existing[0].fullName };
  }

  let folkPerson: FolkPerson | undefined = cachedSnapshot?.people.find(
    (p) => p.id === folkPersonId,
  );
  if (!folkPerson) {
    if (!folkClient) {
      throw new Error(
        `Cannot cache Folk person ${folkPersonId}: FOLK_API_KEY is not configured`,
      );
    }
    folkPerson = await folkClient.getPerson(folkPersonId);
  }

  const now = new Date();
  let folkCompanyLinkId: string | null = null;
  const primaryComp = folkPerson.companies?.[0];
  if (primaryComp?.id && primaryComp.name) {
    const existingComp = await db
      .select({ id: schema.folkCompaniesLink.id })
      .from(schema.folkCompaniesLink)
      .where(eq(schema.folkCompaniesLink.folkCompanyId, primaryComp.id))
      .limit(1);
    if (existingComp[0]) {
      folkCompanyLinkId = existingComp[0].id;
    } else {
      const [insertedComp] = await db
        .insert(schema.folkCompaniesLink)
        .values({
          folkCompanyId: primaryComp.id,
          name: primaryComp.name,
          syncStatus: "linked",
          lastSyncedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({
          target: schema.folkCompaniesLink.folkCompanyId,
        })
        .returning({ id: schema.folkCompaniesLink.id });
      if (insertedComp) {
        folkCompanyLinkId = insertedComp.id;
      } else {
        const [refetched] = await db
          .select({ id: schema.folkCompaniesLink.id })
          .from(schema.folkCompaniesLink)
          .where(eq(schema.folkCompaniesLink.folkCompanyId, primaryComp.id))
          .limit(1);
        folkCompanyLinkId = refetched?.id ?? null;
      }
    }
  }

  const fullName = getPersonFullName(folkPerson);
  const [insertedPerson] = await db
    .insert(schema.folkPeopleLink)
    .values({
      folkPersonId: folkPerson.id,
      folkCompanyLinkId,
      fullName,
      email: folkPerson.emails?.[0] ?? null,
      jobTitle: folkPerson.jobTitle ?? null,
      linkedinUrl: getPersonLinkedinUrl(folkPerson),
      lastSyncedAt: now,
      syncStatus: "linked",
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({
      target: schema.folkPeopleLink.folkPersonId,
    })
    .returning({
      id: schema.folkPeopleLink.id,
      fullName: schema.folkPeopleLink.fullName,
    });

  if (insertedPerson) {
    return {
      localPersonId: insertedPerson.id,
      fullName: insertedPerson.fullName,
    };
  }

  const [refetched] = await db
    .select({
      id: schema.folkPeopleLink.id,
      fullName: schema.folkPeopleLink.fullName,
    })
    .from(schema.folkPeopleLink)
    .where(eq(schema.folkPeopleLink.folkPersonId, folkPerson.id))
    .limit(1);

  if (!refetched) {
    throw new Error(`Failed to resolve local Folk link for ${folkPersonId}`);
  }
  return { localPersonId: refetched.id, fullName: refetched.fullName };
}

/**
 * Explicitly confirms one or more founder-reviewed Warm List <-> Folk matches.
 * Preserves existing confirmed links unless `allowRelink: true`.
 * Never modifies Folk CRM records.
 */
export async function confirmWarmFolkMatches(
  db: AppDatabase,
  folkClient: FolkClientInterface | null,
  params: {
    matches: Array<{
      warmItemId: string;
      folkPersonId: string;
      allowRelink?: boolean;
    }>;
    actorUserId: string | null;
    isBatch?: boolean;
    searchComplete?: boolean;
  },
) {
  if ((params.isBatch || params.matches.length > 1) && params.searchComplete === false) {
    throw new Error(
      "Batch confirmation is disabled when the Folk directory scan is incomplete. Refresh for a complete scan or confirm contacts individually.",
    );
  }

  const warmIds = Array.from(new Set(params.matches.map((m) => m.warmItemId)));
  const existingWarmRows =
    warmIds.length > 0
      ? await db
          .select({
            id: schema.warmListItems.id,
            fullName: schema.warmListItems.fullName,
            folkPersonLinkId: schema.warmListItems.folkPersonLinkId,
          })
          .from(schema.warmListItems)
          .where(inArray(schema.warmListItems.id, warmIds))
      : [];
  const warmById = new Map(existingWarmRows.map((w) => [w.id, w]));

  const results: Array<{
    warmItemId: string;
    folkPersonId: string;
    outcome: "confirmed" | "skipped";
    reason?: string;
    folkPersonLinkId?: string;
  }> = [];

  for (const match of params.matches) {
    const warm = warmById.get(match.warmItemId);
    if (!warm) {
      results.push({
        warmItemId: match.warmItemId,
        folkPersonId: match.folkPersonId,
        outcome: "skipped",
        reason: "Warm List item not found",
      });
      continue;
    }

    if (warm.folkPersonLinkId && !match.allowRelink) {
      const [existingLinked] = await db
        .select({ folkPersonId: schema.folkPeopleLink.folkPersonId })
        .from(schema.folkPeopleLink)
        .where(eq(schema.folkPeopleLink.id, warm.folkPersonLinkId))
        .limit(1);

      if (existingLinked && existingLinked.folkPersonId !== match.folkPersonId) {
        results.push({
          warmItemId: match.warmItemId,
          folkPersonId: match.folkPersonId,
          outcome: "skipped",
          reason:
            "Existing confirmed Folk identity preserved (set allowRelink to override)",
        });
        continue;
      }
    }

    const { localPersonId, fullName } = await ensureLocalFolkPersonLink(
      db,
      folkClient,
      match.folkPersonId,
    );

    if (
      warm.folkPersonLinkId &&
      warm.folkPersonLinkId !== localPersonId &&
      !match.allowRelink
    ) {
      results.push({
        warmItemId: match.warmItemId,
        folkPersonId: match.folkPersonId,
        outcome: "skipped",
        reason:
          "Existing confirmed Folk identity preserved (set allowRelink to override)",
      });
      continue;
    }

    const now = new Date();
    await db
      .update(schema.warmListItems)
      .set({
        folkPersonLinkId: localPersonId,
        reconciliationKeepUnlinked: false,
        updatedAt: now,
      })
      .where(eq(schema.warmListItems.id, warm.id));

    await recordAuditEvent({
      actorType: "human",
      actorUserId: params.actorUserId,
      action: "warm_folk_match_confirmed",
      entityType: "warm_list_item",
      entityId: warm.id,
      previousValue: { folkPersonLinkId: warm.folkPersonLinkId },
      newValue: {
        folkPersonLinkId: localPersonId,
        folkPersonId: match.folkPersonId,
        folkFullName: fullName,
      },
      outcome: "succeeded",
    });

    results.push({
      warmItemId: warm.id,
      folkPersonId: match.folkPersonId,
      outcome: "confirmed",
      folkPersonLinkId: localPersonId,
    });
  }

  return {
    confirmedCount: results.filter((r) => r.outcome === "confirmed").length,
    skippedCount: results.filter((r) => r.outcome === "skipped").length,
    results,
  };
}

export async function updateWarmReconciliationDecision(
  db: AppDatabase,
  params: {
    warmItemId: string;
    action:
      | "dismiss_candidate"
      | "restore_dismissed"
      | "keep_unlinked"
      | "clear_keep_unlinked";
    folkPersonId?: string;
    actorUserId: string | null;
  },
) {
  const [existing] = await db
    .select({
      id: schema.warmListItems.id,
      fullName: schema.warmListItems.fullName,
      reconciliationKeepUnlinked: schema.warmListItems.reconciliationKeepUnlinked,
      reconciliationDismissedFolkIds:
        schema.warmListItems.reconciliationDismissedFolkIds,
    })
    .from(schema.warmListItems)
    .where(eq(schema.warmListItems.id, params.warmItemId))
    .limit(1);

  if (!existing) {
    throw new Error("Warm List item not found");
  }

  const prevDismissed = Array.isArray(existing.reconciliationDismissedFolkIds)
    ? existing.reconciliationDismissedFolkIds
    : [];
  let nextDismissed = [...prevDismissed];
  let nextKeepUnlinked = existing.reconciliationKeepUnlinked;

  if (params.action === "dismiss_candidate") {
    const idToDismiss = params.folkPersonId?.trim();
    if (!idToDismiss) {
      throw new Error("folkPersonId is required to dismiss a candidate");
    }
    if (!nextDismissed.includes(idToDismiss)) {
      nextDismissed.push(idToDismiss);
    }
  } else if (params.action === "restore_dismissed") {
    if (params.folkPersonId?.trim()) {
      const target = params.folkPersonId.trim();
      nextDismissed = nextDismissed.filter((id) => id !== target);
    } else {
      nextDismissed = [];
    }
  } else if (params.action === "keep_unlinked") {
    nextKeepUnlinked = true;
  } else if (params.action === "clear_keep_unlinked") {
    nextKeepUnlinked = false;
  }

  const now = new Date();
  await db
    .update(schema.warmListItems)
    .set({
      reconciliationKeepUnlinked: nextKeepUnlinked,
      reconciliationDismissedFolkIds: nextDismissed,
      updatedAt: now,
    })
    .where(eq(schema.warmListItems.id, existing.id));

  await recordAuditEvent({
    actorType: "human",
    actorUserId: params.actorUserId,
    action: "warm_reconciliation_decision_updated",
    entityType: "warm_list_item",
    entityId: existing.id,
    previousValue: {
      reconciliationKeepUnlinked: existing.reconciliationKeepUnlinked,
      reconciliationDismissedFolkIds: prevDismissed,
    },
    newValue: {
      decisionAction: params.action,
      reconciliationKeepUnlinked: nextKeepUnlinked,
      reconciliationDismissedFolkIds: nextDismissed,
    },
    outcome: "succeeded",
  });

  return {
    warmItemId: existing.id,
    reconciliationKeepUnlinked: nextKeepUnlinked,
    reconciliationDismissedFolkIds: nextDismissed,
  };
}

function createProposalStoreForDb(db: AppDatabase): ProposalStore {
  return {
    async create(input) {
      const [row] = await db
        .insert(schema.changeProposals)
        .values({
          targetSystem: input.targetSystem,
          entityType: input.entityType,
          entityId: input.entityId,
          folkRecordId: input.folkRecordId,
          proposedByAgentId: input.proposedByAgentId,
          proposedByUserId: input.proposedByUserId,
          summary: input.summary,
          proposedChangesJson: input.proposedChangesJson,
          baseSnapshotJson: input.baseSnapshotJson,
          payloadHash: input.payloadHash,
          sourceUrl: input.sourceUrl,
          sourceNote: input.sourceNote,
          factType: input.factType,
          evidenceDate: input.evidenceDate,
          observedAt: input.observedAt,
          status: input.status,
          idempotencyKey: input.idempotencyKey,
        })
        .returning();
      return row as ChangeProposalRecord;
    },
    async getById(id) {
      const [row] = await db
        .select()
        .from(schema.changeProposals)
        .where(eq(schema.changeProposals.id, id))
        .limit(1);
      return (row as ChangeProposalRecord | undefined) ?? null;
    },
    async findByIdempotencyKey(key) {
      const [row] = await db
        .select()
        .from(schema.changeProposals)
        .where(eq(schema.changeProposals.idempotencyKey, key))
        .limit(1);
      return (row as ChangeProposalRecord | undefined) ?? null;
    },
    async update(id, patch) {
      const [row] = await db
        .update(schema.changeProposals)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(schema.changeProposals.id, id))
        .returning();
      return row as ChangeProposalRecord;
    },
  };
}

/**
 * Submits a Review Queue proposal (`change_proposals`) to create a brand-new Folk
 * contact from an unresolved Warm List item. Never writes directly to Folk CRM.
 */
export async function proposeNewFolkContactFromWarm(
  db: AppDatabase,
  params: {
    warmItemId: string;
    fullName: string;
    companyName?: string | null;
    jobTitle?: string | null;
    email?: string | null;
    linkedinUrl?: string | null;
    note?: string | null;
    actorUserId: string | null;
  },
) {
  const [warm] = await db
    .select({
      id: schema.warmListItems.id,
      fullName: schema.warmListItems.fullName,
      companyOrRole: schema.warmListItems.companyOrRole,
    })
    .from(schema.warmListItems)
    .where(eq(schema.warmListItems.id, params.warmItemId))
    .limit(1);

  if (!warm) {
    throw new Error("Warm List item not found");
  }

  const trimmedName = params.fullName.trim();
  const parts = trimmedName.split(/\s+/).filter(Boolean);
  const firstName = parts[0] ?? trimmedName;
  const lastName = parts.length > 1 ? parts.slice(1).join(" ") : undefined;

  const proposedChanges: Record<string, unknown> = {
    fullName: trimmedName,
    firstName,
    ...(lastName ? { lastName } : {}),
  };
  if (params.jobTitle?.trim()) {
    proposedChanges.jobTitle = params.jobTitle.trim();
  }
  if (params.email?.trim()) {
    proposedChanges.emails = [params.email.trim()];
  }
  const normalizedLi = normalizeExternalUrl(params.linkedinUrl);
  if (normalizedLi.href) {
    proposedChanges.urls = [normalizedLi.href];
  }
  if (params.companyName?.trim()) {
    proposedChanges.companies = [{ name: params.companyName.trim() }];
  }
  if (params.note?.trim()) {
    proposedChanges.description = params.note.trim();
  }

  const service = new ProposalGovernanceService(createProposalStoreForDb(db));
  const proposal = await service.createProposal({
    targetSystem: "folk",
    entityType: "person",
    entityId: "new",
    folkRecordId: null,
    proposedByUserId: params.actorUserId,
    summary: `Create Folk contact for Warm List: ${trimmedName}${params.companyName?.trim() ? ` (${params.companyName.trim()})` : ""}`,
    proposedChangesJson: proposedChanges,
    baseSnapshotJson: {
      warmListItemId: warm.id,
      warmFullName: warm.fullName,
      warmCompanyOrRole: warm.companyOrRole,
    },
    sourceNote: "Submitted from Warm List Folk Reconciliation workspace",
    factType: "verified",
  });

  await recordAuditEvent({
    actorType: "human",
    actorUserId: params.actorUserId,
    action: "warm_folk_create_proposed",
    entityType: "change_proposal",
    entityId: proposal.id,
    newValue: {
      warmItemId: warm.id,
      fullName: trimmedName,
      companyName: params.companyName?.trim() ?? null,
    },
    outcome: "pending",
  });

  return proposal;
}
