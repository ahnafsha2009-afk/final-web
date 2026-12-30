import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import QRCode from 'qrcode';
import { ALLOWED_SECTION_KEYS, type SectionKey } from './src/db/schema.ts';
import {
  approveAccessRequest,
  canUserAccessSection,
  createCustomPageAdmin,
  deleteCustomPageAdmin,
  denyAccessRequest,
  getAllSiteSections,
  getCustomPagesRegistry,
  getMyAccessRequest,
  getValidSectionKeys,
  listAccessRequests,
  listAccessUsers,
  listAuditLogs,
  logAuditEvent,
  revokeSubAdmin,
  saveSiteSection,
  submitAccessRequest,
  updateCustomPageMetaAdmin,
  upsertSubAdmin,
} from './src/db/access.ts';
import {
  createParticipantPass,
  ensureParticipantQrJti,
  generateGateCodePair,
  listGateOverview,
  listParticipantsForAdmin,
  lockGateSession,
  lookupGatePassByTicketId,
  revokeGateCodePair,
  revokeParticipantQrAdmin,
  searchGatePasses,
  unlockGateSession,
  verifyActiveGateSession,
  verifyAndCheckInPass,
} from './src/db/gate.ts';
import {
  addNaf9DriveSubmission,
  createNaf9Registration,
  createPaymentMethodAdmin,
  deleteNaf9Submission,
  deletePaymentMethodAdmin,
  deleteRegistrationAdmin,
  getMyNaf9PortalData,
  getSubmissionFileForDownload,
  getVerifiedLensationRegistrationForUpload,
  listAdminPayments,
  listAllPaymentMethodsAdmin,
  listPublicPaymentMethods,
  rejectRegistrationPayment,
  resendRegistrationTicketEmailAdmin,
  resubmitNaf9Payment,
  updatePaymentMethodAdmin,
  updateRegistrationAdmin,
  verifyRegistrationPayment,
} from './src/db/naf9.ts';
import {
  assertSafeUploadMimeType,
  buildStandardizedFileName,
  getGasUploadConfig,
  sanitizeMimeType,
} from './src/lib/drive-upload.ts';
import { createSignedUploadToken } from './src/lib/upload-token.ts';
import {
  buildCaExportSnapshotAdmin,
  CaConflictError,
  getCaPhotoByIdAdmin,
  getCaSettings,
  getMyCaPhoto,
  getMyCaRegistration,
  listCaRegistrationsAdmin,
  registerCampusAmbassador,
  rejectCaRegistrationAdmin,
  resendCaSelectionEmailAdmin,
  saveCaSettings,
  selectCaRegistrationAdmin,
  updateCaFieldsAdmin,
  updateMyCaRegistration,
} from './src/db/ca.ts';
import { buildReadOnlyXlsxBuffer } from './src/lib/xlsx-export.ts';
import {
  getSheetsBackupStatus,
  runOneWayCaSheetsBackupSync,
  scheduleCaSheetsBackupSync,
} from './src/lib/sheets-backup.ts';
import {
  getPublicReferralFieldHints,
  getReferralSettingsAdmin,
  listClubMemberReferralsAdmin,
  recalculateAllReferralPointsAdmin,
  saveReferralSettingsAdmin,
} from './src/db/referrals.ts';
import { QrSigningConfigError, signOpaqueQrJti } from './src/lib/qr-sign.ts';
import {
  requireAuth,
  requireGoogleSignIn,
  requireSuperAdmin,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { requireGateSecret } from './src/middleware/gateAuth.ts';
import { createRateLimiter } from './src/middleware/rateLimit.ts';
import {
  ScannerMigrationMissingError,
  createScannerOperatorAdmin,
  isValidUuid,
  listScannerCheckinsAdmin,
  listScannerOperatorsAdmin,
  scannerConfirmCheckin,
  scannerOperatorLogin,
  scannerOperatorLogout,
  scannerOperatorSessionInfo,
  scannerVerifySignedQr,
  setScannerOperatorStatusAdmin,
} from './src/db/scanner.ts';
import {
  getBackupStatus,
  importExistingCloudSqlToSupabase,
  runOneWayBackupSync,
  scheduleBackupSync,
  startBackupSyncScheduler,
} from './src/db/backup-sync.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProd = process.env['NODE_ENV'] === 'production';
const PORT = Number(process.env['PORT'] || 3000);
const VALID_SECTIONS = new Set<string>(ALLOWED_SECTION_KEYS);

const apiRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 240,
  keyPrefix: 'api_global',
  message: 'Too many requests. Please slow down and try again shortly.',
});

const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 40,
  keyPrefix: 'api_auth',
  message: 'Too many authentication requests. Please wait before trying again.',
});

const caRegisterRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyPrefix: 'ca_reg',
  message: 'Too many Campus Ambassador registration attempts. Please try again later.',
});

const gateRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  keyPrefix: 'gate_api',
  message: 'Gate API rate limit exceeded. Slow down requests and retry shortly.',
});

const gateUnlockRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyPrefix: 'gate_unlock',
  message: 'Too many gate unlock attempts. Wait before trying again.',
});

const scannerLoginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyPrefix: 'scanner_login',
  message: 'Too many scanner login attempts. Please wait before retrying.',
});

const scannerScanRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  keyPrefix: 'scanner_scan',
  message: 'Too many scan requests. Slow down and retry shortly.',
});

const uploadConfigRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyPrefix: 'uploads_config',
  message: 'Too many upload session requests. Please wait a moment and retry.',
});

const naf9WriteRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 30,
  keyPrefix: 'naf9_write',
  message: 'Too many registration or submission requests. Please try again shortly.',
});

const PUBLIC_CACHE_TTL_MS = 15_000;
const PUBLIC_CACHE_HEADER = 'public, max-age=15, s-maxage=30, stale-while-revalidate=60';

interface ShortCacheEntry<T> {
  expiresAt: number;
  value: T;
}

const shortPublicCache = new Map<string, ShortCacheEntry<unknown>>();
const shortInFlight = new Map<string, Promise<unknown>>();

async function withShortCache<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = shortPublicCache.get(key) as ShortCacheEntry<T> | undefined;
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }
  const pending = shortInFlight.get(key) as Promise<T> | undefined;
  if (pending) return pending;

  const work = loader()
    .then((val) => {
      shortPublicCache.set(key, { expiresAt: Date.now() + ttlMs, value: val });
      return val;
    })
    .finally(() => {
      shortInFlight.delete(key);
    });
  shortInFlight.set(key, work);
  return work;
}

