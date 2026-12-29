-- ============================================================================
-- NDOBAC 9th NAF — Multi-Operator Gate Scanner Access System (Production SQL)
-- File: supabase/migration_multi_operator_scanner_prod.sql
--
-- Features:
--   - Transactional & idempotent (BEGIN ... COMMIT; safe to re-run)
--   - Dynamically locates pgcrypto schema (never assumes public)
--   - Internal crypto wrappers pinned with SET search_path = public, pg_temp
--   - bcrypt cost-10 PIN hashing (never stores plaintext PINs)
--   - 5-failed-attempt lockout (15 min) on scanner_operators
--   - Opaque session tokens & 5-min single-use verification tokens (SHA-256 only)
--   - Strict RLS enabled + REVOKE ALL from PUBLIC, anon, authenticated
--   - All reads/writes strictly through SECURITY DEFINER RPCs
--   - Server-derived Asia/Dhaka date & operator gate_location (client cannot override)
--   - Strict lock ordering:
--       scanner_operators -> scanner_sessions -> scanner_verifications -> participants -> gate_checkins
--   - Non-breaking attribution columns on gate_checkins, ticket_audit_logs, audit_logs
--   - Post-migration security assertion block (auto-ROLLBACK on any failure)
-- ============================================================================

BEGIN;

-- 1. Ensure pgcrypto exists and resolve its schema dynamically
DO $$
DECLARE
  v_pgcrypto_schema text;
BEGIN
  SELECT n.nspname
    INTO v_pgcrypto_schema
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
   WHERE e.extname = 'pgcrypto';

  IF v_pgcrypto_schema IS NULL THEN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
      CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
      v_pgcrypto_schema := 'extensions';
    ELSE
      CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
      v_pgcrypto_schema := 'public';
    END IF;
  END IF;

  -- Also ensure gen_random_uuid() is available (built-in on PG 13+, or pgcrypto)
  IF to_regproc('gen_random_uuid') IS NULL AND v_pgcrypto_schema IS NULL THEN
    RAISE EXCEPTION 'Required extension pgcrypto is unavailable.';
  END IF;

  -- Store resolved pgcrypto schema in a private session setting for wrapper creation
  PERFORM set_config('app.pgcrypto_schema', v_pgcrypto_schema, true);
END
$$;

-- 2. Internal pinned crypto & time helpers (NOT callable by PUBLIC/anon/authenticated)
DO $$
DECLARE
  v_schema text := current_setting('app.pgcrypto_schema', true);
BEGIN
  IF v_schema IS NULL OR v_schema !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' THEN
    RAISE EXCEPTION 'Invalid pgcrypto schema resolved: %', COALESCE(v_schema, '<null>');
  END IF;

  EXECUTE format($fn$
    CREATE OR REPLACE FUNCTION public._scanner_bcrypt_hash(p_plain text)
    RETURNS text
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    BEGIN
      IF p_plain IS NULL OR length(p_plain) < 4 OR length(p_plain) > 64 THEN
        RAISE EXCEPTION 'Invalid PIN length';
      END IF;
      RETURN %I.crypt(p_plain, %I.gen_salt('bf', 10));
    END;
    $body$;
  $fn$, v_schema, v_schema);

  EXECUTE format($fn$
    CREATE OR REPLACE FUNCTION public._scanner_bcrypt_verify(p_plain text, p_hash text)
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    BEGIN
      IF p_plain IS NULL OR p_hash IS NULL OR p_hash = '' THEN
        RETURN false;
      END IF;
      RETURN %I.crypt(p_plain, p_hash) = p_hash;
    END;
    $body$;
  $fn$, v_schema);

  EXECUTE format($fn$
    CREATE OR REPLACE FUNCTION public._scanner_sha256_hex(p_input text)
    RETURNS text
    LANGUAGE plpgsql
    IMMUTABLE
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    BEGIN
      RETURN encode(%I.digest(convert_to(COALESCE(p_input, ''), 'UTF8'), 'sha256'), 'hex');
    END;
    $body$;
  $fn$, v_schema);

  EXECUTE format($fn$
    CREATE OR REPLACE FUNCTION public._scanner_random_hex(p_bytes integer)
    RETURNS text
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    BEGIN
      IF p_bytes IS NULL OR p_bytes < 8 OR p_bytes > 64 THEN
        RAISE EXCEPTION 'Invalid random byte length';
      END IF;
      RETURN encode(%I.gen_random_bytes(p_bytes), 'hex');
    END;
    $body$;
  $fn$, v_schema);
END
$$;

CREATE OR REPLACE FUNCTION public._scanner_dhaka_today()
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date;
$$;

