-- NDOBAC 9th NAF — Hardened Supabase PostgreSQL Schema
-- Paste and run once in Supabase Dashboard -> SQL Editor -> New Query.
-- Keeps all hardened features (timestamptz, CHECK constraints, FK on ticket_id,
-- auto-updated_at triggers with locked search_path, RLS, and indexes) aligned with
-- the exact role and status values used by the app.

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS "users" (
  "id" serial PRIMARY KEY,
  "uid" text NOT NULL UNIQUE,
  "email" text NOT NULL UNIQUE,
  "display_name" text NOT NULL DEFAULT '',
  "role" text NOT NULL DEFAULT 'viewer' CHECK ("role" IN ('super_admin', 'sub_admin', 'viewer')),
  "active" boolean NOT NULL DEFAULT true,
  "allowed_pages" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "granted_by" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "access_requests" (
  "id" serial PRIMARY KEY,
  "uid" text NOT NULL UNIQUE,
  "email" text NOT NULL,
  "display_name" text NOT NULL DEFAULT '',
  "note" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'approved', 'denied')),
  "reviewed_by" text,
  "reviewed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "site_sections" (
  "key" text PRIMARY KEY,
  "data" jsonb NOT NULL,
  "updated_by" text NOT NULL DEFAULT '',
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" serial PRIMARY KEY,
  "actor_email" text NOT NULL,
  "actor_uid" text NOT NULL DEFAULT '',
  "action" text NOT NULL,
  "target" text NOT NULL,
  "details" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "gate_code_pairs" (
  "id" serial PRIMARY KEY,
  "label" text NOT NULL DEFAULT 'Gate Desk',
  "salt" text NOT NULL,
  "code1_hash" text NOT NULL,
  "code2_hash" text NOT NULL,
  "code1_hint" text NOT NULL,
  "code2_hint" text NOT NULL,
  "status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'revoked', 'expired')),
  "expires_at" timestamptz,
  "created_by" text NOT NULL DEFAULT '',
  "revoked_by" text,
  "revoked_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "gate_sessions" (
  "id" serial PRIMARY KEY,
  "session_id" text NOT NULL UNIQUE,
  "code_pair_id" integer NOT NULL REFERENCES "gate_code_pairs"("id") ON DELETE CASCADE,
  "volunteer_name" text NOT NULL,
  "status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'closed', 'revoked', 'expired')),
  "expires_at" timestamptz,
  "last_seen_at" timestamptz NOT NULL DEFAULT now(),
  "closed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "participants" (
  "id" serial PRIMARY KEY,
  "ticket_id" text NOT NULL UNIQUE,
  "reg_id" text NOT NULL UNIQUE,
  "owner_uid" text NOT NULL DEFAULT '',
  "participant_name" text NOT NULL,
  "institution_name" text NOT NULL,
  "class_batch" text NOT NULL DEFAULT '',
  "email" text NOT NULL DEFAULT '',
  "phone" text NOT NULL DEFAULT '',
  "segments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "payment_method" text NOT NULL DEFAULT '',
  "trx_id" text NOT NULL DEFAULT '',
  "team_members" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'verified', 'checked_in', 'cancelled')),
  "qr_jti" text UNIQUE,
  "qr_revoked" boolean NOT NULL DEFAULT false,
  "ticket_email_sent_at" timestamptz,
  "scanned_at" timestamptz,
  "scanned_by" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "naf9_registrations" (
  "id" serial PRIMARY KEY,
  "reg_id" text NOT NULL UNIQUE,
  "owner_uid" text NOT NULL,
  "owner_email" text NOT NULL,
  "participant_name" text NOT NULL,
  "institution_name" text NOT NULL,
  "class_batch" text NOT NULL DEFAULT '',
  "division" text NOT NULL DEFAULT '',
  "phone" text NOT NULL DEFAULT '',
  "segment_id" text NOT NULL,
  "segment_title" text NOT NULL,
  "segment_category" text NOT NULL DEFAULT 'INDOOR',
  "amount" integer NOT NULL DEFAULT 0 CHECK ("amount" >= 0),
  "payment_method" text NOT NULL DEFAULT 'bKash',
  "sender_number" text NOT NULL DEFAULT '',
  "trx_id" text NOT NULL DEFAULT '',
  "team_members" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'verified', 'rejected', 'cancelled')),
  "rejection_reason" text NOT NULL DEFAULT '',
  "ticket_id" text REFERENCES "participants"("ticket_id") ON DELETE SET NULL,
  "ticket_email_sent_at" timestamptz,
  "verified_by" text,
  "verified_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "naf9_submissions" (
  "id" serial PRIMARY KEY,
  "registration_id" integer NOT NULL REFERENCES "naf9_registrations"("id") ON DELETE CASCADE,
  "owner_uid" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('file', 'drive_link')),
  "file_name" text NOT NULL DEFAULT '',
  "mime_type" text NOT NULL DEFAULT '',
  "file_size" integer NOT NULL DEFAULT 0 CHECK ("file_size" >= 0),
  "file_data" bytea,
  "drive_url" text NOT NULL DEFAULT '',
  "drive_file_id" text NOT NULL DEFAULT '',
  "direct_view_url" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_submission_payload" CHECK (
    (btrim("drive_url") <> '')
    OR ("kind" = 'file' AND "file_data" IS NOT NULL AND octet_length("file_data") <= 5242880)
  )
);

