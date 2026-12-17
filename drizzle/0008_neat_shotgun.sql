ALTER TABLE "breakfast_invitations" ADD COLUMN "invite_channel" text;--> statement-breakpoint
ALTER TABLE "breakfast_invitations" ADD COLUMN "email_bounced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN "trigger_mode" text;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN "accounts_remaining" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE "sync_runs" SET "status" = 'failed', "error_summary" = COALESCE("error_summary", 'Cleared orphaned running state during migration 0008'), "finished_at" = COALESCE("finished_at", now()) WHERE "status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "sync_runs_active_lock_uidx" ON "sync_runs" USING btree ("source","scope") WHERE "sync_runs"."status" = 'running';