CREATE OR REPLACE FUNCTION public._scanner_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 3. Core Multi-Operator Tables
CREATE TABLE IF NOT EXISTS public.scanner_operators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scanner_id text NOT NULL UNIQUE CHECK (scanner_id ~ '^SCAN-[A-Z0-9]{4}-[A-Z0-9]{4}$'),
  operator_name text NOT NULL CHECK (char_length(btrim(operator_name)) BETWEEN 2 AND 100),
  gate_location text NOT NULL CHECK (char_length(btrim(gate_location)) BETWEEN 2 AND 120),
  pin_hash text NOT NULL CHECK (pin_hash ~ '^\$2[aby]\$10\$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'revoked')),
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  last_scan_at timestamptz,
  created_by text NOT NULL DEFAULT '',
  revoked_at timestamptz,
  revoked_reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scanner_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.scanner_operators(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scanner_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  session_id uuid NOT NULL REFERENCES public.scanner_sessions(id) ON DELETE CASCADE,
  operator_id uuid NOT NULL REFERENCES public.scanner_operators(id) ON DELETE CASCADE,
  ticket_id text NOT NULL CHECK (char_length(btrim(ticket_id)) BETWEEN 1 AND 120),
  entry_scope text NOT NULL CHECK (entry_scope IN ('daily_entry', 'single_festival_entry')),
  entry_date date NOT NULL,
  gate_location text NOT NULL CHECK (char_length(btrim(gate_location)) BETWEEN 2 AND 120),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Non-breaking gate_checkins table (created if missing, extended safely if existing)
CREATE TABLE IF NOT EXISTS public.gate_checkins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id text NOT NULL,
  entry_scope text NOT NULL DEFAULT 'single_festival_entry'
    CHECK (entry_scope IN ('daily_entry', 'single_festival_entry')),
  entry_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Dhaka')::date,
  gate_location text NOT NULL DEFAULT '',
  scanner_operator_id uuid REFERENCES public.scanner_operators(id) ON DELETE SET NULL,
  operator_code text NOT NULL DEFAULT '',
  operator_name text NOT NULL DEFAULT '',
  checked_in_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  -- Non-breaking attribution columns on pre-existing gate_checkins
  ALTER TABLE public.gate_checkins
    ADD COLUMN IF NOT EXISTS scanner_operator_id uuid REFERENCES public.scanner_operators(id) ON DELETE SET NULL;
  ALTER TABLE public.gate_checkins
    ADD COLUMN IF NOT EXISTS operator_code text NOT NULL DEFAULT '';
  ALTER TABLE public.gate_checkins
    ADD COLUMN IF NOT EXISTS operator_name text NOT NULL DEFAULT '';
  ALTER TABLE public.gate_checkins
    ADD COLUMN IF NOT EXISTS entry_scope text NOT NULL DEFAULT 'single_festival_entry';
  ALTER TABLE public.gate_checkins
    ADD COLUMN IF NOT EXISTS entry_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Dhaka')::date;
  ALTER TABLE public.gate_checkins
    ADD COLUMN IF NOT EXISTS gate_location text NOT NULL DEFAULT '';

  -- Non-breaking attribution column on ticket_audit_logs (if table exists in DB)
  IF to_regclass('public.ticket_audit_logs') IS NOT NULL THEN
    ALTER TABLE public.ticket_audit_logs
      ADD COLUMN IF NOT EXISTS scanner_operator_id uuid REFERENCES public.scanner_operators(id) ON DELETE SET NULL;
  END IF;

  -- Non-breaking attribution column on app's audit_logs (if table exists in DB)
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    ALTER TABLE public.audit_logs
      ADD COLUMN IF NOT EXISTS scanner_operator_id uuid REFERENCES public.scanner_operators(id) ON DELETE SET NULL;
  END IF;
END
$$;

-- Optional festival date allowlist table (fail-closed validation when populated)
CREATE TABLE IF NOT EXISTS public.scanner_festival_dates (
  entry_date date PRIMARY KEY,
  label text NOT NULL DEFAULT '',
  entry_scope text NOT NULL DEFAULT 'daily_entry'
    CHECK (entry_scope IN ('daily_entry', 'single_festival_entry')),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Indexes & Uniqueness Guards
CREATE INDEX IF NOT EXISTS idx_scanner_operators_status
  ON public.scanner_operators (status);
CREATE INDEX IF NOT EXISTS idx_scanner_sessions_operator
  ON public.scanner_sessions (operator_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_scanner_sessions_expires
  ON public.scanner_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_scanner_verifications_session
  ON public.scanner_verifications (session_id, consumed_at);
CREATE INDEX IF NOT EXISTS idx_scanner_verifications_ticket
  ON public.scanner_verifications (ticket_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_gate_checkins_operator
  ON public.gate_checkins (scanner_operator_id, checked_in_at DESC);
CREATE INDEX IF NOT EXISTS idx_gate_checkins_ticket
  ON public.gate_checkins (ticket_id, checked_in_at DESC);

-- Prevent duplicate entries atomically at the DB layer
CREATE UNIQUE INDEX IF NOT EXISTS uq_gate_checkins_single_festival
  ON public.gate_checkins (ticket_id)
  WHERE entry_scope = 'single_festival_entry';

CREATE UNIQUE INDEX IF NOT EXISTS uq_gate_checkins_daily_entry
  ON public.gate_checkins (ticket_id, entry_date)
  WHERE entry_scope = 'daily_entry';

-- Updated-at trigger
DROP TRIGGER IF EXISTS trg_scanner_operators_updated_at ON public.scanner_operators;
CREATE TRIGGER trg_scanner_operators_updated_at
  BEFORE UPDATE ON public.scanner_operators
  FOR EACH ROW EXECUTE FUNCTION public._scanner_set_updated_at();

-- 5. Strict Row Level Security & ACL Lockdowns
ALTER TABLE public.scanner_operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scanner_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scanner_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gate_checkins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scanner_festival_dates ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.scanner_operators FROM PUBLIC;
REVOKE ALL ON TABLE public.scanner_sessions FROM PUBLIC;
REVOKE ALL ON TABLE public.scanner_verifications FROM PUBLIC;
REVOKE ALL ON TABLE public.gate_checkins FROM PUBLIC;
REVOKE ALL ON TABLE public.scanner_festival_dates FROM PUBLIC;

DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.scanner_operators FROM %I;', r);
      EXECUTE format('REVOKE ALL ON TABLE public.scanner_sessions FROM %I;', r);
      EXECUTE format('REVOKE ALL ON TABLE public.scanner_verifications FROM %I;', r);
      EXECUTE format('REVOKE ALL ON TABLE public.gate_checkins FROM %I;', r);
      EXECUTE format('REVOKE ALL ON TABLE public.scanner_festival_dates FROM %I;', r);
    END IF;
  END LOOP;
END
$$;

-- 6. Internal Server-Side Validation Helper (Asia/Dhaka date & scope check)
CREATE OR REPLACE FUNCTION public._scanner_resolve_entry_date(p_entry_scope text)
RETURNS date
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today date := public._scanner_dhaka_today();
  v_configured_count integer := 0;
  v_match_count integer := 0;
BEGIN
  IF p_entry_scope IS NULL OR p_entry_scope NOT IN ('daily_entry', 'single_festival_entry') THEN
    RAISE EXCEPTION 'INVALID_ENTRY_SCOPE';
  END IF;

  IF v_today IS NULL THEN
    RAISE EXCEPTION 'INVALID_SERVER_DATE';
  END IF;

  -- If admin configured explicit festival dates for this scope, fail closed unless today matches uniquely
  SELECT count(*)
    INTO v_configured_count
    FROM public.scanner_festival_dates
   WHERE enabled = true
     AND entry_scope = p_entry_scope;

  IF v_configured_count > 0 THEN
    SELECT count(*)
      INTO v_match_count
      FROM public.scanner_festival_dates
     WHERE enabled = true
       AND entry_scope = p_entry_scope
       AND entry_date = v_today;

    IF v_match_count <> 1 THEN
      RAISE EXCEPTION 'ENTRY_DATE_NOT_ALLOWED';
    END IF;
  END IF;

  RETURN v_today;
END;
$$;

-- 7. SECURITY DEFINER RPCs — Admin Management
CREATE OR REPLACE FUNCTION public.rpc_admin_create_scanner_operator(
  p_operator_name text,
  p_gate_location text,
  p_created_by text DEFAULT '',
  p_custom_scanner_id text DEFAULT NULL,
  p_custom_pin text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text := btrim(COALESCE(p_operator_name, ''));
  v_gate text := btrim(COALESCE(p_gate_location, ''));
  v_created_by text := btrim(COALESCE(p_created_by, ''));
  v_scanner_id text;
  v_pin text;
  v_pin_hash text;
  v_row public.scanner_operators%ROWTYPE;
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_hex text;
  v_raw text;
  v_i integer;
  v_attempt integer;
BEGIN
  IF char_length(v_name) < 2 OR char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'Operator name must be between 2 and 100 characters.';
  END IF;
  IF char_length(v_gate) < 2 OR char_length(v_gate) > 120 THEN
    RAISE EXCEPTION 'Gate location must be between 2 and 120 characters.';
  END IF;

  -- Generate or validate PIN (6 digits default)
  IF p_custom_pin IS NOT NULL AND btrim(p_custom_pin) <> '' THEN
    v_pin := btrim(p_custom_pin);
    IF v_pin !~ '^[0-9]{6,12}$' THEN
      RAISE EXCEPTION 'PIN must be 6 to 12 digits.';
    END IF;
  ELSE
    v_hex := public._scanner_random_hex(8);
    v_pin := lpad((abs(('x' || substr(v_hex, 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
  END IF;

  v_pin_hash := public._scanner_bcrypt_hash(v_pin);

  -- Generate unique SCAN-XXXX-XXXX identifier
  FOR v_attempt IN 1..10 LOOP
    IF p_custom_scanner_id IS NOT NULL AND btrim(p_custom_scanner_id) <> '' THEN
      v_scanner_id := upper(btrim(p_custom_scanner_id));
      IF v_scanner_id !~ '^SCAN-[A-Z0-9]{4}-[A-Z0-9]{4}$' THEN
        RAISE EXCEPTION 'Scanner ID must match SCAN-XXXX-XXXX format.';
      END IF;
    ELSE
      v_hex := public._scanner_random_hex(8);
      v_raw := '';
      FOR v_i IN 0..7 LOOP
        v_raw := v_raw || substr(
          v_alphabet,
          (get_byte(decode(v_hex, 'hex'), v_i) % length(v_alphabet)) + 1,
          1
        );
      END LOOP;
      v_scanner_id := 'SCAN-' || substr(v_raw, 1, 4) || '-' || substr(v_raw, 5, 4);
    END IF;

    BEGIN
      INSERT INTO public.scanner_operators (
        scanner_id, operator_name, gate_location, pin_hash, status, created_by
      )
      VALUES (
        v_scanner_id, v_name, v_gate, v_pin_hash, 'active', v_created_by
      )
      RETURNING * INTO v_row;

      -- Plaintext PIN returned ONLY ONCE on creation
      RETURN jsonb_build_object(
        'id', v_row.id,
        'scanner_id', v_row.scanner_id,
        'operator_name', v_row.operator_name,
        'gate_location', v_row.gate_location,
        'status', v_row.status,
        'pin', v_pin,
        'created_at', v_row.created_at
      );
    EXCEPTION WHEN unique_violation THEN
      IF p_custom_scanner_id IS NOT NULL AND btrim(p_custom_scanner_id) <> '' THEN
        RAISE EXCEPTION 'Scanner ID % already exists.', v_scanner_id;
      END IF;
    END;
  END LOOP;

  RAISE EXCEPTION 'Could not generate a unique scanner ID.';
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_list_scanner_operators()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(item ORDER BY created_at DESC), '[]'::jsonb)
  FROM (
    SELECT
      o.id,
      o.scanner_id,
      o.operator_name,
      o.gate_location,
      o.status,
      o.failed_attempts,
      o.locked_until,
      o.last_login_at,
      o.last_scan_at,
      o.created_by,
      o.revoked_at,
      o.revoked_reason,
      o.created_at,
      o.updated_at,
      (
        SELECT count(*)::int
        FROM public.gate_checkins gc
        WHERE gc.scanner_operator_id = o.id
      ) AS total_scans,
      (
        SELECT count(*)::int
        FROM public.scanner_sessions ss
        WHERE ss.operator_id = o.id
          AND ss.revoked_at IS NULL
          AND ss.expires_at > now()
      ) AS active_sessions
    FROM public.scanner_operators o
  ) item;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_set_scanner_operator_status(
  p_operator_id uuid,
  p_status text,
  p_reason text DEFAULT '',
  p_actor text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.scanner_operators%ROWTYPE;
BEGIN
  IF p_status NOT IN ('active', 'inactive', 'revoked') THEN
    RAISE EXCEPTION 'Invalid operator status: %', p_status;
  END IF;

  -- Lock order step 1: scanner_operators
  SELECT * INTO v_row
    FROM public.scanner_operators
   WHERE id = p_operator_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Scanner operator not found.';
  END IF;

  UPDATE public.scanner_operators
     SET status = p_status,
         failed_attempts = CASE WHEN p_status = 'active' THEN 0 ELSE failed_attempts END,
         locked_until = CASE WHEN p_status = 'active' THEN NULL ELSE locked_until END,
         revoked_at = CASE WHEN p_status = 'revoked' THEN now() ELSE NULL END,
         revoked_reason = CASE
           WHEN p_status = 'revoked' THEN left(btrim(COALESCE(p_reason, '')), 240)
           WHEN p_status = 'active' THEN ''
           ELSE revoked_reason
         END,
         updated_at = now()
   WHERE id = p_operator_id
   RETURNING * INTO v_row;

  -- Lock order step 2: scanner_sessions — revoke all active sessions when inactive/revoked
  IF p_status IN ('inactive', 'revoked') THEN
    UPDATE public.scanner_sessions
       SET revoked_at = now()
     WHERE operator_id = p_operator_id
       AND revoked_at IS NULL;
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (actor_email, actor_uid, action, target, details, scanner_operator_id)
    VALUES (
      COALESCE(NULLIF(btrim(p_actor), ''), 'admin'),
      '',
      'scanner_operator_' || p_status,
      v_row.scanner_id,
      format('Set operator %s (%s) to %s %s', v_row.operator_name, v_row.gate_location, p_status, COALESCE(p_reason, '')),
      v_row.id
    );
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'scanner_id', v_row.scanner_id,
    'operator_name', v_row.operator_name,
    'gate_location', v_row.gate_location,
    'status', v_row.status,
    'revoked_at', v_row.revoked_at,
    'revoked_reason', v_row.revoked_reason
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_list_scanner_checkins(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(item ORDER BY checked_in_at DESC), '[]'::jsonb)
  FROM (
    SELECT
      gc.id,
      gc.ticket_id,
      gc.entry_scope,
      gc.entry_date,
      gc.gate_location,
      gc.scanner_operator_id,
      gc.operator_code,
      gc.operator_name,
      gc.checked_in_at,
      COALESCE(p.participant_name, '') AS participant_name,
      COALESCE(p.institution_name, '') AS institution_name
    FROM public.gate_checkins gc
    LEFT JOIN public.participants p ON p.ticket_id = gc.ticket_id
    ORDER BY gc.checked_in_at DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500)
  ) item;
$$;

-- 8. SECURITY DEFINER RPCs — Operator Login, Logout, Two-Step Verify & Confirm
CREATE OR REPLACE FUNCTION public.rpc_scanner_login(
  p_scanner_id text,
  p_pin text,
  p_user_agent text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_scanner_id text := upper(btrim(COALESCE(p_scanner_id, '')));
  v_pin text := btrim(COALESCE(p_pin, ''));
  v_op public.scanner_operators%ROWTYPE;
  v_raw_token text;
  v_token_hash text;
  v_expires_at timestamptz := now() + interval '12 hours';
  v_failed integer;
  v_lock_until timestamptz;
BEGIN
  IF v_scanner_id = '' OR v_pin = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'MISSING_CREDENTIALS', 'error', 'Scanner ID and PIN are required.');
  END IF;

  -- Lock order step 1: scanner_operators
  SELECT * INTO v_op
    FROM public.scanner_operators
   WHERE scanner_id = v_scanner_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'INVALID_CREDENTIALS', 'error', 'Invalid Scanner ID or PIN.');
  END IF;

  IF v_op.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'OPERATOR_DISABLED', 'error', 'This scanner operator account is inactive or revoked.');
  END IF;

  IF v_op.locked_until IS NOT NULL AND v_op.locked_until > now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 429,
      'code', 'OPERATOR_LOCKED',
      'error', 'Too many failed attempts. Operator account is temporarily locked.',
      'locked_until', v_op.locked_until
    );
  END IF;

  IF NOT public._scanner_bcrypt_verify(v_pin, v_op.pin_hash) THEN
    v_failed := v_op.failed_attempts + 1;
    IF v_failed >= 5 THEN
      v_lock_until := now() + interval '15 minutes';
      UPDATE public.scanner_operators
         SET failed_attempts = v_failed,
             locked_until = v_lock_until,
             updated_at = now()
       WHERE id = v_op.id;

      RETURN jsonb_build_object(
        'ok', false,
        'status', 429,
        'code', 'OPERATOR_LOCKED',
        'error', 'Account locked for 15 minutes after 5 failed PIN attempts.',
        'locked_until', v_lock_until
      );
    ELSE
      UPDATE public.scanner_operators
         SET failed_attempts = v_failed,
             updated_at = now()
       WHERE id = v_op.id;

      RETURN jsonb_build_object(
        'ok', false,
        'status', 401,
        'code', 'INVALID_CREDENTIALS',
        'error', 'Invalid Scanner ID or PIN.',
        'attempts_remaining', GREATEST(0, 5 - v_failed)
      );
    END IF;
  END IF;

  -- Success: reset failures & mint opaque hashed session
  v_raw_token := 'SCNS_' || public._scanner_random_hex(32);
  v_token_hash := public._scanner_sha256_hex(v_raw_token);

  UPDATE public.scanner_operators
     SET failed_attempts = 0,
         locked_until = NULL,
         last_login_at = now(),
         updated_at = now()
   WHERE id = v_op.id;

  INSERT INTO public.scanner_sessions (
    operator_id, token_hash, expires_at, last_seen_at, user_agent
  )
  VALUES (
    v_op.id, v_token_hash, v_expires_at, now(), left(COALESCE(p_user_agent, ''), 240)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'status', 200,
    'session_token', v_raw_token,
    'expires_at', v_expires_at,
    'operator', jsonb_build_object(
      'id', v_op.id,
      'scanner_id', v_op.scanner_id,
      'operator_name', v_op.operator_name,
      'gate_location', v_op.gate_location
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_scanner_logout(p_session_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hash text;
BEGIN
  IF p_session_token IS NULL OR btrim(p_session_token) = '' THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  v_hash := public._scanner_sha256_hex(btrim(p_session_token));
  UPDATE public.scanner_sessions
     SET revoked_at = now()
   WHERE token_hash = v_hash
     AND revoked_at IS NULL;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_scanner_session_info(p_session_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hash text;
  v_op public.scanner_operators%ROWTYPE;
  v_sess public.scanner_sessions%ROWTYPE;
BEGIN
  IF p_session_token IS NULL OR btrim(p_session_token) = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'UNAUTHORIZED');
  END IF;
  v_hash := public._scanner_sha256_hex(btrim(p_session_token));

  SELECT s.* INTO v_sess
    FROM public.scanner_sessions s
   WHERE s.token_hash = v_hash;

  IF NOT FOUND OR v_sess.revoked_at IS NOT NULL OR v_sess.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'SESSION_EXPIRED');
  END IF;

  SELECT o.* INTO v_op
    FROM public.scanner_operators o
   WHERE o.id = v_sess.operator_id;

  IF NOT FOUND OR v_op.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'OPERATOR_REVOKED');
  END IF;

  UPDATE public.scanner_sessions SET last_seen_at = now() WHERE id = v_sess.id;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 200,
    'expires_at', v_sess.expires_at,
    'server_date_dhaka', public._scanner_dhaka_today(),
    'operator', jsonb_build_object(
      'id', v_op.id,
      'scanner_id', v_op.scanner_id,
      'operator_name', v_op.operator_name,
      'gate_location', v_op.gate_location
    )
  );
END;
$$;

-- Two-Step QR Flow (Step 1): Verify & mint 5-minute single-use verification token
-- Note: Server strictly derives entry_date (Asia/Dhaka) and gate_location (scanner_operators.gate_location).
CREATE OR REPLACE FUNCTION public.rpc_scanner_verify_pass(
  p_session_token text,
  p_ticket_id text,
  p_entry_scope text DEFAULT 'single_festival_entry',
  p_qr_length integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sess_hash text;
  v_op_id uuid;
  v_op public.scanner_operators%ROWTYPE;
  v_sess public.scanner_sessions%ROWTYPE;
  v_part public.participants%ROWTYPE;
  v_entry_date date;
  v_existing_checkin public.gate_checkins%ROWTYPE;
  v_verif_token text;
  v_verif_hash text;
  v_verif_expires timestamptz := now() + interval '5 minutes';
  v_ticket_id text := upper(btrim(COALESCE(p_ticket_id, '')));
BEGIN
  IF p_qr_length IS NULL OR p_qr_length <= 0 OR p_qr_length > 512 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'INVALID_QR_LENGTH', 'error', 'QR payload must be between 1 and 512 characters.');
  END IF;
  IF p_session_token IS NULL OR btrim(p_session_token) = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'UNAUTHORIZED', 'error', 'Missing scanner session token.');
  END IF;
  IF v_ticket_id = '' OR char_length(v_ticket_id) > 120 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'INVALID_TICKET', 'error', 'Invalid ticket reference.');
  END IF;

  v_sess_hash := public._scanner_sha256_hex(btrim(p_session_token));

  -- Discover operator_id without holding session lock first so lock order stays strictly:
  --   scanner_operators -> scanner_sessions -> scanner_verifications -> participants -> gate_checkins
  SELECT operator_id INTO v_op_id
    FROM public.scanner_sessions
   WHERE token_hash = v_sess_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'INVALID_SESSION', 'error', 'Scanner session is invalid or expired.');
  END IF;

  -- Lock order 1: scanner_operators
  SELECT * INTO v_op
    FROM public.scanner_operators
   WHERE id = v_op_id
   FOR UPDATE;

  IF NOT FOUND OR v_op.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'OPERATOR_REVOKED', 'error', 'Scanner operator access has been revoked.');
  END IF;

  -- Lock order 2: scanner_sessions
  SELECT * INTO v_sess
    FROM public.scanner_sessions
   WHERE token_hash = v_sess_hash
     AND operator_id = v_op.id
   FOR UPDATE;

  IF NOT FOUND OR v_sess.revoked_at IS NOT NULL OR v_sess.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'SESSION_EXPIRED', 'error', 'Scanner session has expired or been revoked.');
  END IF;

  UPDATE public.scanner_sessions SET last_seen_at = now() WHERE id = v_sess.id;

  -- Strict server-derived Asia/Dhaka date & scope validation
  BEGIN
    v_entry_date := public._scanner_resolve_entry_date(p_entry_scope);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', SQLERRM, 'error', 'Entry date or scope is not valid for scanning right now.');
  END;

  -- Lock order 4: participants (read & verify status)
  SELECT * INTO v_part
    FROM public.participants
   WHERE ticket_id = v_ticket_id
   FOR SHARE;

  IF NOT FOUND OR v_part.qr_revoked = true OR v_part.status = 'cancelled' THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'code', 'NOT_FOUND', 'error', 'Ticket not found, revoked, or cancelled.');
  END IF;

  IF v_part.status = 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'NOT_VERIFIED', 'error', 'Participant payment has not been verified yet.');
  END IF;

  -- Check if already entered for this scope/date
  IF p_entry_scope = 'daily_entry' THEN
    SELECT * INTO v_existing_checkin
      FROM public.gate_checkins
     WHERE ticket_id = v_part.ticket_id
       AND entry_scope = 'daily_entry'
       AND entry_date = v_entry_date
     LIMIT 1;
  ELSE
    SELECT * INTO v_existing_checkin
      FROM public.gate_checkins
     WHERE ticket_id = v_part.ticket_id
       AND entry_scope = 'single_festival_entry'
     LIMIT 1;
  END IF;

  IF FOUND OR (p_entry_scope = 'single_festival_entry' AND v_part.status = 'checked_in') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 409,
      'outcome', 'duplicate',
      'code', 'ALREADY_ENTERED',
      'already_used', true,
      'scanned_at', COALESCE(v_existing_checkin.checked_in_at, v_part.scanned_at),
      'operator_name', COALESCE(NULLIF(v_existing_checkin.operator_name, ''), v_part.scanned_by),
      'gate_location', COALESCE(NULLIF(v_existing_checkin.gate_location, ''), ''),
      'pass', jsonb_build_object(
        'ticket_id', v_part.ticket_id,
        'participant_name', v_part.participant_name,
        'institution_name', v_part.institution_name,
        'segments', v_part.segments,
        'status', v_part.status
      )
    );
  END IF;

  -- Mint 5-minute single-use verification token (store SHA-256 hash only)
  v_verif_token := 'SCNV_' || public._scanner_random_hex(32);
  v_verif_hash := public._scanner_sha256_hex(v_verif_token);

  INSERT INTO public.scanner_verifications (
    token_hash, session_id, operator_id, ticket_id, entry_scope, entry_date, gate_location, expires_at
  )
  VALUES (
    v_verif_hash, v_sess.id, v_op.id, v_part.ticket_id, p_entry_scope, v_entry_date, v_op.gate_location, v_verif_expires
  );

  RETURN jsonb_build_object(
    'ok', true,
    'status', 200,
    'outcome', 'verified_ready',
    'verification_token', v_verif_token,
    'expires_at', v_verif_expires,
    'entry_scope', p_entry_scope,
    'entry_date', v_entry_date,
    'gate_location', v_op.gate_location,
    'operator_name', v_op.operator_name,
    'pass', jsonb_build_object(
      'ticket_id', v_part.ticket_id,
      'participant_name', v_part.participant_name,
      'institution_name', v_part.institution_name,
      'class_batch', v_part.class_batch,
      'segments', v_part.segments,
      'status', v_part.status
    )
  );
