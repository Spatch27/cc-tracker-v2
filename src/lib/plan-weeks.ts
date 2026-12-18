import { getEndOfCurrentWeekUtc } from "@/lib/warm-list/rules";

// Weekly keys are UK calendar dates, represented as UTC dates for date arithmetic.
export function londonDay(now: Date) {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(date + "T00:00:00Z");
}

export function planWeeks(now = new Date()) {
  const monday = getEndOfCurrentWeekUtc(londonDay(now));
  monday.setUTCDate(monday.getUTCDate() - 6);
  const current = monday.toISOString().slice(0, 10);
  monday.setUTCDate(monday.getUTCDate() - 7);
  return { current, previous: monday.toISOString().slice(0, 10) };
}
