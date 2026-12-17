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
  return warmTokens.some((token) => folkSet.has(token));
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
