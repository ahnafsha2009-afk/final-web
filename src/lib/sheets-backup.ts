import crypto from 'node:crypto';
import net from 'node:net';
import { buildCaExportSnapshotAdmin } from '../db/ca.ts';

export interface SheetsBackupSyncStatus {
  configured: boolean;
  state: 'idle' | 'syncing' | 'ok' | 'error';
  lastSyncAt: string | null;
  lastError: string | null;
  lastRowCount: number;
}

const state: {
  state: 'idle' | 'syncing' | 'ok' | 'error';
  lastSyncAt: string | null;
  lastError: string | null;
  lastRowCount: number;
} = {
  state: 'idle',
  lastSyncAt: null,
  lastError: null,
  lastRowCount: 0,
};

let activePromise: Promise<SheetsBackupSyncStatus> | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let outdatedBackoffUntil = 0;

const OUTDATED_BACKOFF_MS = 30 * 60 * 1000;
const OUTDATED_DEPLOYMENT_MSG =
  'Deployed Google Apps Script Web App is missing the CA Sheets backup handler. Copy the latest docs/gas-upload-webapp.gs into Apps Script, set CA_BACKUP_SHEET_ID in Script Properties, and deploy a New version.';
const SHEETS_SCOPE_MISSING_MSG =
  'Apps Script lacks Google Sheets permission. In Apps Script Editor, copy latest docs/gas-upload-webapp.gs, select authorizeBackupPermissions and click Run -> Review permissions -> Allow, then Deploy -> Manage deployments -> Edit -> New version.';

function isOutdatedDeploymentError(msg: string): boolean {
  return /missing upload authorization token/i.test(msg);
}

function isMissingSheetsScopeError(msg: string): boolean {
  return /auth\/spreadsheets|SpreadsheetApp\.openById/i.test(msg);
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower === 'metadata.google.internal' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipVer = net.isIP(lower);
  if (ipVer === 4) {
    const parts = lower.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n))) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  } else if (ipVer === 6) {
    if (lower === '::1' || lower === '::' || lower.startsWith('fe80') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true;
    }
  }
  return false;
}

function sanitizeSheetBackupCell(val: unknown): string {
  const s = String(val ?? '');
  if (!s) return '';
  if (/^[\s\u00A0]*[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function getSheetsWebhookConfig(): { enabled: boolean; url: string; secret: string } {
  const dedicatedUrl = (process.env['GAS_SHEETS_WEBHOOK_URL'] || '').trim();
  const fallbackUploadUrl = (process.env['GAS_UPLOAD_URL'] || '').trim();
  const rawUrl = dedicatedUrl || fallbackUploadUrl;
  const secret = (process.env['GAS_SHEETS_SECRET'] || process.env['GAS_UPLOAD_SECRET'] || '').trim();

  if (!rawUrl || !secret) {
    return { enabled: false, url: '', secret: '' };
  }

  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      isPrivateOrBlockedHost(parsed.hostname)
    ) {
      return { enabled: false, url: '', secret: '' };
    }
    return { enabled: true, url: parsed.toString(), secret };
  } catch {
    return { enabled: false, url: '', secret: '' };
  }
}

function createBackupSyncToken(secret: string): string {
  const now = Date.now();
  const claims = {
    v: 1,
    scope: 'ca_sheets_backup',
    iat: now,
    exp: now + 5 * 60 * 1000,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(payloadB64, 'utf8').digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

export function getSheetsBackupStatus(): SheetsBackupSyncStatus {
  const cfg = getSheetsWebhookConfig();
  return {
    configured: cfg.enabled,
    state: state.state,
    lastSyncAt: state.lastSyncAt,
    lastError: state.lastError,
    lastRowCount: state.lastRowCount,
  };
}

/**
 * Strictly one-way backup sync: PostgreSQL/Supabase -> Google Sheets backup webhook.
 * Never reads from Sheets and never mutates live DB records.
 */
export function runOneWayCaSheetsBackupSync(options?: { background?: boolean }): Promise<SheetsBackupSyncStatus> {
  const cfg = getSheetsWebhookConfig();
  if (!cfg.enabled) {
    return Promise.resolve(getSheetsBackupStatus());
  }
  if (options?.background && Date.now() < outdatedBackoffUntil) {
    return Promise.resolve(getSheetsBackupStatus());
  }
  if (activePromise) return activePromise;

  state.state = 'syncing';
  state.lastError = null;

  activePromise = (async () => {
    try {
      const snapshot = await buildCaExportSnapshotAdmin();
      const syncToken = createBackupSyncToken(cfg.secret);
      const controller = new AbortController();
      const safeHeaders = snapshot.headers.map((h) => sanitizeSheetBackupCell(h));
      const safeRows = snapshot.rows.map((row) =>
        Array.isArray(row) ? row.map((cell) => sanitizeSheetBackupCell(cell)) : [],
      );
      const timeout = setTimeout(() => controller.abort(), 20_000);
      try {
        const res = await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'sync_ca_backup',
            syncToken,
            generatedAt: new Date().toISOString(),
            headers: safeHeaders,
            rows: safeRows,
          }),
          signal: controller.signal,
        });
        const text = await res.text();
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(text) as Record<string, unknown>;
        } catch {
          throw new Error(`Sheets webhook returned non-JSON (HTTP ${res.status}).`);
        }
        if (!res.ok || body['ok'] !== true) {
          const msg =
            typeof body['error'] === 'string' && body['error'].trim()
              ? body['error'].trim()
              : `Sheets backup failed (HTTP ${res.status}).`;
          if (isOutdatedDeploymentError(msg) || isMissingSheetsScopeError(msg)) {
            const friendly = isMissingSheetsScopeError(msg)
              ? SHEETS_SCOPE_MISSING_MSG
              : OUTDATED_DEPLOYMENT_MSG;
            const wasBackedOff = Date.now() < outdatedBackoffUntil;
            outdatedBackoffUntil = Date.now() + OUTDATED_BACKOFF_MS;
            state.state = 'error';
            state.lastError = friendly;
            if (!wasBackedOff) {
              console.warn('One-way CA Sheets backup skipped:', friendly);
            }
            return getSheetsBackupStatus();
          }
          throw new Error(msg);
        }
      } finally {
        clearTimeout(timeout);
      }

      outdatedBackoffUntil = 0;
      state.state = 'ok';
      state.lastSyncAt = new Date().toISOString();
      state.lastError = null;
      state.lastRowCount = snapshot.total;
    } catch (err) {
      state.state = 'error';
      state.lastError = (err instanceof Error ? err.message : 'Sheets backup failed.').slice(0, 240);
      console.error('One-way CA Sheets backup sync failed:', state.lastError);
    } finally {
      activePromise = null;
    }
    return getSheetsBackupStatus();
  })();

  return activePromise;
}

export function scheduleCaSheetsBackupSync(delayMs = 5000): void {
  const cfg = getSheetsWebhookConfig();
  if (!cfg.enabled) return;
  if (Date.now() < outdatedBackoffUntil) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runOneWayCaSheetsBackupSync({ background: true });
  }, delayMs);
}
