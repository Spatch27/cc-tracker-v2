CREATE TABLE "prospect_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prospect_id" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"run_id" text NOT NULL,
	"status" text NOT NULL,
	"finding_count" integer NOT NULL,
	"note" text,
	"checked_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospect_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prospect_id" text NOT NULL,
	"source_key" text NOT NULL,
	"source_url" text NOT NULL,
	"kind" text NOT NULL,
	"author" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"relevant_until" timestamp with time zone NOT NULL,
	"first_agent_id" uuid NOT NULL,
	"assessments" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prospect_checks" ADD CONSTRAINT "prospect_checks_agent_id_agent_identities_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent_identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_findings" ADD CONSTRAINT "prospect_findings_first_agent_id_agent_identities_id_fk" FOREIGN KEY ("first_agent_id") REFERENCES "public"."agent_identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "prospect_check_once" ON "prospect_checks" USING btree ("agent_id","prospect_id","channel","run_id");--> statement-breakpoint
CREATE INDEX "prospect_last_check" ON "prospect_checks" USING btree ("prospect_id","channel","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "prospect_source_once" ON "prospect_findings" USING btree ("prospect_id","source_key");--> statement-breakpoint
CREATE INDEX "prospect_engagement_window" ON "prospect_findings" USING btree ("relevant_until");