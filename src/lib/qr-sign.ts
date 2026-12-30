import crypto from 'node:crypto';

const QR_V1_PREFIX = 'N9P1';
const QR_V2_PREFIX = 'N9P2';

export class QrSigningConfigError extends Error {
  readonly code = 'QR_SECRET_MISSING';
  constructor(
    message = 'QR signing secret is not configured. Set QR_HMAC_SECRET in server environment variables.',
  ) {
    super(message);
    this.name = 'QrSigningConfigError';
  }
}

function getQrSigningSecret(): Buffer {
  const configured =
    (process.env['QR_HMAC_SECRET'] || '').trim() ||
    (process.env['QR_SIGNING_SECRET'] || '').trim();
  if (!configured) {
    throw new QrSigningConfigError();
  }
  return crypto.createHash('sha256').update(configured, 'utf8').digest();
}

function computeHmac(input: string, secret: Buffer): Buffer {
  return crypto.createHmac('sha256', secret).update(input, 'utf8').digest();
}

/**
 * Generates an opaque 128-bit random token identifier (jti/nonce) containing zero PII.
 */
export function generateQrJti(): string {
  return crypto.randomBytes(16).toString('base64url');
}

/**
 * Encodes ONLY an opaque version + random jti + HMAC-SHA256 signature (`N9P2.<jti>.<sig>`).
 * Contains zero PII (no name, email, phone, roll, institution, or raw ticket ID).
 */
export function signOpaqueQrJti(qrJti: string): string {
  const cleanJti = qrJti.trim();
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(cleanJti)) {
    throw new Error('Cannot sign an invalid opaque QR token ID.');
  }
  const sigB64 = computeHmac(`${QR_V2_PREFIX}.${cleanJti}`, getQrSigningSecret()).toString('base64url');
  return `${QR_V2_PREFIX}.${cleanJti}.${sigB64}`;
}

export function isSignedQrPayload(rawInput: string): boolean {
  const trimmed = rawInput.trim();
  return trimmed.startsWith(`${QR_V2_PREFIX}.`) || trimmed.startsWith(`${QR_V1_PREFIX}.`);
}

export type QrVerifyResult =
  | { valid: true; version: 2; jti: string }
  | { valid: true; version: 1; ticketId: string }
  | { valid: false; reason: 'malformed' | 'invalid_signature' | 'unsupported_version' };

export function verifyQrPayload(rawToken: string): QrVerifyResult {
  const clean = rawToken.trim();
  const parts = clean.split('.');
  if (parts.length !== 3 || !parts[1] || !parts[2]) {
    return { valid: false, reason: 'malformed' };
  }

  const [prefix, middle, sigB64] = parts;
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return { valid: false, reason: 'malformed' };
  }

  if (prefix === QR_V2_PREFIX) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(middle)) {
      return { valid: false, reason: 'malformed' };
    }
    const expectedSig = computeHmac(`${QR_V2_PREFIX}.${middle}`, getQrSigningSecret());
    if (
      providedSig.length !== expectedSig.length ||
      providedSig.toString('base64url') !== sigB64 ||
      !crypto.timingSafeEqual(providedSig, expectedSig)
    ) {
      return { valid: false, reason: 'invalid_signature' };
    }
    return { valid: true, version: 2, jti: middle };
  }

  if (prefix === QR_V1_PREFIX) {
    const expectedSig = computeHmac(middle, getQrSigningSecret());
    if (
      providedSig.length !== expectedSig.length ||
      providedSig.toString('base64url') !== sigB64 ||
      !crypto.timingSafeEqual(providedSig, expectedSig)
    ) {
      return { valid: false, reason: 'invalid_signature' };
    }
    try {
      const decoded = JSON.parse(Buffer.from(middle, 'base64url').toString('utf8')) as {
        v?: unknown;
        t?: unknown;
      };
      if (decoded?.v !== 1 || typeof decoded.t !== 'string' || !decoded.t.trim()) {
        return { valid: false, reason: 'unsupported_version' };
      }
      return { valid: true, version: 1, ticketId: decoded.t.trim().toUpperCase() };
    } catch {
      return { valid: false, reason: 'malformed' };
    }
  }

  return { valid: false, reason: 'unsupported_version' };
}
