import { eq, inArray } from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
import { pendingReplies } from "../breakfasts/replies";
import { directory } from "../prospects/watchlist";
import type { Plan } from "../weekly-plan";
import { withTasks, type TaskState } from "../weekly-tasks";

type Row = Plan["rows"][number];
export async function breakfastHolds(
  db: AppDatabase,
  rows: Row[],
  now: Date,
  owner: string,
  bound?: string,
) {
  const i = s.breakfastInvitations;
  const [invitations, events] = await Promise.all([
    db.select().from(i).where(eq(i.responseStatus, "no_response")),
    db
      .select()
      .from(s.breakfastEvents)
      .where(
        inArray(s.breakfastEvents.status, [
          "planning",
          "inviting",
          "confirmed",
        ]),
      ),
  ]);
  const pending = await pendingReplies(db, invitations, events, now);
  if (!pending.size) return [];
  const scoped = bound ? (await directory(db, now, bound)).targets : undefined;
  const people = await db
    .select({
      id: s.folkPeopleLink.id,
      name: s.folkPeopleLink.fullName,
      blocked: s.folkPeopleLink.contactSuppressed,
    })
    .from(s.folkPeopleLink)
    .where(
      inArray(
        s.folkPeopleLink.id,
        invitations
          .filter((x) => pending.has(x.id))
          .map((x) => x.folkPersonLinkId),
      ),
    );
  return invitations
    .flatMap((inv) => {
      const reply = pending.get(inv.id);
      if (!reply) return [];
      const planned = rows.find(
        (r) => r.source === "invitation" && r.sourceId === inv.id,
      );
      if (planned && owner !== "all" && planned.ownerId !== owner) return [];
      if (scoped && !planned && !scoped.has("person:" + inv.folkPersonLinkId))
        return [];
      const person = people.find((p) => p.id === inv.folkPersonLinkId);
      if (!person || person.blocked || planned?.suppressed) return [];
      return [
        {
          kind: "relationship",
          category: "Risks",
          code: "BREAKFAST_REPLY",
          priority: 1,
          source: "invitation",
          sourceId: inv.id,
          subject: person.name,
          title: "Breakfast reply to review",
          event: events.find((e) => e.id === inv.eventId)?.title,
          ownerId: planned?.ownerId ?? null,
          commitmentId: planned?.id ?? null,
          commitmentStatus: planned?.status ?? null,
          href: "/breakfasts/" + inv.eventId + "#replies",
          chasesPaused: true,
          action: "Do not chase. A founder must review the reply in This Week.",
          replyReview: {
            received: reply.received,
            basis: reply.basis,
            suggestion: reply.suggestion,
            chasesPaused: true,
          },
        },
      ];
    })
    .sort(
      (a, b) =>
        b.replyReview.received.localeCompare(a.replyReview.received) ||
        a.sourceId.localeCompare(b.sourceId),
    );
}

export async function planContext(
  db: AppDatabase,
  plan: Plan,
  rows: Row[],
  owner: string,
  now: Date,
  today: string,
  previous: boolean,
  bound?: string,
) {
  const [linked, holds] = await Promise.all([
    withTasks(db, { ...plan, rows }, owner, now),
    rows.some((r) => r.source === "invitation") && !previous
      ? breakfastHolds(
          db,
          plan.rows.filter((r) => r.week === plan.current),
          now,
          owner,
          bound,
        )
      : [],
  ]);
  return new Map(
    linked.rows.map((r) => {
      const task: TaskState | undefined = "task" in r ? r.task : undefined;
      const paused = holds.some(
        (h) => h.sourceId === r.sourceId && r.source === "invitation",
      );
      const review =
        r.status === "waiting"
          ? r.reviewOn
            ? r.reviewOn < today
              ? "overdue"
              : r.reviewOn === today
                ? "today"
                : "upcoming"
            : "unscheduled"
          : null;
      const next = r.suppressed
        ? "do_not_contact"
        : previous
          ? "historical"
          : paused
            ? "review_breakfast_reply"
            : ["parked", "completed", "moved"].includes(r.status)
              ? "no_action"
              : task?.answered ||
                  task?.closed ||
                  [
                    "needs_review",
                    "unavailable",
                    "parked",
                    "converted",
                  ].includes(task?.state ?? "")
                ? "review_source"
                : r.status === "waiting"
                  ? review === "upcoming"
                    ? "wait"
                    : "review_waiting"
                  : "check_before_action";
      // Never expose dashboard mutation versions or another founder's source title.
      return [
        r.id,
        {
          reviewTiming: review,
          agentGuidance: next,
          chasesPaused: paused,
          linkedTask:
            task && !r.suppressed
              ? {
                  source: r.source,
                  status: task.state,
                  closed: task.closed ?? false,
                  answered: task.answered ?? false,
                }
              : null,
        },
      ] as const;
    }),
  );
}