END;
$$;

-- Two-Step QR Flow (Step 2): Consume verification token & atomic check-in with attribution
CREATE OR REPLACE FUNCTION public.rpc_scanner_confirm_checkin(
  p_session_token text,
  p_verification_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sess_hash text;
  v_verif_hash text;
  v_op_id uuid;
  v_op public.scanner_operators%ROWTYPE;
  v_sess public.scanner_sessions%ROWTYPE;
  v_verif public.scanner_verifications%ROWTYPE;
  v_part public.participants%ROWTYPE;
  v_existing_checkin public.gate_checkins%ROWTYPE;
  v_checkin public.gate_checkins%ROWTYPE;
BEGIN
  IF p_session_token IS NULL OR btrim(p_session_token) = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'UNAUTHORIZED', 'error', 'Missing scanner session token.');
  END IF;
  IF p_verification_token IS NULL OR btrim(p_verification_token) = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'MISSING_VERIFICATION_TOKEN', 'error', 'Verification token is required.');
  END IF;

  v_sess_hash := public._scanner_sha256_hex(btrim(p_session_token));
  v_verif_hash := public._scanner_sha256_hex(btrim(p_verification_token));

  SELECT operator_id INTO v_op_id
    FROM public.scanner_sessions
   WHERE token_hash = v_sess_hash;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'INVALID_SESSION', 'error', 'Scanner session is invalid or expired.');
  END IF;

  -- Lock order 1: scanner_operators
  SELECT * INTO v_op
    FROM public.scanner_operators
   WHERE id = v_op_id
   FOR UPDATE;

  IF NOT FOUND OR v_op.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'OPERATOR_REVOKED', 'error', 'Scanner operator access has been revoked.');
  END IF;

  -- Lock order 2: scanner_sessions
  SELECT * INTO v_sess
    FROM public.scanner_sessions
   WHERE token_hash = v_sess_hash
     AND operator_id = v_op.id
   FOR UPDATE;

  IF NOT FOUND OR v_sess.revoked_at IS NOT NULL OR v_sess.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'SESSION_EXPIRED', 'error', 'Scanner session has expired or been revoked.');
  END IF;

  -- Lock order 3: scanner_verifications (strictly bound to session + operator + gate_location)
  SELECT * INTO v_verif
    FROM public.scanner_verifications
   WHERE token_hash = v_verif_hash
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'INVALID_VERIFICATION_TOKEN', 'error', 'Verification token not found.');
  END IF;
  IF v_verif.session_id <> v_sess.id OR v_verif.operator_id <> v_op.id OR v_verif.gate_location <> v_op.gate_location THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'VERIFICATION_BINDING_MISMATCH', 'error', 'Verification token does not belong to this operator session or gate.');
  END IF;
  IF v_verif.consumed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'VERIFICATION_ALREADY_USED', 'error', 'Verification token was already consumed. Re-scan the QR code.');
  END IF;
  IF v_verif.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 410, 'code', 'VERIFICATION_EXPIRED', 'error', 'Verification token expired (5-minute limit). Re-scan the QR code.');
  END IF;

  -- Consume token atomically inside transaction
  UPDATE public.scanner_verifications
     SET consumed_at = now()
   WHERE id = v_verif.id;

  -- Lock order 4: participants
  SELECT * INTO v_part
    FROM public.participants
   WHERE ticket_id = v_verif.ticket_id
   FOR UPDATE;

  IF NOT FOUND OR v_part.qr_revoked = true OR v_part.status = 'cancelled' THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'code', 'NOT_FOUND', 'error', 'Ticket not found, revoked, or cancelled.');
  END IF;
  IF v_part.status = 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'NOT_VERIFIED', 'error', 'Participant payment has not been verified yet.');
  END IF;

  IF v_verif.entry_scope = 'single_festival_entry' AND v_part.status = 'checked_in' THEN
    SELECT * INTO v_existing_checkin
      FROM public.gate_checkins
     WHERE ticket_id = v_part.ticket_id
       AND entry_scope = 'single_festival_entry'
     LIMIT 1;

    RETURN jsonb_build_object(
      'ok', false,
      'status', 409,
      'outcome', 'duplicate',
      'code', 'ALREADY_ENTERED',
      'already_used', true,
      'scanned_at', COALESCE(v_existing_checkin.checked_in_at, v_part.scanned_at),
      'operator_name', COALESCE(NULLIF(v_existing_checkin.operator_name, ''), v_part.scanned_by),
      'gate_location', COALESCE(NULLIF(v_existing_checkin.gate_location, ''), ''),
      'pass', jsonb_build_object(
        'ticket_id', v_part.ticket_id,
        'participant_name', v_part.participant_name,
        'institution_name', v_part.institution_name,
        'segments', v_part.segments,
        'status', v_part.status
      )
    );
  END IF;

  -- Check/insert into gate_checkins (Lock order 5: gate_checkins / unique constraint guards races)
  BEGIN
    INSERT INTO public.gate_checkins (
      ticket_id,
      entry_scope,
      entry_date,
      gate_location,
      scanner_operator_id,
      operator_code,
      operator_name,
      checked_in_at
    )
    VALUES (
      v_part.ticket_id,
      v_verif.entry_scope,
      v_verif.entry_date,
      v_op.gate_location,
      v_op.id,
      v_op.scanner_id,
      v_op.operator_name,
      now()
    )
    RETURNING * INTO v_checkin;
  EXCEPTION WHEN unique_violation THEN
    SELECT * INTO v_existing_checkin
      FROM public.gate_checkins
     WHERE ticket_id = v_part.ticket_id
       AND (
         (v_verif.entry_scope = 'single_festival_entry' AND entry_scope = 'single_festival_entry')
         OR (v_verif.entry_scope = 'daily_entry' AND entry_scope = 'daily_entry' AND entry_date = v_verif.entry_date)
       )
     LIMIT 1;

    RETURN jsonb_build_object(
      'ok', false,
      'status', 409,
      'outcome', 'duplicate',
      'code', 'ALREADY_ENTERED',
      'already_used', true,
      'scanned_at', COALESCE(v_existing_checkin.checked_in_at, v_part.scanned_at),
      'operator_name', COALESCE(NULLIF(v_existing_checkin.operator_name, ''), v_part.scanned_by),
      'gate_location', COALESCE(NULLIF(v_existing_checkin.gate_location, ''), ''),
      'pass', jsonb_build_object(
        'ticket_id', v_part.ticket_id,
        'participant_name', v_part.participant_name,
        'institution_name', v_part.institution_name,
        'segments', v_part.segments,
        'status', v_part.status
      )
    );
  END;

  UPDATE public.participants
     SET status = 'checked_in',
         scanned_at = COALESCE(scanned_at, v_checkin.checked_in_at),
         scanned_by = COALESCE(NULLIF(scanned_by, ''), v_op.operator_name || ' (' || v_op.gate_location || ')'),
         updated_at = now()
   WHERE id = v_part.id
   RETURNING * INTO v_part;

  UPDATE public.scanner_operators
     SET last_scan_at = v_checkin.checked_in_at,
         updated_at = now()
   WHERE id = v_op.id;

  UPDATE public.scanner_sessions
     SET last_seen_at = now()
   WHERE id = v_sess.id;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (actor_email, actor_uid, action, target, details, scanner_operator_id)
    VALUES (
      v_op.scanner_id,
      v_op.id::text,
      'scanner_check_in',
      v_part.ticket_id,
      format('ENTRY_ALLOWED for %s at %s by %s (%s)', v_part.participant_name, v_op.gate_location, v_op.operator_name, v_verif.entry_scope),
      v_op.id
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 200,
    'outcome', 'valid',
    'code', 'ENTRY_ALLOWED',
    'already_used', false,
    'scanned_at', v_checkin.checked_in_at,
    'operator_name', v_op.operator_name,
    'operator_code', v_op.scanner_id,
    'gate_location', v_op.gate_location,
    'entry_scope', v_verif.entry_scope,
    'entry_date', v_verif.entry_date,
    'pass', jsonb_build_object(
      'ticket_id', v_part.ticket_id,
      'participant_name', v_part.participant_name,
      'institution_name', v_part.institution_name,
      'class_batch', v_part.class_batch,
      'segments', v_part.segments,
      'status', v_part.status
    )
  );
