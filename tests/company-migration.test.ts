import { PGlite } from "@electric-sql/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/pglite";
import { expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import type { FolkClientInterface } from "@/lib/folk/types";
import { syncGoldAccountInteractions } from "@/lib/gold-lists/sync-interactions";
import { syncSinglePersonInteractions } from "@/lib/relationships/sync-person-interactions";

it("upgrades 0009 safely and fills only missing, corroborated company links on both sync paths", async () => {
  const pg = new PGlite();
  try {
    const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });
    const upgrade = migrations.findIndex(m => m.folderMillis === 1797521552225);
    expect(upgrade).toBe(10);
    for (const migration of migrations.slice(0, upgrade)) {
      for (const stmt of migration.sql) await pg.exec(stmt);
    }
    await pg.exec(`
      INSERT INTO users(email) VALUES ('founder@example.org');
      INSERT INTO folk_companies_link(folk_company_id,name,domain)
        VALUES ('old','Old','old.example'), ('new','New','new.example');
      INSERT INTO folk_people_link(folk_person_id, full_name, folk_company_link_id)
        SELECT 'per_mover','Job Mover',id FROM folk_companies_link WHERE name='New';
      INSERT INTO gold_accounts(folk_company_link_id,owner_user_id)
        SELECT c.id,u.id FROM folk_companies_link c CROSS JOIN users u WHERE c.name='New';
      INSERT INTO gold_account_contacts(gold_account_id,folk_person_link_id,role_category)
        SELECT a.id,p.id,'cmo' FROM gold_accounts a CROSS JOIN folk_people_link p;
      INSERT INTO outreach_activities(folk_interaction_id,source_system,gold_account_id,
        folk_person_link_id, channel,direction,occurred_at)
        SELECT key,source,CASE WHEN linked THEN a.id END,p.id,'email','outbound','2025-01-01'
        FROM gold_accounts a CROSS JOIN folk_people_link p CROSS JOIN (VALUES
          ('manual','tracker_manual',true),('agent','agent',true),('unlinked','agent',false),
          ('prior','folk_logged',true),('person','folk_gmail',false),('gold','folk_logged',true),
          ('known','folk_logged',true)
        ) AS cases(key,source,linked);
    `);
    const ids = (await pg.query<Record<string,string>>(`
      SELECT a.id AS account,p.id AS person,a.folk_company_link_id AS current,
        (SELECT id FROM folk_companies_link WHERE name='Old') AS former
      FROM gold_accounts a CROSS JOIN folk_people_link p`)).rows[0];
    const links = async () => Object.fromEntries((await pg.query<{ folk_interaction_id: string; company_link_id_at_time: string | null }>(`
      SELECT folk_interaction_id,company_link_id_at_time FROM outreach_activities
    `)).rows.map(r => [r.folk_interaction_id,r.company_link_id_at_time]));
    for (const stmt of migrations[upgrade].sql) await pg.exec(stmt);
    expect(await links()).toEqual({
      manual: ids.current, agent: ids.current, unlinked: null,
      prior: null, person: null, gold: null, known: null,
    });
    await pg.query("UPDATE outreach_activities SET company_link_id_at_time=$1 WHERE folk_interaction_id='known'", [ids.former]);
    const db = drizzle(pg) as unknown as AppDatabase;
    const options = {
      actorType: "system" as const,
      preloaded: {
        founderEmails: ["founder@example.org"],
        founderByEmail: new Map(), folkUserIdToFounderId: new Map(),
      },
    };
    const client = (key: string) => ({
      listInteractions: async ({ timeframe }: { timeframe: string }) => ({
        items: timeframe === "upcoming" ? [] : [key,"prior","known"].map(id => ({
          id, type: "email", dateTime: "2025-01-01T00:00:00Z",
          from: "founder@example.org",
          to: [id === "prior" ? "contact@old.example" : "contact@new.example"],
          content: { subject: "Discussion" },
        })),
        pagination: {}, rawEnvelopeKeys: [],
      }),
    }) as unknown as FolkClientInterface;
    for (let pass = 0; pass < 2; pass++) {
      const person = await syncSinglePersonInteractions(db, client("person"), {
        ...options, folkPersonLinkId: ids.person, recordAudit: false,
      });
      expect(person.errors).toEqual([]);
      expect(await links()).toMatchObject({ person: ids.current, known: ids.former, prior: null });
      const account = await syncGoldAccountInteractions(db, client("gold"), {
        ...options, goldAccountId: ids.account, recordPerAccountSyncRun: false, recordPerAccountAudit: false,
      });
      expect(account.errors).toEqual([]);
      expect(await links()).toMatchObject({ gold: ids.current, known: ids.former, prior: null });
    }
    expect((await pg.query("SELECT * FROM outreach_activity_participants")).rows).toHaveLength(7);
  } finally {
    await pg.close();
  }
}, 30000);
