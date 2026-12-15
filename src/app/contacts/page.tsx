import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { ContactsDirectoryClient } from "@/components/contacts/contacts-directory-client";
import { getDb, isDatabaseConfigured } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import {
  listContactsDirectory,
  type ContactDirectoryItem,
} from "@/lib/contacts/queries";

export const dynamic = "force-dynamic";

export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");
  const founder = access.status === "authenticated" ? access.founder : null;

  const { q = "" } = await searchParams;

  let contacts: ContactDirectoryItem[] = [];
  let dbReady = false;

  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      contacts = await listContactsDirectory(db);
      dbReady = true;
    } catch {
      contacts = [];
      dbReady = false;
    }
  }

  return (
    <AppShell activePath="/contacts" founder={founder}>
      <ContactsDirectoryClient
        initialContacts={contacts}
        initialQuery={q}
        dbReady={dbReady}
      />
    </AppShell>
  );
}
