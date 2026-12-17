import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { ContactHistoryClient } from "@/components/contacts/contact-history-client";
import { getDb, isDatabaseConfigured } from "@/db";
import { getFounderAccessState } from "@/lib/auth";
import { loadContactFullHistory } from "@/lib/contacts/queries";

export const dynamic = "force-dynamic";

export default async function ContactDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const access = await getFounderAccessState();
  if (access.status === "unauthenticated") redirect("/sign-in");
  if (access.status === "forbidden") redirect("/access-denied");
  const founder = access.status === "authenticated" ? access.founder : null;

  if (!isDatabaseConfigured()) {
    redirect("/contacts");
  }

  const { id } = await params;
  const db = getDb();
  const contact = await loadContactFullHistory(db, id, {
    viewingFounderId: founder?.userId ?? null,
  });
  if (!contact) {
    notFound();
  }

  return (
    <AppShell activePath="/contacts" founder={founder}>
      <ContactHistoryClient contact={contact} />
    </AppShell>
  );
}
