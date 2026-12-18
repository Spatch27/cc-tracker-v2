CREATE TABLE "prospect_finding_preferences" (
	"user_id" uuid NOT NULL,
	"finding_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prospect_finding_preferences" ADD CONSTRAINT "prospect_finding_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_finding_preferences" ADD CONSTRAINT "prospect_finding_preferences_finding_id_prospect_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."prospect_findings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "prospect_preference_once" ON "prospect_finding_preferences" USING btree ("user_id","finding_id");