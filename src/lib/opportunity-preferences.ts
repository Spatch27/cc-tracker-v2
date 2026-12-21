import { createHash } from "node:crypto";
import { and, eq, inArray, lt } from "drizzle-orm";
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

// A completed commitment resolves the evidence that prompted it, not the entire contact.
// Older rows without a fingerprint can only be matched safely to individual findings.
export async function resolvedEvidence(db: AppDatabase, week: string) {
  const t = s.weeklyCommitments;
  const rows = await db
    .select({
      source: t.source,
      id: t.sourceId,
      key: t.opportunityFingerprint,
      updatedAt: t.updatedAt,
    })
    .from(t)
    .where(and(lt(t.week, week), inArray(t.status, ["moved", "completed"])));
  const keys = new Set<string>(),
    legacy = new Map<string, number>();
  for (const row of rows) {
    if (row.key) keys.add(row.key);
    else if (row.id && ["linkedin", "research"].includes(row.source))
      legacy.set(row.id, Math.max(+row.updatedAt, legacy.get(row.id) ?? 0));
  }
  return (
    key: string,
    finding?: {
      id: string;
      reports: Array<{ summary: string; observedAt?: string }>;
    },
  ) => {
    if (keys.has(key)) return true;
    if (!finding) return false;
    const at = legacy.get(finding.id);
    return (
      at !== undefined &&
      !finding.reports.some(
        (r) => r.observedAt && Date.parse(r.observedAt) > at,
      )
    );
  };
}
