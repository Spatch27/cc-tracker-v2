ALTER TABLE "gold_account_contacts" ADD COLUMN "last_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gold_accounts" ADD COLUMN "last_verified_at" timestamp with time zone;