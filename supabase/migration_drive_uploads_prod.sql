-- Idempotent production migration for Direct-to-GAS Google Drive uploads (zero bytea for new files)
-- Safe to run multiple times in Supabase SQL Editor.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'naf9_submissions') THEN
    ALTER TABLE "naf9_submissions" ADD COLUMN IF NOT EXISTS "drive_file_id" text NOT NULL DEFAULT '';
    ALTER TABLE "naf9_submissions" ADD COLUMN IF NOT EXISTS "direct_view_url" text NOT NULL DEFAULT '';

    ALTER TABLE "naf9_submissions" DROP CONSTRAINT IF EXISTS "chk_submission_payload";
    ALTER TABLE "naf9_submissions"
      ADD CONSTRAINT "chk_submission_payload"
      CHECK (
        (btrim("drive_url") <> '')
        OR ("kind" = 'file' AND "file_data" IS NOT NULL AND octet_length("file_data") <= 5242880)
      );
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ca_registrations') THEN
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_id" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_url" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_direct_url" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_name" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_size" integer NOT NULL DEFAULT 0;
  END IF;
END
$$;
