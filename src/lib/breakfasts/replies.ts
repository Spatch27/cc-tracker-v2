import { and, eq, inArray, gte, lte, sql } from "drizzle-orm";
import { schema as s, type AppDatabase } from "@/db";
import { isSubstantiveInboundActivity } from "@/lib/relationships/meaningful-activity";

import { createHash } from "node:crypto";

type Activity = typeof s.outreachActivities.$inferSelect;
type Invitation = typeof s.breakfastInvitations.$inferSelect;
type Event = typeof s.breakfastEvents.$inferSelect;
export type Answer = "accepted" | "maybe" | "declined" | "interested_next_time";
export type PendingReply = {
  activityId: string;
  version: string;
  received: string;
  subject: string | null;
  excerpt: string | null;
  suggestion: Answer | null;
  basis: string;
};
export const pauseMessage = "Review the breakfast reply before following up. Open Review Queue (/reviews) or use review_breakfast_reply with explicit founder approval.";
export const replyAnswers = ["accepted", "maybe", "declined", "interested_next_time"] as const;
export const dismissedAction = "breakfast_reply_dismissed";

export function replyText(raw: string | null) {
  return (raw ?? "")
    .split(
      /(?:^|\s)(?:from:\s|sent from my |on .{1,180}?wrote:|-----original message-----|>)/i,
    )[0]
    .trim()
    .slice(0, 400);
}
export function suggestReply(raw: string | null): Answer | null {
  const t = replyText(raw).toLowerCase().replace(/[‘’]/g, "'");
  if (
    !t ||
    t.includes("?") ||
    /\b(unsubscribe|remove me|stop contacting|not interested|on behalf|instead of me)\b/.test(
      t,
    )
  )
    return null;
  if (
    /\b(next time|next breakfast|future (breakfasts?|events?|invites?)|another time|keep me in mind)\b/.test(
      t,
    )
  )
    return "interested_next_time";
  if (
    /\b(maybe|tentative(?:ly)?|provisionally|not sure|let you know|check my|hope to|might|possibly|if|depends|pending|will confirm)\b/.test(
      t,
    )
  )
    return "maybe";
  if (
    /\b(can't|cannot|can not|won't|will not|unable to|not able to|couldn't|wouldn't|unavailable|have to decline|count me out|can't attend|no thanks)\b/.test(
      t,
    )
  ) {
    if (
      /can't wait|can't thank|cannot wait|can't promise|can't confirm|cannot confirm/.test(
        t,
      )
    )
      return null;
    return "declined";
  }
  if (/\b(not|unfortunately|but|however|no|decline|regret|sorry)\b/.test(t))
    return null;
  if (
    /\b((?:would love|i'd love|happy|delighted|pleased) to (?:attend|join|come)|(?:i can|i will|i'll) (?:attend|join|come|be there|make it)|count me in|please (?:book me in|reserve me a (?:place|seat))|see you there|i accept)\b/.test(
      t,
    )
  )
    return "accepted";
  return null;
}
function normal(raw: string | null) {
  return (raw ?? "")
    .replace(/^(\s*(re|fw|fwd):\s*)+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}
function dated(subject: string, event: Event) {
  const date = event.eventDate;
  const opts = { timeZone: "Europe/London" };
  const day = date.toLocaleDateString("en-GB", { ...opts, day: "numeric" });
  const month = date
    .toLocaleDateString("en-GB", { ...opts, month: "long" })
    .toLowerCase();
  const year = date.toLocaleDateString("en-GB", { ...opts, year: "numeric" });
  const d = "0?" + day + "(?:st|nd|rd|th)?",
    m = "(?:" + month + "|" + month.slice(0, 3) + ")";
  return (
    /\bbreakfast\b/.test(subject) &&
    new RegExp(
      "\\b(?:" +
        d +
        "\\s+" +
        m +
        "|" +
        m +
        "\\s+" +
        d +
        ")\\b(?!,?\\s+(?!" +
        year +
        ")\\d{4})",
    ).test(subject)
  );
}
export function matchReply(
  inv: Invitation,
  event: Event,
  activities: Activity[],
  now: Date,
): PendingReply | undefined {
  const sent = inv.invitedAt ?? inv.lastChasedAt;
  if (
    !sent ||
    inv.responseStatus !== "no_response" ||
    inv.attendanceOutcome !== "pending" ||
    inv.waitlistStatus !== "none" ||
    inv.eventId !== event.id ||
    event.eventDate <= now ||
    ["cancelled", "completed"].includes(event.status)
  )
    return;
  // Only explicit event, thread or dated matches can suggest an answer.
  const mail = activities.filter(
    (a) =>
      a.folkPersonLinkId === inv.folkPersonLinkId &&
      (a.channel === "email" || a.channel === "linkedin") &&
      a.occurredAt <= now &&
      (!a.breakfastEventId || a.breakfastEventId === event.id) &&
      ["sent", "logged"].includes(a.executionStatus),
  );
  const outgoing = mail.filter(
    (a) =>
      a.direction === "outbound" &&
      (a.breakfastEventId === event.id ||
        (!a.visibilityRestricted && dated(normal(a.subject), event))),
  );
  const incoming = mail
    .filter(
      (a) =>
        a.direction === "inbound" &&
        a.occurredAt >= sent &&
        isSubstantiveInboundActivity(a, now),
    )
    .sort((a, b) => +b.occurredAt - +a.occurredAt || a.id.localeCompare(b.id));
  let caution: PendingReply | undefined;
  for (const a of incoming) {
    const subject = a.visibilityRestricted ? null : a.subject;
    const exact = outgoing.some(
      (o) =>
        o.channel === a.channel &&
        o.occurredAt <= a.occurredAt &&
        (a.replyToActivityId === o.id ||
          (!!o.conversationKey && a.conversationKey === o.conversationKey)),
    );
    const basis =
      a.breakfastEventId === event.id
        ? "Event link"
        : exact
          ? "Invitation thread"
          : dated(normal(subject), event)
            ? "Breakfast and date"
            : null;
    // A different dated breakfast is evidence for another event. Unlinked
    // messages only pause a chase for human review, never infer an RSVP.
    if (
      !basis &&
      (caution ||
        (subject &&
          /\bbreakfast\b/.test(normal(subject)) &&
          /\b(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?)\b/.test(
            normal(subject),
          )))
    )
      continue;
    const excerpt = a.visibilityRestricted
      ? null
      : replyText(a.bodyPreview) || null;
    const version = createHash("sha256")
      .update(
        JSON.stringify([
          inv.id,
          inv.updatedAt,
          event.eventDate,
          a.id,
          a.occurredAt,
          subject,
          excerpt,
        ]),
      )
      .digest("hex");
    const candidate: PendingReply = {
      activityId: a.id,
      version,
      received: a.occurredAt.toISOString(),
      subject,
      excerpt,
      basis:
        basis ??
        "Unmatched " +
          (a.channel === "linkedin" ? "LinkedIn" : "email") +
          " reply · check before chasing",
      suggestion:
        !basis || a.visibilityRestricted || a.activitySubtype === "uncertain"
          ? null
          : suggestReply(excerpt),
    };
    if (basis) return candidate;
    caution = candidate;
  }
  return caution;
}
export async function pendingReplies(
  db: AppDatabase,
  invitations: Invitation[],
  events: Event[],
  now = new Date(),
) {
  const byId = new Map(
    events
      .filter(
        (e) =>
          e.eventDate > now && !["completed", "cancelled"].includes(e.status),
      )
      .map((e) => [e.id, e]),
  );
  const open = invitations.filter(
    (i) =>
      i.responseStatus === "no_response" &&
      (i.invitedAt || i.lastChasedAt) &&
      byId.has(i.eventId),
  );
  const result = new Map<string, PendingReply>();
  if (!open.length) return result;
  const a = s.outreachActivities;
  const earliest = Math.min(
    ...open.map((i) => +(i.invitedAt ?? i.lastChasedAt!)),
  );
  const rows = await db
    .select()
    .from(a)
    .where(
      and(
        inArray(a.channel, ["email", "linkedin"]),
        inArray(
          a.folkPersonLinkId,
          open.map((i) => i.folkPersonLinkId),
        ),
        gte(a.occurredAt, new Date(earliest - 86400000)),
        lte(a.occurredAt, now),
      ),
    );
  const byPerson = new Map<string, Activity[]>();
  for (const row of rows) {
    if (!row.folkPersonLinkId) continue;
    const group = byPerson.get(row.folkPersonLinkId) ?? [];
    group.push(row);
    byPerson.set(row.folkPersonLinkId, group);
  }
  // Exclude dismissed messages before ranking. Otherwise an older dismissed
  // thread match can hide a new unmatched LinkedIn message on the same invite.
  const dismissed = new Set(
    (
      await db
        .select({ id: s.auditEvents.entityId })
        .from(s.auditEvents)
        .where(
          and(
            eq(s.auditEvents.action, dismissedAction),
            eq(s.auditEvents.outcome, "succeeded"),
            inArray(
              sql<string>`split_part(${s.auditEvents.entityId}, ':', 1)`,
              open.map((i) => i.id),
            ),
          ),
        )
    ).map((row) => row.id),
  );
  for (const i of open) {
    const reply = matchReply(
      i,
      byId.get(i.eventId)!,
      (byPerson.get(i.folkPersonLinkId) ?? []).filter(
        (a) => !dismissed.has(i.id + ":" + a.id),
      ),
      now,
    );
    if (reply) result.set(i.id, reply);
  }
  return result;
}
export async function pendingMessage(
  db: AppDatabase,
  m: {
    breakfastEventId?: string | null;
    folkPersonLinkId?: string | null;
    recipientAddress?: string | null;
  },
  now = new Date(),
) {
  if (!m.breakfastEventId) return false;
  const [event] = await db
    .select()
    .from(s.breakfastEvents)
    .where(eq(s.breakfastEvents.id, m.breakfastEventId));
  if (!event) return false;
  const invites = await db
    .select()
    .from(s.breakfastInvitations)
    .where(eq(s.breakfastInvitations.eventId, event.id));
  const ids = new Set([m.folkPersonLinkId]);
  if (m.recipientAddress && invites.length) {
    const people = await db
      .select({ id: s.folkPeopleLink.id, email: s.folkPeopleLink.email })
      .from(s.folkPeopleLink)
      .where(
        inArray(
          s.folkPeopleLink.id,
          invites.map((i) => i.folkPersonLinkId),
        ),
      );
    for (const p of people)
      if (
        p.email?.trim().toLowerCase() ===
        m.recipientAddress.trim().toLowerCase()
      )
        ids.add(p.id);
  }
  return (
    (
      await pendingReplies(
        db,
        invites.filter((i) => ids.has(i.folkPersonLinkId)),
        [event],
        now,
      )
    ).size > 0
  );
}

export async function loadReplyQueue(db: AppDatabase, now = new Date()) {
  const [events, invitations] = await Promise.all([
    db.select().from(s.breakfastEvents).where(gte(s.breakfastEvents.eventDate, now)),
    db.select().from(s.breakfastInvitations).where(eq(s.breakfastInvitations.responseStatus, "no_response")),
  ]);
  const pending = await pendingReplies(db, invitations, events, now);
  const held = invitations.filter(i => pending.has(i.id));
  if (!held.length) return [];
  const people = await db.select({ id: s.folkPeopleLink.id, name: s.folkPeopleLink.fullName })
    .from(s.folkPeopleLink).where(inArray(s.folkPeopleLink.id, held.map(i => i.folkPersonLinkId)));
  return held.map(i => ({
    ...pending.get(i.id)!,
    eventId: i.eventId,
    eventTitle: events.find(e => e.id === i.eventId)!.title,
    invitationId: i.id,
    name: people.find(p => p.id === i.folkPersonLinkId)?.name ?? "Guest",
  })).sort((a,b) => b.received.localeCompare(a.received));
}
