import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Capacitor } from "@capacitor/core";

export const NATIVE_OAUTH_REDIRECT_URL = "com.vyaparvoice.app://auth/callback";

let cachedClient: SupabaseClient | null = null;
let cachedKey: string | null = null;

function isNativePlatform(): boolean {
  try {
    return typeof window !== "undefined" && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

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
 * Initiates Google OAuth sign-in via Supabase Auth.
 * - On web (`!Capacitor.isNativePlatform()`): standard browser redirect to `${window.location.origin}/auth/callback`.
 * - On Capacitor native: uses `skipBrowserRedirect: true` with `com.vyaparvoice.app://auth/callback`
 *   and opens the OAuth URL in the system browser (`@capacitor/browser`).
 */
export async function signInWithGoogleWeb(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      "Supabase is not configured. Please set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
  }

  if (isNativePlatform()) {
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: NATIVE_OAUTH_REDIRECT_URL,
        skipBrowserRedirect: true,
      },
    });
    if (error) {
      throw error;
    }
    if (!data?.url) {
      throw new Error("Could not generate Google sign-in URL.");
    }
    const { Browser } = await import("@capacitor/browser");
    await Browser.open({ url: data.url });
    return;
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
 * Signs in an existing user with email and password via Supabase Auth.
 */
export async function signInWithEmailPassword(
  email: string,
  password: string
): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      "Supabase is not configured. Please set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
  }
  const { error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) {
    throw error;
  }
}

/**
 * Creates a new user account with email and password via Supabase Auth.
 * Returns whether email confirmation is required before a session is active.
 */
export async function signUpWithEmailPassword(
  email: string,
  password: string
): Promise<{ needsEmailConfirmation: boolean }> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      "Supabase is not configured. Please set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
  }
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
  });
  if (error) {
    throw error;
  }
  return { needsEmailConfirmation: !data.session };
}

/**
 * Handles Capacitor deep-link callback URLs (`com.vyaparvoice.app://auth/callback`).
 * Closes the in-app browser and exchanges PKCE `?code=` or implicit hash tokens.
 */
export async function handleNativeOAuthCallback(url: string): Promise<boolean> {
  if (!url || !url.startsWith(NATIVE_OAUTH_REDIRECT_URL)) {
    return false;
  }

  try {
    const { Browser } = await import("@capacitor/browser");
    await Browser.close();
  } catch {
    // Browser may already be closed
  }

  const client = getSupabaseClient();
  if (!client) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  const code = parsed.searchParams.get("code");
  if (code) {
    const { error } = await client.auth.exchangeCodeForSession(code);
    return !error;
  }

  const rawHash = parsed.hash.startsWith("#") ? parsed.hash.slice(1) : parsed.hash;
  if (rawHash) {
    const hashParams = new URLSearchParams(rawHash);
    const access_token = hashParams.get("access_token");
    const refresh_token = hashParams.get("refresh_token");
    if (access_token && refresh_token) {
      const { error } = await client.auth.setSession({
        access_token,
        refresh_token,
      });
      return !error;
    }
  }

  return false;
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