END;
$$;

-- 9. Lock Down Function Execution Grants (Strictly service_role / DB owner only)
DO $$
DECLARE
  v_fn text;
  v_funcs text[] := ARRAY[
    'public._scanner_bcrypt_hash(text)',
    'public._scanner_bcrypt_verify(text, text)',
    'public._scanner_sha256_hex(text)',
    'public._scanner_random_hex(integer)',
    'public._scanner_dhaka_today()',
    'public._scanner_resolve_entry_date(text)',
    'public.rpc_admin_create_scanner_operator(text, text, text, text, text)',
    'public.rpc_admin_list_scanner_operators()',
    'public.rpc_admin_set_scanner_operator_status(uuid, text, text, text)',
    'public.rpc_admin_list_scanner_checkins(integer)',
    'public.rpc_scanner_login(text, text, text)',
    'public.rpc_scanner_logout(text)',
    'public.rpc_scanner_session_info(text)',
    'public.rpc_scanner_verify_pass(text, text, text, integer)',
    'public.rpc_scanner_confirm_checkin(text, text)'
  ];
  v_role text;
BEGIN
  FOREACH v_fn IN ARRAY v_funcs LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC;', v_fn);
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I;', v_fn, v_role);
      END IF;
    END LOOP;
    -- Only grant external RPCs (not internal _scanner_* helpers) to service_role
    IF v_fn LIKE 'public.rpc_%' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role;', v_fn);
    END IF;
  END LOOP;
