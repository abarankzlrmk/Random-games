import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

const looksValidUrl = /^https:\/\/.+\..+/i.test(rawUrl);
const looksValidKey = rawAnonKey.length > 20 && !rawAnonKey.includes('YOUR_PUBLIC_ANON_KEY');

export const isSupabaseConfigured = looksValidUrl && looksValidKey;

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    })
  : null;
