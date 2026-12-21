import {
  resolvedEvidence,
  preferences,
  decisionFor,
  alreadyPlanned,
  findingKey,
  themeId,
  themeKey,
} from "./opportunity-preferences";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema as s, type AppDatabase } from "@/db";
import { parseAllowedEmails } from "./auth";
import { londonDay, planWeeks } from "./plan-weeks";
import { loadWeeklyInsights } from "./weekly-insights";
import { weeklySelection } from "./weekly-selection";
import { readPlan, saveCommitment, PlanInputError } from "./weekly-plan";
import {
  founderPosts,
  sharedThemes,
  type SharedThemes,
  type Post,
} from "./prospects/research";

const table = s.opportunityDecisions;
type Preference = typeof table.$inferSelect;
type Decision = Preference["decision"];
type Theme = SharedThemes["themes"][number];
type Review = SharedThemes["reviews"][number];
type Company = SharedThemes["companyReviews"][number];
export type Opportunity = {
  key: string;
  source: string;
  sourceId: string;
  ownerId: string | null;
  subject: string;
  kind: string;
  fact: string;
  action: string;
  outcome: string;
  until?: string;
  href?: string;
  interpretation?: string;
  warning?: string;
  post?: Post;
  company?: Company;
  review?: Review;
  eligibleOwnerIds?: string[];
  theme?: Theme;
};
const labels = {
  job_move: [
    "Possible job move",
    "Verify the role change before any outreach",
    "Confirm the new role or identify a successor",
  ],
  reconnection: [
    "Reconnection",
    "Check the last conversation and consider reconnecting",
    "Agree a reason to talk again",
  ],
  commercial: [
    "Commercial signal",
    "Check the signal against the relationship history",
    "Confirm a relevant commercial need",
  ],
  context: [
    "Account news",
    "Review the news with the account owner",
    "Agree whether to change the account plan",
  ],
};
export async function opportunityInbox(
  db: AppDatabase,
  actor: string,
  owner: string,
  now = new Date(),
) {
  const [plan, report, posts, research, prefs, resolved] = await Promise.all([
    readPlan(db, now),
    loadWeeklyInsights(db, actor, now),
    founderPosts(db, actor, now),
    sharedThemes(db, owner, now),
    preferences(db, actor),
    resolvedEvidence(db, planWeeks(now).current),
  ]);
  const current = plan.rows.filter((r) => r.week === plan.current);
  const day = londonDay(now).toISOString().slice(0, 10);
  const items: (Opportunity & {
    decision: Decision;
    revision: number;
    reviewOn: string | null;
  })[] = [];
  const seen = new Set<string>();
  function add(x: Opportunity, fallback: Decision = "review") {
    if (
      seen.has(x.key) ||
      alreadyPlanned(current, x) ||
      resolved(x.key, x.review ?? x.company ?? x.post)
    )
      return;
    seen.add(x.key);
    const pref = prefs.get(x.key),
      decision = decisionFor(pref, day, fallback);
    items.push({
      ...x,
      action: pref?.action ?? x.action,
      outcome: pref?.outcome ?? x.outcome,
      ownerId:
        pref?.ownerId &&
        (!x.eligibleOwnerIds || x.eligibleOwnerIds.includes(pref.ownerId))
          ? pref.ownerId
          : x.ownerId,
      decision,
      revision: pref?.revision ?? 0,
      reviewOn: decision === "later" ? (pref?.reviewOn ?? null) : null,
    });
  }
  for (const r of weeklySelection(report, owner, current)) {
    if (r.category !== "Opportunities") continue;
    add(
      {
        key: r.fingerprint,
        source: r.source,
        sourceId: r.sourceId,
        ownerId: r.ownerId ?? (owner === "all" ? actor : owner),
        subject: r.subject,
        kind: r.title,
        fact: r.evidence,
        href: r.href,
        action: r.action,
        outcome: r.outcome,
      },
      r.dismissed ? "dismissed" : "review",
    );
  }
  const fallbackOwner = owner === "all" ? actor : owner;
  const postState = new Map(
    posts.map((p) => [
      p.id,
      p.decision === "saved"
        ? ("confirmed" as const)
        : p.decision === "dismissed"
          ? ("dismissed" as const)
          : ("review" as const),
    ]),
  );
  for (const p of posts) {
    if (
      !p.live ||
      (owner !== "all" &&
        !p.prospect.memberships.some((m) => m.shared || m.ownerId === owner))
    )
      continue;
    add(
      {
        key: findingKey(p),
        source: "linkedin",
        sourceId: p.id,
        ownerId:
          owner === "all"
            ? (p.prospect.memberships.find((m) => m.ownerId)?.ownerId ?? actor)
            : owner,
        subject: p.prospect.name,
        kind: "LinkedIn post",
        fact: p.reports[0]?.summary ?? p.author,
        interpretation: p.reports.find((r) => r.interpretation)?.interpretation,
        post: p,
        until: p.until,
        action: "Review the post and decide whether to comment",
        outcome: "A substantive reply or an agreed conversation",
      },
      postState.get(p.id),
    );
  }
  for (const c of research.companyReviews) {
    const r = c.reports[0];
    if (!r) continue;
    add({
      key: findingKey(c),
      source: "research",
      sourceId: c.id,
      ownerId: c.ownerId,
      eligibleOwnerIds: [c.ownerId],
      subject: c.name + " · " + r.company.division,
      kind: "Company research",
      fact: r.summary,
      interpretation: r.interpretation,
      company: c,
      until: c.until,
      href: "/gold-lists/" + c.accountId,
      warning:
        r.company.remit !== "confirmed"
          ? "Confirm who owns this work before outreach."
          : undefined,
      action:
        "Check who owns this development and review possible introductions",
      outcome: "Identify the right person and agree a reason to talk",
    });
  }
  for (const r of research.reviews) {
    const [kind, action, outcome] = labels[r.signal];
    const eligibleOwnerIds = r.eligibleOwnerIds;
    if (!eligibleOwnerIds.length) continue;
    add(
      {
        key: findingKey(r),
        source: "research",
        sourceId: r.id,
        eligibleOwnerIds,
        ownerId: eligibleOwnerIds.includes(fallbackOwner)
          ? fallbackOwner
          : eligibleOwnerIds[0],
        subject: [r.name, r.company].filter(Boolean).join(" · "),
        kind,
        action,
        outcome,
        review: r,
        fact: r.reports[0]?.summary ?? r.author,
        interpretation: r.interpretation,
        until: r.until,
        href: "/contacts/" + r.person,
        warning:
          r.signal === "job_move"
            ? "Verify the role before outreach. The employer shown is the tracker record."
            : undefined,
      },
      postState.get(r.id),
    );
  }
  for (const t of research.themes) {
    add({
      key: themeKey(t),
      source: "manual",
      sourceId: themeId(t.label),
      ownerId: fallbackOwner,
      subject: t.label,
      kind: "Shared theme",
      fact:
        t.people +
        " prospects across " +
        t.sources +
        " sources. A shared topic alone does not establish buying intent.",
      theme: t,
      action: "Compare the evidence and choose one relevant prospect",
      outcome: "A prospect confirms how this issue affects their plans",
    });
  }
  const { coverage, impact, companyCoverage } = research;
  return {
    items,
    day,
    week: plan.current,
    coverage,
    impact,
    companyCoverage,
    incomplete: report.incomplete,
  };
}
export type Inbox = Awaited<ReturnType<typeof opportunityInbox>>;
const text = z.string().trim().min(1).max(500);
const common = {
  owner: z.union([z.literal("all"), z.string().uuid()]),
  week: z.string(),
  key: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.number().int().nonnegative(),
};
const request = z.discriminatedUnion("decision", [
  z
    .object({
      ...common,
      decision: z.enum(["confirmed", "plan"]),
      ownerId: z.string().uuid(),
      action: text,
      outcome: text,
    })
    .strict(),
  z
    .object({
      ...common,
      decision: z.literal("later"),
      reviewOn: z.string().date(),
    })
    .strict(),
  z
    .object({
      ...common,
      decision: z.enum(["addressed", "dismissed", "review"]),
    })
    .strict(),
]);
export class StaleOpportunity extends Error {}
export async function decideOpportunity(
  db: AppDatabase,
  actor: string,
  body: unknown,
  now = new Date(),
) {
  const v = request.parse(body);
  const inbox = await opportunityInbox(db, actor, v.owner, now);
  const item = inbox.items.find((i) => i.key === v.key);
  if (!item || item.revision !== v.revision || v.week !== inbox.week)
    throw new StaleOpportunity();
  if (
    v.decision === "later" &&
    (v.reviewOn <= inbox.day ||
      (item.until &&
        v.reviewOn >=
          londonDay(new Date(item.until)).toISOString().slice(0, 10)))
  )
    throw new PlanInputError(
      "Choose a future date before the evidence expires.",
    );
  if ("ownerId" in v) {
    if (["dismissed", "addressed", "later"].includes(item.decision))
      throw new StaleOpportunity();
    if (item.company && v.ownerId !== item.company.ownerId)
      throw new PlanInputError(
        "Company research stays with the account owner.",
      );
    if (item.eligibleOwnerIds && !item.eligibleOwnerIds.includes(v.ownerId))
      throw new PlanInputError(
        "Select a founder who owns this research contact.",
      );
    const [user] = await db
      .select()
      .from(s.users)
      .where(eq(s.users.id, v.ownerId));
    if (
      !user?.isActive ||
      !parseAllowedEmails(process.env.ALLOWED_FOUNDER_EMAILS).includes(
        user.email.toLowerCase(),
      )
    )
      throw new PlanInputError("Select an active founder.");
  }
  if (v.decision === "plan") {
    const saved = await saveCommitment(
      db,
      actor,
      {
        mode: "create",
        week: v.week,
        ownerId: v.ownerId,
        source: item.source,
        sourceId: item.sourceId,
        subject: item.subject.slice(0, 500),
        action: v.action,
        outcome: v.outcome,
        status: "open",
        evidence: "",
      },
      now,
      item.theme ? item.sourceId : undefined,
      item.key,
    );
    if (!saved) throw new StaleOpportunity();
    return { saved };
  }
  const fields = {
    decision: v.decision,
    reviewOn: v.decision === "later" ? v.reviewOn : null,
    updatedAt: now,
    revision: v.revision + 1,
    ...("action" in v
      ? { action: v.action, outcome: v.outcome, ownerId: v.ownerId }
      : {}),
  };
  const [row] =
    v.revision === 0
      ? await db
          .insert(table)
          .values({ ...fields, userId: actor, fingerprint: v.key })
          .onConflictDoNothing()
          .returning()
      : await db
          .update(table)
          .set(fields)
          .where(
            and(
              eq(table.userId, actor),
              eq(table.fingerprint, v.key),
              eq(table.revision, v.revision),
            ),
          )
          .returning();
  if (!row) throw new StaleOpportunity();
  return { updated: { ...item, ...fields } };
}
