export type WarmRelationshipType = "lead" | "partner";
export type WarmTemperature = "hot" | "warm" | "cold";
export type WarmStatus = "active" | "waiting" | "parked" | "converted";
export type WarmDueBucket =
  | "overdue"
  | "due_this_week"
  | "upcoming"
  | "no_date"
  | "inactive";

export const WARM_RELATIONSHIP_LABELS: Record<WarmRelationshipType, string> = {
  lead: "Lead",
  partner: "Partner",
};

export const WARM_TEMPERATURE_LABELS: Record<WarmTemperature, string> = {
  hot: "Hot",
  warm: "Warm",
  cold: "Cold",
};

export const WARM_STATUS_LABELS: Record<WarmStatus, string> = {
  active: "Active",
  waiting: "Waiting for reply",
  parked: "Parked",
  converted: "Converted",
};

export function normalizeWarmName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function getStartOfTodayUtc(now = new Date()): Date {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

/**
 * Returns Sunday 23:59:59.999 UTC of the current Mon–Sun week.
 */
export function getEndOfCurrentWeekUtc(now = new Date()): Date {
  const end = getStartOfTodayUtc(now);
  const day = end.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const daysUntilSunday = day === 0 ? 0 : 7 - day;
  end.setUTCDate(end.getUTCDate() + daysUntilSunday);
  end.setUTCHours(23, 59, 59, 999);
  return end;
}

export function classifyWarmFollowUp(
  item: {
    status: WarmStatus;
    nextFollowUpDate: Date | string | null;
  },
  now = new Date(),
): WarmDueBucket {
  if (item.status === "parked" || item.status === "converted") {
    return "inactive";
  }
  if (!item.nextFollowUpDate) {
    return "no_date";
  }
  const due =
    item.nextFollowUpDate instanceof Date
      ? item.nextFollowUpDate
      : new Date(item.nextFollowUpDate);
  if (Number.isNaN(due.getTime())) {
    return "no_date";
  }
  const startOfToday = getStartOfTodayUtc(now);
  if (due.getTime() < startOfToday.getTime()) {
    return "overdue";
  }
  const endOfWeek = getEndOfCurrentWeekUtc(now);
  if (due.getTime() <= endOfWeek.getTime()) {
    return "due_this_week";
  }
  return "upcoming";
}

export function computePushDate(
  kind: "next_week" | "two_weeks" | "next_month",
  now = new Date(),
): Date {
  const base = getStartOfTodayUtc(now);
  const day = base.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const daysToNextMonday = day === 0 ? 1 : 8 - day; // Mon->7, Tue->6, ..., Sun->1

  if (kind === "next_week") {
    base.setUTCDate(base.getUTCDate() + daysToNextMonday);
    base.setUTCHours(9, 0, 0, 0);
    return base;
  }

  if (kind === "two_weeks") {
    base.setUTCDate(base.getUTCDate() + daysToNextMonday + 7);
    base.setUTCHours(9, 0, 0, 0);
    return base;
  }

  // First weekday (Mon–Fri) of next calendar month at 09:00 UTC.
  const firstOfNextMonth = new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 1, 9, 0, 0, 0),
  );
  const dow = firstOfNextMonth.getUTCDay();
  if (dow === 6) {
    firstOfNextMonth.setUTCDate(3); // Sat -> Mon
  } else if (dow === 0) {
    firstOfNextMonth.setUTCDate(2); // Sun -> Mon
  }
  return firstOfNextMonth;
}

export function matchesWarmOwner(
  item: {
    ownerUserId: string | null;
    sharedWithBothFounders: boolean;
  },
  ownerFilter: string,
): boolean {
  if (!ownerFilter || ownerFilter === "all") {
    return true;
  }
  if (item.sharedWithBothFounders) {
    return true;
  }
  return item.ownerUserId === ownerFilter;
}

const BUCKET_ORDER: Record<WarmDueBucket, number> = {
  overdue: 0,
  due_this_week: 1,
  upcoming: 2,
  no_date: 3,
  inactive: 4,
};

const TEMP_ORDER: Record<WarmTemperature, number> = {
  hot: 0,
  warm: 1,
  cold: 2,
};

export function compareWarmListItems<
  T extends {
    status: WarmStatus;
    temperature: WarmTemperature;
    nextFollowUpDate: Date | string | null;
    fullName: string;
  },
>(a: T, b: T, now = new Date()): number {
  const bucketDiff =
    BUCKET_ORDER[classifyWarmFollowUp(a, now)] -
    BUCKET_ORDER[classifyWarmFollowUp(b, now)];
  if (bucketDiff !== 0) return bucketDiff;

  const aDue = a.nextFollowUpDate
    ? new Date(a.nextFollowUpDate).getTime()
    : Number.POSITIVE_INFINITY;
  const bDue = b.nextFollowUpDate
    ? new Date(b.nextFollowUpDate).getTime()
    : Number.POSITIVE_INFINITY;
  if (aDue !== bDue) return aDue - bDue;

  const tempDiff = TEMP_ORDER[a.temperature] - TEMP_ORDER[b.temperature];
  if (tempDiff !== 0) return tempDiff;

  return a.fullName.localeCompare(b.fullName);
}
