ALTER TABLE "breakfast_invitations" ADD COLUMN "invited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "breakfast_invitations" ADD COLUMN "last_chased_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "breakfast_invitations" SET "invited_at" = "updated_at" WHERE "response_status" <> 'provisional' AND "invited_at" IS NULL;--> statement-breakpoint
UPDATE "breakfast_invitations" SET "last_chased_at" = "updated_at" WHERE "chase_status" IN ('chased_1', 'chased_2', 'final_chase') AND "last_chased_at" IS NULL;
