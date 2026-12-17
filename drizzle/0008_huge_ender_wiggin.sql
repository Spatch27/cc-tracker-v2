ALTER TABLE "breakfast_invitations" ADD COLUMN "invite_channel" text;--> statement-breakpoint
ALTER TABLE "breakfast_invitations" ADD COLUMN "email_bounced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN "trigger_mode" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN "accounts_remaining" integer DEFAULT 0 NOT NULL;