import fs from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPrimaryPool: Pool | undefined;
  var _postgresBackupPool: Pool | undefined;
}

const supabaseUrl = (process.env['SUPABASE_DATABASE_URL'] || process.env['DATABASE_URL'] || '').trim();
const hasCloudSqlEnv = Boolean(
  process.env['SQL_HOST'] &&
    process.env['SQL_USER'] &&
    process.env['SQL_PASSWORD'] &&
    process.env['SQL_DB_NAME'],
);

export const usingSupabasePrimary = Boolean(supabaseUrl);
export const hasCloudSqlBackup = usingSupabasePrimary && hasCloudSqlEnv;

let warnedInsecureTls = false;

function decodeBase64CaCert(rawEnvValue: string | undefined): string | undefined {
  const trimmed = (rawEnvValue || '').trim().replace(/\s+/g, '');
  if (!trimmed) return undefined;
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    if (decoded.includes('BEGIN CERTIFICATE')) {
      return decoded;
    }
  } catch {
    /* ignore invalid base64 */
  }
  return undefined;
}

function resolveCaCertificate(rawEnvValue: string | undefined, envName?: string): string | undefined {
  const trimmed = (rawEnvValue || '').trim();
  if (!trimmed) return undefined;
  if (envName && envName.endsWith('_BASE64')) {
    return decodeBase64CaCert(trimmed);
  }
  if (trimmed.includes('BEGIN CERTIFICATE')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  try {
    if (fs.existsSync(trimmed)) {
      return fs.readFileSync(trimmed, 'utf8');
    }
  } catch {
    /* ignore unreadable path */
  }
  return undefined;
}

function buildPostgresSslOption(
  connectionString: string,
  caEnvNames: readonly string[],
  label: string,
): false | { rejectUnauthorized: boolean; ca?: string } {
  const isLocal = /@(localhost|127\.0\.0\.1)(:|\/)/i.test(connectionString);
  if (isLocal) return false;

  for (const name of caEnvNames) {
    const ca = resolveCaCertificate(process.env[name], name);
    if (ca) {
      return { rejectUnauthorized: true, ca };
    }
  }

  const isProd = process.env['NODE_ENV'] === 'production';
  const strictEnv = (process.env['DB_SSL_REJECT_UNAUTHORIZED'] || '').trim().toLowerCase();
  if (strictEnv === 'true' || strictEnv === '1') {
    if (!warnedInsecureTls && isProd) {
      warnedInsecureTls = true;
      console.warn(
        `[${label}] TLS CA certificate not configured; relying on system trust store with rejectUnauthorized=true (recommended: set SUPABASE_SSL_CA_BASE64 or SUPABASE_DB_CA_CERT).`,
      );
    }
    return { rejectUnauthorized: true };
  }

  if (isProd) {
    if (strictEnv === 'false' || strictEnv === '0') {
      if (!warnedInsecureTls) {
        warnedInsecureTls = true;
        console.error(
          `[${label}] SECURITY WARNING: Production DB TLS certificate verification is explicitly disabled via DB_SSL_REJECT_UNAUTHORIZED=${strictEnv}. Provide SUPABASE_SSL_CA_BASE64 or SUPABASE_DB_CA_CERT.`,
        );
      }
      return { rejectUnauthorized: false };
    }
    if (!warnedInsecureTls) {
      warnedInsecureTls = true;
      console.error(
        `[${label}] SECURITY WARNING: Production SSL CA certificate not configured. Enforcing rejectUnauthorized=true by default; set SUPABASE_SSL_CA_BASE64 or SUPABASE_DB_CA_CERT to pin your provider CA.`,
      );
    }
    return { rejectUnauthorized: true };
  }

  if (!warnedInsecureTls) {
    warnedInsecureTls = true;
    console.warn(
      `[${label}] TLS CA certificate not configured (set SUPABASE_SSL_CA_BASE64, SUPABASE_DB_CA_CERT, or DB_SSL_REJECT_UNAUTHORIZED=true to enforce full certificate verification).`,
    );
  }
  return { rejectUnauthorized: false };
}

const isServerless = Boolean(process.env['VERCEL'] || process.env['AWS_LAMBDA_FUNCTION_NAME']);

function buildCloudSqlPool(): Pool {
  const sqlHost = (process.env['SQL_HOST'] || '').trim();
  const ca = resolveCaCertificate(process.env['SQL_SSL_CA_CERT'] || process.env['PG_SSL_CA_CERT']);
  const isLocalHost = sqlHost === '127.0.0.1' || sqlHost === 'localhost' || sqlHost.startsWith('/');
  const ssl: false | { rejectUnauthorized: boolean; ca?: string } = ca
    ? { rejectUnauthorized: true, ca }
    : isLocalHost
      ? false
      : (process.env['DB_SSL_REJECT_UNAUTHORIZED'] || '').trim().toLowerCase() === 'true'
        ? { rejectUnauthorized: true }
        : false;

  const pool = new Pool({
    host: process.env['SQL_HOST'],
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
    ssl,
    max: isServerless ? 3 : 10,
    idleTimeoutMillis: isServerless ? 10000 : 30000,
    connectionTimeoutMillis: 15000,
    allowExitOnIdle: isServerless,
  });
  pool.on('error', (err) => {
    console.error('Unexpected error on idle Cloud SQL pool client:', err);
  });
  return pool;
}

function buildSupabasePool(connectionString: string): Pool {
  const pool = new Pool({
    connectionString,
    ssl: buildPostgresSslOption(
      connectionString,
      ['SUPABASE_SSL_CA_BASE64', 'SUPABASE_DB_CA_CERT', 'PG_SSL_CA_CERT', 'PGSSLROOTCERT'],
      'SupabasePool',
    ),
    max: isServerless ? 3 : 10,
    idleTimeoutMillis: isServerless ? 10000 : 30000,
    connectionTimeoutMillis: 15000,
    allowExitOnIdle: isServerless,
  });
  pool.on('error', (err) => {
    console.error('Unexpected error on idle Supabase pool client:', err);
  });
  return pool;
}

export const createPool = (): Pool => {
  if (!global._postgresPrimaryPool) {
    global._postgresPrimaryPool = usingSupabasePrimary
      ? buildSupabasePool(supabaseUrl)
      : buildCloudSqlPool();
  }
  return global._postgresPrimaryPool;
};

// Strictly reserved for one-way Supabase -> Cloud SQL mirror sync (never used for app writes).
export const getBackupPool = (): Pool | null => {
  if (!hasCloudSqlBackup) return null;
  if (!global._postgresBackupPool) {
    global._postgresBackupPool = buildCloudSqlPool();
  }
  return global._postgresBackupPool;
};

export const primaryPool = createPool();
export const db = drizzle(primaryPool, { schema });

export function getDbModeInfo() {
  return {
    primary: usingSupabasePrimary ? ('supabase' as const) : ('cloudsql' as const),
    backupConfigured: hasCloudSqlBackup,
    backupTarget: hasCloudSqlBackup ? ('cloudsql' as const) : null,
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
      /* ignore if role lacks DDL privileges (e.g., restricted sandbox) */
    }
  })();
  return ensureTicketColsPromise;
}
