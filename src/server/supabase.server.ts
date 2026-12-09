// Privileged Supabase client for server-side operations that must bypass
// row-level security after the caller has already been verified (employee
// account creation, admin lookups). Loaded lazily so the secret never reaches
// client bundles.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cached: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env['SUPABASE_URL'] && process.env['SUPABASE_SERVICE_ROLE_KEY']);
}

export function getSupabaseAdmin(): SupabaseClient {
  if (cached) return cached;
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!url || !key) {
    console.warn('[AI Studio] Supabase admin env vars not set — returning mock admin client.');
    return {
      auth: {
        getUser: async () => ({ data: { user: null }, error: new Error('Supabase not configured') }),
        admin: {
          createUser: async () => ({ data: { user: null }, error: new Error('Supabase not configured') }),
          updateUserById: async () => ({ data: { user: null }, error: new Error('Supabase not configured') }),
        },
      },
      storage: {
        from: () => ({
          upload: async () => ({ data: null, error: new Error('Storage not configured') }),
          download: async () => ({ data: null, error: new Error('Storage not configured') }),
        }),
      },
    } as unknown as SupabaseClient;
  }
  cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return cached;
}
