ALTER TABLE "breakfast_invitations" ADD COLUMN IF NOT EXISTS "invite_channel" text;--> statement-breakpoint
ALTER TABLE "breakfast_invitations" ADD COLUMN IF NOT EXISTS "email_bounced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN IF NOT EXISTS "trigger_mode" text;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN IF NOT EXISTS "accounts_remaining" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
DO $$
DECLARE
  active_count integer;
BEGIN
  -- Lock sync_runs exclusively so no new sync jobs can start while checking active runs and creating the unique index.
  LOCK TABLE "sync_runs" IN EXCLUSIVE MODE;

  SELECT COUNT(*) INTO active_count
  FROM "sync_runs"
  WHERE "status" = 'running'
    AND "started_at" >= now() - interval '15 minutes';

  IF active_count > 0 THEN
    RAISE EXCEPTION 'Cannot apply migration 0008 while % active sync job(s) are running; wait for completion and retry.', active_count;
  END IF;

  UPDATE "sync_runs"
  SET "status" = 'failed',
      "error_summary" = COALESCE("error_summary", 'Cleared stale orphaned running lock (>15m) during migration 0008'),
      "finished_at" = COALESCE("finished_at", now())
  WHERE "status" = 'running'
    AND "started_at" < now() - interval '15 minutes';

  CREATE UNIQUE INDEX IF NOT EXISTS "sync_runs_active_lock_uidx"
    ON "sync_runs" USING btree ("source","scope")
    WHERE "status" = 'running';
END $$;