CREATE TABLE IF NOT EXISTS "payment_methods" (
  "id" serial PRIMARY KEY,
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "account_number" text NOT NULL DEFAULT '',
  "account_type" text NOT NULL DEFAULT 'Send Money',
  "instructions" text NOT NULL DEFAULT '',
  "require_trx_id" boolean NOT NULL DEFAULT true,
  "trx_min_len" integer NOT NULL DEFAULT 10 CHECK ("trx_min_len" >= 0),
  "trx_max_len" integer NOT NULL DEFAULT 10 CHECK ("trx_max_len" >= "trx_min_len"),
  "trx_regex" text NOT NULL DEFAULT '^[A-Z0-9]{10}$',
  "trx_placeholder" text NOT NULL DEFAULT '9B4K7L2M8P',
  "enabled" boolean NOT NULL DEFAULT true,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "ca_registrations" (
  "id" serial PRIMARY KEY,
  "owner_uid" text NOT NULL UNIQUE,
  "owner_email" text NOT NULL UNIQUE,
  "full_name" text NOT NULL,
  "institution_name" text NOT NULL,
  "institution_code" text NOT NULL DEFAULT '',
  "institution_norm" text NOT NULL DEFAULT '',
  "branch" text NOT NULL DEFAULT '',
  "educational_level" text NOT NULL DEFAULT '',
  "class_name" text NOT NULL DEFAULT '',
  "roll_no" text NOT NULL DEFAULT '',
  "phone" text NOT NULL DEFAULT '',
  "whatsapp_number" text NOT NULL DEFAULT '',
  "facebook_url" text NOT NULL DEFAULT '',
  "instagram_url" text NOT NULL DEFAULT '',
  "social_followers" text NOT NULL DEFAULT '',
  "previous_experience" text NOT NULL DEFAULT '',
  "ca_achievement" text NOT NULL DEFAULT '',
  "estimated_participants" text NOT NULL DEFAULT '',
  "institutional_clubs" text NOT NULL DEFAULT '',
  "extra_curricular_activities" text NOT NULL DEFAULT '',
  "obac_member_ref" text NOT NULL DEFAULT '',
  "acknowledged" boolean NOT NULL DEFAULT false,
  "acknowledged_at" timestamptz,
  "custom_answers" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "photo_data" bytea,
  "photo_mime" text NOT NULL DEFAULT '',
  "photo_file_id" text NOT NULL DEFAULT '',
  "photo_url" text NOT NULL DEFAULT '',
  "photo_direct_url" text NOT NULL DEFAULT '',
  "photo_file_name" text NOT NULL DEFAULT '',
  "photo_file_size" integer NOT NULL DEFAULT 0 CHECK ("photo_file_size" >= 0),
  "ca_code" text UNIQUE,
  "status" text NOT NULL DEFAULT 'submitted' CHECK ("status" IN ('submitted', 'selected', 'rejected')),
  "email_sent_at" timestamptz,
  "ca_selection_email_sent_at" timestamptz,
  "selected_by" text,
  "selected_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "chk_ca_photo_size" CHECK ("photo_data" IS NULL OR octet_length("photo_data") <= 5242880)
);

-- Idempotent migration for pre-existing installations (participants, naf9_registrations, ca_registrations)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'participants') THEN
    ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "qr_jti" text;
    ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "qr_revoked" boolean NOT NULL DEFAULT false;
    ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "ticket_email_sent_at" timestamptz;
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_participants_qr_jti" ON "participants" ("qr_jti") WHERE "qr_jti" IS NOT NULL;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'naf9_registrations') THEN
    ALTER TABLE "naf9_registrations" ADD COLUMN IF NOT EXISTS "ticket_email_sent_at" timestamptz;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ca_registrations') THEN
    ALTER TABLE "ca_registrations" ALTER COLUMN "ca_code" DROP NOT NULL;
    ALTER TABLE "ca_registrations" ALTER COLUMN "institution_code" SET DEFAULT '';
    ALTER TABLE "ca_registrations" ALTER COLUMN "institution_norm" SET DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "branch" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "educational_level" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "class_name" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "roll_no" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "whatsapp_number" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "facebook_url" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "instagram_url" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "social_followers" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "previous_experience" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "ca_achievement" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "estimated_participants" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "institutional_clubs" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "extra_curricular_activities" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "obac_member_ref" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "acknowledged" boolean NOT NULL DEFAULT false;
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "acknowledged_at" timestamptz;
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "custom_answers" jsonb NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_data" bytea;
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_mime" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_id" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_url" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_direct_url" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_name" text NOT NULL DEFAULT '';
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_size" integer NOT NULL DEFAULT 0;
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "email_sent_at" timestamptz;
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "ca_selection_email_sent_at" timestamptz;
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "selected_by" text;
    ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "selected_at" timestamptz;

    UPDATE "ca_registrations"
      SET "educational_level" = "class_name"
      WHERE "educational_level" = '' AND "class_name" <> '';

    UPDATE "ca_registrations"
      SET "ca_selection_email_sent_at" = "email_sent_at"
      WHERE "ca_selection_email_sent_at" IS NULL AND "email_sent_at" IS NOT NULL;

    ALTER TABLE "ca_registrations" DROP CONSTRAINT IF EXISTS "ca_registrations_status_check";
    UPDATE "ca_registrations" SET "status" = 'submitted' WHERE "status" = 'pending';
    UPDATE "ca_registrations" SET "status" = 'selected' WHERE "status" = 'approved';
    ALTER TABLE "ca_registrations" ALTER COLUMN "status" SET DEFAULT 'submitted';
    ALTER TABLE "ca_registrations"
      ADD CONSTRAINT "ca_registrations_status_check"
      CHECK ("status" IN ('submitted', 'selected', 'rejected'));
  END IF;
