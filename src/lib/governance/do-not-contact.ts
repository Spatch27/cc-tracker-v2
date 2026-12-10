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
