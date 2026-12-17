CREATE TABLE IF NOT EXISTS "outreach_activity_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"activity_id" uuid NOT NULL,
	"folk_person_link_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "warning_acknowledgements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"scope_key" text NOT NULL,
	"warning_code" text NOT NULL,
	"fingerprint" text NOT NULL,
	"acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "folk_people_link" ADD COLUMN IF NOT EXISTS "strongest_connection_user_id" uuid;--> statement-breakpoint
ALTER TABLE "folk_people_link" ADD COLUMN IF NOT EXISTS "bounced_email_address" text;--> statement-breakpoint
ALTER TABLE "folk_people_link" ADD COLUMN IF NOT EXISTS "email_bounced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "folk_people_link" ADD COLUMN IF NOT EXISTS "last_interactions_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "folk_people_link" ADD COLUMN IF NOT EXISTS "last_interactions_sync_note" text;--> statement-breakpoint
ALTER TABLE "outreach_activities" ADD COLUMN IF NOT EXISTS "warm_list_item_id" uuid;--> statement-breakpoint
ALTER TABLE "outreach_activities" ADD COLUMN IF NOT EXISTS "company_link_id_at_time" uuid;--> statement-breakpoint
ALTER TABLE "outreach_activities" ADD COLUMN IF NOT EXISTS "activity_subtype" text;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "outreach_activity_participants" ADD CONSTRAINT "outreach_activity_participants_activity_id_outreach_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."outreach_activities"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "outreach_activity_participants" ADD CONSTRAINT "outreach_activity_participants_folk_person_link_id_folk_people_link_id_fk" FOREIGN KEY ("folk_person_link_id") REFERENCES "public"."folk_people_link"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "warning_acknowledgements" ADD CONSTRAINT "warning_acknowledgements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "outreach_activity_participants_uidx" ON "outreach_activity_participants" USING btree ("activity_id","folk_person_link_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outreach_activity_participants_person_idx" ON "outreach_activity_participants" USING btree ("folk_person_link_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "warning_acknowledgements_uidx" ON "warning_acknowledgements" USING btree ("user_id","scope_key","warning_code","fingerprint");--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "folk_people_link" ADD CONSTRAINT "folk_people_link_strongest_connection_user_id_users_id_fk" FOREIGN KEY ("strongest_connection_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "outreach_activities" ADD CONSTRAINT "outreach_activities_warm_list_item_id_warm_list_items_id_fk" FOREIGN KEY ("warm_list_item_id") REFERENCES "public"."warm_list_items"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "outreach_activities" ADD CONSTRAINT "outreach_activities_company_link_id_at_time_folk_companies_link_id_fk" FOREIGN KEY ("company_link_id_at_time") REFERENCES "public"."folk_companies_link"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outreach_activities_person_occurred_idx" ON "outreach_activities" USING btree ("folk_person_link_id","occurred_at");--> statement-breakpoint
INSERT INTO "outreach_activity_participants" ("activity_id", "folk_person_link_id")
SELECT "id", "folk_person_link_id"
FROM "outreach_activities"
WHERE "folk_person_link_id" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- A person's current employer and a Folk import's account are not historical evidence.
-- Only explicit Gold account logs carry an attribution we can trust before re-sync.
UPDATE "outreach_activities" AS oa
SET "company_link_id_at_time" = ga."folk_company_link_id"
FROM "gold_accounts" AS ga
WHERE oa."company_link_id_at_time" IS NULL
  AND oa."source_system" IN ('tracker_manual', 'agent')
  AND oa."gold_account_id" = ga."id";
