import { eq } from 'drizzle-orm';
import { db, primaryPool } from './index.ts';
import { participants, type ScannerEntryScope, type ScannerOperatorStatus } from './schema.ts';
import { isSignedQrPayload, verifyQrPayload } from '../lib/qr-sign.ts';

const MAX_QR_LENGTH = 512;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ScannerMigrationMissingError extends Error {
  readonly code = 'SCANNER_SCHEMA_MISSING';
  constructor() {
    super(
      'Multi-operator scanner migration has not been run yet. Execute supabase/migration_multi_operator_scanner_prod.sql in Supabase SQL Editor.',
    );
    this.name = 'ScannerMigrationMissingError';
  }
}

function isMissingMigrationError(err: unknown): boolean {
  const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } } | null;
  const code = e?.code || e?.cause?.code || '';
  const msg = String(e?.message || e?.cause?.message || '').toLowerCase();
  return (
    code === '42883' || // undefined_function
    code === '42P01' || // undefined_table
    msg.includes('rpc_scanner_') && msg.includes('does not exist') ||
    msg.includes('rpc_admin_') && msg.includes('does not exist')
  );
}

function rethrowIfSchemaMissing(err: unknown): never {
  if (isMissingMigrationError(err)) {
    throw new ScannerMigrationMissingError();
  }
  throw err;
}

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value.trim());
}

export interface CreatedScannerOperatorResult {
  id: string;
  scanner_id: string;
  operator_name: string;
  gate_location: string;
  status: ScannerOperatorStatus;
  pin: string; // returned ONLY ONCE at creation
  created_at: string;
}

export interface ScannerOperatorSummary {
  id: string;
  scanner_id: string;
  operator_name: string;
  gate_location: string;
  status: ScannerOperatorStatus;
  failed_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  last_scan_at: string | null;
  created_by: string;
  revoked_at: string | null;
  revoked_reason: string;
  created_at: string;
  updated_at: string;
  total_scans: number;
  active_sessions: number;
}

export interface ScannerCheckinRow {
  id: string;
  ticket_id: string;
  entry_scope: ScannerEntryScope;
  entry_date: string;
  gate_location: string;
  scanner_operator_id: string | null;
  operator_code: string;
  operator_name: string;
  checked_in_at: string;
  participant_name: string;
  institution_name: string;
}

