import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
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
  iterateAdminPaymentsForExport,
  listAdminPayments,
  listAllPaymentMethodsAdmin,
  listPublicPaymentMethods,
  rejectRegistrationPayment,
  resendRegistrationTicketEmailAdmin,
  resubmitNaf9Payment,
  SegmentUnavailableError,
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
  verifyCaReferralCodePublic,
} from './src/db/referrals.ts';
import { QrSigningConfigError, signOpaqueQrJti } from './src/lib/qr-sign.ts';
import {
  requireAuth,
  requireCaAccount,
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
  adminCaPatchSchema,
  adminPaymentPatchSchema,
  approveRequestSchema,
  caRegisterSchema,
  caSettingsSchema,
  caUpdateMeSchema,
  createGateCodesSchema,
  createPageSchema,
  createParticipantSchema,
  createPaymentMethodSchema,
  createScannerOperatorSchema,
  gateCheckInSchema,
  gateLookupSchema,
  gateSearchSchema,
  gateSessionSchema,
  gateUnlockSchema,
  naf9DriveSubmissionSchema,
  naf9RegisterSchema,
  naf9ResubmitSchema,
  parseBody,
  referralSettingsSchema,
  rejectReasonSchema,
  verifyCaCodeSchema,
  requestAccessSchema,
  saveSectionSchema,
  scannerConfirmSchema,
  scannerLoginSchema,
  scannerOperatorStatusSchema,
  scannerVerifySchema,
  updatePageSchema,
  updatePaymentMethodSchema,
  uploadsConfigSchema,
  upsertUserSchema,
} from './src/lib/validation.ts';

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

const caVerifyRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 40,
  keyPrefix: 'ca_verify',
  message: 'Too many CA code checks. Please wait a moment and try again.',
});

const registerInFlight = new Set<string>();

const PUBLIC_CACHE_TTL_MS = 30_000;
const CA_VERIFY_CACHE_TTL_MS = 15_000;
const PUBLIC_CACHE_HEADER = 'public, max-age=30, s-maxage=60, stale-while-revalidate=120';

interface ShortCacheEntry<T> {
  expiresAt: number;
  value: T;
}

const shortPublicCache = new Map<string, ShortCacheEntry<unknown>>();
const shortInFlight = new Map<string, Promise<unknown>>();

function csvCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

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
      if (shortPublicCache.size > 2000) {
        const cutoff = Date.now();
        for (const [k, v] of shortPublicCache) {
          if (v.expiresAt <= cutoff) shortPublicCache.delete(k);
        }
      }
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

function invalidateShortCacheByPrefix(prefix: string): void {
  for (const key of shortPublicCache.keys()) {
    if (key.startsWith(prefix)) shortPublicCache.delete(key);
  }
}

