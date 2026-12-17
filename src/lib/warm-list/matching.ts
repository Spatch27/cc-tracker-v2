import { normalizeWarmName } from "@/lib/warm-list/rules";

export type WarmMatchStatus =
  | "confirmed"
  | "suggested"
  | "ambiguous"
  | "unmatched";

export interface WarmMatchCandidate {
  folkPersonLinkId: string;
  folkPersonId: string;
  fullName: string;
  email: string | null;
  linkedinUrl: string | null;
  companyName: string | null;
  jobTitle: string | null;
}

export interface WarmMatchResult {
  status: WarmMatchStatus;
  reason: string;
  autoLinkPersonId: string | null;
  candidates: WarmMatchCandidate[];
}

export interface WarmAuditSuspiciousLink {
  warmItemId: string;
  fullName: string;
  companyOrRole: string | null;
  folkPersonLinkId: string;
  linkedFullName: string;
  linkedCompanyName: string | null;
  linkedEmail: string | null;
  reason: "duplicate_name_in_folk" | "company_mismatch" | "name_mismatch";
  detail: string;
}

export interface WarmAuditDuplicateGroup {
  key: string;
  kind: "shared_folk_person" | "duplicate_warm_name";
  items: Array<{
    id: string;
    fullName: string;
    companyOrRole: string | null;
    folkPersonLinkId: string | null;
  }>;
}

export interface WarmAuditUnlinkedSuggestion {
  warmItemId: string;
  fullName: string;
  companyOrRole: string | null;
  matchStatus: WarmMatchStatus;
  candidates: WarmMatchCandidate[];
}

export interface WarmLinkAuditReport {
  totalWarmItems: number;
  linkedCount: number;
  unlinkedCount: number;
  suspiciousLinks: WarmAuditSuspiciousLink[];
  duplicateGroups: WarmAuditDuplicateGroup[];
  unlinkedWithCandidates: WarmAuditUnlinkedSuggestion[];
}

const COMPANY_NOISE_WORDS = new Set([
  "the",
  "ltd",
  "limited",
  "plc",
  "inc",
  "llc",
  "llp",
  "group",
  "holdings",
  "co",
  "uk",
  "global",
  "international",
  "services",
  "cmo",
  "vp",
  "head",
  "director",
  "of",
  "marketing",
  "chief",
  "officer",
  "ex",
  "former",
  "interim",
  "fractional",
  "founder",
  "ceo",
  "md",
  "and",
  "at",
  "for",
  "in",
  "uni",
  "university",
  "consultant",
  "consulting",
  "advisor",
  "adviser",
  "advisory",
  "ned",
  "non",
  "executive",
  "partner",
  "manager",
  "lead",
  "brand",
  "digital",
  "growth",
  "commercial",
  "retail",
  "currently",
  "now",
  "formerly",
  "previously",
]);

/**
 * Extracts a canonical lowercase `linkedin.com/<type>/<slug>` identifier for reliable matching.
 */
export function normalizeLinkedinSlug(
  url: string | null | undefined,
): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const normalizedInput = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(in|company|pub)\//i.test(trimmed.replace(/^\/+/, ""))
      ? `https://www.linkedin.com/${trimmed.replace(/^\/+/, "")}`
      : `https://${trimmed}`;

  try {
    const parsed = new URL(normalizedInput);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (!host.endsWith("linkedin.com")) return null;
    const cleanPath = parsed.pathname.replace(/\/+$/, "").toLowerCase();
    if (!cleanPath || cleanPath === "/") return null;
    return `linkedin.com${cleanPath}`;
  } catch {
    return null;
  }
}

export function extractSignificantCompanyTokens(
  text: string | null | undefined,
): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/[&'’]+/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !COMPANY_NOISE_WORDS.has(token));
}

export function companiesShareSignificantToken(
  warmCompanyOrRole: string | null | undefined,
  folkCompanyName: string | null | undefined,
): boolean {
  const folkTokens = extractSignificantCompanyTokens(folkCompanyName);
  const warmTokens = extractSignificantCompanyTokens(warmCompanyOrRole);
  if (folkTokens.length === 0 || warmTokens.length === 0) {
    return false;
  }
  const folkSet = new Set(folkTokens);
  if (warmTokens.some((token) => folkSet.has(token))) {
    return true;
  }

  // Handle compound / spaced variants like "Water Wipes" vs "WaterWipes"
  const warmJoined = warmTokens.join("");
  const folkJoined = folkTokens.join("");
  if (
    warmJoined.length >= 4 &&
    folkJoined.length >= 4 &&
    (warmJoined === folkJoined ||
      (folkJoined.length >= 5 && warmJoined.includes(folkJoined)) ||
      (warmJoined.length >= 5 && folkJoined.includes(warmJoined)))
  ) {
    return true;
  }

  // Handle trading-name / plural variations on long tokens (e.g. Sotheby's vs Sothebys)
  for (const wt of warmTokens) {
    if (wt.length < 5) continue;
    for (const ft of folkTokens) {
      if (ft.length < 5) continue;
      if (wt.startsWith(ft) || ft.startsWith(wt)) {
        return true;
      }
    }
  }

  return false;
}

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "hotmail.com",
  "hotmail.co.uk",
  "outlook.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "aol.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "btinternet.com",
  "sky.com",
]);

