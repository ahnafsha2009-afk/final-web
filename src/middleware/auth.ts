import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { syncAuthenticatedUser } from '../db/access.ts';
import type { UserRole } from '../db/schema.ts';

export interface DbUserRecord {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  allowedPages: string[];
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: DbUserRecord;
  signInProvider?: string;
}

interface SupabaseAuthUserResponse {
  id?: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
}

function getSupabaseAuthConfig() {
  const url = (process.env['SUPABASE_URL'] || process.env['VITE_SUPABASE_URL'] || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env['SUPABASE_ANON_KEY'] || process.env['VITE_SUPABASE_ANON_KEY'] || '').trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

async function verifySupabaseAccessToken(token: string): Promise<SupabaseAuthUserResponse | null> {
  const cfg = getSupabaseAuthConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: anonKeyHeader(cfg.anonKey),
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as SupabaseAuthUserResponse;
    if (!body || typeof body.id !== 'string' || !body.id.trim()) return null;
    return body;
  } catch {
    return null;
  }
}

function anonKeyHeader(k: string): string {
  return k;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Please sign in first.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty sign-in token.' });
    return;
  }

  // 1. Try Firebase ID token first (Email/Password, Google, or Firebase Facebook)
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.signInProvider = decoded.firebase?.sign_in_provider || 'firebase';
    const dbUser = await syncAuthenticatedUser(
      decoded.uid,
      decoded.email ?? '',
      typeof decoded.name === 'string' ? decoded.name : '',
      decoded.email_verified === true,
    );
    req.dbUser = dbUser;
    next();
    return;
  } catch {
    // Fall through to Supabase Auth check if configured
  }

  // 2. Try Supabase Auth access token (Facebook OAuth via Supabase)
  const sbUser = await verifySupabaseAccessToken(token);
  if (sbUser && sbUser.id) {
    try {
      const meta = sbUser.user_metadata || {};
      const displayName = String(meta['full_name'] || meta['name'] || '').trim().slice(0, 80);
      const email = (sbUser.email || '').trim().toLowerCase() || `fb-${sbUser.id.slice(0, 12)}@facebook.local`;
      const dbUser = await syncAuthenticatedUser(`sb:${sbUser.id}`, email, displayName, false);
      req.dbUser = dbUser;
      req.signInProvider = 'supabase';
      next();
      return;
    } catch (error) {
      console.error('Supabase user sync error:', error);
    }
  }

  res.status(401).json({ error: 'Unauthorized: Invalid or expired session.' });
};

export const requireGoogleSignIn = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  const isGoogle =
    req.signInProvider === 'google.com' &&
    Boolean(req.user?.email) &&
    req.user?.email_verified === true;
  if (!isGoogle) {
    res.status(403).json({
      error: 'Google Sign-In required: Please sign in with your verified Google account to access Campus Ambassador registration.',
      code: 'GOOGLE_SIGNIN_REQUIRED',
    });
    return;
  }
  next();
};

export const requireSuperAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.dbUser || !req.dbUser.active || req.dbUser.role !== 'super_admin') {
    res.status(403).json({ error: 'Forbidden: Main Admin access required.' });
    return;
  }
  next();
};