END
$$;

-- 10. Post-Migration Security Assertion Block (auto-ROLLBACK on ANY failure)
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'scanner_operators',
    'scanner_sessions',
    'scanner_verifications',
    'gate_checkins',
    'scanner_festival_dates'
  ];
  v_rls boolean;
  v_role text;
  v_fn_oid oid;
  v_prosecdef boolean;
  v_proconfig text[];
  v_rpc_sigs text[] := ARRAY[
    'public.rpc_admin_create_scanner_operator(text, text, text, text, text)',
    'public.rpc_admin_list_scanner_operators()',
    'public.rpc_admin_set_scanner_operator_status(uuid, text, text, text)',
    'public.rpc_admin_list_scanner_checkins(integer)',
    'public.rpc_scanner_login(text, text, text)',
    'public.rpc_scanner_logout(text)',
    'public.rpc_scanner_session_info(text)',
    'public.rpc_scanner_verify_pass(text, text, text, integer)',
    'public.rpc_scanner_confirm_checkin(text, text)'
  ];
  v_sig text;
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    SELECT c.relrowsecurity
      INTO v_rls
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = v_tbl;

    IF v_rls IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'SECURITY ASSERTION FAILED: RLS not enabled on public.%', v_tbl;
    END IF;

    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
        IF has_table_privilege(v_role, format('public.%I', v_tbl), 'SELECT')
           OR has_table_privilege(v_role, format('public.%I', v_tbl), 'INSERT')
           OR has_table_privilege(v_role, format('public.%I', v_tbl), 'UPDATE')
           OR has_table_privilege(v_role, format('public.%I', v_tbl), 'DELETE') THEN
          RAISE EXCEPTION 'SECURITY ASSERTION FAILED: Role % still has table privileges on public.%', v_role, v_tbl;
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  FOREACH v_sig IN ARRAY v_rpc_sigs LOOP
    v_fn_oid := to_regprocedure(v_sig);
    IF v_fn_oid IS NULL THEN
      RAISE EXCEPTION 'SECURITY ASSERTION FAILED: Missing RPC %', v_sig;
    END IF;
    SELECT prosecdef, proconfig
      INTO v_prosecdef, v_proconfig
      FROM pg_proc
     WHERE oid = v_fn_oid;
    IF v_prosecdef IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'SECURITY ASSERTION FAILED: % is not SECURITY DEFINER', v_sig;
    END IF;
    IF v_proconfig IS NULL OR NOT EXISTS (
      SELECT 1 FROM unnest(v_proconfig) cfg WHERE cfg LIKE 'search_path=public,%'
    ) THEN
      RAISE EXCEPTION 'SECURITY ASSERTION FAILED: % does not pin search_path', v_sig;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
        IF has_function_privilege(v_role, v_fn_oid, 'EXECUTE') THEN
          RAISE EXCEPTION 'SECURITY ASSERTION FAILED: Role % must not execute %', v_role, v_sig;
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END
$$;

COMMIT;