function invalidateShortCache(key: string): void {
  shortPublicCache.delete(key);
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  isProd
    ? "script-src 'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://accounts.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  isProd
    ? "connect-src 'self' https://script.google.com https://script.googleusercontent.com https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://*.firebaseapp.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com"
    : "connect-src 'self' ws: wss: https://script.google.com https://script.googleusercontent.com https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://*.firebaseapp.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com",
  "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

export interface CreateAppOptions {
  enableVite?: boolean;
  enableScheduler?: boolean;
}

export async function createApp(options: CreateAppOptions = {}) {
  const enableVite = options.enableVite ?? !isProd;
  const enableScheduler = options.enableScheduler ?? false;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);

    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (req.secure || forwardedProto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use('/api', apiRateLimiter);
  app.use('/api/auth', authRateLimiter);
  const defaultJsonParser = express.json({ limit: '2mb' });
  app.use((req, res, next) => {
    // Allow route-level 8mb parser on CA photo submission/edit routes so global 2mb limit never rejects them with HTML 413
    if (
      (req.method === 'POST' && req.path === '/api/ca/register') ||
      (req.method === 'PATCH' && req.path === '/api/ca/me')
    ) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // Public Supabase Auth client config (ONLY public project URL + anon key; never DB URL or service role key)
  app.get('/api/auth/supabase-config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const url = (process.env['SUPABASE_URL'] || process.env['VITE_SUPABASE_URL'] || '').trim().replace(/\/+$/, '');
    const anonKey = (process.env['SUPABASE_ANON_KEY'] || process.env['VITE_SUPABASE_ANON_KEY'] || '').trim();
    if (!url || !anonKey) {
      res.json({ enabled: false, url: '', anonKey: '' });
      return;
    }
    res.json({ enabled: true, url, anonKey });
  });

  // Current authenticated user & server-verified permissions
  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const u = req.dbUser!;
    let accessRequest = null;
    if (u.role !== 'super_admin') {
      try {
        accessRequest = await getMyAccessRequest(u.uid);
      } catch {
        accessRequest = null;
      }
    }
    const validPages = await getValidSectionKeys().catch(() => [...ALLOWED_SECTION_KEYS]);
    res.json({
      user: {
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        role: u.role,
        active: u.active,
        signInProvider: req.signInProvider || '',
        isGoogleSignIn: req.signInProvider === 'google.com' && req.user?.email_verified === true,
        allowedPages: u.active
          ? u.role === 'super_admin'
            ? validPages
            : u.allowedPages
          : [],
        accessRequest,
      },
      allPages: validPages,
    });
  });

  // Submit or resubmit an Admin Studio access request to Main Admin
  app.post('/api/auth/request-access', requireAuth, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    try {
      const saved = await submitAccessRequest(
        req.dbUser!.uid,
        req.dbUser!.email,
        req.dbUser!.displayName,
        note,
      );
      res.status(201).json({ ok: true, accessRequest: saved });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to submit access request.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: List pending & past admin access requests
  app.get('/api/admin/requests', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rows = await listAccessRequests();
      const pendingCount = rows.filter((r) => r.status === 'pending').length;
      res.json({ requests: rows, pendingCount });
    } catch (error) {
      console.error('GET /api/admin/requests error:', error);
      res.status(500).json({ error: 'Failed to load access requests.' });
    }
  });

  // Main Admin ONLY: Approve an access request with selected page permissions
  app.post('/api/admin/requests/:id/approve', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const requestId = Number(req.params['id']);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      res.status(400).json({ error: 'Invalid request ID.' });
      return;
    }
    try {
      await approveAccessRequest(
        requestId,
        req.body?.allowedPages,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to approve request.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: Deny an access request
  app.post('/api/admin/requests/:id/deny', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const requestId = Number(req.params['id']);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      res.status(400).json({ error: 'Invalid request ID.' });
      return;
    }
    try {
      await denyAccessRequest(requestId, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to deny request.';
      res.status(400).json({ error: msg });
    }
  });

  // Public read of synced site sections (falls back cleanly if DB empty)
  app.get('/api/sections', async (_req, res) => {
    try {
      const map = await withShortCache('sections', PUBLIC_CACHE_TTL_MS, async () => {
        const rows = await getAllSiteSections();
        const out: Record<string, unknown> = {};
        for (const row of rows) out[row.key] = row.data;
        return out;
      });
      res.setHeader('Cache-Control', PUBLIC_CACHE_HEADER);
      res.json({ sections: map });
    } catch (error) {
      console.error('GET /api/sections error:', error);
      res.status(500).json({ error: 'Failed to load site sections.' });
    }
  });

  // Save a specific page section (server-side RBAC enforced for built-in & custom pages!)
  app.put('/api/sections/:key', requireAuth, async (req: AuthRequest, res) => {
    const key = String(req.params['key'] || '');
    const isBuiltIn = VALID_SECTIONS.has(key);
    let isAllowedKey = isBuiltIn;
    if (!isAllowedKey && key.startsWith('custom-')) {
      const customPages = await getCustomPagesRegistry().catch(() => []);
      isAllowedKey = customPages.some((p) => p.key === key);
    }
    if (!isAllowedKey) {
      res.status(400).json({ error: 'Invalid section key.' });
      return;
    }
    if (!canUserAccessSection(req.dbUser, key)) {
      res.status(403).json({
        error: `Access denied: You do not have permission to edit "${key}".`,
        code: 'FORBIDDEN_SECTION',
      });
      return;
    }
    const payload = req.body?.data;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      res.status(400).json({ error: 'Invalid section payload.' });
      return;
    }
    try {
      const saved = await saveSiteSection(
        key as SectionKey,
        payload as Record<string, unknown>,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('sections');
      scheduleBackupSync();
      res.json({ ok: true, key: saved.key, updatedAt: saved.updatedAt });
    } catch (error) {
      console.error(`PUT /api/sections/${key} error:`, error);
      res.status(500).json({ error: 'Failed to save changes.' });
    }
  });

  // Main Admin ONLY: Manage dynamic custom website pages (each automatically gets RBAC permission checkbox!)
  app.get('/api/admin/pages', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const pages = await getCustomPagesRegistry();
      res.json({ pages });
    } catch (error) {
      console.error('GET /api/admin/pages error:', error);
      res.status(500).json({ error: 'Failed to load custom pages.' });
    }
  });

  app.post('/api/admin/pages', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await createCustomPageAdmin(
        {
          label: typeof req.body?.label === 'string' ? req.body.label : '',
          slug: typeof req.body?.slug === 'string' ? req.body.slug : undefined,
          title: typeof req.body?.title === 'string' ? req.body.title : undefined,
          subtitle: typeof req.body?.subtitle === 'string' ? req.body.subtitle : undefined,
          showInNav: req.body?.showInNav !== false,
          showInFooter: req.body?.showInFooter !== false,
        },
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('sections');
      scheduleBackupSync();
      res.status(201).json({ ok: true, ...result });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to create custom page.';
      res.status(400).json({ error: msg });
    }
  });

  app.put('/api/admin/pages/:key', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await updateCustomPageMetaAdmin(
        String(req.params['key'] || ''),
        {
          label: typeof req.body?.label === 'string' ? req.body.label : undefined,
          title: typeof req.body?.title === 'string' ? req.body.title : undefined,
          subtitle: typeof req.body?.subtitle === 'string' ? req.body.subtitle : undefined,
          showInNav: typeof req.body?.showInNav === 'boolean' ? req.body.showInNav : undefined,
          showInFooter: typeof req.body?.showInFooter === 'boolean' ? req.body.showInFooter : undefined,
        },
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('sections');
      scheduleBackupSync();
      res.json({ ok: true, ...result });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to update custom page.';
      res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/admin/pages/:key', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const pages = await deleteCustomPageAdmin(
        String(req.params['key'] || ''),
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('sections');
      scheduleBackupSync();
      res.json({ ok: true, pages });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to delete custom page.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: List all users & their permissions
  app.get('/api/admin/users', requireAuth, requireSuperAdmin, async (_req, res) => {
    try {
      const rows = await listAccessUsers();
      res.json({
        users: rows.map((r) => ({
          id: r.id,
          email: r.email,
          displayName: r.displayName,
          role: r.role,
          active: r.active,
          allowedPages: r.allowedPages,
          grantedBy: r.grantedBy,
          pending: r.pending.startsWith('pending:'),
          updatedAt: r.updatedAt,
        })),
      });
    } catch (error) {
      console.error('GET /api/admin/users error:', error);
      res.status(500).json({ error: 'Failed to load access list.' });
    }
  });

  // Main Admin ONLY: Grant or update sub-admin page permissions
  app.post('/api/admin/users', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    const allowedPages = req.body?.allowedPages;
    const active = req.body?.active !== false;
    try {
      const saved = await upsertSubAdmin(
        email,
        allowedPages,
        active,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      scheduleBackupSync();
      res.json({
        ok: true,
        user: {
          id: saved.id,
          email: saved.email,
          displayName: saved.displayName,
          role: saved.role,
          active: saved.active,
          allowedPages: saved.allowedPages,
          pending: saved.uid.startsWith('pending:'),
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to update permissions.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: Instantly revoke any sub-admin's access
  app.delete('/api/admin/users/:id', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    const targetId = Number(req.params['id']);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    try {
      await revokeSubAdmin(targetId, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to revoke access.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: Security audit logs
  app.get('/api/admin/audit', requireAuth, requireSuperAdmin, async (_req, res) => {
    try {
      const logs = await listAuditLogs();
      res.json({ logs });
    } catch (error) {
      console.error('GET /api/admin/audit error:', error);
      res.status(500).json({ error: 'Failed to load audit logs.' });
    }
  });

  // Main Admin ONLY: Database mode & one-way Cloud SQL backup sync controls
  app.get('/api/admin/backup/status', requireAuth, requireSuperAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getBackupStatus());
  });

  app.post('/api/admin/backup/sync', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const status = await runOneWayBackupSync();
    if (status.state === 'error') {
      res.status(500).json({ error: status.lastError || 'Backup sync failed.', status });
      return;
    }
    res.json({ ok: true, status });
  });

  app.post('/api/admin/backup/import-from-cloudsql', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await importExistingCloudSqlToSupabase();
      res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to import existing Cloud SQL data.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: Gate Access Codes & active volunteer sessions overview
  app.get('/api/admin/gate', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const overview = await listGateOverview();
      res.json(overview);
    } catch (error) {
      console.error('GET /api/admin/gate error:', error);
      res.status(500).json({ error: 'Failed to load gate access codes.' });
    }
  });

  // Main Admin ONLY: Generate a temporary 2-code pair (plaintext returned once)
  app.post('/api/admin/gate/codes', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const label = typeof req.body?.label === 'string' ? req.body.label : 'Gate Desk';
    const rawHours = req.body?.expiresInHours;
    const expiresInHours =
      rawHours === null || rawHours === undefined || rawHours === ''
        ? null
        : Number(rawHours);

    if (expiresInHours !== null && (!Number.isFinite(expiresInHours) || expiresInHours <= 0 || expiresInHours > 720)) {
      res.status(400).json({ error: 'Expiry hours must be between 1 and 720 (or left blank).' });
      return;
    }

    try {
      const created = await generateGateCodePair(
        label,
        expiresInHours,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      scheduleBackupSync();
      res.status(201).json({ ok: true, pair: created });
    } catch (error) {
      console.error('POST /api/admin/gate/codes error:', error);
      res.status(500).json({ error: 'Failed to generate gate access codes.' });
    }
  });

  // Main Admin ONLY: Immediately revoke a 2-code pair and all active volunteer sessions using it
  app.post('/api/admin/gate/codes/:id/revoke', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const pairId = Number(req.params['id']);
    if (!Number.isInteger(pairId) || pairId <= 0) {
      res.status(400).json({ error: 'Invalid code pair ID.' });
      return;
    }
    try {
      await revokeGateCodePair(pairId, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to revoke access code pair.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: List participants & check-in counts (never exposed publicly)
  app.get('/api/admin/participants', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const data = await listParticipantsForAdmin();
      res.json(data);
    } catch (error) {
      console.error('GET /api/admin/participants error:', error);
      res.status(500).json({ error: 'Failed to load participants.' });
    }
  });

  // Main Admin ONLY: Manually add a 9th NAF participant pass
  app.post('/api/admin/participants', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const participantName = typeof req.body?.participantName === 'string' ? req.body.participantName : '';
    const institutionName = typeof req.body?.institutionName === 'string' ? req.body.institutionName : '';
    const segments = Array.isArray(req.body?.segments)
      ? req.body.segments
      : typeof req.body?.segments === 'string'
        ? req.body.segments.split(',').map((s: string) => s.trim()).filter(Boolean)
        : [];
    try {
      const pass = await createParticipantPass({
        participantName,
        institutionName,
        email: typeof req.body?.email === 'string' ? req.body.email : '',
        phone: typeof req.body?.phone === 'string' ? req.body.phone : '',
        segments,
      });
      const qrPayload = signOpaqueQrJti(pass.qrJti);
      const qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 260,
        margin: 2,
        errorCorrectionLevel: 'M',
      });
      scheduleBackupSync();
      res.status(201).json({ ok: true, pass, qr_payload: qrPayload, qr_data_url: qrDataUrl });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to create participant pass.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: Render QR code encoding opaque HMAC-SHA256 signed jti token (no PII / no raw ticketId)
  app.get('/api/admin/participants/:ticketId/qr', requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ticketId = String(req.params['ticketId'] || '').trim().toUpperCase();
    if (!/^(NAF-2027-03-[A-Z0-9]-[A-Z0-9]{4}|N9[TR]-[A-F0-9]{6,16}|NAF27-[A-Z0-9]{6,12})$/.test(ticketId)) {
      res.status(400).json({ error: 'Invalid ticket ID format.' });
      return;
    }
    try {
      const { qrJti, qrRevoked } = await ensureParticipantQrJti(ticketId);
      if (qrRevoked) {
        res.status(409).json({ error: 'This QR pass has been revoked.' });
        return;
      }
      const qrPayload = signOpaqueQrJti(qrJti);
      const qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 260,
        margin: 2,
        errorCorrectionLevel: 'M',
      });
      res.json({ ok: true, ticket_id: ticketId, qr_payload: qrPayload, qr_data_url: qrDataUrl });
    } catch (error) {
      if (error instanceof QrSigningConfigError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error('QR generation error:', error);
      res.status(500).json({ error: 'Failed to generate QR pass.' });
    }
  });

  app.post('/api/admin/participants/:ticketId/revoke-qr', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ticketId = String(req.params['ticketId'] || '').trim().toUpperCase();
    if (!/^(NAF-2027-03-[A-Z0-9]-[A-Z0-9]{4}|N9[TR]-[A-F0-9]{6,16}|NAF27-[A-Z0-9]{6,12})$/.test(ticketId)) {
      res.status(400).json({ error: 'Invalid ticket ID format.' });
      return;
    }
    try {
      const pass = await revokeParticipantQrAdmin(ticketId, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      res.json({ ok: true, pass });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to revoke QR pass.';
      res.status(400).json({ error: msg });
    }
  });

  // --- CAMPUS AMBASSADOR (CA) PORTAL & ADMIN REVIEW ---

  app.get('/api/ca/settings', async (_req, res) => {
    try {
      const payload = await withShortCache('ca_settings', PUBLIC_CACHE_TTL_MS, async () => {
        const settings = await getCaSettings();
        return {
          formTitle: settings.formTitle,
          formSubtitle: settings.formSubtitle,
          submitButtonText: settings.submitButtonText,
          formFieldsConfig: settings.formFieldsConfig,
          photoWarningText: settings.photoWarningText,
          photoConfirmText: settings.photoConfirmText,
          acknowledgementText: settings.acknowledgementText,
          customQuestions: settings.customQuestions,
        };
      });
      res.setHeader('Cache-Control', PUBLIC_CACHE_HEADER);
      res.json(payload);
    } catch (error) {
      console.error('GET /api/ca/settings error:', error);
      res.status(500).json({ error: 'Failed to load CA form configuration.' });
    }
  });

  const enrichCaForSelf = async <T extends { status: string; fullName: string; institutionName: string; caCode: string | null }>(ca: T | null) => {
    if (ca && ca.status === 'selected') {
      const settings = await getCaSettings().catch(() => null);
      if (settings) {
        const safeFb = settings.fbGroupUrl && /^https:\/\//i.test(settings.fbGroupUrl)
          ? settings.fbGroupUrl
          : '';
        const msg = String(settings.emailBodyTemplate || '')
          .replace(/\{\{\s*name\s*\}\}/gi, ca.fullName || '')
          .replace(/\{\{\s*institution\s*\}\}/gi, ca.institutionName || '')
          .replace(/\{\{\s*ca_code\s*\}\}/gi, ca.caCode || '')
          .replace(/\{\{\s*fb_group_url\s*\}\}/gi, safeFb);
        return {
          ...ca,
          selectionMessage: msg,
          fbGroupUrl: safeFb,
        };
      }
    }
    return ca;
  };

  app.get('/api/ca/me', requireAuth, requireGoogleSignIn, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const ca = await getMyCaRegistration(req.dbUser!.uid, req.dbUser!.email);
      res.json({ ca: await enrichCaForSelf(ca) });
    } catch (error) {
      console.error('GET /api/ca/me error:', error);
      res.status(500).json({ error: 'Failed to load Campus Ambassador status.' });
    }
  });

  app.get('/api/ca/me/photo', requireAuth, requireGoogleSignIn, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    try {
      const photo = await getMyCaPhoto(req.dbUser!.uid, req.dbUser!.email);
      if (!photo) {
        res.status(404).json({ error: 'Photo not found.' });
        return;
      }
      res.setHeader('Content-Type', photo.mime);
      res.send(photo.data);
    } catch (error) {
      console.error('GET /api/ca/me/photo error:', error);
      res.status(500).json({ error: 'Failed to load photo.' });
    }
  });

  // Protected Direct-to-GAS upload target config (bypasses Vercel 4.5 MB body limit)
  app.post('/api/uploads/config', requireAuth, uploadConfigRateLimiter, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const uploadType = req.body?.type === 'ca' ? 'ca' : req.body?.type === 'lensation' ? 'lensation' : '';
    if (!uploadType) {
      res.status(400).json({ error: 'Invalid upload type. Must be "ca" or "lensation".' });
      return;
    }

    const originalFileName =
      typeof req.body?.originalFileName === 'string' ? req.body.originalFileName : '';
    let mimeType = sanitizeMimeType(req.body?.mimeType, 'application/octet-stream');

    let standardizedFileName = '';
    try {
      mimeType = assertSafeUploadMimeType(uploadType, mimeType);
      if (uploadType === 'ca') {
        const isGoogle = req.signInProvider === 'google.com' && req.user?.email_verified === true;
        if (!isGoogle) {
          res.status(403).json({
            error: 'Campus Ambassador uploads require a verified Google sign-in.',
            code: 'GOOGLE_SIGN_IN_REQUIRED',
          });
          return;
        }
        const name = typeof req.body?.name === 'string' ? req.body.name : req.dbUser!.displayName || 'Applicant';
        const institution = typeof req.body?.institution === 'string' ? req.body.institution : 'Institution';
        standardizedFileName = buildStandardizedFileName({
          name,
          institution,
          label: 'CA',
          originalFileName,
          mimeType,
        });
      } else {
        const regDbId = Number(req.body?.regId);
        if (!Number.isInteger(regDbId) || regDbId <= 0) {
          res.status(400).json({ error: 'Valid registration ID is required for Lensation uploads.' });
          return;
        }
        const reg = await getVerifiedLensationRegistrationForUpload(req.dbUser!.uid, regDbId);
        standardizedFileName = buildStandardizedFileName({
          name: reg.participantName,
          institution: reg.institutionName,
          label: reg.segmentTitle || 'Lensation',
          originalFileName,
          mimeType,
        });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Upload authorization failed.';
      res.status(400).json({ error: msg });
      return;
    }

    const cfg = getGasUploadConfig();
    if (!cfg.enabled) {
      res.json({
        enabled: false,
        type: uploadType,
        fileName: standardizedFileName,
        mimeType,
        error: 'Direct Google Drive upload is not configured yet (set GAS_UPLOAD_URL and GAS_UPLOAD_SECRET).',
      });
      return;
    }

    const session = createSignedUploadToken(cfg.secret, {
      uid: req.dbUser!.uid,
      type: uploadType,
      fileName: standardizedFileName,
      mimeType,
    });

    res.json({
      enabled: true,
      type: uploadType,
      uploadUrl: cfg.uploadUrl,
      uploadToken: session.uploadToken,
      uploadId: session.uploadId,
      expiresAt: session.expiresAt,
      fileName: standardizedFileName,
      mimeType,
      singleMaxBytes: cfg.singleMaxBytes,
      chunkRawBytes: cfg.chunkRawBytes,
    });
  });

  app.post(
    '/api/ca/register',
    requireAuth,
    requireGoogleSignIn,
    caRegisterRateLimiter,
    express.json({ limit: '4mb' }),
    async (req: AuthRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName : '';
      const institutionName =
        typeof req.body?.institutionName === 'string' ? req.body.institutionName : '';
      const branch = typeof req.body?.branch === 'string' ? req.body.branch : '';
      const educationalLevel =
        typeof req.body?.educationalLevel === 'string'
          ? req.body.educationalLevel
          : typeof req.body?.className === 'string'
            ? req.body.className
            : '';
      const className = typeof req.body?.className === 'string' ? req.body.className : educationalLevel;
      const rollNo = typeof req.body?.rollNo === 'string' ? req.body.rollNo : '';
      const phone = typeof req.body?.phone === 'string' ? req.body.phone : '';
      const whatsappNumber = typeof req.body?.whatsappNumber === 'string' ? req.body.whatsappNumber : '';
      const facebookUrl = typeof req.body?.facebookUrl === 'string' ? req.body.facebookUrl : '';
      const instagramUrl = typeof req.body?.instagramUrl === 'string' ? req.body.instagramUrl : '';
      const socialFollowers = typeof req.body?.socialFollowers === 'string' ? req.body.socialFollowers : '';
      const previousExperience =
        typeof req.body?.previousExperience === 'string' ? req.body.previousExperience : '';
      const caAchievement = typeof req.body?.caAchievement === 'string' ? req.body.caAchievement : '';
      const estimatedParticipants =
        typeof req.body?.estimatedParticipants === 'string' ? req.body.estimatedParticipants : '';
      const institutionalClubs =
        typeof req.body?.institutionalClubs === 'string' ? req.body.institutionalClubs : '';
      const extraCurricularActivities =
        typeof req.body?.extraCurricularActivities === 'string'
          ? req.body.extraCurricularActivities
          : '';
      const obacMemberRef = typeof req.body?.obacMemberRef === 'string' ? req.body.obacMemberRef : '';
      const acknowledged = req.body?.acknowledged === true;
      const customAnswers =
        req.body?.customAnswers &&
        typeof req.body.customAnswers === 'object' &&
        !Array.isArray(req.body.customAnswers)
          ? (req.body.customAnswers as Record<string, unknown>)
          : undefined;
      const photoBase64 = typeof req.body?.photoBase64 === 'string' ? req.body.photoBase64 : undefined;
      const photoMime = typeof req.body?.photoMime === 'string' ? req.body.photoMime : '';
      const photoFileId = typeof req.body?.photoFileId === 'string' ? req.body.photoFileId : undefined;
      const photoUrl = typeof req.body?.photoUrl === 'string' ? req.body.photoUrl : undefined;
      const photoDirectUrl =
        typeof req.body?.photoDirectUrl === 'string' ? req.body.photoDirectUrl : undefined;
      const photoFileName =
        typeof req.body?.photoFileName === 'string' ? req.body.photoFileName : undefined;
      const photoFileSize =
        req.body?.photoFileSize !== undefined ? Number(req.body.photoFileSize) : undefined;

      try {
        const ca = await registerCampusAmbassador(req.dbUser!.uid, req.dbUser!.email, {
          fullName,
          institutionName,
          branch,
          educationalLevel,
          className,
          rollNo,
          phone,
          whatsappNumber,
          facebookUrl,
          instagramUrl,
          socialFollowers,
          previousExperience,
          caAchievement,
          estimatedParticipants,
          institutionalClubs,
          extraCurricularActivities,
          obacMemberRef,
          acknowledged,
          customAnswers,
          photoBase64,
          photoMime,
          photoFileId,
          photoUrl,
          photoDirectUrl,
          photoFileName,
          photoFileSize,
        });
        scheduleBackupSync();
        scheduleCaSheetsBackupSync();
        res.status(201).json({ ok: true, ca });
      } catch (error) {
        if (error instanceof CaConflictError) {
          res.status(409).json({
            error: error.message,
            code: error.code,
            ca: error.ca ?? null,
          });
          return;
        }
        const msg = error instanceof Error ? error.message : 'Failed to submit CA registration.';
        res.status(400).json({ error: msg });
      }
    },
  );

  app.patch(
    '/api/ca/me',
    requireAuth,
    requireGoogleSignIn,
    caRegisterRateLimiter,
    express.json({ limit: '4mb' }),
    async (req: AuthRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({ error: 'Invalid update payload.' });
        return;
      }
      try {
        const ca = await updateMyCaRegistration(
          req.dbUser!.uid,
          req.dbUser!.email,
          req.body as Record<string, unknown>,
        );
        scheduleBackupSync();
        scheduleCaSheetsBackupSync();
        res.json({ ok: true, ca: await enrichCaForSelf(ca) });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to update CA profile.';
        res.status(400).json({ error: msg });
      }
    },
  );

  app.get('/api/admin/ca', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const registrations = await listCaRegistrationsAdmin();
      res.json({ registrations });
    } catch (error) {
      console.error('GET /api/admin/ca error:', error);
      res.status(500).json({ error: 'Failed to load CA registrations.' });
    }
  });

  app.get('/api/admin/ca/settings', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const settings = await getCaSettings();
      res.json({ settings });
    } catch (error) {
      console.error('GET /api/admin/ca/settings error:', error);
      res.status(500).json({ error: 'Failed to load CA settings.' });
    }
  });

  app.put('/api/admin/ca/settings', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const settings = await saveCaSettings(req.body, req.dbUser!.email, req.dbUser!.uid);
      invalidateShortCache('ca_settings');
      scheduleBackupSync();
      res.json({ ok: true, settings });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to save CA settings.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/admin/ca/export.xlsx', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const snapshot = await buildCaExportSnapshotAdmin();
      const buffer = buildReadOnlyXlsxBuffer({
        sheetName: '9th NAF CA 2027',
        headers: snapshot.headers,
        rows: snapshot.rows,
      });
      await logAuditEvent(
        req.dbUser!.email,
        req.dbUser!.uid,
        'export_ca_xlsx',
        `rows:${snapshot.total}`,
        `Exported ${snapshot.total} CA applications to read-only Excel (.xlsx)`,
      );
      const dateStamp = new Date().toISOString().slice(0, 10);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="9th-naf-2027-ca-applications-${dateStamp}.xlsx"`,
      );
      res.send(buffer);
    } catch (error) {
      console.error('GET /api/admin/ca/export.xlsx error:', error);
      res.status(500).json({ error: 'Failed to export CA applications Excel backup.' });
    }
  });

  app.get('/api/admin/ca/sheets-status', requireAuth, requireSuperAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: getSheetsBackupStatus() });
  });

  app.post('/api/admin/ca/sync-sheets', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const current = getSheetsBackupStatus();
      if (!current.configured) {
        res.status(400).json({
          error:
            'Google Sheets backup webhook is not configured. Set GAS_SHEETS_WEBHOOK_URL (or GAS_UPLOAD_URL) and GAS_SHEETS_SECRET (or GAS_UPLOAD_SECRET) in server environment variables.',
          status: current,
        });
        return;
      }
      const status = await runOneWayCaSheetsBackupSync();
      if (status.state === 'error') {
        res.status(500).json({
          error: status.lastError || 'Google Sheets one-way backup sync failed.',
          status,
        });
        return;
      }
      await logAuditEvent(
        req.dbUser!.email,
        req.dbUser!.uid,
        'sync_ca_sheets',
        `rows:${status.lastRowCount}`,
        `Synced ${status.lastRowCount} CA applications one-way to Google Sheets backup`,
      );
      res.json({ ok: true, status });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Google Sheets backup sync failed.';
      res.status(500).json({ error: msg, status: getSheetsBackupStatus() });
    }
  });

  // Strictly Main Admin-only referral points & club member referral routes
  app.post('/api/admin/ca/recalculate-points', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await recalculateAllReferralPointsAdmin(req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ...result });
    } catch (error) {
      console.error('POST /api/admin/ca/recalculate-points error:', error);
      res.status(500).json({ error: 'Failed to recalculate referral points.' });
    }
  });

  app.get('/api/admin/referrals/settings', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const settings = await getReferralSettingsAdmin();
      res.json({ settings });
    } catch (error) {
      console.error('GET /api/admin/referrals/settings error:', error);
      res.status(500).json({ error: 'Failed to load referral settings.' });
    }
  });

  app.put('/api/admin/referrals/settings', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const payload =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      const settings = await saveReferralSettingsAdmin(payload, req.dbUser!.email, req.dbUser!.uid);
      invalidateShortCache('referral_fields');
      scheduleBackupSync();
      res.json({ ok: true, settings });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to save referral settings.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/admin/referrals/club-members', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const members = await listClubMemberReferralsAdmin();
      res.json({ members });
    } catch (error) {
      console.error('GET /api/admin/referrals/club-members error:', error);
      res.status(500).json({ error: 'Failed to load club member referrals.' });
    }
  });

  app.get('/api/admin/ca/:id/photo', requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    const caId = Number(req.params['id']);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: 'Invalid CA registration ID.' });
      return;
    }
    try {
      const photo = await getCaPhotoByIdAdmin(caId);
      if (!photo) {
        res.status(404).json({ error: 'Photo not found.' });
        return;
      }
      res.setHeader('Content-Type', photo.mime);
      res.send(photo.data);
    } catch (error) {
      console.error('GET /api/admin/ca/:id/photo error:', error);
      res.status(500).json({ error: 'Failed to load photo.' });
    }
  });

  app.patch('/api/admin/ca/:id', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const caId = Number(req.params['id']);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: 'Invalid CA registration ID.' });
      return;
    }
    try {
      const ca = await updateCaFieldsAdmin(
        caId,
        {
          fullName: typeof req.body?.fullName === 'string' ? req.body.fullName : undefined,
          institutionName:
            typeof req.body?.institutionName === 'string' ? req.body.institutionName : undefined,
          branch: typeof req.body?.branch === 'string' ? req.body.branch : undefined,
          educationalLevel:
            typeof req.body?.educationalLevel === 'string' ? req.body.educationalLevel : undefined,
          className: typeof req.body?.className === 'string' ? req.body.className : undefined,
          rollNo: typeof req.body?.rollNo === 'string' ? req.body.rollNo : undefined,
          phone: typeof req.body?.phone === 'string' ? req.body.phone : undefined,
          whatsappNumber:
            typeof req.body?.whatsappNumber === 'string' ? req.body.whatsappNumber : undefined,
          facebookUrl: typeof req.body?.facebookUrl === 'string' ? req.body.facebookUrl : undefined,
          instagramUrl: typeof req.body?.instagramUrl === 'string' ? req.body.instagramUrl : undefined,
          socialFollowers:
            typeof req.body?.socialFollowers === 'string' ? req.body.socialFollowers : undefined,
          previousExperience:
            typeof req.body?.previousExperience === 'string' ? req.body.previousExperience : undefined,
          caAchievement:
            typeof req.body?.caAchievement === 'string' ? req.body.caAchievement : undefined,
          estimatedParticipants:
            typeof req.body?.estimatedParticipants === 'string'
              ? req.body.estimatedParticipants
              : undefined,
          institutionalClubs:
            typeof req.body?.institutionalClubs === 'string' ? req.body.institutionalClubs : undefined,
          extraCurricularActivities:
            typeof req.body?.extraCurricularActivities === 'string'
              ? req.body.extraCurricularActivities
              : undefined,
          obacMemberRef:
            typeof req.body?.obacMemberRef === 'string' ? req.body.obacMemberRef : undefined,
        },
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      scheduleBackupSync();
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ca });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to update CA application.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/admin/ca/:id/select', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const caId = Number(req.params['id']);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: 'Invalid CA registration ID.' });
      return;
    }
    try {
      const result = await selectCaRegistrationAdmin(caId, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ...result });
    } catch (error) {
      if (error instanceof CaConflictError) {
        res.status(409).json({ error: error.message, code: error.code });
        return;
      }
      const msg = error instanceof Error ? error.message : 'Failed to select Campus Ambassador.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/admin/ca/:id/resend-email', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const caId = Number(req.params['id']);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: 'Invalid CA registration ID.' });
      return;
    }
    try {
      const result = await resendCaSelectionEmailAdmin(caId, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ...result });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to resend CA selection email.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/admin/ca/:id/reject', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const caId = Number(req.params['id']);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: 'Invalid CA registration ID.' });
      return;
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    try {
      const ca = await rejectCaRegistrationAdmin(caId, req.dbUser!.email, req.dbUser!.uid, reason);
      scheduleBackupSync();
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ca });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to reject Campus Ambassador.';
      res.status(400).json({ error: msg });
    }
  });

  // --- PARTICIPANT PORTAL (9th NAF — ALL DATA STORED IN POSTGRESQL, AUTH REQUIRED) ---

  // Get authenticated participant's private registrations, Lensation submissions, and unified QR ticket
  app.get('/api/naf9/my-registrations', requireAuth, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const data = await getMyNaf9PortalData(req.dbUser!.uid);
      const signedTickets = await Promise.all(
        data.tickets.map(async (t) => {
          let qrDataUrl: string | null = null;
          let qrPayload: string | null = null;
          const { qrJti, qrRevoked } = await ensureParticipantQrJti(t.ticketId);
          if (!qrRevoked) {
            try {
              qrPayload = signOpaqueQrJti(qrJti);
              qrDataUrl = await QRCode.toDataURL(qrPayload, {
                width: 300,
                margin: 2,
                errorCorrectionLevel: 'M',
              });
            } catch (qrErr) {
              if (!(qrErr instanceof QrSigningConfigError)) throw qrErr;
            }
          }
          return { ...t, qrPayload, qrDataUrl };
        }),
      );
      res.json({
        user: {
          email: req.dbUser!.email,
          displayName: req.dbUser!.displayName,
        },
        tickets: signedTickets,
        ticket: signedTickets[0] ?? null,
        registrations: data.registrations,
      });
    } catch (error) {
      console.error('GET /api/naf9/my-registrations error:', error);
      res.status(500).json({ error: 'Failed to load your registrations.' });
    }
  });

  // Public list of enabled payment methods & TrxID validation rules for 9th NAF forms
  app.get('/api/naf9/payment-methods', async (_req, res) => {
    try {
      const methods = await withShortCache('payment_methods', PUBLIC_CACHE_TTL_MS, () =>
        listPublicPaymentMethods(),
      );
      res.setHeader('Cache-Control', PUBLIC_CACHE_HEADER);
      res.json({ methods });
    } catch (error) {
      console.error('GET /api/naf9/payment-methods error:', error);
      res.status(500).json({ error: 'Failed to load payment methods.' });
    }
  });

  // Strictly public field hints ONLY (placeholders & UI comments — zero points, counts, or rankings)
  app.get('/api/naf9/referral-fields', async (_req, res) => {
    try {
      const fields = await withShortCache('referral_fields', PUBLIC_CACHE_TTL_MS, () =>
        getPublicReferralFieldHints(),
      );
      res.setHeader('Cache-Control', PUBLIC_CACHE_HEADER);
      res.json(fields);
    } catch (error) {
      console.error('GET /api/naf9/referral-fields error:', error);
      res.status(500).json({ error: 'Failed to load referral field hints.' });
    }
  });

  // Submit a new 9th NAF segment registration (linked to signed-in user, pending payment verification)
  app.post('/api/naf9/register', requireAuth, naf9WriteRateLimiter, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const created = await createNaf9Registration(req.dbUser!.uid, req.dbUser!.email, {
        participantName: typeof req.body?.name === 'string' ? req.body.name : '',
        institutionName: typeof req.body?.institution === 'string' ? req.body.institution : '',
        classBatch: typeof req.body?.classBatch === 'string' ? req.body.classBatch : '',
        phone: typeof req.body?.phone === 'string' ? req.body.phone : '',
        segmentId: typeof req.body?.segmentId === 'string' ? req.body.segmentId : '',
        segmentTitle: typeof req.body?.segmentTitle === 'string' ? req.body.segmentTitle : '',
        segmentCategory: typeof req.body?.segmentCategory === 'string' ? req.body.segmentCategory : 'INDOOR',
        amount: Number(req.body?.amount ?? req.body?.fee ?? 0),
        paymentMethod: typeof req.body?.method === 'string' ? req.body.method : 'bKash',
        senderNumber: typeof req.body?.senderNumber === 'string' ? req.body.senderNumber : '',
        trxId: typeof req.body?.trxId === 'string' ? req.body.trxId : '',
        teamMembers: typeof req.body?.team === 'string' ? req.body.team : '',
        caReferralCode: typeof req.body?.caReferralCode === 'string' ? req.body.caReferralCode : '',
        clubMemberRef: typeof req.body?.clubMemberRef === 'string' ? req.body.clubMemberRef : '',
      });
      scheduleBackupSync();
      res.status(201).json({
        ok: true,
        id: created.id,
        regId: created.regId,
        status: created.status,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to save registration.';
      res.status(400).json({ error: msg });
    }
  });

  // Resubmit payment details for a rejected registration
  app.post('/api/naf9/registrations/:id/resubmit', requireAuth, naf9WriteRateLimiter, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const regDbId = Number(req.params['id']);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: 'Invalid registration ID.' });
      return;
    }
    try {
      await resubmitNaf9Payment(
        req.dbUser!.uid,
        regDbId,
        typeof req.body?.method === 'string' ? req.body.method : 'bKash',
        typeof req.body?.senderNumber === 'string' ? req.body.senderNumber : '',
        typeof req.body?.trxId === 'string' ? req.body.trxId : '',
      );
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to resubmit payment.';
      res.status(400).json({ error: msg });
    }
  });

  // Never accept raw binary uploads through Express/Vercel serverless functions (4.5 MB body limit)
  app.post('/api/naf9/registrations/:id/submission/file', requireAuth, async (_req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(410).json({
      error:
        'Binary uploads through the server are disabled so high-resolution files are not limited to 4.5 MB. Please use the direct Google Drive upload flow or attach a Drive link.',
      code: 'USE_DIRECT_UPLOAD',
    });
  });

  // Save Lensation Drive upload metadata ({ fileId, fileUrl, directViewUrl, fileName, mimeType, fileSize }) or fallback driveUrl
  app.post('/api/naf9/registrations/:id/submission/drive', requireAuth, naf9WriteRateLimiter, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const regDbId = Number(req.params['id']);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: 'Invalid registration ID.' });
      return;
    }
    const driveUrl = typeof req.body?.driveUrl === 'string' ? req.body.driveUrl : '';
    const fileUrl = typeof req.body?.fileUrl === 'string' ? req.body.fileUrl : undefined;
    const fileId = typeof req.body?.fileId === 'string' ? req.body.fileId : undefined;
    const directViewUrl =
      typeof req.body?.directViewUrl === 'string' ? req.body.directViewUrl : undefined;
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : undefined;
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined;
    const fileSize = req.body?.fileSize !== undefined ? Number(req.body.fileSize) : undefined;
    try {
      const meta = await addNaf9DriveSubmission(req.dbUser!.uid, regDbId, {
        driveUrl,
        fileUrl,
        fileId,
        directViewUrl,
        fileName,
        mimeType,
        fileSize,
      });
      scheduleBackupSync();
      res.status(201).json({ ok: true, submission: meta });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to save Drive metadata.';
      res.status(400).json({ error: msg });
    }
  });

  // Download Lensation uploaded file/PDF from PostgreSQL (owner OR Main Admin only, safe attachment headers)
  app.get('/api/naf9/submissions/:id/file', requireAuth, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid submission ID.' });
      return;
    }
    try {
      const isMain = req.dbUser!.role === 'super_admin' && req.dbUser!.active;
      const file = await getSubmissionFileForDownload(subId, req.dbUser!.uid, isMain);
      if (!file) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/"/g, '')}"`);
      res.send(file.fileData);
    } catch (error) {
      if (error instanceof Error && error.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      console.error('GET /api/naf9/submissions/:id/file error:', error);
      res.status(500).json({ error: 'Failed to download file.' });
    }
  });

  app.delete('/api/naf9/submissions/:id', requireAuth, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid submission ID.' });
      return;
    }
    try {
      const isMain = req.dbUser!.role === 'super_admin' && req.dbUser!.active;
      await deleteNaf9Submission(subId, req.dbUser!.uid, isMain);
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof Error && error.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      const msg = error instanceof Error ? error.message : 'Failed to delete submission.';
      res.status(400).json({ error: msg });
    }
  });

  // --- MAIN ADMIN ONLY: PAYMENTS VERIFICATION DASHBOARD ---

  app.get('/api/admin/payments', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const data = await listAdminPayments();
      res.json(data);
    } catch (error) {
      console.error('GET /api/admin/payments error:', error);
      res.status(500).json({ error: 'Failed to load payments.' });
    }
  });

  app.post('/api/admin/payments/:id/verify', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const regDbId = Number(req.params['id']);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: 'Invalid registration ID.' });
      return;
    }
    try {
      const result = await verifyRegistrationPayment(regDbId, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      if (result.referralAwarded) {
        scheduleCaSheetsBackupSync();
      }
      res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to verify payment.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/admin/payments/:id/resend-ticket-email', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const regDbId = Number(req.params['id']);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: 'Invalid registration ID.' });
      return;
    }
    try {
      const result = await resendRegistrationTicketEmailAdmin(regDbId, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to resend ticket email.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/admin/payments/:id/reject', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const regDbId = Number(req.params['id']);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: 'Invalid registration ID.' });
      return;
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    try {
      await rejectRegistrationPayment(regDbId, reason, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to reject payment.';
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/admin/payments/:id', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const regDbId = Number(req.params['id']);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: 'Invalid registration ID.' });
      return;
    }
    try {
      await updateRegistrationAdmin(
        regDbId,
        {
          participantName: typeof req.body?.participantName === 'string' ? req.body.participantName : undefined,
          institutionName: typeof req.body?.institutionName === 'string' ? req.body.institutionName : undefined,
          classBatch: typeof req.body?.classBatch === 'string' ? req.body.classBatch : undefined,
          amount: req.body?.amount !== undefined ? Number(req.body.amount) : undefined,
          paymentMethod: typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod : undefined,
          senderNumber: typeof req.body?.senderNumber === 'string' ? req.body.senderNumber : undefined,
          trxId: typeof req.body?.trxId === 'string' ? req.body.trxId : undefined,
        },
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to update registration.';
      res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/admin/payments/:id', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const regDbId = Number(req.params['id']);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: 'Invalid registration ID.' });
      return;
    }
    try {
      await deleteRegistrationAdmin(regDbId, req.dbUser!.email, req.dbUser!.uid);
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to delete registration.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: Manage dynamic payment methods & TrxID rules
  app.get('/api/admin/payment-methods', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const methods = await listAllPaymentMethodsAdmin();
      res.json({ methods });
    } catch (error) {
      console.error('GET /api/admin/payment-methods error:', error);
      res.status(500).json({ error: 'Failed to load payment methods.' });
    }
  });

  app.post('/api/admin/payment-methods', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const method = await createPaymentMethodAdmin(
        {
          name: typeof req.body?.name === 'string' ? req.body.name : '',
          accountNumber: typeof req.body?.accountNumber === 'string' ? req.body.accountNumber : '',
          accountType: typeof req.body?.accountType === 'string' ? req.body.accountType : 'Send Money',
          instructions: typeof req.body?.instructions === 'string' ? req.body.instructions : '',
          requireTrxId: req.body?.requireTrxId !== false,
          trxMinLen: req.body?.trxMinLen !== undefined ? Number(req.body.trxMinLen) : undefined,
          trxMaxLen: req.body?.trxMaxLen !== undefined ? Number(req.body.trxMaxLen) : undefined,
          trxRegex: typeof req.body?.trxRegex === 'string' ? req.body.trxRegex : '',
          trxPlaceholder: typeof req.body?.trxPlaceholder === 'string' ? req.body.trxPlaceholder : '9B4K7L2M8P',
          enabled: req.body?.enabled !== false,
          sortOrder: req.body?.sortOrder !== undefined ? Number(req.body.sortOrder) : undefined,
        },
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('payment_methods');
      scheduleBackupSync();
      res.status(201).json({ ok: true, method });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to create payment method.';
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/admin/payment-methods/:id', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const methodId = Number(req.params['id']);
    if (!Number.isInteger(methodId) || methodId <= 0) {
      res.status(400).json({ error: 'Invalid payment method ID.' });
      return;
    }
    try {
      const method = await updatePaymentMethodAdmin(
        methodId,
        {
          name: typeof req.body?.name === 'string' ? req.body.name : undefined,
          accountNumber: typeof req.body?.accountNumber === 'string' ? req.body.accountNumber : undefined,
          accountType: typeof req.body?.accountType === 'string' ? req.body.accountType : undefined,
          instructions: typeof req.body?.instructions === 'string' ? req.body.instructions : undefined,
          requireTrxId: typeof req.body?.requireTrxId === 'boolean' ? req.body.requireTrxId : undefined,
          trxMinLen: req.body?.trxMinLen !== undefined ? Number(req.body.trxMinLen) : undefined,
          trxMaxLen: req.body?.trxMaxLen !== undefined ? Number(req.body.trxMaxLen) : undefined,
          trxRegex: typeof req.body?.trxRegex === 'string' ? req.body.trxRegex : undefined,
          trxPlaceholder: typeof req.body?.trxPlaceholder === 'string' ? req.body.trxPlaceholder : undefined,
          enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
          sortOrder: req.body?.sortOrder !== undefined ? Number(req.body.sortOrder) : undefined,
        },
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('payment_methods');
      scheduleBackupSync();
      res.json({ ok: true, method });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to update payment method.';
      res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/admin/payment-methods/:id', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const methodId = Number(req.params['id']);
    if (!Number.isInteger(methodId) || methodId <= 0) {
      res.status(400).json({ error: 'Invalid payment method ID.' });
      return;
    }
    try {
      await deletePaymentMethodAdmin(methodId, req.dbUser!.email, req.dbUser!.uid);
      invalidateShortCache('payment_methods');
      scheduleBackupSync();
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to delete payment method.';
      res.status(400).json({ error: msg });
    }
  });

  // --- PRIVATE GATE CHECK-IN API (ALL ROUTES REQUIRE Bearer GATE_API_SECRET + RATE LIMIT) ---
  app.use('/api/gate', requireGateSecret, gateRateLimiter);

  app.post('/api/gate/unlock', gateUnlockRateLimiter, async (req, res) => {
    const code1 = typeof req.body?.code1 === 'string' ? req.body.code1 : '';
    const code2 = typeof req.body?.code2 === 'string' ? req.body.code2 : '';
    const volunteerName =
      typeof req.body?.volunteer_name === 'string' ? req.body.volunteer_name : '';

    try {
      const result = await unlockGateSession(code1, code2, volunteerName);
      if (!result) {
        res.status(401).json({ error: 'Invalid, expired, or revoked access codes.' });
        return;
      }
      res.status(200).json(result);
    } catch (error) {
      console.error('POST /api/gate/unlock error:', error);
      res.status(500).json({ error: 'Gate unlock failed.' });
    }
  });

  app.post('/api/gate/status', async (req, res) => {
    const sessionId = typeof req.body?.session_id === 'string' ? req.body.session_id : '';
    try {
      const active = await verifyActiveGateSession(sessionId);
      if (!active) {
        res.status(401).json({ active: false, revoked: true });
        return;
      }
      res.status(200).json({ active: true });
    } catch (error) {
      console.error('POST /api/gate/status error:', error);
      res.status(500).json({ error: 'Status check failed.' });
    }
  });

  app.post('/api/gate/lock', async (req, res) => {
    const sessionId = typeof req.body?.session_id === 'string' ? req.body.session_id : '';
    if (!sessionId.trim()) {
      res.status(400).json({ error: 'session_id is required.' });
      return;
    }
    try {
      await lockGateSession(sessionId);
      res.status(200).json({ ok: true, locked: true });
    } catch (error) {
      console.error('POST /api/gate/lock error:', error);
      res.status(500).json({ error: 'Failed to lock session.' });
    }
  });

  // Strict signed QR check-in endpoint (verifies HMAC-SHA256 signature & performs atomic check-in)
  app.post('/api/gate/check-in', async (req, res) => {
    const rawQr =
      typeof req.body?.qr_payload === 'string'
        ? req.body.qr_payload
        : typeof req.body?.token === 'string'
          ? req.body.token
          : typeof req.body?.ticket_id === 'string'
            ? req.body.ticket_id
            : '';
    const scannedBy = typeof req.body?.scanned_by === 'string' ? req.body.scanned_by : '';
    const scannedAt = typeof req.body?.scanned_at === 'string' ? req.body.scanned_at : undefined;
    const sessionId = typeof req.body?.session_id === 'string' ? req.body.session_id : '';

    try {
      const result = await verifyAndCheckInPass(rawQr, scannedBy, scannedAt, sessionId, {
        requireSignedQr: true,
      });
      if (result.status === 200 && result.body && result.body.outcome === 'valid') {
        scheduleBackupSync();
      }
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof QrSigningConfigError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error('POST /api/gate/check-in error:', error);
      res.status(500).json({ error: 'Gate check-in failed.' });
    }
  });

  app.post('/api/gate/verify', async (req, res) => {
    const ticketOrQr =
      typeof req.body?.qr_payload === 'string'
        ? req.body.qr_payload
        : typeof req.body?.ticket_id === 'string'
          ? req.body.ticket_id
          : '';
    const scannedBy = typeof req.body?.scanned_by === 'string' ? req.body.scanned_by : '';
    const scannedAt = typeof req.body?.scanned_at === 'string' ? req.body.scanned_at : undefined;
    const sessionId = typeof req.body?.session_id === 'string' ? req.body.session_id : '';

    try {
      const result = await verifyAndCheckInPass(ticketOrQr, scannedBy, scannedAt, sessionId);
      if (result.status === 200 && result.body && result.body.outcome === 'valid') {
        scheduleBackupSync();
      }
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof QrSigningConfigError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error('POST /api/gate/verify error:', error);
      res.status(500).json({ error: 'Verification failed.' });
    }
  });

  app.get('/api/gate/tickets/:ticketId', async (req, res) => {
    const ticketId = String(req.params['ticketId'] || '');
    const headerSess = req.headers['x-gate-session'];
    const sessionId =
      typeof headerSess === 'string'
        ? headerSess
        : typeof req.query['session_id'] === 'string'
          ? req.query['session_id']
          : '';
    try {
      const result = await lookupGatePassByTicketId(ticketId, sessionId);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error('GET /api/gate/tickets/:ticketId error:', error);
      res.status(500).json({ error: 'Ticket lookup failed.' });
    }
  });

  app.post('/api/gate/lookup', async (req, res) => {
    const ticketId =
      typeof req.body?.ticket_id === 'string'
        ? req.body.ticket_id
        : typeof req.body?.ticketId === 'string'
          ? req.body.ticketId
          : '';
    const sessionId =
      typeof req.body?.session_id === 'string'
        ? req.body.session_id
        : typeof req.headers['x-gate-session'] === 'string'
          ? req.headers['x-gate-session']
          : '';
    try {
      const result = await lookupGatePassByTicketId(ticketId, sessionId);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error('POST /api/gate/lookup error:', error);
      res.status(500).json({ error: 'Ticket lookup failed.' });
    }
  });

  app.post('/api/gate/search', async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query : '';
    const sessionId = typeof req.body?.session_id === 'string' ? req.body.session_id : '';

    try {
      const result = await searchGatePasses(query, sessionId);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error('POST /api/gate/search error:', error);
      res.status(500).json({ error: 'Search failed.' });
    }
  });

  // Catch-all 404 for unknown /api/gate/* methods/paths (never leak HTML or wildcard CORS)
  app.all('/api/gate/*', (_req, res) => {
    res.status(404).json({ error: 'Gate endpoint not found.' });
  });

  // --- MULTI-OPERATOR GATE SCANNER ADMIN API (Main Admin ONLY) ---
  app.get('/api/admin/scanner/operators', requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const operators = await listScannerOperatorsAdmin();
      res.json({ operators });
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error('GET /api/admin/scanner/operators error:', error);
      res.status(500).json({ error: 'Failed to load scanner operators.' });
    }
  });

  app.post('/api/admin/scanner/operators', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const operatorName = typeof req.body?.operatorName === 'string' ? req.body.operatorName : '';
    const gateLocation = typeof req.body?.gateLocation === 'string' ? req.body.gateLocation : '';
    const customScannerId =
      typeof req.body?.customScannerId === 'string' ? req.body.customScannerId : undefined;
    const customPin = typeof req.body?.customPin === 'string' ? req.body.customPin : undefined;

    try {
      // Returns generated scanner_id + plaintext PIN ONLY ONCE on creation
      const operator = await createScannerOperatorAdmin({
        operatorName,
        gateLocation,
        createdBy: req.dbUser!.email,
        customScannerId,
        customPin,
      });
      res.status(201).json({ ok: true, operator });
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      const msg = error instanceof Error ? error.message : 'Failed to create scanner operator.';
      res.status(400).json({ error: msg });
    }
  });

  app.post(
    '/api/admin/scanner/operators/:id/status',
    requireAuth,
    requireSuperAdmin,
    async (req: AuthRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const id = String(req.params['id'] || '').trim();
      const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';

      if (!isValidUuid(id)) {
        res.status(400).json({ error: 'Invalid operator ID.' });
        return;
      }
      if (!['active', 'inactive', 'revoked'].includes(status)) {
        res.status(400).json({ error: 'Invalid status. Must be active, inactive, or revoked.' });
        return;
      }
      try {
        const operator = await setScannerOperatorStatusAdmin(
          id,
          status as 'active' | 'inactive' | 'revoked',
          reason,
          req.dbUser!.email,
        );
        res.json({ ok: true, operator });
      } catch (error) {
        if (error instanceof ScannerMigrationMissingError) {
          res.status(503).json({ error: error.message, code: error.code });
          return;
        }
        const msg = error instanceof Error ? error.message : 'Failed to update operator status.';
        res.status(400).json({ error: msg });
      }
    },
  );

  app.get('/api/admin/scanner/checkins', requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const limit = Number(req.query['limit']) || 100;
    try {
      const checkins = await listScannerCheckinsAdmin(limit);
      res.json({ checkins });
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error('GET /api/admin/scanner/checkins error:', error);
      res.status(500).json({ error: 'Failed to load check-in attribution feed.' });
    }
  });

  // --- MULTI-OPERATOR SCANNER PORTAL API (SCAN-ID + PIN -> Hashed Opaque Session) ---
  const extractScannerBearer = (req: express.Request): string => {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) return '';
    return auth.slice('Bearer '.length).trim();
  };

  const allowedScannerOrigins = new Set(
    (process.env['SCANNER_ALLOWED_ORIGINS'] || '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter((s) => /^https?:\/\/[^/\s*]+$/i.test(s)),
  );

  app.use('/api/scanner', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.vary('Authorization');
    res.vary('Origin');
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim().replace(/\/+$/, '') : '';
    if (reqOrigin && allowedScannerOrigins.has(reqOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.post('/api/scanner/login', scannerLoginRateLimiter, async (req, res) => {
    const scannerId = typeof req.body?.scanner_id === 'string' ? req.body.scanner_id : '';
    const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
    const userAgent = String(req.headers['user-agent'] || '');

    try {
      const result = await scannerOperatorLogin(scannerId, pin, userAgent);
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error('POST /api/scanner/login error:', error);
      res.status(500).json({ error: 'Scanner login failed.' });
    }
  });

  app.post('/api/scanner/logout', scannerScanRateLimiter, async (req, res) => {
    const token = extractScannerBearer(req);
    try {
      if (token) await scannerOperatorLogout(token);
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      res.status(500).json({ error: 'Logout failed.' });
    }
  });

  app.get('/api/scanner/me', scannerScanRateLimiter, async (req, res) => {
    const token = extractScannerBearer(req);
    if (!token) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Missing session token.' });
      return;
    }
    try {
      const result = await scannerOperatorSessionInfo(token);
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      res.status(500).json({ error: 'Session verification failed.' });
    }
  });

  // Step 1: Verify signed QR -> mints 5-min single-use verification token (NO manual lookup, NO client gate/date override)
  app.post('/api/scanner/verify', scannerScanRateLimiter, async (req, res) => {
    const token = extractScannerBearer(req);
    if (!token) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Missing session token.' });
      return;
    }
    const qrPayload =
      typeof req.body?.qr_payload === 'string'
        ? req.body.qr_payload
        : typeof req.body?.token === 'string'
          ? req.body.token
          : '';
    const entryScope =
      req.body?.entry_scope === 'daily_entry' ? 'daily_entry' : 'single_festival_entry';

    try {
      const result = await scannerVerifySignedQr(token, qrPayload, entryScope);
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof QrSigningConfigError || error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error('POST /api/scanner/verify error:', error);
      res.status(500).json({ error: 'QR verification failed.' });
    }
  });

  // Step 2: Consume verification token -> atomic check-in returning ENTRY_ALLOWED or ALREADY_ENTERED
  app.post('/api/scanner/confirm', scannerScanRateLimiter, async (req, res) => {
    const token = extractScannerBearer(req);
    if (!token) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Missing session token.' });
      return;
    }
    const verificationToken =
      typeof req.body?.verification_token === 'string' ? req.body.verification_token : '';

    try {
      const result = await scannerConfirmCheckin(token, verificationToken);
      if (result.status === 200 && result.body['outcome'] === 'valid') {
        scheduleBackupSync();
      }
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error('POST /api/scanner/confirm error:', error);
      res.status(500).json({ error: 'Check-in confirmation failed.' });
    }
  });

  app.all('/api/scanner/*', (_req, res) => {
    res.status(404).json({ error: 'Scanner API endpoint not found.' });
  });

  // Catch-all 404 for other unknown /api/* routes so callers receive JSON instead of SPA HTML
  app.all('/api/*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // JSON-only error handler for /api/* so Express never returns HTML error pages (e.g. 413/400/500/503)
  app.use(
    '/api',
    (err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const e = (err && typeof err === 'object' ? err : {}) as {
        type?: string;
        status?: number;
        statusCode?: number;
        message?: string;
      };
      res.setHeader('Cache-Control', 'no-store');
      if (e.type === 'entity.too.large' || e.status === 413) {
        res.status(413).json({
          error: 'Uploaded payload is too large. Please choose a smaller image and try again.',
          code: 'PAYLOAD_TOO_LARGE',
        });
        return;
      }
      if (e.type === 'entity.parse.failed' || (err instanceof SyntaxError && e.status === 400)) {
        res.status(400).json({
          error: 'Invalid JSON request body.',
          code: 'INVALID_JSON',
        });
        return;
      }
      const rawStatus = Number(e.status || e.statusCode || 500);
      const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
      console.error(`API error on ${req.method} ${req.originalUrl}:`, err);
      res.status(status).json({
        error: status >= 500 ? 'Internal server error.' : e.message || 'Request failed.',
        code: status === 503 ? 'SERVICE_UNAVAILABLE' : 'API_ERROR',
      });
    },
  );

  // Vite middleware in dev (only when explicitly enabled); built static dist/ for standalone Node prod
  if (enableVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (!process.env['VERCEL']) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          const normalized = filePath.replace(/\\/g, '/');
          if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (normalized.includes('/images/')) {
            res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(404).json({ error: 'API endpoint not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  if (enableScheduler && !process.env['VERCEL']) {
    startBackupSyncScheduler();
  }

  return app;
}

function readCliArg(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  const prefixed = process.argv.find((arg) => arg.startsWith(`${name}=`));
  return prefixed ? prefixed.slice(name.length + 1) : undefined;
}

function isRunningDirectly(): boolean {
  if (process.env['VERCEL'] || !process.argv[1]) return false;
  const entry = path.resolve(process.argv[1]);
  const self = path.resolve(__filename);
  if (entry === self) return true;
  const stripExt = (p: string) => p.replace(/\.(ts|mts|cts|js|mjs|cjs)$/, '');
  return stripExt(entry) === stripExt(self);
}

if (isRunningDirectly()) {
  const cliPort = Number(readCliArg('--port'));
  const listenPort = Number.isFinite(cliPort) && cliPort > 0 ? cliPort : PORT;
  const listenHost = readCliArg('--host') || process.env['HOST'] || '0.0.0.0';

  createApp({ enableVite: !isProd, enableScheduler: false })
    .then((app) => {
      app.listen(listenPort, listenHost, () => {
        console.log(`NDOBAC server listening on http://${listenHost}:${listenPort}`);
        startBackupSyncScheduler();
      });
    })
    .catch((err) => {
      console.error('Server failed to start:', err);
      process.exit(1);
    });
}
