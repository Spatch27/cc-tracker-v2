import { describe, expect, it } from "vitest";
import {
  commitmentLink,
  founderLabel,
  meFirst,
  syncNeedsAttention,
} from "@/components/founder-controls";
import {
  summarizeSyncHealth,
  type SerializedSyncRun,
} from "@/lib/folk/sync-status";

describe("founder navigation", () => {
  const founders = [
    { id: "a", name: "Alex A" },
    { id: "b", name: "Bea B" },
  ];
  it("puts the signed-in founder first without changing the owner data", () => {
    for (const me of founders) {
      const ordered = meFirst(founders, me.id);
      expect(ordered[0]).toBe(me);
      expect(founderLabel(me, me.id)).toBe("Me");
      expect(founderLabel(ordered[1], me.id)).toBe(
        ordered[1].name.split(" ")[0],
      );
    }
    expect(founders[0].id).toBe("a");
    expect(meFirst(founders, null)).toEqual(founders);
  });
  it("links by record ID even when the displayed name or weekly owner changes", () => {
    expect(commitmentLink("warm", "x")).toBe("/warm-list?focus=x");
    expect(commitmentLink("followup", "y")).toBe("/actions?focus=y");
    expect(commitmentLink("invitation", "z")).toBe("/breakfasts?invitation=z");
    expect(commitmentLink("breakfast", "b")).toBe("/breakfasts/b");
    expect(commitmentLink("gold", "a")).toBe("/gold-lists/a");
    expect(commitmentLink("manual", "a")).toBeNull();
    expect(commitmentLink("warm", null)).toBeNull();
  });
});

describe("Folk sync disclosure", () => {
  const now = new Date("2026-12-21T10:00:00Z");
  const run: SerializedSyncRun = {
    triggerMode: "automatic",
    status: "succeeded",
    recordsRead: 7,
    startedAt: now.toISOString(),
    finishedAt: now.toISOString(),
    visibilityGapNote: null,
    errorSummary: null,
  };
  const health = summarizeSyncHealth([run], { now });
  it("collapses a healthy run only", () => {
    expect(syncNeedsAttention(health, run)).toBe(false);
    expect(syncNeedsAttention(null, null)).toBe(true);
    expect(syncNeedsAttention({ ...health, isOverdue: true }, run)).toBe(true);
    expect(syncNeedsAttention({ ...health, isAutoOverdue: true }, run)).toBe(
      true,
    );
    expect(syncNeedsAttention({ ...health, accountsRemaining: 1 }, run)).toBe(
      true,
    );
    expect(
      syncNeedsAttention(health, { ...run, errorSummary: "partial coverage" }),
    ).toBe(true);
  });
  it.each(["partial", "failed", "incomplete", "running"])(
    "keeps %s runs visible",
    (status) => {
      const problem = { ...run, status };
      expect(syncNeedsAttention(health, problem)).toBe(true);
      expect(syncNeedsAttention({ ...health, lastAutoRun: problem }, run)).toBe(
        true,
      );
    },
  );
});
