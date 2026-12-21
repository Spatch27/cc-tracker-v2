import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
import type { SharedThemes } from "./prospects/research";
const table = s.opportunityDecisions;
type Preference = typeof table.$inferSelect;
type Decision = Preference["decision"];
type Source = { source: string; sourceId: string | null };
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function findingKey(item: {
  id: string;
  reports: Array<{ summary: string }>;
}) {
  return hash([
    item.id,
    item.reports
      .map((r) => {
        return Object.entries(r)
          .filter(([k]) => k !== "observedAt" && k !== "agent")
          .sort(([a], [b]) => a.localeCompare(b));
      })
      .sort(),
  ]);
}
export const themeKey = (t: SharedThemes["themes"][number]) =>
  hash([
    t.label.toLowerCase(),
    t.items
      .map((x) => [
        x.person,
        x.url,
        x.published,
        x.reports.map((r) => r.summary).sort(),
      ])
      .sort(),
  ]);
// Stable across founder views and evidence revisions. Manual IDs are otherwise reserved for carry-over.
export function themeId(label: string) {
  const h = hash(["weekly-theme", label.trim().toLowerCase()]);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "5" + h.slice(13, 16),
    "8" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}
export function alreadyPlanned(rows: Source[], item: Source) {
  return rows.some(
    (r) =>
      r.sourceId === item.sourceId &&
      (r.source === item.source ||
        (["linkedin", "research"].includes(item.source) &&
          ["linkedin", "research"].includes(r.source))),
  );
}
export async function preferences(db: AppDatabase, userId: string | null) {
  const rows = userId
    ? await db.select().from(table).where(eq(table.userId, userId))
    : [];
  return new Map(rows.map((x) => [x.fingerprint, x]));
}
export function decisionFor(
  pref: Preference | undefined,
  day: string,
  fallback: Decision = "review",
): Decision {
  if (pref?.decision === "later" && pref.reviewOn && pref.reviewOn <= day)
    return "review";
  return pref?.decision ?? fallback;
}