function buildContentSecurityPolicy(nonce?: string): string {
  const scriptSrc = nonce
    ? isProd
      ? `script-src 'self' 'nonce-${nonce}' https://apis.google.com https://accounts.google.com`
      : `script-src 'self' 'nonce-${nonce}' 'unsafe-eval' https://apis.google.com https://accounts.google.com`
    : isProd
      ? "script-src 'self' https://apis.google.com https://accounts.google.com"
      : "script-src 'self' 'unsafe-eval' https://apis.google.com https://accounts.google.com";
  return [
    "default-src 'self'",
    scriptSrc,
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
}

function injectScriptNonce(html: string, nonce: string): string {
  return html.replace(/<script\b(?![^>]*\bnonce=)/gi, `<script nonce="${nonce}"`);
}

function safeServerErrorMessage(err: unknown, fallback: string): string {
  if (!isProd && err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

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

  // Baseline security headers with per-request CSP nonce (no 'unsafe-inline' in script-src)
  app.use((req, res, next) => {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.locals['cspNonce'] = nonce;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', buildContentSecurityPolicy(nonce));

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
        canAccessCa:
          (req.signInProvider === 'google.com' && req.user?.email_verified === true) ||
          (req.signInProvider === 'password' && Boolean(req.user?.email && req.user.email.includes('@'))),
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
    const body = parseBody(requestAccessSchema, req.body, res);
    if (!body) return;
    const note = body.note || '';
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
    const body = parseBody(approveRequestSchema, req.body, res);
    if (!body) return;
    try {
      await approveAccessRequest(
        requestId,
        body.allowedPages,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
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
    const body = parseBody(saveSectionSchema, req.body, res);
    if (!body) return;
    const payload = body.data;
    try {
      const saved = await saveSiteSection(
        key as SectionKey,
        payload as Record<string, unknown>,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('sections');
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
    const body = parseBody(createPageSchema, req.body, res);
    if (!body) return;
    try {
      const result = await createCustomPageAdmin(
        {
          label: body.label,
          slug: body.slug,
          title: body.title,
          subtitle: body.subtitle,
          showInNav: body.showInNav !== false,
          showInFooter: body.showInFooter !== false,
        },
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('sections');
      res.status(201).json({ ok: true, ...result });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to create custom page.';
      res.status(400).json({ error: msg });
    }
  });

  app.put('/api/admin/pages/:key', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = parseBody(updatePageSchema, req.body, res);
    if (!body) return;
    try {
      const result = await updateCustomPageMetaAdmin(
        String(req.params['key'] || ''),
        {
          label: body.label,
          title: body.title,
          subtitle: body.subtitle,
          showInNav: body.showInNav,
          showInFooter: body.showInFooter,
        },
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('sections');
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
    const body = parseBody(upsertUserSchema, req.body, res);
    if (!body) return;
    const email = body.email;
    const allowedPages = body.allowedPages;
    const active = body.active !== false;
    try {
      const saved = await upsertSubAdmin(
        email,
        allowedPages,
        active,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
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
    const body = parseBody(createGateCodesSchema, req.body, res);
    if (!body) return;
    const label = body.label || 'Gate Desk';
    const rawHours = body.expiresInHours;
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
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to revoke access code pair.';
      res.status(400).json({ error: msg });
    }
  });

  // Main Admin ONLY: List participants & check-in counts (server-side paginated & searchable)
  app.get('/api/admin/participants', requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const data = await listParticipantsForAdmin({
        page: Number(req.query['page']) || 1,
        pageSize: Number(req.query['pageSize']) || 50,
        search: typeof req.query['search'] === 'string' ? req.query['search'].slice(0, 120) : '',
        status: typeof req.query['status'] === 'string' ? req.query['status'].slice(0, 32) : '',
      });
      res.json(data);
    } catch (error) {
      console.error('GET /api/admin/participants error:', error);
      res.status(500).json({ error: 'Failed to load participants.' });
    }
  });

  // Main Admin ONLY: Manually add a 9th NAF participant pass
  app.post('/api/admin/participants', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = parseBody(createParticipantSchema, req.body, res);
    if (!body) return;
    const participantName = body.participantName;
    const institutionName = body.institutionName;
    const segments = Array.isArray(body.segments)
      ? body.segments
      : typeof body.segments === 'string'
        ? body.segments.split(',').map((s: string) => s.trim()).filter(Boolean)
        : [];
    try {
      const pass = await createParticipantPass({
        participantName,
        institutionName,
        email: body.email || '',
        phone: body.phone || '',
        segments,
      });
      const qrPayload = signOpaqueQrJti(pass.qrJti);
      const qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 260,
        margin: 2,
        errorCorrectionLevel: 'M',
      });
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

  app.get('/api/ca/me', requireAuth, requireCaAccount, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const ca = await getMyCaRegistration(req.dbUser!.uid, req.dbUser!.email);
      res.json({ ca: await enrichCaForSelf(ca) });
    } catch (error) {
      console.error('GET /api/ca/me error:', error);
      res.status(500).json({ error: 'Failed to load Campus Ambassador status.' });
    }
  });

  app.get('/api/ca/me/photo', requireAuth, requireCaAccount, async (req: AuthRequest, res) => {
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
    const body = parseBody(uploadsConfigSchema, req.body, res);
    if (!body) return;
    const uploadType = body.type;

    const originalFileName = body.originalFileName || '';
    let mimeType = sanitizeMimeType(body.mimeType, 'application/octet-stream');

    let standardizedFileName = '';
    try {
      mimeType = assertSafeUploadMimeType(uploadType, mimeType, originalFileName);
      if (uploadType === 'ca') {
        const isGoogle = req.signInProvider === 'google.com' && req.user?.email_verified === true;
        const isEmailPassword =
          req.signInProvider === 'password' && Boolean(req.user?.email && req.user.email.includes('@'));
        if (!isGoogle && !isEmailPassword) {
          res.status(403).json({
            error: 'Campus Ambassador uploads require signing in with Email & Password or Google.',
            code: 'CA_SIGNIN_REQUIRED',
          });
          return;
        }
        const name = body.name || req.dbUser!.displayName || 'Applicant';
        const institution = body.institution || 'Institution';
        standardizedFileName = buildStandardizedFileName({
          name,
          institution,
          label: 'CA',
          originalFileName,
          mimeType,
        });
      } else {
        const regDbId = Number(body.regId);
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
      if (error instanceof SegmentUnavailableError) {
        res.status(403).json({ error: error.message, code: error.code });
        return;
      }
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
    requireCaAccount,
    caRegisterRateLimiter,
    express.json({ limit: '4mb' }),
    async (req: AuthRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const body = parseBody(caRegisterSchema, req.body, res);
      if (!body) return;
      const educationalLevel = body.educationalLevel ?? body.className ?? '';
      const className = body.className ?? educationalLevel;

      try {
        const ca = await registerCampusAmbassador(req.dbUser!.uid, req.dbUser!.email, {
          fullName: body.fullName,
          institutionName: body.institutionName,
          branch: body.branch ?? '',
          educationalLevel,
          className,
          rollNo: body.rollNo ?? '',
          phone: body.phone ?? '',
          whatsappNumber: body.whatsappNumber ?? '',
          facebookUrl: body.facebookUrl ?? '',
          instagramUrl: body.instagramUrl ?? '',
          socialFollowers: body.socialFollowers ?? '',
          previousExperience: body.previousExperience ?? '',
          caAchievement: body.caAchievement ?? '',
          estimatedParticipants: body.estimatedParticipants ?? '',
          institutionalClubs: body.institutionalClubs ?? '',
          extraCurricularActivities: body.extraCurricularActivities ?? '',
          obacMemberRef: body.obacMemberRef ?? '',
          acknowledged: body.acknowledged,
          customAnswers: body.customAnswers,
          photoBase64: body.photoBase64,
          photoMime: body.photoMime ?? '',
          photoFileId: body.photoFileId,
          photoUrl: body.photoUrl,
          photoDirectUrl: body.photoDirectUrl,
          photoFileName: body.photoFileName,
          photoFileSize: body.photoFileSize,
        });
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
    requireCaAccount,
    caRegisterRateLimiter,
    express.json({ limit: '4mb' }),
    async (req: AuthRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const body = parseBody(caUpdateMeSchema, req.body, res);
      if (!body) return;
      try {
        const ca = await updateMyCaRegistration(
          req.dbUser!.uid,
          req.dbUser!.email,
          body as Record<string, unknown>,
        );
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
    const body = parseBody(caSettingsSchema, req.body, res);
    if (!body) return;
    try {
      const settings = await saveCaSettings(body, req.dbUser!.email, req.dbUser!.uid);
      invalidateShortCache('ca_settings');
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
          error: isProd ? 'Google Sheets one-way backup sync failed.' : (status.lastError || 'Google Sheets one-way backup sync failed.'),
          status: isProd ? { ...status, lastError: status.lastError ? 'Sync failed (see server logs).' : null } : status,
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
      console.error('POST /api/admin/ca/sync-sheets error:', error);
      res.status(500).json({
        error: safeServerErrorMessage(error, 'Google Sheets backup sync failed.'),
        status: getSheetsBackupStatus(),
      });
    }
  });

  // Strictly Main Admin-only referral points & club member referral routes
  app.post('/api/admin/ca/recalculate-points', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await recalculateAllReferralPointsAdmin(req.dbUser!.email, req.dbUser!.uid);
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
    const body = parseBody(referralSettingsSchema, req.body, res);
    if (!body) return;
    try {
      const settings = await saveReferralSettingsAdmin(
        body as Record<string, unknown>,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('referral_fields');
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
    const body = parseBody(adminCaPatchSchema, req.body, res);
    if (!body) return;
    try {
      const ca = await updateCaFieldsAdmin(
        caId,
        body,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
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
      invalidateShortCacheByPrefix('ca_verify:');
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
    const body = parseBody(rejectReasonSchema, req.body, res);
    if (!body) return;
    const reason = body.reason || '';
    try {
      const ca = await rejectCaRegistrationAdmin(caId, req.dbUser!.email, req.dbUser!.uid, reason);
      invalidateShortCacheByPrefix('ca_verify:');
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

  // Real-time CA code verification for the optional referral field on registration
  const handleVerifyCaCode = async (rawCode: unknown, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const normalized = String(rawCode ?? '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '')
      .slice(0, 48);
    if (!normalized) {
      res.status(400).json({ valid: false, code: '', message: 'Please enter a CA code to verify.' });
      return;
    }
    try {
      const result = await withShortCache(`ca_verify:${normalized}`, CA_VERIFY_CACHE_TTL_MS, () =>
        verifyCaReferralCodePublic(normalized),
      );
      if (!result.valid) {
        res.status(404).json(result);
        return;
      }
      res.json(result);
    } catch (error) {
      console.error('verify-ca-code error:', error);
      res.status(500).json({ valid: false, code: normalized, message: 'Could not verify CA code right now.' });
    }
  };

  app.get('/api/naf9/verify-ca-code', caVerifyRateLimiter, async (req, res) => {
    await handleVerifyCaCode(req.query['code'], res);
  });

  app.post('/api/naf9/verify-ca-code', caVerifyRateLimiter, async (req, res) => {
    const body = parseBody(verifyCaCodeSchema, req.body, res);
    if (!body) return;
    await handleVerifyCaCode(body.code, res);
  });

  // Submit a new 9th NAF segment registration (linked to signed-in user, pending payment verification)
  app.post('/api/naf9/register', requireAuth, naf9WriteRateLimiter, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = parseBody(naf9RegisterSchema, req.body, res);
    if (!body) return;

    const lockKey = `${req.dbUser!.uid}:${body.segmentId.trim().toLowerCase()}:${body.name.trim().toLowerCase()}`;
    if (registerInFlight.has(lockKey)) {
      res.status(409).json({
        error: 'Your registration is already being submitted. Please wait a moment.',
        code: 'DUPLICATE_SUBMIT_IN_FLIGHT',
      });
      return;
    }
    registerInFlight.add(lockKey);

    try {
      const created = await createNaf9Registration(req.dbUser!.uid, req.dbUser!.email, {
        participantName: body.name,
        institutionName: body.institution,
        classBatch: body.classBatch ?? '',
        phone: body.phone ?? '',
        segmentId: body.segmentId,
        segmentTitle: body.segmentTitle ?? '',
        segmentCategory: body.segmentCategory ?? 'INDOOR',
        amount: body.amount ?? body.fee ?? 0,
        paymentMethod: body.method ?? 'bKash',
        senderNumber: body.senderNumber ?? '',
        trxId: body.trxId ?? '',
        teamMembers: body.team ?? '',
        caReferralCode: body.caReferralCode ?? '',
        clubMemberRef: body.clubMemberRef ?? '',
        subCategory: body.subCategory ?? '',
        gender: body.gender ?? '',
      });
      res.status(201).json({
        ok: true,
        id: created.id,
        regId: created.regId,
        division: created.division || '',
        status: created.status,
      });
    } catch (error) {
      if (error instanceof SegmentUnavailableError) {
        res.status(403).json({ error: error.message, code: error.code });
        return;
      }
      const msg = error instanceof Error ? error.message : 'Failed to save registration.';
      res.status(400).json({ error: msg });
    } finally {
      registerInFlight.delete(lockKey);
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
    const body = parseBody(naf9ResubmitSchema, req.body, res);
    if (!body) return;
    try {
      await resubmitNaf9Payment(
        req.dbUser!.uid,
        regDbId,
        body.method ?? 'bKash',
        body.senderNumber ?? '',
        body.trxId ?? '',
      );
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
    const body = parseBody(naf9DriveSubmissionSchema, req.body, res);
    if (!body) return;
    try {
      const meta = await addNaf9DriveSubmission(req.dbUser!.uid, regDbId, {
        driveUrl: body.driveUrl ?? '',
        fileUrl: body.fileUrl,
        fileId: body.fileId,
        directViewUrl: body.directViewUrl,
        fileName: body.fileName,
        mimeType: body.mimeType,
        fileSize: body.fileSize,
      });
      res.status(201).json({ ok: true, submission: meta });
    } catch (error) {
      if (error instanceof SegmentUnavailableError) {
        res.status(403).json({ error: error.message, code: error.code });
        return;
      }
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

  app.get('/api/admin/payments', requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const data = await listAdminPayments({
        page: Number(req.query['page']) || 1,
        pageSize: Number(req.query['pageSize']) || 50,
        search: typeof req.query['search'] === 'string' ? req.query['search'].slice(0, 120) : '',
        segment: typeof req.query['segment'] === 'string' ? req.query['segment'].slice(0, 120) : '',
        status: typeof req.query['status'] === 'string' ? req.query['status'].slice(0, 32) : '',
        caCode: typeof req.query['caCode'] === 'string' ? req.query['caCode'].slice(0, 60) : '',
      });
      res.json(data);
    } catch (error) {
      console.error('GET /api/admin/payments error:', error);
      res.status(500).json({ error: 'Failed to load payments.' });
    }
  });

  app.get('/api/admin/payments/export.csv', requireAuth, requireSuperAdmin, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const query = {
      search: typeof req.query['search'] === 'string' ? req.query['search'].slice(0, 120) : '',
      segment: typeof req.query['segment'] === 'string' ? req.query['segment'].slice(0, 120) : '',
      status: typeof req.query['status'] === 'string' ? req.query['status'].slice(0, 32) : '',
      caCode: typeof req.query['caCode'] === 'string' ? req.query['caCode'].slice(0, 60) : '',
    };
    const dateStamp = new Date().toISOString().slice(0, 10);
    try {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="9th-naf-2027-registrations-${dateStamp}.csv"`,
      );
      res.write('\uFEFF');
      res.write(
        [
          'Reg ID',
          'Ticket ID',
          'Participant Name',
          'Institution',
          'Class / Batch',
          'Division',
          'Email',
          'Phone',
          'Segment',
          'Category',
          'Amount (BDT)',
          'Payment Method',
          'Sender Number',
          'TrxID',
          'Team Members',
          'CA Referral Code',
          'Club Member Ref',
          'Referral Status',
          'Awarded Points',
          'Status',
          'Rejection Reason',
          'Verified By',
          'Drive URLs',
          'Created At',
        ]
          .map(csvCell)
          .join(',') + '\r\n',
      );
      let exportedCount = 0;
      for await (const batch of iterateAdminPaymentsForExport(query, 500)) {
        const chunk = batch
          .map((r) =>
            [
              r.regId,
              r.ticketId,
              r.participantName,
              r.institutionName,
              r.classBatch,
              r.division,
              r.ownerEmail,
              r.phone,
              r.segmentTitle,
              r.segmentCategory,
              r.amount,
              r.paymentMethod,
              r.senderNumber,
              r.trxId,
              r.teamMembers,
              r.caReferralCode,
              r.clubMemberRef,
              r.referralStatus,
              r.awardedPoints,
              r.status,
              r.rejectionReason,
              r.verifiedBy,
              r.driveUrls,
              r.createdAt,
            ]
              .map(csvCell)
              .join(','),
          )
          .join('\r\n');
        if (chunk) {
          exportedCount += batch.length;
          res.write(chunk + '\r\n');
        }
      }
      res.end();
      void logAuditEvent(
        req.dbUser!.email,
        req.dbUser!.uid,
        'export_registrations_csv',
        'naf9_registrations',
        `Exported ${exportedCount} registrations to CSV`,
      ).catch(() => {});
    } catch (error) {
      console.error('GET /api/admin/payments/export.csv error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to export registrations CSV.' });
      } else {
        res.end();
      }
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
    const body = parseBody(rejectReasonSchema, req.body, res);
    if (!body) return;
    const reason = body.reason || '';
    try {
      await rejectRegistrationPayment(regDbId, reason, req.dbUser!.email, req.dbUser!.uid);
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
    const body = parseBody(adminPaymentPatchSchema, req.body, res);
    if (!body) return;
    try {
      await updateRegistrationAdmin(
        regDbId,
        body,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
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
    const body = parseBody(createPaymentMethodSchema, req.body, res);
    if (!body) return;
    try {
      const method = await createPaymentMethodAdmin(
        {
          name: body.name,
          accountNumber: body.accountNumber ?? '',
          accountType: body.accountType ?? 'Send Money',
          instructions: body.instructions ?? '',
          requireTrxId: body.requireTrxId !== false,
          trxMinLen: body.trxMinLen,
          trxMaxLen: body.trxMaxLen,
          trxRegex: body.trxRegex ?? '',
          trxPlaceholder: body.trxPlaceholder ?? '9B4K7L2M8P',
          enabled: body.enabled !== false,
          sortOrder: body.sortOrder,
        },
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('payment_methods');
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
    const body = parseBody(updatePaymentMethodSchema, req.body, res);
    if (!body) return;
    try {
      const method = await updatePaymentMethodAdmin(
        methodId,
        body,
        req.dbUser!.email,
        req.dbUser!.uid,
      );
      invalidateShortCache('payment_methods');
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
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to delete payment method.';
      res.status(400).json({ error: msg });
    }
  });

  // --- PRIVATE GATE CHECK-IN API (ALL ROUTES REQUIRE Bearer GATE_API_SECRET + RATE LIMIT) ---
  app.use('/api/gate', requireGateSecret, gateRateLimiter);

  app.post('/api/gate/unlock', gateUnlockRateLimiter, async (req, res) => {
    const body = parseBody(gateUnlockSchema, req.body, res);
    if (!body) return;
    const code1 = body.code1;
    const code2 = body.code2;
    const volunteerName = body.volunteer_name || '';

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
    const body = parseBody(gateSessionSchema, req.body, res);
    if (!body) return;
    const sessionId = body.session_id || '';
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
    const body = parseBody(gateSessionSchema, req.body, res);
    if (!body) return;
    const sessionId = body.session_id || '';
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
    const body = parseBody(gateCheckInSchema, req.body, res);
    if (!body) return;
    const rawQr = body.qr_payload || body.token || body.ticket_id || '';
    const scannedBy = body.scanned_by || '';
    const scannedAt = body.scanned_at;
    const sessionId = body.session_id || '';

    try {
      const result = await verifyAndCheckInPass(rawQr, scannedBy, scannedAt, sessionId, {
        requireSignedQr: true,
      });
      if (result.status === 200 && result.body && result.body.outcome === 'valid') {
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
    const body = parseBody(gateCheckInSchema, req.body, res);
    if (!body) return;
    const ticketOrQr = body.qr_payload || body.ticket_id || body.token || '';
    const scannedBy = body.scanned_by || '';
    const scannedAt = body.scanned_at;
    const sessionId = body.session_id || '';

    try {
      const result = await verifyAndCheckInPass(ticketOrQr, scannedBy, scannedAt, sessionId);
      if (result.status === 200 && result.body && result.body.outcome === 'valid') {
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
    const body = parseBody(gateLookupSchema, req.body, res);
    if (!body) return;
    const ticketId = body.ticket_id || body.ticketId || '';
    const sessionId =
      body.session_id ||
      (typeof req.headers['x-gate-session'] === 'string' ? req.headers['x-gate-session'] : '');
    try {
      const result = await lookupGatePassByTicketId(ticketId, sessionId);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error('POST /api/gate/lookup error:', error);
      res.status(500).json({ error: 'Ticket lookup failed.' });
    }
  });

  app.post('/api/gate/search', async (req, res) => {
    const body = parseBody(gateSearchSchema, req.body, res);
    if (!body) return;
    const query = body.query || '';
    const sessionId = body.session_id || '';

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
    const body = parseBody(createScannerOperatorSchema, req.body, res);
    if (!body) return;

    try {
      // Returns generated scanner_id + plaintext PIN ONLY ONCE on creation
      const operator = await createScannerOperatorAdmin({
        operatorName: body.operatorName,
        gateLocation: body.gateLocation,
        createdBy: req.dbUser!.email,
        customScannerId: body.customScannerId,
        customPin: body.customPin,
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
      if (!isValidUuid(id)) {
        res.status(400).json({ error: 'Invalid operator ID.' });
        return;
      }
      const body = parseBody(scannerOperatorStatusSchema, req.body, res);
      if (!body) return;
      try {
        const operator = await setScannerOperatorStatusAdmin(
          id,
          body.status,
          body.reason || '',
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
    const body = parseBody(scannerLoginSchema, req.body, res);
    if (!body) return;
    const scannerId = body.scanner_id;
    const pin = body.pin;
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
    const body = parseBody(scannerVerifySchema, req.body, res);
    if (!body) return;
    const qrPayload = body.qr_payload || body.token || '';
    const entryScope =
      body.entry_scope === 'daily_entry' ? 'daily_entry' : 'single_festival_entry';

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
    const body = parseBody(scannerConfirmSchema, req.body, res);
    if (!body) return;
    const verificationToken = body.verification_token;

    try {
      const result = await scannerConfirmCheckin(token, verificationToken);
      if (result.status === 200 && result.body['outcome'] === 'valid') {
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
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.get('*', async (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(404).json({ error: 'API endpoint not found.' });
        return;
      }
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        const template = fs.readFileSync(indexPath, 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        const nonce = String(res.locals['cspNonce'] || '');
        const finalHtml = nonce ? injectScriptNonce(transformed, nonce) : transformed;
        res.setHeader('Cache-Control', 'no-store');
        res.type('html').send(finalHtml);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else if (!process.env['VERCEL']) {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    const cachedIndexHtml = fs.existsSync(distIndexPath)
      ? fs.readFileSync(distIndexPath, 'utf8')
      : '';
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
      const nonce = String(res.locals['cspNonce'] || '');
      const html = cachedIndexHtml || fs.readFileSync(distIndexPath, 'utf8');
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.type('html').send(nonce ? injectScriptNonce(html, nonce) : html);
    });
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
      });
    })
    .catch((err) => {
      console.error('Server failed to start:', err);
      process.exit(1);
    });
}