/**
 * Extracts a corporate domain root token (e.g. "ehowe@waterwipes.com" -> "waterwipes")
 * while ignoring consumer webmail providers.
 */
export function extractEmailDomainCompanyToken(
  email: string | null | undefined,
): string | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  const atIdx = trimmed.lastIndexOf("@");
  if (atIdx <= 0) return null;
  const domain = trimmed.slice(atIdx + 1);
  if (!domain || FREE_EMAIL_DOMAINS.has(domain)) return null;
  const labels = domain.split(".").filter(Boolean);
  if (labels.length < 2) return null;
  const root = labels[0].replace(/[^a-z0-9]/g, "");
  return root.length >= 3 ? root : null;
}

function warmMatchesEmailDomain(
  warmCompanyOrRole: string | null | undefined,
  email: string | null | undefined,
): boolean {
  const domainRoot = extractEmailDomainCompanyToken(email);
  if (!domainRoot) return false;
  const warmTokens = extractSignificantCompanyTokens(warmCompanyOrRole);
  if (warmTokens.length === 0) return false;
  const warmJoined = warmTokens.join("");
  if (
    warmJoined.length >= 4 &&
    (domainRoot === warmJoined ||
      (domainRoot.length >= 5 && warmJoined.includes(domainRoot)) ||
      (warmJoined.length >= 5 && domainRoot.includes(warmJoined)))
  ) {
    return true;
  }
  return warmTokens.some(
    (wt) =>
      wt === domainRoot ||
      (wt.length >= 5 &&
        domainRoot.length >= 5 &&
        (wt.startsWith(domainRoot) || domainRoot.startsWith(wt))),
  );
}

/**
 * Hierarchical Folk identity resolution:
 * 1. Confirmed Folk person ID (folkPersonLinkId or folkPersonId)
 * 2. Unique verified email address
 * 3. Unique normalised LinkedIn profile URL
 * 4. Full name + company overlap (suggested — requires founder confirmation)
 * 5. Full name alone (ambiguous — never auto-linked)
 */
export function matchWarmContactToFolk(
  input: {
    explicitFolkPersonLinkId?: string | null;
    folkPersonId?: string | null;
    fullName: string;
    companyOrRole?: string | null;
    email?: string | null;
    linkedinUrl?: string | null;
  },
  people: readonly WarmMatchCandidate[],
): WarmMatchResult {
  if (input.explicitFolkPersonLinkId) {
    const byId = people.find(
      (p) => p.folkPersonLinkId === input.explicitFolkPersonLinkId,
    );
    if (byId) {
      return {
        status: "confirmed",
        reason: "Confirmed Folk link ID",
        autoLinkPersonId: byId.folkPersonLinkId,
        candidates: [byId],
      };
    }
  }

  const rawFolkId = input.folkPersonId?.trim();
  if (rawFolkId) {
    const byFolkId = people.filter((p) => p.folkPersonId === rawFolkId);
    if (byFolkId.length === 1) {
      return {
        status: "confirmed",
        reason: "Confirmed Folk person ID",
        autoLinkPersonId: byFolkId[0].folkPersonLinkId,
        candidates: byFolkId,
      };
    }
  }

  const normalizedEmail = input.email?.trim().toLowerCase() ?? "";
  if (normalizedEmail && normalizedEmail.includes("@")) {
    const emailMatches = people.filter(
      (p) => p.email?.trim().toLowerCase() === normalizedEmail,
    );
    if (emailMatches.length === 1) {
      return {
        status: "confirmed",
        reason: `Unique email match (${normalizedEmail})`,
        autoLinkPersonId: emailMatches[0].folkPersonLinkId,
        candidates: emailMatches,
      };
    }
    if (emailMatches.length > 1) {
      return {
        status: "ambiguous",
        reason: `Multiple Folk records share email ${normalizedEmail}`,
        autoLinkPersonId: null,
        candidates: emailMatches,
      };
    }
  }

  const targetSlug = normalizeLinkedinSlug(input.linkedinUrl);
  if (targetSlug) {
    const linkedinMatches = people.filter(
      (p) => normalizeLinkedinSlug(p.linkedinUrl) === targetSlug,
    );
    if (linkedinMatches.length === 1) {
      return {
        status: "confirmed",
        reason: "Unique LinkedIn profile match",
        autoLinkPersonId: linkedinMatches[0].folkPersonLinkId,
        candidates: linkedinMatches,
      };
    }
    if (linkedinMatches.length > 1) {
      return {
        status: "ambiguous",
        reason: "Multiple Folk records share that LinkedIn URL",
        autoLinkPersonId: null,
        candidates: linkedinMatches,
      };
    }
  }

  const targetName = normalizeWarmName(input.fullName);
  if (targetName) {
    const nameMatches = people.filter(
      (p) => normalizeWarmName(p.fullName) === targetName,
    );
    if (nameMatches.length > 0) {
      const companyMatches = input.companyOrRole
        ? nameMatches.filter((p) =>
            companiesShareSignificantToken(input.companyOrRole, p.companyName),
          )
        : [];

      if (companyMatches.length === 1 && nameMatches.length === 1) {
        return {
          status: "suggested",
          reason: `Name + company match (${companyMatches[0].companyName}) — confirm before linking`,
          autoLinkPersonId: null,
          candidates: nameMatches,
        };
      }
      if (companyMatches.length >= 1) {
        return {
          status: "suggested",
          reason: `Multiple Folk records match name; ${companyMatches.length} match company — confirm before linking`,
          autoLinkPersonId: null,
          candidates: nameMatches,
        };
      }

      return {
        status: "ambiguous",
        reason:
          nameMatches.length > 1
            ? `${nameMatches.length} Folk contacts share the name "${input.fullName}"`
            : `Name-only match found in Folk (${nameMatches[0].companyName ?? "no company"}); confirm before linking`,
        autoLinkPersonId: null,
        candidates: nameMatches,
      };
    }
  }

  return {
    status: "unmatched",
    reason: "No matching Folk contact found",
    autoLinkPersonId: null,
    candidates: [],
  };
}

