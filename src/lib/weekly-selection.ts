import type { WeeklyInsights } from "./weekly-insights";
import type { Plan } from "./weekly-plan";

// The dashboard and agent views must resolve handovers and already-planned work identically.
export function weeklySelection(
  report: WeeklyInsights | undefined,
  owner: string,
  current: Plan["rows"],
) {
  return (report?.items ?? []).flatMap((item) => {
    const planned = current.find(
      (r) => r.source === item.source && r.sourceId === item.sourceId,
    );
    if (planned?.suppressed) return [];
    const id = planned?.ownerId ?? item.ownerId;
    if (item.code !== "OVERLAP" && id && owner !== "all" && owner !== id)
      return [];
    if (
      planned &&
      (item.category === "Opportunities" ||
        planned.status === "moved" ||
        planned.status === "parked")
    )
      return [];
    return [{ ...item, ownerId: id, planned }];
  });
}
