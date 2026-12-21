import { inArray } from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
type Row = { source: string; sourceId: string | null; suppressed?: boolean };
// Resolve explicit links only. A company or free-text commitment does not identify a person.
export async function prospectKeys(db: AppDatabase, rows: Row[]) {
  const keys = new Map<string, string>();
  const ids = (kind: string) =>
    rows.flatMap((r) =>
      r.source === kind && r.sourceId && !r.suppressed ? [r.sourceId] : [],
    );
  await Promise.all(
    (["warm", "invitation", "followup", "linkedin", "research"] as const).map(
      async (kind) => {
        const selected = ids(kind);
        if (!selected.length) return;
        if (kind === "linkedin" || kind === "research") {
          const f = s.prospectFindings;
          for (const r of await db
            .select({ id: f.id, key: f.prospectId })
            .from(f)
            .where(inArray(f.id, selected)))
            keys.set(kind + ":" + r.id, r.key);
          return;
        }
        const t = {
          warm: s.warmListItems,
          invitation: s.breakfastInvitations,
          followup: s.followUpActions,
        }[kind];
        for (const r of await db
          .select({ id: t.id, person: t.folkPersonLinkId })
          .from(t)
          .where(inArray(t.id, selected))) {
          if (r.person) keys.set(kind + ":" + r.id, "person:" + r.person);
          else if (kind === "warm") keys.set(kind + ":" + r.id, "warm:" + r.id);
        }
      },
    ),
  );
  return keys;
}