/**
 * Produces a read-only audit identifying suspicious existing Folk links,
 * duplicate Warm List entries, and unlinked entries with Folk candidates.
 * Never mutates records.
 */
export function auditWarmListLinks(
  warmItems: ReadonlyArray<{
    id: string;
    fullName: string;
    companyOrRole: string | null;
    folkPersonLinkId: string | null;
  }>,
  people: readonly WarmMatchCandidate[],
): WarmLinkAuditReport {
  const personById = new Map(people.map((p) => [p.folkPersonLinkId, p]));
  const folkCountByName = new Map<string, number>();
  for (const p of people) {
    const norm = normalizeWarmName(p.fullName);
    if (!norm) continue;
    folkCountByName.set(norm, (folkCountByName.get(norm) ?? 0) + 1);
  }

  const suspiciousLinks: WarmAuditSuspiciousLink[] = [];
  const unlinkedWithCandidates: WarmAuditUnlinkedSuggestion[] = [];
  const byFolkId = new Map<string, WarmAuditDuplicateGroup["items"]>();
  const byWarmName = new Map<string, WarmAuditDuplicateGroup["items"]>();

  let linkedCount = 0;
  let unlinkedCount = 0;

  for (const item of warmItems) {
    const normWarmName = normalizeWarmName(item.fullName);
    if (normWarmName) {
      const arr = byWarmName.get(normWarmName) ?? [];
      arr.push({
        id: item.id,
        fullName: item.fullName,
        companyOrRole: item.companyOrRole,
        folkPersonLinkId: item.folkPersonLinkId,
      });
      byWarmName.set(normWarmName, arr);
    }

    if (!item.folkPersonLinkId) {
      unlinkedCount += 1;
      const match = matchWarmContactToFolk(
        { fullName: item.fullName, companyOrRole: item.companyOrRole },
        people,
      );
      if (match.candidates.length > 0) {
        unlinkedWithCandidates.push({
          warmItemId: item.id,
          fullName: item.fullName,
          companyOrRole: item.companyOrRole,
          matchStatus: match.status,
          candidates: match.candidates,
        });
      }
      continue;
    }

    linkedCount += 1;
    const sharedFolkArr = byFolkId.get(item.folkPersonLinkId) ?? [];
    sharedFolkArr.push({
      id: item.id,
      fullName: item.fullName,
      companyOrRole: item.companyOrRole,
      folkPersonLinkId: item.folkPersonLinkId,
    });
    byFolkId.set(item.folkPersonLinkId, sharedFolkArr);

    const linked = personById.get(item.folkPersonLinkId);
    if (!linked) continue;

    const normLinkedName = normalizeWarmName(linked.fullName);
    const sameNameCountInFolk = folkCountByName.get(normLinkedName) ?? 1;

    if (normWarmName && normLinkedName && normWarmName !== normLinkedName) {
      suspiciousLinks.push({
        warmItemId: item.id,
        fullName: item.fullName,
        companyOrRole: item.companyOrRole,
        folkPersonLinkId: item.folkPersonLinkId,
        linkedFullName: linked.fullName,
        linkedCompanyName: linked.companyName,
        linkedEmail: linked.email,
        reason: "name_mismatch",
        detail: `Warm List name "${item.fullName}" differs from linked Folk contact "${linked.fullName}"`,
      });
      continue;
    }

    const warmCompanyTokens = extractSignificantCompanyTokens(item.companyOrRole);
    const folkCompanyTokens = extractSignificantCompanyTokens(linked.companyName);
    const companyMismatch =
      warmCompanyTokens.length > 0 &&
      folkCompanyTokens.length > 0 &&
      !companiesShareSignificantToken(item.companyOrRole, linked.companyName);

    if (companyMismatch) {
      suspiciousLinks.push({
        warmItemId: item.id,
        fullName: item.fullName,
        companyOrRole: item.companyOrRole,
        folkPersonLinkId: item.folkPersonLinkId,
        linkedFullName: linked.fullName,
        linkedCompanyName: linked.companyName,
        linkedEmail: linked.email,
        reason: "company_mismatch",
        detail: `Warm List notes "${item.companyOrRole}" while linked Folk contact is at "${linked.companyName}"`,
      });
    } else if (sameNameCountInFolk > 1) {
      suspiciousLinks.push({
        warmItemId: item.id,
        fullName: item.fullName,
        companyOrRole: item.companyOrRole,
        folkPersonLinkId: item.folkPersonLinkId,
        linkedFullName: linked.fullName,
        linkedCompanyName: linked.companyName,
        linkedEmail: linked.email,
        reason: "duplicate_name_in_folk",
        detail: `${sameNameCountInFolk} Folk contacts share the name "${linked.fullName}" — verify this link points to the right person`,
      });
    }
  }

  const duplicateGroups: WarmAuditDuplicateGroup[] = [];
  for (const [folkId, items] of byFolkId.entries()) {
    if (items.length > 1) {
      duplicateGroups.push({
        key: folkId,
        kind: "shared_folk_person",
        items,
      });
    }
  }
  for (const [name, items] of byWarmName.entries()) {
    if (items.length > 1) {
      duplicateGroups.push({
        key: name,
        kind: "duplicate_warm_name",
        items,
      });
    }
  }

  return {
    totalWarmItems: warmItems.length,
    linkedCount,
    unlinkedCount,
    suspiciousLinks,
    duplicateGroups,
    unlinkedWithCandidates,
  };
}

