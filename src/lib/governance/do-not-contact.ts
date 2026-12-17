import { and, eq, sql } from "drizzle-orm";
import { type AppDatabase, schema } from "@/db";

export interface SuppressedRecipientMatch {
  id: string;
  fullName: string;
  suppressionReason: string | null;
}

export interface SuppressedPersonSet {
  ids: Set<string>;
  emails: Set<string>;
}

/**
 * Checks whether a recipient matches any Do Not Contact (suppressed) record
 * either by linked person ID or by normalized email address.
 */
export async function findSuppressedRecipient(
  db: AppDatabase,
  input: {
    folkPersonLinkId?: string | null;
    recipientAddress?: string | null;
  },
): Promise<SuppressedRecipientMatch | null> {
  if (input.folkPersonLinkId) {
    const [person] = await db
      .select({
        id: schema.folkPeopleLink.id,
        fullName: schema.folkPeopleLink.fullName,
        suppressionReason: schema.folkPeopleLink.suppressionReason,
        contactSuppressed: schema.folkPeopleLink.contactSuppressed,
      })
      .from(schema.folkPeopleLink)
      .where(eq(schema.folkPeopleLink.id, input.folkPersonLinkId))
      .limit(1);

    if (person?.contactSuppressed) {
      return {
        id: person.id,
        fullName: person.fullName,
        suppressionReason: person.suppressionReason ?? null,
      };
    }
  }

  const normalizedEmail = input.recipientAddress?.trim().toLowerCase() ?? "";
  if (normalizedEmail) {
    const [suppressedByEmail] = await db
      .select({
        id: schema.folkPeopleLink.id,
        fullName: schema.folkPeopleLink.fullName,
        suppressionReason: schema.folkPeopleLink.suppressionReason,
        contactSuppressed: schema.folkPeopleLink.contactSuppressed,
      })
      .from(schema.folkPeopleLink)
      .where(
        and(
          eq(schema.folkPeopleLink.contactSuppressed, true),
          sql`lower(trim(${schema.folkPeopleLink.email})) = ${normalizedEmail}`,
        ),
      )
      .limit(1);

    if (suppressedByEmail?.contactSuppressed) {
      return {
        id: suppressedByEmail.id,
        fullName: suppressedByEmail.fullName,
        suppressionReason: suppressedByEmail.suppressionReason ?? null,
      };
    }
  }

  return null;
}

export async function isRecipientDoNotContact(
  db: AppDatabase,
  input: {
    folkPersonLinkId?: string | null;
    recipientAddress?: string | null;
  },
): Promise<boolean> {
  return Boolean(await findSuppressedRecipient(db, input));
}

export async function getSuppressedPersonSet(
  db: AppDatabase,
): Promise<SuppressedPersonSet> {
  const rows = await db
    .select({
      id: schema.folkPeopleLink.id,
      email: schema.folkPeopleLink.email,
    })
    .from(schema.folkPeopleLink)
    .where(eq(schema.folkPeopleLink.contactSuppressed, true));

  const ids = new Set<string>();
  const emails = new Set<string>();
  for (const row of rows) {
    ids.add(row.id);
    const normalized = row.email?.trim().toLowerCase();
    if (normalized) {
      emails.add(normalized);
    }
  }
  return { ids, emails };
}

export function matchesSuppressedSet(
  set: { ids: ReadonlySet<string>; emails: ReadonlySet<string> },
  input: {
    folkPersonLinkId?: string | null;
    recipientAddress?: string | null;
  },
): boolean {
  if (input.folkPersonLinkId && set.ids.has(input.folkPersonLinkId)) {
    return true;
  }
  const normalized = input.recipientAddress?.trim().toLowerCase() ?? "";
  return Boolean(normalized && set.emails.has(normalized));
}

export function formatDoNotContactError(
  fullName: string,
  action: "draft" | "approve" | "edit" | "send" = "draft",
): string {
  switch (action) {
    case "approve":
      return `${fullName} is marked Do Not Contact and cannot be approved.`;
    case "edit":
      return `${fullName} is marked Do Not Contact and cannot receive message drafts.`;
    case "send":
      return `${fullName} is marked Do Not Contact and cannot be marked sent.`;
    default:
      return `${fullName} is marked Do Not Contact and cannot receive message drafts.`;
  }
}

