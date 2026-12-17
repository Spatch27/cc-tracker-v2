import type {
  WarmRelationshipType,
  WarmStatus,
  WarmTemperature,
} from "@/lib/warm-list/rules";

export interface WarmImportFounderRef {
  id: string;
  name: string;
  email: string;
}

export interface ParsedWarmCsvRow {
  rowNumber: number;
  fullName: string;
  companyOrRole: string | null;
  email: string | null;
  linkedinUrl: string | null;
  folkPersonId: string | null;
  ownerUserId: string | null;
  ownerLabel: string;
  sharedWithBothFounders: boolean;
  relationshipType: WarmRelationshipType;
  temperature: WarmTemperature;
  status: WarmStatus;
  providedRelationshipType: WarmRelationshipType | null;
  providedTemperature: WarmTemperature | null;
  providedStatus: WarmStatus | null;
  nextFollowUpDate: string | null;
  nextAction: string | null;
  lastTouchpointSummary: string | null;
  notes: string | null;
}

export interface WarmCsvParseResult {
  rows: ParsedWarmCsvRow[];
  summary: {
    total: number;
    active: number;
    parked: number;
    withFollowUpDate: number;
    sharedOwner: number;
  };
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

/**
 * RFC-4180 CSV parser supporting quoted commas, doubled quotes, and CRLF/LF.
 */
export function parseCsvMatrix(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else if (ch === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

function resolveRollingYear(targetMonthIndex: number, now: Date): number {
  const currentMonth = now.getUTCMonth();
  const currentYear = now.getUTCFullYear();
  // e.g. in Dec (11), JAN (0) is -11 (< -3) -> rolls to next year (2027),
  // whereas NOV (10) is -1 -> stays in current year (2026) so it surfaces as overdue.
  if (targetMonthIndex - currentMonth < -3) {
    return currentYear + 1;
  }
  return currentYear;
}

function firstWeekdayOfMonthUtc(year: number, monthIndex: number): Date {
  const dt = new Date(Date.UTC(year, monthIndex, 1, 9, 0, 0, 0));
  const dow = dt.getUTCDay();
  if (dow === 6) dt.setUTCDate(3);
  else if (dow === 0) dt.setUTCDate(2);
  return dt;
}

function parseExplicitDayAndMonth(text: string, now: Date): Date | null {
  const match = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i,
  );
  if (!match) return null;
  const day = Number(match[1]);
  const monthKey = match[2].toLowerCase();
  const monthIndex = MONTH_INDEX[monthKey];
  if (monthIndex === undefined || day < 1 || day > 31) return null;
  const year = resolveRollingYear(monthIndex, now);
  return new Date(Date.UTC(year, monthIndex, day, 9, 0, 0, 0));
}

function parseMonthFollowUpPhrase(
  text: string,
  now: Date,
): { date: Date; suffixAction: string | null } | null {
  const match = text.match(
    /^follow[\s-]*up\s+(?:in\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*[-–:]\s*(.+))?$/i,
  );
  if (!match) return null;
  const monthIndex = MONTH_INDEX[match[1].toLowerCase()];
  if (monthIndex === undefined) return null;
  const year = resolveRollingYear(monthIndex, now);
  const date = firstWeekdayOfMonthUtc(year, monthIndex);
  const suffixAction = match[2]?.trim() || null;
  return { date, suffixAction };
}

function resolveOwnerFromCsv(
  rawOwner: string,
  founders: WarmImportFounderRef[],
): {
  ownerUserId: string | null;
  ownerLabel: string;
  sharedWithBothFounders: boolean;
} {
  const cleaned = rawOwner.trim();
  if (!cleaned) {
    return {
      ownerUserId: null,
      ownerLabel: "Unassigned",
      sharedWithBothFounders: false,
    };
  }

  const lower = cleaned.toLowerCase();
  if (
    lower.includes("/") ||
    lower.includes("&") ||
    lower === "both" ||
    (lower.includes("ben") && lower.includes("tim"))
  ) {
    return {
      ownerUserId: null,
      ownerLabel: "Tim & Ben",
      sharedWithBothFounders: true,
    };
  }

  const matched = founders.find((f) => {
    const first = f.name.trim().split(/\s+/)[0]?.toLowerCase();
    return (
      f.name.trim().toLowerCase() === lower ||
      first === lower ||
      f.email.toLowerCase().startsWith(`${lower}@`)
    );
  });

  if (matched) {
    return {
      ownerUserId: matched.id,
      ownerLabel: matched.name,
      sharedWithBothFounders: false,
    };
  }

  return {
    ownerUserId: null,
    ownerLabel: cleaned,
    sharedWithBothFounders: false,
  };
}

function parseExplicitRelationshipType(
  raw: string,
): WarmRelationshipType | null {
  const lower = raw.trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes("partner")) return "partner";
  if (lower.includes("lead")) return "lead";
  return null;
}

function parseExplicitTemperature(raw: string): WarmTemperature | null {
  const lower = raw.trim().toLowerCase();
  if (lower === "hot") return "hot";
  if (lower === "warm") return "warm";
  if (lower === "cold") return "cold";
  return null;
}

function parseExplicitStatus(raw: string): WarmStatus | null {
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalized) return null;
  if (normalized === "park" || normalized === "parked") return "parked";
  if (
    normalized === "active" ||
    normalized === "keep intouch" ||
    normalized === "keep in touch"
  ) {
    return "active";
  }
  if (normalized === "waiting") return "waiting";
  if (normalized === "converted") return "converted";
  return null;
}

