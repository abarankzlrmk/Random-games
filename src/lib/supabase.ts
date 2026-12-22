import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function isFileProtocolRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'file:';
}

const rawUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

const looksValidUrl = /^https:\/\/.+\..+/i.test(rawUrl);
const looksValidKey = rawAnonKey.length > 20 && !rawAnonKey.includes('YOUR_PUBLIC_ANON_KEY');

export const isLocalFileMode = isFileProtocolRuntime();

// Keep Supabase enabled on localhost (http://localhost:5173) and production;
// only disable when opened directly over file://.
export const isSupabaseConfigured = !isLocalFileMode && looksValidUrl && looksValidKey;

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