END
$$;

-- Enable Row Level Security on all tables (blocks public anon REST access)
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "access_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "site_sections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gate_code_pairs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gate_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "participants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "naf9_registrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "naf9_submissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_methods" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ca_registrations" ENABLE ROW LEVEL SECURITY;

-- Auto-update updated_at triggers
CREATE OR REPLACE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON "users" FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE OR REPLACE TRIGGER trg_access_requests_updated_at
  BEFORE UPDATE ON "access_requests" FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE OR REPLACE TRIGGER trg_site_sections_updated_at
  BEFORE UPDATE ON "site_sections" FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE OR REPLACE TRIGGER trg_participants_updated_at
  BEFORE UPDATE ON "participants" FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE OR REPLACE TRIGGER trg_naf9_registrations_updated_at
  BEFORE UPDATE ON "naf9_registrations" FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE OR REPLACE TRIGGER trg_payment_methods_updated_at
  BEFORE UPDATE ON "payment_methods" FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE OR REPLACE TRIGGER trg_ca_registrations_updated_at
  BEFORE UPDATE ON "ca_registrations" FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Indexes
CREATE INDEX IF NOT EXISTS "idx_naf9_reg_owner" ON "naf9_registrations" ("owner_uid");
CREATE INDEX IF NOT EXISTS "idx_naf9_reg_status" ON "naf9_registrations" ("status");
CREATE INDEX IF NOT EXISTS "idx_naf9_reg_owner_status" ON "naf9_registrations" ("owner_uid", "status");
CREATE INDEX IF NOT EXISTS "idx_naf9_reg_ticket" ON "naf9_registrations" ("ticket_id");
DROP INDEX IF EXISTS "uq_naf9_reg_active_trx";
CREATE UNIQUE INDEX IF NOT EXISTS "uq_naf9_reg_active_trx"
  ON "naf9_registrations" ("payment_method", upper(btrim("trx_id")))
  WHERE btrim("trx_id") <> '' AND "status" IN ('pending', 'verified');
