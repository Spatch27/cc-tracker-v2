CREATE TABLE "public_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opaque_slug" text NOT NULL,
	"preview_slug" text,
	"gold_account_id" uuid,
	"warm_list_item_id" uuid,
	"owner_user_id" uuid,
	"company_name" text NOT NULL,
	"recipient_name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"published_revision" integer DEFAULT 0 NOT NULL,
	"published_snapshot_json" jsonb,
	"published_at" timestamp with time zone,
	"published_by_user_id" uuid,
	"paused_reason" text,
	"stale_after_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_briefs_opaque_slug_unique" UNIQUE("opaque_slug"),
	CONSTRAINT "public_briefs_preview_slug_unique" UNIQUE("preview_slug")
);
--> statement-breakpoint
CREATE TABLE "public_brief_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brief_id" uuid NOT NULL,
	"published_revision" integer NOT NULL,
	"kind" text NOT NULL,
	"card_id" text,
	"card_title" text,
	"reaction" text,
	"comment" text,
	"responder_name" text,
	"responder_email" text,
	"payload_json" jsonb,
	"idempotency_key" text NOT NULL,
	"review_status" text DEFAULT 'new' NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_brief_responses_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "public_briefs" ADD CONSTRAINT "public_briefs_gold_account_id_gold_accounts_id_fk" FOREIGN KEY ("gold_account_id") REFERENCES "public"."gold_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_briefs" ADD CONSTRAINT "public_briefs_warm_list_item_id_warm_list_items_id_fk" FOREIGN KEY ("warm_list_item_id") REFERENCES "public"."warm_list_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_briefs" ADD CONSTRAINT "public_briefs_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_briefs" ADD CONSTRAINT "public_briefs_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_brief_responses" ADD CONSTRAINT "public_brief_responses_brief_id_public_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."public_briefs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_brief_responses" ADD CONSTRAINT "public_brief_responses_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "public_briefs_status_idx" ON "public_briefs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "public_briefs_gold_account_idx" ON "public_briefs" USING btree ("gold_account_id");--> statement-breakpoint
CREATE INDEX "public_briefs_warm_list_idx" ON "public_briefs" USING btree ("warm_list_item_id");--> statement-breakpoint
CREATE INDEX "public_brief_responses_review_idx" ON "public_brief_responses" USING btree ("review_status","created_at");--> statement-breakpoint
CREATE INDEX "public_brief_responses_brief_idx" ON "public_brief_responses" USING btree ("brief_id");