export type WarmReconciliationClassification =
  | "confirmed"
  | "high_confidence"
  | "possible"
  | "multiple_candidates"
  | "needs_investigation"
  | "no_match"
  | "search_incomplete";

export type WarmReconciliationMatchTier = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface TrackerMembershipSummary {
  goldAccounts: Array<{
    id: string;
    companyName: string;
    ownerName: string | null;
  }>;
  breakfasts: Array<{
    eventId: string;
    title: string;
    responseStatus: string;
  }>;
  otherWarmItems: Array<{
    id: string;
    fullName: string;
    companyOrRole: string | null;
  }>;
}

export interface FullFolkDirectoryPerson {
  folkPersonId: string;
  folkPersonLinkId: string | null;
  fullName: string;
  email: string | null;
  allEmails: string[];
  linkedinUrl: string | null;
  jobTitle: string | null;
  companyName: string | null;
  folkCompanyId: string | null;
  allCompanyNames: string[];
  description: string | null;
  trackerMemberships: TrackerMembershipSummary;
}

export interface WarmReconciliationCandidate {
  folkPersonId: string;
  folkPersonLinkId: string | null;
  fullName: string;
  email: string | null;
  linkedinUrl: string | null;
  jobTitle: string | null;
  companyName: string | null;
  folkCompanyId: string | null;
  allCompanyNames: string[];
  descriptionSnippet: string | null;
  folkProfileUrl: string;
  trackerMemberships: TrackerMembershipSummary;
  matchTier: WarmReconciliationMatchTier;
  matchEvidence: string;
  conflicts: string[];
  isDuplicateNameInFolk: boolean;
  isDuplicateCompanyInFolk: boolean;
}

export interface WarmReconciliationClassificationResult {
  classification: WarmReconciliationClassification;
  tier: WarmReconciliationMatchTier;
  reason: string;
  linkedPerson: WarmReconciliationCandidate | null;
  candidates: WarmReconciliationCandidate[];
  dismissedCount: number;
}

