CREATE TABLE "warm_list_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"folk_person_link_id" uuid,
	"full_name" text NOT NULL,
	"company_or_role" text,
	"owner_user_id" uuid,
	"shared_with_both_founders" boolean DEFAULT false NOT NULL,
	"relationship_type" text DEFAULT 'lead' NOT NULL,
	"temperature" text DEFAULT 'warm' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"next_follow_up_date" timestamp with time zone,
	"next_action" text,
	"last_touchpoint_summary" text,
	"notes" text,
	"agent_briefing_note" text,
	"agent_briefing_updated_at" timestamp with time zone,
	"last_contacted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "warm_list_items" ADD CONSTRAINT "warm_list_items_folk_person_link_id_folk_people_link_id_fk" FOREIGN KEY ("folk_person_link_id") REFERENCES "public"."folk_people_link"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warm_list_items" ADD CONSTRAINT "warm_list_items_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "warm_list_owner_idx" ON "warm_list_items" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "warm_list_status_idx" ON "warm_list_items" USING btree ("status");--> statement-breakpoint
CREATE INDEX "warm_list_due_idx" ON "warm_list_items" USING btree ("next_follow_up_date");--> statement-breakpoint
CREATE INDEX "warm_list_folk_person_idx" ON "warm_list_items" USING btree ("folk_person_link_id");