CREATE INDEX IF NOT EXISTS "idx_participants_status" ON "participants" ("status");
CREATE INDEX IF NOT EXISTS "idx_gate_code_pairs_status" ON "gate_code_pairs" ("status");
CREATE INDEX IF NOT EXISTS "idx_gate_sessions_pair" ON "gate_sessions" ("code_pair_id");
CREATE INDEX IF NOT EXISTS "idx_submissions_reg" ON "naf9_submissions" ("registration_id");
CREATE INDEX IF NOT EXISTS "idx_submissions_owner" ON "naf9_submissions" ("owner_uid");
CREATE INDEX IF NOT EXISTS "idx_audit_logs_created" ON "audit_logs" ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_ca_institution_norm" ON "ca_registrations" ("institution_norm", "status");
CREATE INDEX IF NOT EXISTS "idx_ca_status" ON "ca_registrations" ("status");

-- Strict fail-closed table & function privileges (blocks direct PostgREST access via anon/authenticated roles)
DO $$
DECLARE
  rec record;
  tbl text;
  core_tables text[] := ARRAY[
    'users',
    'access_requests',
    'site_sections',
    'audit_logs',
    'gate_code_pairs',
    'gate_sessions',
    'participants',
    'naf9_registrations',
    'naf9_submissions',
    'payment_methods',
    'ca_registrations',
    'scanner_operators',
    'scanner_sessions',
    'scanner_verifications',
    'gate_checkins',
    'referral_points_settings',
    'club_member_referrals',
    'referral_point_ledger'
  ];
BEGIN
  FOREACH tbl IN ARRAY core_tables LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = tbl) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC;', tbl);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon;', tbl);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated;', tbl);
      END IF;
    END IF;
  END LOOP;

  FOR rec IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND (tablename LIKE 'naf\_%' ESCAPE '\' OR tablename IN ('cms_sections', 'legacy_registrations'))
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', rec.tablename);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC;', rec.tablename);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon;', rec.tablename);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated;', rec.tablename);
    END IF;
  END LOOP;

  FOR rec IN
    SELECT viewname
    FROM pg_views
    WHERE schemaname = 'public'
      AND viewname IN ('v_login_activity', 'v_registration_details')
  LOOP
    BEGIN
      EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true);', rec.viewname);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC;', rec.viewname);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon;', rec.viewname);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM authenticated;', rec.viewname);
    END IF;
  END LOOP;
END
$$;
