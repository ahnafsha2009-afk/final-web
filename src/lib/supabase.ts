import type { Session, SupabaseClient } from '@supabase/supabase-js';

let clientPromise: Promise<SupabaseClient | null> | null = null;
let configPromise: Promise<PublicSupabaseConfig> | null = null;
let cachedClient: SupabaseClient | null = null;
let authSubActive = false;

const SB_STORAGE_KEY = 'ndobac_sb_auth';

interface PublicSupabaseConfig {
  enabled: boolean;
  url: string;
  anonKey: string;
}

export function hasSupabaseSessionHint(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (localStorage.getItem(SB_STORAGE_KEY)) return true;
  } catch {
    /* ignore storage failures */
  }
  return window.location.search.includes('code=') || window.location.hash.includes('access_token=');
}

async function fetchPublicConfig(): Promise<PublicSupabaseConfig> {
  if (configPromise) return configPromise;
  configPromise = (async () => {
    const viteUrl = String(import.meta.env?.['VITE_SUPABASE_URL'] || '').trim();
    const viteAnon = String(import.meta.env?.['VITE_SUPABASE_ANON_KEY'] || '').trim();
    if (viteUrl && viteAnon) {
      return { enabled: true, url: viteUrl, anonKey: viteAnon };
    }
    try {
      const res = await fetch('/api/auth/supabase-config', { cache: 'no-store' });
      if (!res.ok) return { enabled: false, url: '', anonKey: '' };
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const text = await res.text();
      if (!ct.includes('json') || text.trim().startsWith('<')) {
        return { enabled: false, url: '', anonKey: '' };
      }
      const body = JSON.parse(text) as { enabled?: boolean; url?: string; anonKey?: string };
      if (body?.enabled && body?.url && body?.anonKey) {
        return { enabled: true, url: String(body.url), anonKey: String(body.anonKey) };
      }
    } catch {
      /* ignore */
    }
    return { enabled: false, url: '', anonKey: '' };
  })();
  return configPromise;
}

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (cachedClient) return cachedClient;
  if (!clientPromise) {
    clientPromise = (async () => {
      const cfg = await fetchPublicConfig();
      if (!cfg.enabled) return null;
      const { createClient } = await import('@supabase/supabase-js');
      const client = createClient(cfg.url, cfg.anonKey, {
        auth: {
          flowType: 'pkce',
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
          storageKey: SB_STORAGE_KEY,
        },
      });
      cachedClient = client;
      return client;
    })();
  }
  return clientPromise;
}

export async function isSupabaseAuthEnabled(): Promise<boolean> {
  return Boolean(await getSupabaseClient());
}

export async function getSupabaseSession(): Promise<Session | null> {
  if (!cachedClient && !hasSupabaseSessionHint()) {
    return null;
  }
  const sb = await getSupabaseClient();
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    // Clean OAuth ?code= parameter from address bar once exchanged
    if (data.session && typeof window !== 'undefined' && window.location.search.includes('code=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('code');
      url.searchParams.delete('state');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    return data.session ?? null;
  } catch {
    return null;
  }
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  const session = await getSupabaseSession();
  return session?.access_token ?? null;
}

export async function signInWithFacebookSupabase(): Promise<void> {
  const sb = await getSupabaseClient();
  if (!sb) {
    throw new Error('SUPABASE_AUTH_NOT_CONFIGURED');
  }
  const redirectTo = `${window.location.origin}/#naf-9`;
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'facebook',
    options: {
      redirectTo,
      scopes: 'email,public_profile',
    },
  });
  if (error) {
    throw new Error(error.message || 'Facebook sign-in failed via Supabase.');
  }
}

export async function signOutSupabase(): Promise<void> {
  if (!cachedClient && !hasSupabaseSessionHint()) return;
  const sb = await getSupabaseClient();
  if (!sb) return;
  try {
    await sb.auth.signOut();
  } catch {
    /* ignore */
  }
}

export async function subscribeSupabaseAuthChange(cb: (hasSession: boolean) => void): Promise<void> {
  if (authSubActive) return;
  if (!cachedClient && !hasSupabaseSessionHint()) return;
  const sb = await getSupabaseClient();
  if (!sb) return;
  authSubActive = true;
  sb.auth.onAuthStateChange((_event, session) => {
    cb(Boolean(session));
  });
}
