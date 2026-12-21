import {
  preferences,
  decisionFor,
  alreadyPlanned,
  findingKey,
  themeKey,
  themeId,
} from "../opportunity-preferences";
import { londonDay } from "../plan-weeks";
import { prospectKeys } from "../prospects/commitment-keys";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema as s, type AppDatabase } from "@/db";
import { parseAllowedEmails } from "../auth";
import { readPlan } from "../weekly-plan";
import { loadWeeklyInsights } from "../weekly-insights";
import { weeklySelection } from "../weekly-selection";
import { founderPosts, sharedThemes } from "../prospects/research";
import type { McpToolDefinition } from "./server";

const common = {
  ownerUserId: {
    type: "string",
    format: "uuid",
    description:
      "Active founder ID. Use either this or ownerEmail. Omit both for your bound founder, or team on workspace connections.",
  },
  ownerEmail: {
    type: "string",
    format: "email",
    description:
      "Founder email. A personal connection can only select its own founder.",
  },
  offset: { type: "integer", minimum: 0, default: 0 },
  limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
};
const statusLabels = {
  open: "Open",
  waiting: "Action taken",
  moved: "Moved",
  completed: "Completed",
  parked: "Parked",
} as const;
const weeks = ["current", "previous"] as const;
const statuses = ["open", "waiting", "moved", "completed", "parked"] as const;
const kinds = ["all", "relationship", "linkedin", "theme", "research"] as const;
export const weeklyTools = [
  {
    name: "get_weekly_plan",
    description:
      "Read the founders’ agreed This Week commitments, owner, action, intended outcome and latest evidence. UK week. Waiting means action taken, reviewOn is the UK review date, moved means confirmed progress, completed means finished without progress. Never pursue suppressed work. Follow nextOffset.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        ...common,
        week: { type: "string", enum: weeks, default: "current" },
        status: { type: "string", enum: statuses },
      },
    },
  },
  {
    name: "get_weekly_risks",
    description:
      "Read current weekly commercial risks and evidence, including overlapping follow-ups and links to planned work. Check incomplete history before outreach. Follow nextOffset.",
    requiredScope: "read:context",
    inputSchema: { type: "object", properties: common },
  },
  {
    name: "get_weekly_opportunities",
    description:
      "Read current relationship opportunities, LinkedIn posts awaiting review, person and company research for review (kind research) and shared research themes. Verify job moves before any outreach. Suggestions only. Themes do not establish intent. Follow nextOffset.",
    requiredScope: "read:context",
    inputSchema: {
      type: "object",
      properties: {
        ...common,
        kind: { type: "string", enum: kinds, default: "all" },
      },
    },
  },
] as const satisfies readonly McpToolDefinition[];
type Tool = (typeof weeklyTools)[number]["name"];
const base = z.object({
  ownerUserId: z.string().uuid().optional(),
  ownerEmail: z.string().trim().email().optional(),
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(50).default(20),
});
const schemas = {
  get_weekly_plan: base
    .extend({
      week: z.enum(weeks).default("current"),
      status: z.enum(statuses).optional(),
    })
    .strict(),
  get_weekly_risks: base.strict(),
  get_weekly_opportunities: base
    .extend({ kind: z.enum(kinds).default("all") })
    .strict(),
};

function page<T>(items: T[], input: { offset: number; limit: number }) {
  const end = input.offset + input.limit;
  return {
    items: items.slice(input.offset, end),
    total: items.length,
    nextOffset: end < items.length ? end : null,
  };
}