export interface BouncedEmailBlockMatch {
  id: string;
  fullName: string;
  bouncedEmail: string;
}

/**
 * Checks whether sending via `channel === "email"` targets a known bounced email
 * address (`folk_people_link.bounced_email_address` or an active
 * `breakfast_invitations.email_bounced = true` record). Never blocks LinkedIn,
 * phone, or postcard channels.
 */
export async function findBouncedEmailBlock(
  db: AppDatabase,
  input: {
    folkPersonLinkId?: string | null;
    recipientAddress?: string | null;
    channel?: string | null;
  },
): Promise<BouncedEmailBlockMatch | null> {
  if (input.channel?.trim().toLowerCase() !== "email") {
    return null;
  }

  const normalizedAddress = input.recipientAddress?.trim().toLowerCase() ?? "";

  if (input.folkPersonLinkId) {
    const [person] = await db
      .select({
        id: schema.folkPeopleLink.id,
        fullName: schema.folkPeopleLink.fullName,
        email: schema.folkPeopleLink.email,
        bouncedEmailAddress: schema.folkPeopleLink.bouncedEmailAddress,
      })
      .from(schema.folkPeopleLink)
      .where(eq(schema.folkPeopleLink.id, input.folkPersonLinkId))
      .limit(1);

    const bouncedOnPerson = person?.bouncedEmailAddress?.trim().toLowerCase() ?? "";
    if (bouncedOnPerson) {
      if (!normalizedAddress || bouncedOnPerson === normalizedAddress) {
        return {
          id: person.id,
          fullName: person.fullName,
          bouncedEmail: bouncedOnPerson,
        };
      }
      // A known bounced address is recorded on the person (e.g. old@example.org) and
      // the caller is targeting a replacement email (e.g. new@example.org): never let
      // a historical breakfast bounce flag on the person block the replacement address
      // unless matchedByAddress below finds that replacement address itself bounced.
    } else if (person) {
      const personEmail = person.email?.trim().toLowerCase() ?? "";
      const emailMatchesPerson =
        !normalizedAddress || (personEmail && personEmail === normalizedAddress);
      if (emailMatchesPerson && personEmail) {
        const [bouncedInvite] = await db
          .select({
            id: schema.breakfastInvitations.id,
            emailBounced: schema.breakfastInvitations.emailBounced,
          })
          .from(schema.breakfastInvitations)
          .where(
            and(
              eq(schema.breakfastInvitations.folkPersonLinkId, person.id),
              eq(schema.breakfastInvitations.emailBounced, true),
            ),
          )
          .limit(1);
        if (bouncedInvite?.emailBounced === true) {
          return {
            id: person.id,
            fullName: person.fullName,
            bouncedEmail: personEmail,
          };
        }
      }
    }
  }

  if (normalizedAddress) {
    const [matchedByAddress] = await db
      .select({
        id: schema.folkPeopleLink.id,
        fullName: schema.folkPeopleLink.fullName,
        bouncedEmailAddress: schema.folkPeopleLink.bouncedEmailAddress,
      })
      .from(schema.folkPeopleLink)
      .where(
        sql`lower(trim(${schema.folkPeopleLink.bouncedEmailAddress})) = ${normalizedAddress}`,
      )
      .limit(1);

    if (
      matchedByAddress?.bouncedEmailAddress &&
      matchedByAddress.bouncedEmailAddress.trim().toLowerCase() ===
        normalizedAddress
    ) {
      return {
        id: matchedByAddress.id,
        fullName: matchedByAddress.fullName,
        bouncedEmail: matchedByAddress.bouncedEmailAddress.trim().toLowerCase(),
      };
    }
  }

  return null;
}

export function formatBouncedEmailError(
  fullName: string,
  bouncedEmail: string,
): string {
  return `${bouncedEmail} for ${fullName} previously bounced. Update the email in Folk first or use LinkedIn / postcard / phone instead.`;
}
