import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedClient: SupabaseClient | null = null;
let cachedKey: string | null = null;

function readSupabaseEnv(): { url: string; anonKey: string } {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();
  return { url, anonKey };
}

function isValidSupabaseUrl(url: string): boolean {
  if (!url || url.includes("<") || url.includes(">")) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Returns true when both NEXT_PUBLIC_SUPABASE_URL (valid http/https URL) and
 * NEXT_PUBLIC_SUPABASE_ANON_KEY are set to non-empty, non-placeholder strings.
 * Never throws.
 */
export function isSupabaseConfigured(): boolean {
  const { url, anonKey } = readSupabaseEnv();
  return Boolean(isValidSupabaseUrl(url) && anonKey && !anonKey.includes("<"));
}

/**
 * Lazily returns the singleton Supabase browser client, or null when Supabase
 * env vars are unset or malformed (safe for Vitest, SSR without env, and Demo Mode).
 */
export function getSupabaseClient(): SupabaseClient | null {
  const { url, anonKey } = readSupabaseEnv();
  if (!isValidSupabaseUrl(url) || !anonKey || anonKey.includes("<")) {
    cachedClient = null;
    cachedKey = null;
    return null;
  }

  const nextKey = `${url}::${anonKey}`;
  if (cachedClient && cachedKey === nextKey) {
    return cachedClient;
  }

  try {
    cachedClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  } catch {
    cachedClient = null;
    cachedKey = null;
    return null;
  }
  cachedKey = nextKey;
  return cachedClient;
}

/**
 * Initiates Google OAuth sign-in via Supabase Auth for the web app.
 * Redirects back to `${window.location.origin}/auth/callback`.
 */
export async function signInWithGoogleWeb(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      "Supabase is not configured. Please set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
  }

  const redirectTo =
    typeof window !== "undefined" && window.location?.origin
      ? `${window.location.origin}/auth/callback`
      : "/auth/callback";

  const { error } = await client.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo },
  });

  if (error) {
    throw error;
  }
}

/**
 * Returns the active Supabase session access_token, or null if unconfigured,
 * signed out, or unavailable. Never throws.
 */
export async function getSupabaseAccessToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client.auth.getSession();
    if (error || !data?.session?.access_token) {
      return null;
    }
    return data.session.access_token;
  } catch {
    return null;
  }
}

/**
 * Refreshes the active Supabase session once and returns the new access_token,
 * or null if refresh fails or Supabase is unconfigured. Never throws.
 */
export async function refreshSupabaseAccessToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client.auth.refreshSession();
    if (error || !data?.session?.access_token) {
      return null;
    }
    return data.session.access_token;
  } catch {
    return null;
  }
}

/**
 * Signs out of the active Supabase browser session cleanly.
 * Safe no-op when Supabase is unconfigured.
 */
export async function signOutWeb(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;

  try {
    await client.auth.signOut();
  } catch {
    // Best-effort sign-out; callers still clear local auth state.
  }
}
