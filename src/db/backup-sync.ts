import type { Pool, PoolClient } from 'pg';
import { getBackupPool, getDbModeInfo, primaryPool } from './index.ts';
import { ensureCaTableOnConnection } from './ca.ts';

interface TableSpec {
  name: string;
  pk: string;
  hasSerial: boolean;
  columns: readonly string[];
}

// Ordered parent -> child so foreign keys always exist before inserting child rows.
const SYNC_TABLES: readonly TableSpec[] = [
  {
    name: 'users',
    pk: 'id',
    hasSerial: true,
    columns: [
      'id',
      'uid',
      'email',
      'display_name',
      'role',
      'active',
      'allowed_pages',
      'granted_by',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'access_requests',
    pk: 'id',
    hasSerial: true,
    columns: [
      'id',
      'uid',
      'email',
      'display_name',
      'note',
      'status',
      'reviewed_by',
      'reviewed_at',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'site_sections',
    pk: 'key',
    hasSerial: false,
    columns: ['key', 'data', 'updated_by', 'updated_at'],
  },
  {
    name: 'audit_logs',
    pk: 'id',
    hasSerial: true,
    columns: ['id', 'actor_email', 'actor_uid', 'action', 'target', 'details', 'created_at'],
  },
  {
    name: 'gate_code_pairs',
    pk: 'id',
    hasSerial: true,
    columns: [
      'id',
      'label',
      'salt',
      'code1_hash',
      'code2_hash',
      'code1_hint',
      'code2_hint',
      'status',
      'expires_at',
      'created_by',
      'revoked_by',
      'revoked_at',
      'created_at',
    ],
  },
  {
    name: 'gate_sessions',
    pk: 'id',
    hasSerial: true,
    columns: [
      'id',
      'session_id',
      'code_pair_id',
      'volunteer_name',
      'status',
      'expires_at',
      'last_seen_at',
      'closed_at',
      'created_at',
    ],
  },
  {
    name: 'participants',
    pk: 'id',
    hasSerial: true,
    columns: [
      'id',
      'ticket_id',
      'reg_id',
      'owner_uid',
      'participant_name',
      'institution_name',
      'class_batch',
      'email',
      'phone',
      'segments',
      'payment_method',
      'trx_id',
      'team_members',
      'status',
      'qr_jti',
      'qr_revoked',
      'ticket_email_sent_at',
      'scanned_at',
      'scanned_by',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'naf9_registrations',
    pk: 'id',
    hasSerial: true,
    columns: [
      'id',
      'reg_id',
      'owner_uid',
      'owner_email',
      'participant_name',
      'institution_name',
      'class_batch',
      'phone',
      'segment_id',
      'segment_title',
      'segment_category',
      'amount',
      'payment_method',
      'sender_number',
      'trx_id',
      'team_members',
      'status',
      'rejection_reason',
      'ticket_id',
      'ticket_email_sent_at',
      'verified_by',
      'verified_at',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'naf9_submissions',
    pk: 'id',
    hasSerial: true,
    columns: [
      'id',
      'registration_id',
      'owner_uid',
      'kind',
      'file_name',
      'mime_type',
      'file_size',
      'file_data',
      'drive_url',
      'drive_file_id',
      'direct_view_url',
      'created_at',
    ],
  },
  {
    name: 'payment_methods',
    pk: 'id',
    hasSerial: true,
    columns: [
      'id',
      'code',
      'name',
      'account_number',
      'account_type',
      'instructions',
      'require_trx_id',
      'trx_min_len',
      'trx_max_len',
      'trx_regex',
      'trx_placeholder',
      'enabled',
      'sort_order',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'ca_registrations',
    pk: 'id',
    hasSerial: true,
    columns: [
      'id',
      'owner_uid',
      'owner_email',
      'full_name',
      'institution_name',
      'institution_code',
      'institution_norm',
      'branch',
      'educational_level',
      'class_name',
      'roll_no',
      'phone',
      'whatsapp_number',
      'facebook_url',
      'instagram_url',
      'social_followers',
      'previous_experience',
      'ca_achievement',
      'estimated_participants',
      'institutional_clubs',
      'extra_curricular_activities',
      'obac_member_ref',
      'acknowledged',
      'acknowledged_at',
      'custom_answers',
      'photo_data',
      'photo_mime',
      'photo_file_id',
      'photo_url',
      'photo_direct_url',
      'photo_file_name',
      'photo_file_size',
      'ca_code',
      'referral_count',
      'total_points',
      'status',
      'email_sent_at',
      'ca_selection_email_sent_at',
      'selected_by',
      'selected_at',
      'created_at',
      'updated_at',
    ],
  },
];

// JSONB columns need explicit JSON.stringify when passing through node-pg parameters.
const JSONB_COLUMNS = new Set(['allowed_pages', 'data', 'segments', 'custom_answers']);

export interface BackupSyncStatus {
  primary: 'supabase' | 'cloudsql';
  backupConfigured: boolean;
  state: 'idle' | 'syncing' | 'ok' | 'error';
  lastSyncAt: string | null;
  lastError: string | null;
  lastCounts: Record<string, number>;
  autoSyncIntervalMinutes: number;
}

const syncState: {
  state: 'idle' | 'syncing' | 'ok' | 'error';
  lastSyncAt: string | null;
  lastError: string | null;
  lastCounts: Record<string, number>;
} = {
  state: 'idle',
  lastSyncAt: null,
  lastError: null,
  lastCounts: {},
};

let activeSyncPromise: Promise<BackupSyncStatus> | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let intervalTimer: ReturnType<typeof setInterval> | null = null;
const AUTO_SYNC_INTERVAL_MS = 10 * 60 * 1000;

function serializeCell(col: string, val: unknown): unknown {
  if (val === undefined) return null;
  if (val === null) return null;
  if (JSONB_COLUMNS.has(col)) return JSON.stringify(val);
  return val;
}

async function getPublicColumnMap(runner: {
  query: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>;
}): Promise<Map<string, Set<string>>> {
  const { rows } = await runner.query(`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
  `);
  const map = new Map<string, Set<string>>();
  for (const r of rows) {
    const t = String(r['table_name'] || '');
    const c = String(r['column_name'] || '');
    if (!t || !c) continue;
    let set = map.get(t);
    if (!set) {
      set = new Set<string>();
      map.set(t, set);
    }
    set.add(c);
  }
  return map;
}

async function copyTableRows(
  source: Pool,
  destClient: PoolClient,
  spec: TableSpec,
  columns: readonly string[],
  mode: 'mirror' | 'seed',
): Promise<{ count: number; ids: Array<number | string> }> {
  const colList = columns.map((c) => `"${c}"`).join(', ');
  const { rows } = await source.query(`SELECT ${colList} FROM "${spec.name}"`);
  const ids: Array<number | string> = [];

  const updateCols = columns.filter((c) => c !== spec.pk);
  const conflictClause =
    mode === 'mirror' && updateCols.length > 0
      ? `ON CONFLICT ("${spec.pk}") DO UPDATE SET ${updateCols.map((c) => `"${c}" = EXCLUDED."${c}"`).join(', ')}`
      : `ON CONFLICT DO NOTHING`;

  const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
  const upsertSql = `INSERT INTO "${spec.name}" (${colList}) VALUES (${placeholders}) ${conflictClause}`;

  for (const row of rows) {
    ids.push(row[spec.pk] as number | string);
    const values = columns.map((c) => serializeCell(c, row[c]));
    await destClient.query(upsertSql, values);
  }

  return { count: rows.length, ids };
}

async function syncSequence(destClient: PoolClient, spec: TableSpec): Promise<void> {
  if (!spec.hasSerial) return;
  await destClient.query(
    `SELECT CASE
       WHEN pg_get_serial_sequence($1, $2) IS NOT NULL THEN
         setval(
           pg_get_serial_sequence($1, $2),
           COALESCE((SELECT MAX("${spec.pk}") FROM "${spec.name}"), 1),
           EXISTS (SELECT 1 FROM "${spec.name}")
         )
       ELSE 1
     END`,
    [`public.${spec.name}`, spec.pk],
  );
}

async function pruneDeletedRows(
  destClient: PoolClient,
  spec: TableSpec,
  keepIds: Array<number | string>,
): Promise<void> {
  if (keepIds.length === 0) {
    await destClient.query(`DELETE FROM "${spec.name}"`);
    return;
  }
  const cast = spec.hasSerial ? 'int[]' : 'text[]';
  await destClient.query(`DELETE FROM "${spec.name}" WHERE NOT ("${spec.pk}" = ANY($1::${cast}))`, [
    keepIds,
  ]);
}

function sanitizeDbError(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Backup sync failed.';
  // Never echo connection strings or credentials to the client UI
  return raw.replace(/postgres(?:ql)?:\/\/\S+/gi, '[database-url]').slice(0, 260);
}

export function getBackupStatus(): BackupSyncStatus {
  const info = getDbModeInfo();
  return {
    primary: info.primary,
    backupConfigured: info.backupConfigured,
    state: syncState.state,
    lastSyncAt: syncState.lastSyncAt,
    lastError: syncState.lastError,
    lastCounts: { ...syncState.lastCounts },
    autoSyncIntervalMinutes: AUTO_SYNC_INTERVAL_MS / 60000,
  };
}

/**
 * Strictly ONE-WAY mirror: Supabase (primary) -> Cloud SQL (backup).
 * Safe to call concurrently; duplicate calls join the active sync.
 */
export function runOneWayBackupSync(): Promise<BackupSyncStatus> {
  const backupPool = getBackupPool();
  const info = getDbModeInfo();
  if (info.primary !== 'supabase' || !backupPool) {
    return Promise.resolve(getBackupStatus());
  }
  if (activeSyncPromise) return activeSyncPromise;

  syncState.state = 'syncing';
  syncState.lastError = null;

  activeSyncPromise = (async () => {
    const destClient = await backupPool.connect();
    const counts: Record<string, number> = {};
    const keepMap = new Map<string, Array<number | string>>();
    const syncedSpecs: TableSpec[] = [];
    try {
      await ensureCaTableOnConnection(primaryPool).catch(() => false);
      await ensureCaTableOnConnection(destClient).catch(() => false);
      const [srcColsMap, dstColsMap] = await Promise.all([
        getPublicColumnMap(primaryPool),
        getPublicColumnMap(destClient),
      ]);

      await destClient.query('BEGIN');
      for (const spec of SYNC_TABLES) {
        const srcCols = srcColsMap.get(spec.name);
        const dstCols = dstColsMap.get(spec.name);
        if (!srcCols || !dstCols) {
          continue;
        }
        const commonCols = spec.columns.filter((c) => srcCols.has(c) && dstCols.has(c));
        if (!commonCols.includes(spec.pk)) {
          continue;
        }
        const res = await copyTableRows(primaryPool, destClient, spec, commonCols, 'mirror');
        counts[spec.name] = res.count;
        keepMap.set(spec.name, res.ids);
        syncedSpecs.push(spec);
      }
      // Prune removed rows in reverse order so child FKs are removed before parents.
      for (const spec of [...syncedSpecs].reverse()) {
        await pruneDeletedRows(destClient, spec, keepMap.get(spec.name) || []);
        await syncSequence(destClient, spec);
      }
      await destClient.query('COMMIT');
      syncState.state = 'ok';
      syncState.lastSyncAt = new Date().toISOString();
      syncState.lastError = null;
      syncState.lastCounts = counts;
    } catch (err) {
      await destClient.query('ROLLBACK').catch(() => {});
      syncState.state = 'error';
      syncState.lastError = sanitizeDbError(err);
      console.error('One-way backup sync failed:', syncState.lastError);
    } finally {
      destClient.release();
      activeSyncPromise = null;
    }
    return getBackupStatus();
  })();

  return activeSyncPromise;
}

/**
 * Safe one-time seed: Cloud SQL -> Supabase using ON CONFLICT DO NOTHING
 * so existing rows already in Supabase are never overwritten.
 */
export async function importExistingCloudSqlToSupabase(): Promise<{
  ok: boolean;
  counts: Record<string, number>;
}> {
  const backupPool = getBackupPool();
  const info = getDbModeInfo();
  if (info.primary !== 'supabase' || !backupPool) {
    throw new Error('Add SUPABASE_DATABASE_URL in server secrets first to enable Supabase primary.');
  }
  const destClient = await primaryPool.connect();
  const counts: Record<string, number> = {};
  try {
    await ensureCaTableOnConnection(backupPool).catch(() => false);
    await ensureCaTableOnConnection(destClient).catch(() => false);
    const [srcColsMap, dstColsMap] = await Promise.all([
      getPublicColumnMap(backupPool),
      getPublicColumnMap(destClient),
    ]);

    await destClient.query('BEGIN');
    for (const spec of SYNC_TABLES) {
      const srcCols = srcColsMap.get(spec.name);
      const dstCols = dstColsMap.get(spec.name);
      if (!srcCols || !dstCols) {
        continue;
      }
      const commonCols = spec.columns.filter((c) => srcCols.has(c) && dstCols.has(c));
      if (!commonCols.includes(spec.pk)) {
        continue;
      }
      const res = await copyTableRows(backupPool, destClient, spec, commonCols, 'seed');
      counts[spec.name] = res.count;
      await syncSequence(destClient, spec);
    }
    await destClient.query('COMMIT');
    return { ok: true, counts };
  } catch (err) {
    await destClient.query('ROLLBACK').catch(() => {});
    throw new Error(sanitizeDbError(err));
  } finally {
    destClient.release();
  }
}

/**
 * Debounced trigger called after important writes so Cloud SQL stays mirrored
 * quietly in the background without ever slowing down API responses.
 */
export function scheduleBackupSync(delayMs = 15000): void {
  const info = getDbModeInfo();
  if (info.primary !== 'supabase' || !info.backupConfigured) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runOneWayBackupSync();
  }, delayMs);
}

export function startBackupSyncScheduler(): void {
  const info = getDbModeInfo();
  if (info.primary !== 'supabase' || !info.backupConfigured) return;
  if (intervalTimer) return;
  // Run initial mirror shortly after startup, then every 10 minutes.
  scheduleBackupSync(20000);
  intervalTimer = setInterval(() => {
    void runOneWayBackupSync();
  }, AUTO_SYNC_INTERVAL_MS);
  intervalTimer.unref?.();
}