const FORMER_OR_MOVE_HINT_RE =
  /\b(ex[- ]?|former|formerly|previously|left|used to|consultant|interim|fractional)\b/i;

export function buildFolkPersonProfileUrl(folkPersonId: string): string {
  return `https://app.folk.app/apps/contacts/people/${encodeURIComponent(folkPersonId)}`;
}

function getAllFolkCompanyLabels(person: FullFolkDirectoryPerson): string[] {
  const labels = new Set<string>();
  if (person.companyName?.trim()) labels.add(person.companyName.trim());
  for (const name of person.allCompanyNames) {
    if (name.trim()) labels.add(name.trim());
  }
  return Array.from(labels);
}

function hasTextCorroboration(
  warmCompanyOrRole: string | null | undefined,
  person: FullFolkDirectoryPerson,
): string | null {
  const warmTokens = extractSignificantCompanyTokens(warmCompanyOrRole);
  if (warmTokens.length === 0) return null;
  const searchCorpus = [person.jobTitle ?? "", person.description ?? ""]
    .join(" ")
    .toLowerCase();
  if (!searchCorpus.trim()) return null;

  for (const token of warmTokens) {
    if (token.length >= 3 && searchCorpus.includes(token)) {
      return `Corroborated in Folk role/bio ("${token}")`;
    }
  }
  return null;
}

function toCandidate(
  person: FullFolkDirectoryPerson,
  meta: {
    matchTier: WarmReconciliationMatchTier;
    matchEvidence: string;
    conflicts: string[];
    isDuplicateNameInFolk: boolean;
    isDuplicateCompanyInFolk: boolean;
  },
): WarmReconciliationCandidate {
  const snippet = person.description?.trim()
    ? person.description.trim().slice(0, 180)
    : null;
  return {
    folkPersonId: person.folkPersonId,
    folkPersonLinkId: person.folkPersonLinkId,
    fullName: person.fullName,
    email: person.email,
    linkedinUrl: person.linkedinUrl,
    jobTitle: person.jobTitle,
    companyName: person.companyName,
    folkCompanyId: person.folkCompanyId,
    allCompanyNames: person.allCompanyNames,
    descriptionSnippet: snippet,
    folkProfileUrl: buildFolkPersonProfileUrl(person.folkPersonId),
    trackerMemberships: person.trackerMemberships,
    matchTier: meta.matchTier,
    matchEvidence: meta.matchEvidence,
    conflicts: meta.conflicts,
    isDuplicateNameInFolk: meta.isDuplicateNameInFolk,
    isDuplicateCompanyInFolk: meta.isDuplicateCompanyInFolk,
  };
}

/**
 * Classifies a single Warm List row against the full accessible Folk directory
 * using the 7-tier identity hierarchy. Never auto-links unlinked rows.
 */
