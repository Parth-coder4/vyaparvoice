import { isDemoMode } from "@/lib/demoFixtures";
import {
  getSupabaseAccessToken,
  getSupabaseClient,
  refreshSupabaseAccessToken,
} from "@/lib/supabaseClient";

const LEGACY_TOKEN_STORAGE_KEY = "vyaparvoice_token";
const DEMO_BEARER_FALLBACK = "offline-demo-bearer-token-1234";

function getStoredLegacyToken(): string | null {
  if (typeof window === "undefined" || !window.localStorage) {
    return null;
  }
  try {
    return window.localStorage.getItem(LEGACY_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Resolves relative API paths cleanly using NEXT_PUBLIC_API_BASE_URL / NEXT_PUBLIC_API_URL
 * when configured, otherwise preserves relative `/api/...` paths so Next.js rewrites apply.
 */
export function resolveApiUrl(input: string): string {
  if (/^https?:\/\//i.test(input)) {
    return input;
  }

  const normalized = input.startsWith("/") ? input : `/${input}`;
  const baseUrl = (
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");

  if (baseUrl && normalized.startsWith("/api/")) {
    return `${baseUrl}${normalized}`;
  }
  return normalized;
}

/**
 * Centralized authenticated fetch wrapper for VyaparVoice v2.0.
 *
 * - Attaches `Authorization: Bearer <token>` from the active Supabase session
 *   (falling back to legacy/demo stored token when Supabase is inactive)
 *   WITHOUT overwriting `Content-Type` or any other caller-supplied header.
 * - Respects an explicit `Authorization` header passed by the caller.
 * - On HTTP 401, attempts `supabase.auth.refreshSession()` ONCE and retries
 *   the request ONCE with the refreshed Bearer token before returning the 401.
 * - Never crashes if Supabase environment variables are unset.
 */
export async function authFetch(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  const url = resolveApiUrl(input);
  const headers = new Headers(init.headers);
  const hasExplicitAuth = headers.has("Authorization");
  let usedSupabaseToken = false;

  if (!hasExplicitAuth) {
    const supabaseToken = await getSupabaseAccessToken();
    if (supabaseToken) {
      headers.set("Authorization", `Bearer ${supabaseToken}`);
      usedSupabaseToken = true;
    } else {
      const legacyToken = getStoredLegacyToken();
      if (legacyToken) {
        headers.set("Authorization", `Bearer ${legacyToken}`);
      } else if (isDemoMode()) {
        headers.set("Authorization", `Bearer ${DEMO_BEARER_FALLBACK}`);
      }
    }
  }

  const response = await fetch(url, {
    ...init,
    headers,
  });

  if (response.status !== 401) {
    return response;
  }

  // Retry once on 401 if a Supabase client is configured and active
  const supabaseClient = getSupabaseClient();
  if (!supabaseClient) {
    return response;
  }

  if (!usedSupabaseToken && hasExplicitAuth) {
    // Only refresh when the request was not explicitly pinned to a non-Supabase token
    const currentSupabaseToken = await getSupabaseAccessToken();
    const callerAuth = headers.get("Authorization") || "";
    if (!currentSupabaseToken || callerAuth !== `Bearer ${currentSupabaseToken}`) {
      return response;
    }
  }

  const refreshedToken = await refreshSupabaseAccessToken();
  if (!refreshedToken) {
    return response;
  }

  const retryHeaders = new Headers(init.headers);
  retryHeaders.set("Authorization", `Bearer ${refreshedToken}`);

  return fetch(url, {
    ...init,
    headers: retryHeaders,
  });
}