export async function createScannerOperatorAdmin(input: {
  operatorName: string;
  gateLocation: string;
  createdBy: string;
  customScannerId?: string;
  customPin?: string;
}): Promise<CreatedScannerOperatorResult> {
  try {
    const res = await primaryPool.query<{ result: CreatedScannerOperatorResult }>(
      `SELECT public.rpc_admin_create_scanner_operator($1, $2, $3, $4, $5) AS result`,
      [
        input.operatorName.trim(),
        input.gateLocation.trim(),
        input.createdBy.trim(),
        input.customScannerId?.trim() || null,
        input.customPin?.trim() || null,
      ],
    );
    return res.rows[0]!.result;
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}

export async function listScannerOperatorsAdmin(): Promise<ScannerOperatorSummary[]> {
  try {
    const res = await primaryPool.query<{ result: ScannerOperatorSummary[] }>(
      `SELECT public.rpc_admin_list_scanner_operators() AS result`,
    );
    return Array.isArray(res.rows[0]?.result) ? res.rows[0]!.result : [];
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}

export async function setScannerOperatorStatusAdmin(
  operatorId: string,
  status: ScannerOperatorStatus,
  reason: string,
  actorEmail: string,
): Promise<{
  id: string;
  scanner_id: string;
  operator_name: string;
  gate_location: string;
  status: ScannerOperatorStatus;
  revoked_at: string | null;
  revoked_reason: string;
}> {
  if (!isValidUuid(operatorId)) {
    throw new Error('Invalid operator ID.');
  }
  try {
    const res = await primaryPool.query<{
      result: {
        id: string;
        scanner_id: string;
        operator_name: string;
        gate_location: string;
        status: ScannerOperatorStatus;
        revoked_at: string | null;
        revoked_reason: string;
      };
    }>(`SELECT public.rpc_admin_set_scanner_operator_status($1::uuid, $2, $3, $4) AS result`, [
      operatorId.trim(),
      status,
      reason.trim().slice(0, 240),
      actorEmail.trim(),
    ]);
    return res.rows[0]!.result;
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}

export async function listScannerCheckinsAdmin(limit = 100): Promise<ScannerCheckinRow[]> {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  try {
    const res = await primaryPool.query<{ result: ScannerCheckinRow[] }>(
      `SELECT public.rpc_admin_list_scanner_checkins($1::int) AS result`,
      [safeLimit],
    );
    return Array.isArray(res.rows[0]?.result) ? res.rows[0]!.result : [];
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}

export async function scannerOperatorLogin(
  scannerId: string,
  pin: string,
  userAgent: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const res = await primaryPool.query<{ result: Record<string, unknown> & { status?: number } }>(
      `SELECT public.rpc_scanner_login($1, $2, $3) AS result`,
      [scannerId.trim().toUpperCase(), pin.trim(), userAgent.slice(0, 240)],
    );
    const payload = res.rows[0]?.result || { ok: false, status: 500, error: 'Login failed.' };
    const status = Number(payload.status) || (payload['ok'] ? 200 : 401);
    return { status, body: payload };
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}

export async function scannerOperatorLogout(sessionToken: string): Promise<void> {
  try {
    await primaryPool.query(`SELECT public.rpc_scanner_logout($1)`, [sessionToken.trim()]);
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}

export async function scannerOperatorSessionInfo(
  sessionToken: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const res = await primaryPool.query<{ result: Record<string, unknown> & { status?: number } }>(
      `SELECT public.rpc_scanner_session_info($1) AS result`,
      [sessionToken.trim()],
    );
    const payload = res.rows[0]?.result || { ok: false, status: 401, code: 'UNAUTHORIZED' };
    const status = Number(payload.status) || (payload['ok'] ? 200 : 401);
    return { status, body: payload };
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}

/**
 * Step 1 of two-step QR scan flow:
 * - Strictly requires an HMAC-signed QR payload (`N9P2.` or `N9P1.`), length <= 512 chars.
 * - Manual ticket ID lookup is strictly disabled for operators.
 * - entry_date (Asia/Dhaka) and gate_location (scanner_operators.gate_location) are ALWAYS derived server-side.
 */
export async function scannerVerifySignedQr(
  sessionToken: string,
  rawQrPayload: string,
  entryScope: ScannerEntryScope,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const cleanQr = rawQrPayload.trim();
  if (!cleanQr || cleanQr.length > MAX_QR_LENGTH) {
    return {
      status: 400,
      body: {
        ok: false,
        outcome: 'invalid',
        code: 'INVALID_QR_LENGTH',
        error: 'QR payload must be between 1 and 512 characters.',
      },
    };
  }

  // Strictly disallow manual ticket ID lookup for operators
  if (!isSignedQrPayload(cleanQr)) {
    return {
      status: 400,
      body: {
        ok: false,
        outcome: 'invalid',
        code: 'SIGNED_QR_REQUIRED',
        error: 'Manual ticket lookup is disabled for gate operators. Scan a valid signed QR pass.',
      },
    };
  }

  // Throws QrSigningConfigError (handled as 503) if QR_HMAC_SECRET is missing
  const verified = verifyQrPayload(cleanQr);
  if (!verified.valid) {
    return {
      status: 400,
      body: {
        ok: false,
        outcome: 'invalid',
        code: 'INVALID_QR_SIGNATURE',
        error: 'Invalid or tampered QR pass signature.',
      },
    };
  }

  let ticketId = '';
  if (verified.version === 2) {
    const [row] = await db
      .select({ ticketId: participants.ticketId })
      .from(participants)
      .where(eq(participants.qrJti, verified.jti))
      .limit(1);
    if (!row) {
      return {
        status: 404,
        body: {
          ok: false,
          outcome: 'invalid',
          code: 'NOT_FOUND',
          error: 'Ticket not found, revoked, or cancelled.',
        },
      };
    }
    ticketId = row.ticketId;
  } else {
    ticketId = verified.ticketId;
  }

  const safeScope: ScannerEntryScope =
    entryScope === 'daily_entry' ? 'daily_entry' : 'single_festival_entry';

  try {
    const res = await primaryPool.query<{ result: Record<string, unknown> & { status?: number } }>(
      `SELECT public.rpc_scanner_verify_pass($1, $2, $3, $4::int) AS result`,
      [sessionToken.trim(), ticketId, safeScope, cleanQr.length],
    );
    const payload = res.rows[0]?.result || { ok: false, status: 500, error: 'Verification failed.' };
    const status = Number(payload.status) || (payload['ok'] ? 200 : 400);
    return { status, body: payload };
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}

/**
 * Step 2 of two-step QR scan flow:
 * - Consumes single-use 5-minute verification token bound to (session_id, operator_id, ticket_id, entry_scope, gate_location).
 * - Performs atomic check-in returning ENTRY_ALLOWED or ALREADY_ENTERED with scanned_at & operator_name.
 */
export async function scannerConfirmCheckin(
  sessionToken: string,
  verificationToken: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const res = await primaryPool.query<{ result: Record<string, unknown> & { status?: number } }>(
      `SELECT public.rpc_scanner_confirm_checkin($1, $2) AS result`,
      [sessionToken.trim(), verificationToken.trim()],
    );
    const payload = res.rows[0]?.result || { ok: false, status: 500, error: 'Check-in failed.' };
    const status = Number(payload.status) || (payload['ok'] ? 200 : 400);
    return { status, body: payload };
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}
