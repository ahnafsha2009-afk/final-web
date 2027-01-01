import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPrimaryPool: Pool | undefined;
}

export const usingSupabasePrimary = false;

export const createPool = (): Pool => {
  if (!global._postgresPrimaryPool) {
    const rawMax = Number(process.env['SQL_POOL_MAX']);
    const defaultMax = process.env['VERCEL'] ? 10 : 20;
    const poolMax = Number.isFinite(rawMax) ? Math.max(5, Math.min(30, Math.round(rawMax))) : defaultMax;
    global._postgresPrimaryPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: poolMax,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
      statement_timeout: 15_000,
      query_timeout: 15_000,
      application_name: 'naf9_app',
    });
    global._postgresPrimaryPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPrimaryPool;
};

export const primaryPool = createPool();
export const db = drizzle(primaryPool, { schema });

export function isPgAuthError(err: unknown): boolean {
  const candidates: unknown[] = [err];
  if (err && typeof err === 'object' && 'cause' in err) {
    candidates.push((err as { cause?: unknown }).cause);
  }
  for (const item of candidates) {
    const code =
      item && typeof item === 'object' && 'code' in item
        ? String((item as { code?: unknown }).code || '')
        : '';
    const msg = item instanceof Error ? item.message : String(item ?? '');
    if (code === '28P01' || code === '28000' || /password authentication failed/i.test(msg)) {
      return true;
    }
  }
  return false;
}

export function getSafeDbTargetLabel(): string {
  return `cloudsql:${process.env['SQL_USER'] || 'user'}@${process.env['SQL_HOST'] || 'host'}/${process.env['SQL_DB_NAME'] || 'db'}`;
}

export function getDbModeInfo() {
  return {
    primary: 'cloudsql' as const,
  };
}

let ensureTicketColsPromise: Promise<void> | null = null;

export async function ensureTicketSecurityColumns(): Promise<void> {
  if (ensureTicketColsPromise) return ensureTicketColsPromise;
  ensureTicketColsPromise = (async () => {
    try {
      await primaryPool.query(`
        DO $$
        BEGIN
          IF to_regclass('public.participants') IS NOT NULL THEN
            ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "qr_jti" text;
            ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "qr_revoked" boolean NOT NULL DEFAULT false;
            ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "ticket_email_sent_at" timestamptz;
            CREATE UNIQUE INDEX IF NOT EXISTS "uq_participants_qr_jti" ON "participants" ("qr_jti");
          END IF;
          IF to_regclass('public.naf9_registrations') IS NOT NULL THEN
            ALTER TABLE "naf9_registrations" ADD COLUMN IF NOT EXISTS "ticket_email_sent_at" timestamptz;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          NULL;
        END
        $$;
      `);
    } catch {
      /* ignore if role lacks DDL privileges */
    }
  })();
  return ensureTicketColsPromise;
}