export function parseWarmListCsv(
  csvText: string,
  founders: WarmImportFounderRef[],
  now = new Date(),
): WarmCsvParseResult {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length === 0) {
    return {
      rows: [],
      summary: {
        total: 0,
        active: 0,
        parked: 0,
        withFollowUpDate: 0,
        sharedOwner: 0,
      },
    };
  }

  const header = matrix[0].map((h) => h.trim().toLowerCase());
  const looksLikeHeader =
    header[0] === "name" ||
    header.some((h) => h.includes("company")) ||
    header.some((h) => h.includes("temperature"));

  const startIdx = looksLikeHeader ? 1 : 0;
  const emailColIdx = looksLikeHeader
    ? header.findIndex((h) => h === "email" || h === "email address")
    : -1;
  const linkedinColIdx = looksLikeHeader
    ? header.findIndex((h) => h.includes("linkedin"))
    : -1;
  const folkIdColIdx = looksLikeHeader
    ? header.findIndex(
        (h) =>
          h === "folk id" ||
          h === "folk_person_id" ||
          h === "folkpersonid" ||
          h === "folk person id",
      )
    : -1;
  const rows: ParsedWarmCsvRow[] = [];

  for (let i = startIdx; i < matrix.length; i += 1) {
    const cols = matrix[i];
    const fullName = (cols[0] ?? "").trim();
    if (!fullName) continue;

    const companyOrRole = (cols[1] ?? "").trim() || null;
    const ownerInfo = resolveOwnerFromCsv(cols[2] ?? "", founders);
    const providedRelationshipType = parseExplicitRelationshipType(
      cols[3] ?? "",
    );
    const providedTemperature = parseExplicitTemperature(cols[4] ?? "");
    const col5 = (cols[5] ?? "").trim();
    const col6 = (cols[6] ?? "").trim();
    const col7 = (cols[7] ?? "").trim();

    const providedStatus = parseExplicitStatus(col5);
    const relationshipType: WarmRelationshipType =
      providedRelationshipType ?? "lead";
    const temperature: WarmTemperature = providedTemperature ?? "warm";
    const status: WarmStatus = providedStatus ?? "active";
    let nextFollowUpDate: Date | null = null;
    const nextActions: string[] = [];
    let lastTouchpointSummary: string | null = null;
    const notesParts: string[] = [];

    if (col5 && !providedStatus) {
      const normalizedCol5 = col5.toLowerCase().replace(/\s+/g, " ");
      if (normalizedCol5.startsWith("intro to")) {
        nextActions.push(col5);
      } else {
        lastTouchpointSummary = col5;
      }
    }

    if (col6) {
      const monthMatch = parseMonthFollowUpPhrase(col6, now);
      if (monthMatch) {
        nextFollowUpDate = monthMatch.date;
        if (monthMatch.suffixAction) {
          nextActions.push(monthMatch.suffixAction);
        }
      } else {
        const explicitDate = parseExplicitDayAndMonth(col6, now);
        if (explicitDate) {
          nextFollowUpDate = explicitDate;
          nextActions.push(col6);
        } else {
          const parsedIso = Date.parse(col6);
          if (!Number.isNaN(parsedIso) && /^\d{4}-\d{2}-\d{2}/.test(col6)) {
            nextFollowUpDate = new Date(parsedIso);
          } else {
            notesParts.push(col6);
          }
        }
      }
    }

    if (col7) {
      const lowerCol7 = col7.toLowerCase();
      if (!nextFollowUpDate && /^(call|meeting|chase|follow)/i.test(col7)) {
        const explicitDate = parseExplicitDayAndMonth(col7, now);
        if (explicitDate) {
          nextFollowUpDate = explicitDate;
          nextActions.push(col7);
        } else {
          notesParts.push(col7);
        }
      } else {
        if (/^(note sent|emailed|messaged|thank you note)/i.test(lowerCol7)) {
          lastTouchpointSummary = lastTouchpointSummary
            ? `${lastTouchpointSummary} · ${col7}`
            : col7;
        }
        if (/^(invite to breakfast|breakfast|intro to)/i.test(lowerCol7)) {
          nextActions.push(col7);
        } else {
          notesParts.push(col7);
        }
      }
    }

    const email =
      emailColIdx >= 0 ? (cols[emailColIdx] ?? "").trim() || null : null;
    const linkedinUrl =
      linkedinColIdx >= 0 ? (cols[linkedinColIdx] ?? "").trim() || null : null;
    const folkPersonId =
      folkIdColIdx >= 0 ? (cols[folkIdColIdx] ?? "").trim() || null : null;

    rows.push({
      rowNumber: i + 1,
      fullName,
      companyOrRole,
      email,
      linkedinUrl,
      folkPersonId,
      ownerUserId: ownerInfo.ownerUserId,
      ownerLabel: ownerInfo.ownerLabel,
      sharedWithBothFounders: ownerInfo.sharedWithBothFounders,
      relationshipType,
      temperature,
      status,
      providedRelationshipType,
      providedTemperature,
      providedStatus,
      nextFollowUpDate: nextFollowUpDate ? nextFollowUpDate.toISOString() : null,
      nextAction: nextActions.length > 0 ? nextActions.join(" · ") : null,
      lastTouchpointSummary,
      notes: notesParts.length > 0 ? notesParts.join(" · ") : null,
    });
  }

  return {
    rows,
    summary: {
      total: rows.length,
      active: rows.filter((r) => r.status === "active").length,
      parked: rows.filter((r) => r.status === "parked").length,
      withFollowUpDate: rows.filter((r) => r.nextFollowUpDate !== null).length,
      sharedOwner: rows.filter((r) => r.sharedWithBothFounders).length,
    },
  };
}