export function classifyWarmReconciliationRow(params: {
  warmItem: {
    id: string;
    fullName: string;
    companyOrRole: string | null;
    folkPersonLinkId: string | null;
    reconciliationKeepUnlinked?: boolean;
    reconciliationDismissedFolkIds?: readonly string[];
    email?: string | null;
    linkedinUrl?: string | null;
  };
  directoryPeople: readonly FullFolkDirectoryPerson[];
  folkCountByName: ReadonlyMap<string, number>;
  duplicateCompanyNames: ReadonlySet<string>;
  searchIncomplete: boolean;
}): WarmReconciliationClassificationResult {
  const { warmItem, directoryPeople, folkCountByName, duplicateCompanyNames } =
    params;
  const normWarmName = normalizeWarmName(warmItem.fullName);
  const dismissedSet = new Set(warmItem.reconciliationDismissedFolkIds ?? []);

  // Tier 1: Already linked in local tracker
  if (warmItem.folkPersonLinkId) {
    const linked = directoryPeople.find(
      (p) => p.folkPersonLinkId === warmItem.folkPersonLinkId,
    );
    if (!linked) {
      return {
        classification: params.searchIncomplete
          ? "needs_investigation"
          : "needs_investigation",
        tier: 1,
        reason: params.searchIncomplete
          ? "Linked locally, but Folk scan was incomplete so live identity could not be verified"
          : "Linked Folk record was not found in Folk CRM (may have been merged or deleted)",
        linkedPerson: null,
        candidates: [],
        dismissedCount: 0,
      };
    }

    const normLinkedName = normalizeWarmName(linked.fullName);
    const sameNameCount = folkCountByName.get(normLinkedName) ?? 1;
    const isDupName = sameNameCount > 1;
    const companyLabels = getAllFolkCompanyLabels(linked);
    const isDupCo = companyLabels.some((n) =>
      duplicateCompanyNames.has(n.toLowerCase()),
    );

    const conflicts: string[] = [];
    if (normWarmName && normLinkedName && normWarmName !== normLinkedName) {
      conflicts.push(
        `Warm List name "${warmItem.fullName}" differs from Folk "${linked.fullName}"`,
      );
    }

    const warmTokens = extractSignificantCompanyTokens(warmItem.companyOrRole);
    const anyCompanyMatch =
      companyLabels.some((c) =>
        companiesShareSignificantToken(warmItem.companyOrRole, c),
      ) || linked.allEmails.some((e) => warmMatchesEmailDomain(warmItem.companyOrRole, e));
    const folkHasCompanyTokens = companyLabels.some(
      (c) => extractSignificantCompanyTokens(c).length > 0,
    );

    if (warmTokens.length > 0 && folkHasCompanyTokens && !anyCompanyMatch) {
      const bioMatch = hasTextCorroboration(warmItem.companyOrRole, linked);
      if (bioMatch) {
        conflicts.push(
          `Possible job move: Warm List lists "${warmItem.companyOrRole}" while current Folk company is "${linked.companyName}" (${bioMatch})`,
        );
      } else {
        conflicts.push(
          `Company mismatch: Warm List notes "${warmItem.companyOrRole}" while Folk lists "${linked.companyName ?? "no company"}"`,
        );
      }
    }

    if (isDupName) {
      conflicts.push(
        `${sameNameCount} Folk contacts share the name "${linked.fullName}" — verify this link points to the right person`,
      );
    }

    const linkedCandidate = toCandidate(linked, {
      matchTier: 1,
      matchEvidence: "Confirmed local tracker Folk link",
      conflicts,
      isDuplicateNameInFolk: isDupName,
      isDuplicateCompanyInFolk: isDupCo,
    });

    if (conflicts.length > 0) {
      const alternativeCandidates = directoryPeople
        .filter(
          (p) =>
            p.folkPersonId !== linked.folkPersonId &&
            !dismissedSet.has(p.folkPersonId) &&
            normWarmName.length > 0 &&
            normalizeWarmName(p.fullName) === normWarmName,
        )
        .map((p) => {
          const altCompanyLabels = getAllFolkCompanyLabels(p);
          const altDupCo = altCompanyLabels.some((n) =>
            duplicateCompanyNames.has(n.toLowerCase()),
          );
          return toCandidate(p, {
            matchTier: 6,
            matchEvidence: "Alternative Folk contact with the same name",
            conflicts: [],
            isDuplicateNameInFolk: isDupName,
            isDuplicateCompanyInFolk: altDupCo,
          });
        });

      return {
        classification: "needs_investigation",
        tier: 1,
        reason: conflicts[0],
        linkedPerson: linkedCandidate,
        candidates: [linkedCandidate, ...alternativeCandidates],
        dismissedCount: 0,
      };
    }

    return {
      classification: "confirmed",
      tier: 1,
      reason: "Confirmed Folk link matches name and company cleanly",
      linkedPerson: linkedCandidate,
      candidates: [linkedCandidate],
      dismissedCount: 0,
    };
  }

  // Unlinked Warm List contact — search directory using Tiers 2-7
  const makeCandidateMeta = (
    p: FullFolkDirectoryPerson,
    matchTier: WarmReconciliationMatchTier,
    matchEvidence: string,
  ): WarmReconciliationCandidate => {
    const pNormName = normalizeWarmName(p.fullName);
    const sameNameCount = folkCountByName.get(pNormName) ?? 1;
    const companyLabels = getAllFolkCompanyLabels(p);
    const isDupCo = companyLabels.some((n) =>
      duplicateCompanyNames.has(n.toLowerCase()),
    );
    const conflicts: string[] = [];
    const warmTokens = extractSignificantCompanyTokens(warmItem.companyOrRole);
    const folkHasCompanyTokens = companyLabels.some(
      (c) => extractSignificantCompanyTokens(c).length > 0,
    );
    const matchesCompany =
      companyLabels.some((c) =>
        companiesShareSignificantToken(warmItem.companyOrRole, c),
      ) ||
      p.allEmails.some((e) => warmMatchesEmailDomain(warmItem.companyOrRole, e));

    if (warmTokens.length > 0 && folkHasCompanyTokens && !matchesCompany) {
      if (
        warmItem.companyOrRole &&
        FORMER_OR_MOVE_HINT_RE.test(warmItem.companyOrRole)
      ) {
        conflicts.push(
          `Role/move hint ("${warmItem.companyOrRole}") vs Folk company "${p.companyName}"`,
        );
      } else {
        conflicts.push(
          `Different company: Warm List "${warmItem.companyOrRole}" vs Folk "${p.companyName}" (possible job move)`,
        );
      }
    }
    if (sameNameCount > 1) {
      conflicts.push(`${sameNameCount} Folk records share name "${p.fullName}"`);
    }
    if (isDupCo) {
      conflicts.push(`Duplicate Folk company records exist for "${p.companyName}"`);
    }

    return toCandidate(p, {
      matchTier,
      matchEvidence,
      conflicts,
      isDuplicateNameInFolk: sameNameCount > 1,
      isDuplicateCompanyInFolk: isDupCo,
    });
  };

  // Tier 2: Email (when Warm List item has email)
  const normEmail = warmItem.email?.trim().toLowerCase() ?? "";
  if (normEmail && normEmail.includes("@")) {
    const emailHits = directoryPeople.filter(
      (p) =>
        !dismissedSet.has(p.folkPersonId) &&
        p.allEmails.some((e) => e.trim().toLowerCase() === normEmail),
    );
    if (emailHits.length === 1) {
      if (params.searchIncomplete) {
        return {
          classification: "possible",
          tier: 2,
          reason: `Email match (${normEmail}) found in partial Folk scan — full directory scan required to confirm uniqueness`,
          linkedPerson: null,
          candidates: [
            makeCandidateMeta(
              emailHits[0],
              2,
              `Email match (${normEmail}) in partial scan`,
            ),
          ],
          dismissedCount: 0,
        };
      }
      return {
        classification: "high_confidence",
        tier: 2,
        reason: `Unique verified email match (${normEmail})`,
        linkedPerson: null,
        candidates: [
          makeCandidateMeta(emailHits[0], 2, `Verified email match (${normEmail})`),
        ],
        dismissedCount: 0,
      };
    }
    if (emailHits.length > 1) {
      return {
        classification: "multiple_candidates",
        tier: 2,
        reason: `${emailHits.length} Folk contacts share email ${normEmail}`,
        linkedPerson: null,
        candidates: emailHits.map((p) =>
          makeCandidateMeta(p, 2, `Email match (${normEmail})`),
        ),
        dismissedCount: 0,
      };
    }
  }

  // Tier 3: LinkedIn URL (when Warm List item has LinkedIn)
  const targetSlug = normalizeLinkedinSlug(warmItem.linkedinUrl);
  if (targetSlug) {
    const liHits = directoryPeople.filter(
      (p) =>
        !dismissedSet.has(p.folkPersonId) &&
        normalizeLinkedinSlug(p.linkedinUrl) === targetSlug,
    );
    if (liHits.length === 1) {
      if (params.searchIncomplete) {
        return {
          classification: "possible",
          tier: 3,
          reason:
            "LinkedIn profile match found in partial Folk scan — full directory scan required to confirm uniqueness",
          linkedPerson: null,
          candidates: [
            makeCandidateMeta(liHits[0], 3, "LinkedIn URL match in partial scan"),
          ],
          dismissedCount: 0,
        };
      }
      return {
        classification: "high_confidence",
        tier: 3,
        reason: "Unique LinkedIn profile match",
        linkedPerson: null,
        candidates: [makeCandidateMeta(liHits[0], 3, "LinkedIn URL match")],
        dismissedCount: 0,
      };
    }
    if (liHits.length > 1) {
      return {
        classification: "multiple_candidates",
        tier: 3,
        reason: `${liHits.length} Folk contacts share LinkedIn profile`,
        linkedPerson: null,
        candidates: liHits.map((p) =>
          makeCandidateMeta(p, 3, "LinkedIn URL match"),
        ),
        dismissedCount: 0,
      };
    }
  }

  // Tiers 4-6: Normalized Full Name matching across Folk directory
  const allNameMatches = normWarmName
    ? directoryPeople.filter((p) => normalizeWarmName(p.fullName) === normWarmName)
    : [];
  const dismissedCount = allNameMatches.filter((p) =>
    dismissedSet.has(p.folkPersonId),
  ).length;
  const activeNameMatches = allNameMatches.filter(
    (p) => !dismissedSet.has(p.folkPersonId),
  );

  if (activeNameMatches.length > 0) {
    // Tier 4: Name + matching company or corporate email domain
    const companyMatched = activeNameMatches.filter((p) => {
      const labels = getAllFolkCompanyLabels(p);
      return (
        labels.some((c) =>
          companiesShareSignificantToken(warmItem.companyOrRole, c),
        ) ||
        p.allEmails.some((e) => warmMatchesEmailDomain(warmItem.companyOrRole, e))
      );
    });

    if (companyMatched.length === 1 && activeNameMatches.length === 1) {
      const p = companyMatched[0];
      const matchedLabel = p.companyName ?? p.email ?? warmItem.companyOrRole;
      if (params.searchIncomplete) {
        return {
          classification: "possible",
          tier: 4,
          reason: `Name + company match (${matchedLabel}) found in partial Folk scan — full directory scan required to confirm uniqueness`,
          linkedPerson: null,
          candidates: [
            makeCandidateMeta(
              p,
              4,
              `Name + company/domain match (${matchedLabel}) in partial scan — confirm manually`,
            ),
          ],
          dismissedCount,
        };
      }
      return {
        classification: "high_confidence",
        tier: 4,
        reason: `Unique name + company match in Folk (${matchedLabel})`,
        linkedPerson: null,
        candidates: [
          makeCandidateMeta(
            p,
            4,
            `Exact name + company/domain match (${matchedLabel})`,
          ),
        ],
        dismissedCount,
      };
    }

    if (companyMatched.length === 1 && activeNameMatches.length > 1) {
      const candidates = [
        makeCandidateMeta(
          companyMatched[0],
          4,
          `Name + company match (${companyMatched[0].companyName ?? "company"}) among ${activeNameMatches.length} same-name Folk records`,
        ),
        ...activeNameMatches
          .filter((p) => p.folkPersonId !== companyMatched[0].folkPersonId)
          .map((p) =>
            makeCandidateMeta(
              p,
              6,
              `Same name in Folk (${p.companyName ?? "no company"})`,
            ),
          ),
      ];
      return {
        classification: "multiple_candidates",
        tier: 4,
        reason: `${activeNameMatches.length} Folk records share this name; 1 matches "${warmItem.companyOrRole}"`,
        linkedPerson: null,
        candidates,
        dismissedCount,
      };
    }

    if (companyMatched.length > 1) {
      return {
        classification: "multiple_candidates",
        tier: 4,
        reason: `${companyMatched.length} duplicate Folk contacts match name and "${warmItem.companyOrRole}"`,
        linkedPerson: null,
        candidates: activeNameMatches.map((p) =>
          makeCandidateMeta(
            p,
            4,
            `Duplicate Folk contact (${p.companyName ?? "no company"})`,
          ),
        ),
        dismissedCount,
      };
    }

    // Tier 5: Name + corroborating jobTitle / bio / previous company evidence
    const corroborated: Array<{
      person: FullFolkDirectoryPerson;
      evidence: string;
    }> = [];
    for (const p of activeNameMatches) {
      const note = hasTextCorroboration(warmItem.companyOrRole, p);
      if (note) corroborated.push({ person: p, evidence: note });
    }
    if (corroborated.length > 0) {
      return {
        classification:
          activeNameMatches.length === 1 ? "possible" : "multiple_candidates",
        tier: 5,
        reason:
          activeNameMatches.length === 1
            ? `Name + previous/bio evidence match (${corroborated[0].evidence})`
            : `${activeNameMatches.length} Folk contacts match name (corroborated in notes/role)`,
        linkedPerson: null,
        candidates: activeNameMatches.map((p) => {
          const hit = corroborated.find(
            (c) => c.person.folkPersonId === p.folkPersonId,
          );
          return makeCandidateMeta(
            p,
            hit ? 5 : 6,
            hit
              ? hit.evidence
              : `Same name in Folk (${p.companyName ?? "no company"})`,
          );
        }),
        dismissedCount,
      };
    }

    // Tier 6: Name-only match (including company mismatch / job-move candidates)
    const first = activeNameMatches[0];
    return {
      classification:
        activeNameMatches.length === 1 ? "possible" : "multiple_candidates",
      tier: 6,
      reason:
        activeNameMatches.length === 1
          ? `Name-only match in Folk (${first.companyName ?? "no company"})${warmItem.companyOrRole ? ` vs Warm List "${warmItem.companyOrRole}"` : ""} — confirm before linking`
          : `${activeNameMatches.length} Folk contacts share the name "${warmItem.fullName}" — pick the right person`,
      linkedPerson: null,
      candidates: activeNameMatches.map((p) =>
        makeCandidateMeta(
          p,
          6,
          `Name match (${p.companyName ?? "no company"}) — confirm manually`,
        ),
      ),
      dismissedCount,
    };
  }

  // Tier 7: No matches found in scanned directory
  if (params.searchIncomplete) {
    return {
      classification: "search_incomplete",
      tier: 7,
      reason:
        "No match found within partial Folk scan — refresh scan or search Folk manually",
      linkedPerson: null,
      candidates: [],
      dismissedCount,
    };
  }

  return {
    classification: "no_match",
    tier: 7,
    reason:
      dismissedCount > 0
        ? `No active Folk match (${dismissedCount} dismissed suggestion(s))`
        : "No matching contact found in Folk CRM",
    linkedPerson: null,
    candidates: [],
    dismissedCount,
  };
}
