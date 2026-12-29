import crypto from 'node:crypto';

export const UPLOAD_TOKEN_TTL_MS = 20 * 60 * 1000; // 20 minutes
export const DEFAULT_MAX_UPLOAD_BYTES = 2_000_000_000; // 2 GB safety ceiling

export interface UploadTokenClaims {
  v: 1;
  uid: string;
  type: 'ca' | 'lensation';
  fileName: string;
  mimeType: string;
  uploadId: string;
  maxBytes: number;
  iat: number;
  exp: number;
}

export function generateUploadId(): string {
  return `u_${crypto.randomBytes(12).toString('hex')}`;
}

/**
 * Creates a short-lived HMAC-SHA256-signed upload session token compatible with
 * Google Apps Script `Utilities.computeHmacSha256Signature` + `base64EncodeWebSafe`.
 * Keeps GAS_UPLOAD_SECRET strictly server-side (never returned to the browser).
 */
export function createSignedUploadToken(
  secret: string,
  params: {
    uid: string;
    type: 'ca' | 'lensation';
    fileName: string;
    mimeType: string;
    uploadId?: string;
    maxBytes?: number;
    ttlMs?: number;
  },
): { uploadToken: string; uploadId: string; expiresAt: number } {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) {
    throw new Error('Upload signing secret is not configured.');
  }

  const now = Date.now();
  const ttlMs =
    typeof params.ttlMs === 'number' && Number.isFinite(params.ttlMs) && params.ttlMs > 0
      ? Math.min(60 * 60 * 1000, Math.round(params.ttlMs))
      : UPLOAD_TOKEN_TTL_MS;
  const expiresAt = now + ttlMs;
  const uploadId =
    params.uploadId && /^[a-zA-Z0-9_-]{8,48}$/.test(params.uploadId)
      ? params.uploadId
      : generateUploadId();
  const maxBytes =
    typeof params.maxBytes === 'number' && Number.isFinite(params.maxBytes) && params.maxBytes > 0
      ? Math.min(DEFAULT_MAX_UPLOAD_BYTES, Math.round(params.maxBytes))
      : DEFAULT_MAX_UPLOAD_BYTES;

  const claims: UploadTokenClaims = {
    v: 1,
    uid: String(params.uid || '').slice(0, 128),
    type: params.type,
    fileName: String(params.fileName || 'upload').slice(0, 180),
    mimeType: String(params.mimeType || 'application/octet-stream').slice(0, 120),
    uploadId,
    maxBytes,
    iat: now,
    exp: expiresAt,
  };

  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', cleanSecret)
    .update(payloadB64, 'utf8')
    .digest('base64url');

  return {
    uploadToken: `${payloadB64}.${sigB64}`,
    uploadId,
    expiresAt,
  };
}
