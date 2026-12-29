import { createClient, type SupabaseClient } from '@supabase/supabase-js';

declare global {
  var _supabaseServiceAdminClient: SupabaseClient | undefined;
}

export function isSupabaseServiceConfigured(): boolean {
  const url = (process.env['SUPABASE_URL'] || '').trim();
  const key = (process.env['SUPABASE_SERVICE_ROLE_KEY'] || '').trim();
  return Boolean(url && key);
}

/**
 * Server-only Supabase service-role client. Never import or expose this module in browser code.
 */
export function getSupabaseServiceClient(): SupabaseClient | null {
  const url = (process.env['SUPABASE_URL'] || '').trim().replace(/\/+$/, '');
  const key = (process.env['SUPABASE_SERVICE_ROLE_KEY'] || '').trim();
  if (!url || !key) return null;

  if (!global._supabaseServiceAdminClient) {
    global._supabaseServiceAdminClient = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return global._supabaseServiceAdminClient;
}
