import { it, expect, beforeAll, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { schema as s, type AppDatabase } from "@/db";
import { applyBreakfastInvitationUpdate } from "@/lib/breakfasts/mutations";
import { evaluateBreakfastChaseSchedule } from "@/lib/breakfasts/rules";
import {
  matchReply,
  suggestReply,
  pendingReplies,
  pendingMessage,
  dismissedAction,
} from "@/lib/breakfasts/replies";
const now = new Date("2026-12-21T09:20:00Z");
const event = {
  id: crypto.randomUUID(),
  title: "London Feb '27",
  locale: "London",
  eventDate: new Date("2027-02-04T08:30:00Z"),
  status: "inviting",
  totalCapacity: 1,
} as typeof s.breakfastEvents.$inferSelect;
const inv = {
  id: crypto.randomUUID(),
  eventId: event.id,
  folkPersonLinkId: crypto.randomUUID(),
  responseStatus: "no_response",
  chaseStatus: "invited",
  waitlistStatus: "none",
  attendanceOutcome: "pending",
  invitedAt: new Date("2026-12-12T15:20:00Z"),
  updatedAt: new Date("2026-12-12T15:26:00Z"),
} as typeof s.breakfastInvitations.$inferSelect;
const email = {
  id: crypto.randomUUID(),
  folkPersonLinkId: inv.folkPersonLinkId,
  direction: "inbound",
  channel: "email",
  executionStatus: "logged",
  activitySubtype: "genuine",
  sourceSystem: "folk_gmail",
  occurredAt: new Date("2026-12-20T17:50:25Z"),
  subject: "Re: CMO Breakfast - The Ivy Club, Thursday 4th February",
  bodyPreview:
    "Hi Tim, This sounds great. I would love to attend. Many thanks, Guest From: Tim",
} as typeof s.outreachActivities.$inferSelect;
it("recognises a Folk email without an event or thread ID and removes quoted text", () => {
  expect(matchReply(inv, event, [email], now)).toMatchObject({
    suggestion: "accepted",
    basis: "Breakfast and date",
    excerpt:
      "Hi Tim, This sounds great. I would love to attend. Many thanks, Guest",
  });
});
it.each([
  ["I can't make it this time", "declined"],
  ["I would love to attend but can't make it", "declined"],
  ["I can't attend but please invite me next time", "interested_next_time"],
  ["I might be able to come, let you know", "maybe"],
  ["Count me in", "accepted"],
  ["I can't confirm yet", null],
  ["Can I bring someone? From: I will be there", null],
  ["Thanks. On Tue Tim wrote: Count me in", null],
  ["Please unsubscribe", null],
  ["I cannot wait to hear more", null],
])("interprets just the guest reply %s", (body, decision) =>
  expect(suggestReply(body)).toBe(decision),
);
it("rejects stale, unrelated, automated and incorrectly attributed messages", () => {
  for (const patch of [
    { occurredAt: new Date("2026-12-01") },
    { occurredAt: new Date("2026-12-28") },
    { activitySubtype: "bounce" },
    { activitySubtype: "auto_reply" },
    { direction: "outbound" },
    { executionStatus: "failed" },
    { channel: "meeting" },
    { folkPersonLinkId: crypto.randomUUID() },
    { breakfastEventId: crypto.randomUUID() },
    { subject: "Breakfast on 14 February" },
    { subject: "Breakfast on February 14th" },
    { subject: "Breakfast on 4 February 2026" },
  ])
    expect(
      matchReply(inv, event, [{ ...email, ...patch } as typeof email], now),
    ).toBeUndefined();
  expect(
    matchReply({ ...inv, responseStatus: "accepted" }, event, [email], now),
  ).toBeUndefined();
  expect(
    matchReply(inv, { ...event, status: "completed" }, [email], now),
  ).toBeUndefined();
});
it.each(["linkedin", "email"] as const)(
  "pauses for unmatched %s with no suggested RSVP",
  (channel) => {
    const message = {
      ...email,
      channel,
      subject: channel === "email" ? "London CMO Breakfast" : null,
    };
    expect(
      matchReply({ ...inv, inviteChannel: channel }, event, [message], now),
    ).toMatchObject({
      suggestion: null,
      basis: expect.stringMatching(/Unmatched/),
    });
    expect(
      matchReply(inv, event, [{ ...message, visibilityRestricted: true }], now),
    ).toMatchObject({ suggestion: null, excerpt: null, subject: null });
    expect(
      matchReply(
        inv,
        event,
        [{ ...message, id: crypto.randomUUID(), occurredAt: now }, email],
        now,
      )?.activityId,
    ).toBe(email.id);
  },
);
it("recognises a changed subject through thread linkage and never discloses restricted text", () => {
  const out = {
    ...email,
    id: crypto.randomUUID(),
    direction: "outbound" as const,
    conversationKey: "same",
    occurredAt: inv.invitedAt!,
  };
  expect(
    matchReply(
      inv,
      event,
      [
        out,
        {
          ...email,
          conversationKey: "same",
          subject: "Thanks",
          visibilityRestricted: true,
        },
      ],
      now,
    ),
  ).toMatchObject({
    basis: "Invitation thread",
    excerpt: null,
    subject: null,
    suggestion: null,
  });
});
it("uses the latest reply and pauses chases including alternative channel prompts", () => {
  expect(
    matchReply(
      inv,
      event,
      [email, { ...email, occurredAt: now, bodyPreview: "I can't attend" }],
      now,
    )?.suggestion,
  ).toBe("declined");
  const args = { ...inv, eventDate: event.eventDate };
  expect(evaluateBreakfastChaseSchedule(args, now).eligible).toBe(true);
  expect(
    evaluateBreakfastChaseSchedule(
      { ...args, replyPending: true, emailBounced: true },
      now,
    ),
  ).toMatchObject({
    eligible: false,
    nextChaseDueAt: null,
    blockedReason: "reply_pending",
    recommendedChannel: null,
  });
});
const pg = new PGlite();
const db = drizzle(pg) as unknown as AppDatabase;
beforeAll(async () => {
  for (const migration of readMigrationFiles({ migrationsFolder: "drizzle" }))
    for (const sql of migration.sql) await pg.exec(sql);
}, 30000);
afterAll(async () => {
  await pg.close();
});
it("enforces a review hold, scopes dismissal to the specific message and protects capacity on confirmation", async () => {
  await db.insert(s.breakfastEvents).values(event);
  const other = crypto.randomUUID();
  await db.insert(s.folkPeopleLink).values(
    [inv.folkPersonLinkId, other].map((id) => ({
      id,
      folkPersonId: "synthetic-" + id,
      fullName: "Guest",
    })),
  );
  await db.insert(s.breakfastInvitations).values([
    inv,
    {
      eventId: event.id,
      folkPersonLinkId: other,
      responseStatus: "accepted",
    },
  ]);
  await db.insert(s.outreachActivities).values(email);
  const check = () => pendingReplies(db, [inv], [event], now);
  expect((await check()).size).toBe(1);
  expect(
    await pendingMessage(
      db,
      { breakfastEventId: event.id, folkPersonLinkId: inv.folkPersonLinkId },
      now,
    ),
  ).toBe(true);
  await db.insert(s.auditEvents).values({
    actorType: "human",
    action: dismissedAction,
    entityType: "breakfast_reply",
    entityId: inv.id + ":" + email.id,
    outcome: "succeeded",
  });
  expect((await check()).size).toBe(0);
  await db
    .insert(s.outreachActivities)
    .values({
      ...email,
      channel: "linkedin",
      subject: null,
      id: crypto.randomUUID(),
      occurredAt: now,
    });
  expect((await check()).get(inv.id)?.basis).toContain("Unmatched LinkedIn");
  expect((await check()).size).toBe(1);
  const args = {
    eventId: event.id,
    invitationId: inv.id,
    actorUserId: null,
    actorType: "human" as const,
    responseStatus: "accepted" as const,
    expectedUpdatedAt: inv.updatedAt,
  };
  const result = await applyBreakfastInvitationUpdate(db, args);
  expect(result.wasAutoWaitlisted).toBe(true);
  expect(result.invitation.waitlistStatus).toBe("waitlisted");
  await expect(applyBreakfastInvitationUpdate(db, args)).rejects.toThrow(
    /changed/,
  );
});