export async function runWeeklyTool(
  db: AppDatabase,
  name: Tool,
  args: unknown,
  now = new Date(),
  boundOwner?: string,
) {
  const parsed = schemas[name].safeParse(args);
  if (!parsed.success || (parsed.data.ownerEmail && parsed.data.ownerUserId))
    throw Error(
      "Invalid weekly filters. Use one founder email or ID, or omit both for the default view.",
    );
  const input = parsed.data;
  const allowed = parseAllowedEmails(process.env.ALLOWED_FOUNDER_EMAILS);
  const founders = await db
    .select({ id: s.users.id, name: s.users.name, email: s.users.email })
    .from(s.users)
    .where(eq(s.users.isActive, true))
    .catch(() => {
      throw Error("Weekly data unavailable.");
    });
  const founder = founders.find(
    (f) =>
      allowed.includes(f.email.toLowerCase()) &&
      (boundOwner
        ? boundOwner === f.id
        : input.ownerUserId === f.id ||
          input.ownerEmail?.toLowerCase() === f.email.toLowerCase()),
  );
  if (
    boundOwner &&
    (!founder ||
      (input.ownerUserId && input.ownerUserId !== boundOwner) ||
      (input.ownerEmail &&
        input.ownerEmail.toLowerCase() !== founder.email.toLowerCase()))
  )
    throw Error("This connection is restricted to its founder.");
  if (!founder && (input.ownerEmail || input.ownerUserId))
    throw Error("Unknown or inactive founder.");
  const owner = founder?.id ?? "all";
  const ownerName = (id: string | null) =>
    id ? (founders.find((f) => f.id === id)?.name ?? "Founder") : "Shared";
  try {
    const plan = await readPlan(db, now);
    const week =
      "week" in input && input.week === "previous"
        ? plan.previous
        : plan.current;
    const context = {
      week,
      timeZone: "Europe/London",
      generatedAt: now.toISOString(),
      ownerUserId: owner,
      connectionMode: boundOwner ? "personal" : "workspace",
      view: founder ? "personal" : "team_without_personal_filters",
    };
    const rows = plan.rows.filter((r) => r.week === week);
    if ("week" in input) {
      const selected = rows.filter(
        (r) =>
          (!founder || r.ownerId === owner) &&
          (!("status" in input) || !input.status || input.status === r.status),
      );
      selected.sort(
        (a, b) => +a.createdAt - +b.createdAt || a.id.localeCompare(b.id),
      );
      const result = page(selected, input);
      const keys = await prospectKeys(db, result.items);
      return {
        ...context,
        ...result,
        items: result.items.map((r) => ({
          ...r,
          ownerName: ownerName(r.ownerId),
          statusLabel: statusLabels[r.status as keyof typeof statusLabels],
          prospectId: keys.get(r.source + ":" + r.sourceId) ?? null,
        })),
      };
    }
    const opportunities = "kind" in input;
    const kind = opportunities ? input.kind : "relationship";
    const [report, posts, research, choices] = await Promise.all([
      kind === "all" || kind === "relationship"
        ? loadWeeklyInsights(db, founder?.id ?? null, now)
        : undefined,
      opportunities &&
      (kind === "all" || kind === "linkedin" || kind === "research")
        ? founderPosts(db, founder?.id ?? null, now, boundOwner)
        : [],
      opportunities &&
      (kind === "all" || kind === "theme" || kind === "research")
        ? sharedThemes(db, owner, now, boundOwner)
        : undefined,
      preferences(db, opportunities ? (founder?.id ?? null) : null),
    ]);
    const day = londonDay(now).toISOString().slice(0, 10);
    const pending = (key: string, open = true) =>
      decisionFor(choices.get(key), day, open ? "review" : "dismissed") ===
      "review";
    const relationships = weeklySelection(report, owner, rows)
      .filter(
        (x) =>
          (!boundOwner || x.ownerId === boundOwner) &&
          (opportunities
            ? pending(x.fingerprint, !x.dismissed)
            : !x.dismissed) &&
          x.category === (opportunities ? "Opportunities" : "Risks"),
      )
      .map(({ planned, ...item }) => ({
        ...item,
        kind: "relationship",
        ownerName: ownerName(item.ownerId),
        commitmentId: planned?.id ?? null,
        commitmentStatus: planned?.status ?? null,
      }));
    const linked = (kind === "research" ? [] : posts)
      .filter(
        (post) =>
          post.live &&
          pending(findingKey(post), post.decision === "open") &&
          !alreadyPlanned(rows, { source: "linkedin", sourceId: post.id }) &&
          (boundOwner ||
            !founder ||
            post.prospect.memberships.some(
              (m) => m.shared || m.ownerId === owner,
            )),
      )
      .map((post) => ({
        ...post,
        kind: "linkedin",
        source: "linkedin",
        sourceId: post.id,
      }));
    const themes = (kind === "research" ? [] : (research?.themes ?? []))
      .filter(
        (t) =>
          pending(themeKey(t)) &&
          !alreadyPlanned(rows, {
            source: "manual",
            sourceId: themeId(t.label),
          }),
      )
      .map(({ items, ...theme }) => ({
        ...theme,
        kind: "theme",
        evidence: items.slice(0, 3).map(({ person, name, url, published }) => ({
          prospectId: "person:" + person,
          name,
          url,
          published,
        })),
        moreEvidence: items.length > 3,
      }));
    const pendingFinding = (
      item:
        | NonNullable<typeof research>["reviews"][number]
        | NonNullable<typeof research>["companyReviews"][number],
    ) =>
      pending(
        findingKey(item),
        !posts.some((p) => p.id === item.id && p.decision !== "open"),
      ) && !alreadyPlanned(rows, { source: "research", sourceId: item.id });
    const reviews =
      kind === "theme"
        ? []
        : (research?.reviews ?? [])
            .filter(pendingFinding)
            .filter((item) => !linked.some((post) => post.id === item.id))
            .map((item) => ({
              ...item,
              kind: "research",
            }));
    const companies =
      kind === "theme"
        ? []
        : (research?.companyReviews ?? [])
            .filter(pendingFinding)
            .map((item) => ({
              ...item,
              kind: "research",
              scope: "company",
            }));
    const items = [
      ...relationships,
      ...linked,
      ...companies,
      ...reviews,
      ...themes,
    ];
    return {
      ...context,
      incompleteHistoryCount: report?.incomplete ?? null,
      researchImpact: research?.impact ?? null,
      companyCoverage: research?.companyCoverage ?? null,
      researchCoverage: research?.covered ?? null,
      researchCoverageDetails: research?.coverage ?? null,
      ...page(items, input),
    };
  } catch {
    throw Error(
      "Weekly data unavailable. Retry before assuming there is no work.",
    );
  }
}
