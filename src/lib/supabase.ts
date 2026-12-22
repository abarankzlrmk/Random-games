import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function isLocalhostRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const { protocol, hostname } = window.location;
  if (protocol === 'file:') return true;
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host === '::1' ||
    host.endsWith('.local')
  );
}

const rawUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

const looksValidUrl = /^https:\/\/.+\..+/i.test(rawUrl);
const looksValidKey = rawAnonKey.length > 20 && !rawAnonKey.includes('YOUR_PUBLIC_ANON_KEY');

export const isLocalTestMode = isLocalhostRuntime();

// Disable Supabase completely during localhost / local file testing
export const isSupabaseConfigured = !isLocalTestMode && looksValidUrl && looksValidKey;

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    })
  : null;
