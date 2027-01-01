-- NDOBAC 9th NAF — Idempotent Supabase Row Level Security (RLS) & Privilege Lockdown
-- Run this script once in Supabase Dashboard -> SQL Editor -> New Query.
-- Safely locks down ALL 18 application tables (including the 7 newer scanner & referral tables),
-- legacy tables, and views so direct anon/authenticated PostgREST access is completely blocked.
-- Your backend server (using the privileged postgres/service connection) continues working normally.

DO $$
DECLARE
  rec record;
  tbl text;
  all_tables text[] := ARRAY[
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
  FOREACH tbl IN ARRAY all_tables LOOP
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

  -- Lock down any legacy NAF / CMS tables if present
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

  -- Lock down known reporting views if present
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

-- Quick verification query: every row should show rls_enabled = true
SELECT tablename, rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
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
  )
ORDER BY tablename;
