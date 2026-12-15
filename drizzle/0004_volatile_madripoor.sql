ALTER TABLE "buying_signals" ADD COLUMN "superseded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "buying_signals" ADD COLUMN "superseded_reason" text;--> statement-breakpoint
ALTER TABLE "buying_signals" ADD COLUMN "superseded_by_signal_id" uuid;--> statement-breakpoint
ALTER TABLE "gold_accounts" ADD COLUMN "hold_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gold_accounts" ADD COLUMN "hold_reason" text;