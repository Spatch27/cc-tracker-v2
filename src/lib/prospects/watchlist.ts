import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { type AppDatabase, schema as s } from "@/db";
import { isAccountOnHold } from "@/lib/gold-lists/rules";
import { planWeeks } from "../plan-weeks";
import { prospectKeys } from "./commitment-keys";
import { normalizeLinkedinUrl } from "@/lib/urls";

export interface Prospect {
  prospectId: string;
  name: string;
  role: string | null;
  company: string | null;
  linkedinUrl: string | null;
  identity: "linked" | "unlinked";
  researchBasis?: "owned" | "weekly_commitment";
  memberships: {
    list: "gold" | "warm" | "breakfast";
    id: string;
    ownerId: string | null;
    label: string;
    shared: boolean;
  }[];
}
export function linkedinHost(host: string) {
  return host === "linkedin.com" || host.endsWith(".linkedin.com");
}
function profile(raw: string | null) {
  const href = normalizeLinkedinUrl(raw).href;
  if (!href) return null;
  const u = new URL(href);
  if (
    !linkedinHost(u.hostname) ||
    u.username ||
    u.password ||
    u.port ||
    !/^\/(in|pub)\/[^/]+/i.test(u.pathname)
  )
    return null;
  return "https://www.linkedin.com" + u.pathname;
}
export async function directory(
  db: AppDatabase,
  now: Date,
  boundOwner?: string,
) {
  const p = s.folkPeopleLink,
    g = s.goldAccounts,
    c = s.goldAccountContacts,
    w = s.warmListItems,
    i = s.breakfastInvitations,
    e = s.breakfastEvents;
  const [founders, people, gold, warm, guests] = await Promise.all([
    db
      .select({ id: s.users.id, name: s.users.name })
      .from(s.users)
      .where(eq(s.users.isActive, true)),
    db
      .select({
        id: p.id,
        name: p.fullName,
        role: p.jobTitle,
        linkedin: p.linkedinUrl,
        companyId: p.folkCompanyLinkId,
        company: s.folkCompaniesLink.name,
      })
      .from(p)
      .leftJoin(
        s.folkCompaniesLink,
        eq(p.folkCompanyLinkId, s.folkCompaniesLink.id),
      )
      .where(eq(p.contactSuppressed, false)),
    db
      .select({
        id: g.id,
        owner: g.ownerUserId,
        company: g.folkCompanyLinkId,
        hold: g.holdUntil,
        person: c.folkPersonLinkId,
        name: s.folkCompaniesLink.name,
      })
      .from(g)
      .innerJoin(
        s.folkCompaniesLink,
        eq(g.folkCompanyLinkId, s.folkCompaniesLink.id),
      )
      .leftJoin(
        c,
        and(eq(c.goldAccountId, g.id), eq(c.coverageStatus, "mapped")),
      )
      .where(eq(g.status, "active")),
    db
      .select({
        id: w.id,
        owner: w.ownerUserId,
        person: w.folkPersonLinkId,
        shared: w.sharedWithBothFounders,
        name: w.fullName,
        detail: w.companyOrRole,
      })
      .from(w)
      .where(inArray(w.status, ["active", "waiting"])),
    db
      .select({
        id: i.id,
        person: i.folkPersonLinkId,
        label: e.title,
        status: e.status,
        attendance: i.attendanceOutcome,
        response: i.responseStatus,
      })
      .from(i)
      .innerJoin(e, eq(i.eventId, e.id)),
  ]);
  const targets = new Map<string, Prospect>();
  const aliases = new Map<string, string>();
  for (const x of people) {
    const prospectId = "person:" + x.id;
    targets.set(prospectId, {
      prospectId,
      name: x.name,
      role: x.role,
      company: x.company,
      linkedinUrl: profile(x.linkedin),
      identity: "linked",
      memberships: [],
    });
  }
  const companyById = new Map(people.map((p) => [p.id, p.companyId]));
  for (const x of gold) {
    if (
      !x.person ||
      companyById.get(x.person) !== x.company ||
      isAccountOnHold(x.hold, now)
    )
      continue;
    const person = targets.get("person:" + x.person);
    if (
      person &&
      !person.memberships.some((m) => m.list === "gold" && m.id === x.id)
    )
      person.memberships.push({
        list: "gold",
        id: x.id,
        ownerId: x.owner,
        label: person.company || "Gold List",
        shared: false,
      });
  }
  for (const x of warm) {
    const warmKey = "warm:" + x.id;
    const key = x.person ? "person:" + x.person : warmKey;
    if (!x.person)
      targets.set(key, {
        prospectId: key,
        name: x.name,
        role: null,
        company: null,
        linkedinUrl: null,
        identity: "unlinked",
        memberships: [],
      });
    const person = targets.get(key);
    if (!person) continue;
    if (x.person) aliases.set(warmKey, key);
    person.memberships.push({
      list: "warm",
      id: x.id,
      ownerId: x.owner,
      shared: x.shared || !x.owner,
      label: x.detail || "Warm List",
    });
  }
  for (const x of guests) {
    if (
      x.status === "cancelled" ||
      (x.status === "completed" && x.attendance !== "attended") ||
      x.response === "declined" ||
      x.attendance === "cancelled_in_advance" ||
      x.attendance === "no_show"
    )
      continue;
    targets.get("person:" + x.person)?.memberships.push({
      list: "breakfast",
      id: x.id,
      ownerId: null,
      label: x.label,
      shared: true,
    });
  }
  for (const [key, p] of targets)
    if (!p.memberships.length) targets.delete(key);
  type Contact = { id: string; name: string; role: string | null };
  const companies = new Map<
    string,
    {
      prospectId: string;
      name: string;
      ownerId: string;
      companyId: string;
      accountId: string;
      contacts: Contact[];
      warmRoutes: Contact[];
    }
  >();
  for (const x of gold) {
    if (isAccountOnHold(x.hold, now) || (boundOwner && x.owner !== boundOwner))
      continue;
    const prospectId = "company:" + x.company;
    if (!companies.has(prospectId))
      companies.set(prospectId, {
        prospectId,
        name: x.name,
        ownerId: x.owner,
        companyId: x.company,
        accountId: x.id,
        contacts: [],
        warmRoutes: [],
      });
  }
  for (const p of people) {
    const company = companies.get("company:" + p.companyId);
    const target = targets.get("person:" + p.id);
    if (!company || !target) continue;
    const contact = { id: p.id, name: p.name, role: p.role };
    if (target.memberships.some((m) => m.list === "gold"))
      company.contacts.push(contact);
    if (
      target.memberships.some(
        (m) => m.list === "warm" && m.ownerId === company.ownerId,
      )
    )
      company.warmRoutes.push(contact);
  }
  if (boundOwner) {
    // A shared membership is context, not a research assignment.
    const w = s.weeklyCommitments;
    const rows = await db
      .select({ source: w.source, sourceId: w.sourceId })
      .from(w)
      .where(
        and(
          eq(w.ownerId, boundOwner),
          eq(w.week, planWeeks(now).current),
          inArray(w.status, ["open", "waiting"]),
        ),
      );
    const committed = new Set((await prospectKeys(db, rows)).values());
    for (const [id, p] of targets) {
      if (p.memberships.some((m) => m.ownerId === boundOwner))
        p.researchBasis = "owned";
      else if (committed.has(id)) p.researchBasis = "weekly_commitment";
      else targets.delete(id);
    }
    return {
      targets,
      companies,
      aliases,
      founders: founders.filter((f) => f.id === boundOwner),
    };
  }
  return { targets, companies, aliases, founders };
}
export async function watchlist(
  db: AppDatabase,
  now: Date,
  options: {
    channel: "linkedin" | "web";
    limit: number;
    after?: string;
    ownerId?: string;
    list?: string;
    withProfile?: boolean;
  },
  boundOwner?: string,
) {
  const { targets, companies, founders } = await directory(db, now, boundOwner);
  const matches = (
    options.list === "company"
      ? [...companies.values()].filter(
          (c) => !options.ownerId || options.ownerId === c.ownerId,
        )
      : [...targets.values()].filter(
          (p) =>
            (!options.withProfile || p.linkedinUrl) &&
            p.memberships.some(
              (m) =>
                (!options.list || m.list === options.list) &&
                (boundOwner
                  ? m.ownerId === boundOwner ||
                    p.researchBasis === "weekly_commitment" ||
                    (!options.list && p.researchBasis === "owned")
                  : !options.ownerId ||
                    m.shared ||
                    m.ownerId === options.ownerId),
            ),
        )
  ).sort((a, b) => (a.prospectId < b.prospectId ? -1 : 1));
  const rest = matches.filter(
    (p) => !options.after || p.prospectId > options.after,
  );
  const page = rest.slice(0, options.limit);
  const t = s.prospectChecks;
  const checks = page.length
    ? await db
        .selectDistinctOn([t.prospectId], {
          prospectId: t.prospectId,
          status: t.status,
          checkedAt: t.checkedAt,
          findingCount: t.findingCount,
          agentId: t.agentId,
          lastSuccessfulCheckAt: sql<
            string | null
          >`max(${t.checkedAt}) filter (where ${t.status} = 'complete') over (partition by ${t.prospectId})`,
        })
        .from(t)
        .where(
          and(
            inArray(
              t.prospectId,
              page.map((p) => p.prospectId),
            ),
            eq(t.channel, options.channel),
          ),
        )
        .orderBy(t.prospectId, desc(t.checkedAt), desc(t.recordedAt), t.id)
    : [];
  return {
    channel: options.channel,
    founders,
    total: matches.length,
    nextCursor: rest.length > page.length ? page.at(-1)!.prospectId : null,
    items: page.map((p) => {
      const last = checks.find((x) => x.prospectId === p.prospectId);
      return {
        ...p,
        lastCheck: last
          ? {
              checkedAt: last.checkedAt,
              status: last.status,
              findingCount: last.findingCount,
              agentId: last.agentId,
            }
          : null,
        lastSuccessfulCheckAt: last?.lastSuccessfulCheckAt
          ? new Date(last.lastSuccessfulCheckAt).toISOString()
          : null,
      };
    }),
  };
}
