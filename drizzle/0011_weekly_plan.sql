CREATE TABLE "weekly_commitments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"week" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_id" uuid,
	"subject" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"evidence" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "weekly_commitments" ADD CONSTRAINT "weekly_commitments_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_commitments" ADD CONSTRAINT "weekly_commitments_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_source_once" ON "weekly_commitments" USING btree ("week","source","source_id");--> statement-breakpoint
CREATE INDEX "weekly_by_owner" ON "weekly_commitments" USING btree ("week","owner_id");