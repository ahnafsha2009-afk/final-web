-- =============================================================================
-- 9th NAF 2027 — Strictly Private Admin-Only Referral & Points System Migration
-- Transactional & Idempotent PostgreSQL / Supabase Migration
-- Safe to run on an existing database with supabase_schema.sql already applied.
-- =============================================================================

BEGIN;

-- 1. Admin-editable Referral Point Rules & Registration Field Hint Settings (singleton row id = 1)
CREATE TABLE IF NOT EXISTS public.referral_points_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  solo_points integer NOT NULL DEFAULT 3 CHECK (solo_points >= 0 AND solo_points <= 1000),
  paid_event_points integer NOT NULL DEFAULT 10 CHECK (paid_event_points >= 0 AND paid_event_points <= 1000),
  free_event_points integer NOT NULL DEFAULT 0 CHECK (free_event_points >= 0 AND free_event_points <= 1000),
  point_mode text NOT NULL DEFAULT 'max' CHECK (point_mode IN ('max', 'stack', 'category_only')),
  ca_ref_placeholder text NOT NULL DEFAULT 'e.g. NDC-2027-XXXX (optional)',
  ca_ref_comment text NOT NULL DEFAULT 'Optional: Enter your Campus Ambassador referral code.',
  club_member_placeholder text NOT NULL DEFAULT 'Club member full name (optional)',
  club_member_comment text NOT NULL DEFAULT 'Optional: Referred by an NDOBAC club member? Write their full name.',
  updated_by text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.referral_points_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- 2. Private Admin-only Club Member Referral Aggregates
CREATE TABLE IF NOT EXISTS public.club_member_referrals (
  id serial PRIMARY KEY,
  normalized_name text NOT NULL UNIQUE,
  member_name text NOT NULL,
  referral_count integer NOT NULL DEFAULT 0 CHECK (referral_count >= 0),
  total_points integer NOT NULL DEFAULT 0 CHECK (total_points >= 0),
  segments jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Non-breaking Referral Columns on naf9_registrations
ALTER TABLE public.naf9_registrations
  ADD COLUMN IF NOT EXISTS ca_referral_code text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS club_member_ref text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS referral_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS awarded_points integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS points_awarded_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_naf9_referral_status'
      AND conrelid = 'public.naf9_registrations'::regclass
  ) THEN
    ALTER TABLE public.naf9_registrations
      ADD CONSTRAINT chk_naf9_referral_status
      CHECK (referral_status IN ('none', 'pending', 'awarded', 'reversed'));
  END IF;
END $$;

-- 4. Non-breaking Admin-only Referral Counters on ca_registrations
ALTER TABLE public.ca_registrations
  ADD COLUMN IF NOT EXISTS referral_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_points integer NOT NULL DEFAULT 0;

-- 5. Double-Count-Proof Referral Point Ledger (UNIQUE registration_id)
CREATE TABLE IF NOT EXISTS public.referral_point_ledger (
  id serial PRIMARY KEY,
  registration_id integer NOT NULL UNIQUE REFERENCES public.naf9_registrations(id) ON DELETE CASCADE,
  reg_id text NOT NULL,
  ca_registration_id integer REFERENCES public.ca_registrations(id) ON DELETE SET NULL,
  ca_referral_code text NOT NULL DEFAULT '',
  club_member_norm text NOT NULL DEFAULT '',
  club_member_name text NOT NULL DEFAULT '',
  segment_title text NOT NULL DEFAULT '',
  amount integer NOT NULL DEFAULT 0,
  is_solo boolean NOT NULL DEFAULT false,
  points_awarded integer NOT NULL DEFAULT 0 CHECK (points_awarded >= 0),
  point_mode_used text NOT NULL DEFAULT 'max' CHECK (point_mode_used IN ('max', 'stack', 'category_only')),
  awarded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_referral_ledger_ca_id ON public.referral_point_ledger (ca_registration_id);
CREATE INDEX IF NOT EXISTS idx_referral_ledger_club_norm ON public.referral_point_ledger (club_member_norm);
CREATE INDEX IF NOT EXISTS idx_naf9_regs_ca_ref ON public.naf9_registrations (ca_referral_code) WHERE ca_referral_code <> '';

-- 6. Strict Security & Fail-Closed RLS (Main Admin reads/writes go strictly through backend server)
ALTER TABLE public.referral_points_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_member_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_point_ledger ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.referral_points_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.club_member_referrals FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.referral_point_ledger FROM PUBLIC, anon, authenticated;

COMMIT;
