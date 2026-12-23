import { isDemoMode } from "@/lib/demoFixtures";
import {
  markBackendOffline,
  markBackendOnline,
  markBackendSlowDone,
  markBackendWaking,
} from "@/lib/backendStatus";
import {
  getSupabaseAccessToken,
  getSupabaseClient,
  refreshSupabaseAccessToken,
} from "@/lib/supabaseClient";

const LEGACY_TOKEN_STORAGE_KEY = "vyaparvoice_token";
const DEMO_BEARER_FALLBACK = "offline-demo-bearer-token-1234";
const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;
const OCR_REQUEST_TIMEOUT_MS = 60_000;
const COLD_START_HINT_MS = 3_500;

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
 * Returns true when running inside a native Capacitor WebView shell.
 * Safe when Capacitor is not installed yet (returns false).
 */
export function isCapacitorNative(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const cap = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  }).Capacitor;
  try {
    return Boolean(cap?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/**
 * Returns the configured absolute backend API base URL (without trailing slash).
 * Checks NEXT_PUBLIC_API_BASE_URL then NEXT_PUBLIC_API_URL.
 * Returns "" on web when relying on Vercel's API_INTERNAL_URL rewrites.
 */
export function getApiBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
}

/**
 * Resolves relative API paths cleanly using getApiBaseUrl() when configured,
 * otherwise preserves relative `/api/...` paths so Next.js rewrites apply.
 */
export function resolveApiUrl(input: string): string {
  if (/^https?:\/\//i.test(input)) {
    return input;
  }

  const normalized = input.startsWith("/") ? input : `/${input}`;
  const baseUrl = getApiBaseUrl();

  if (baseUrl && (normalized.startsWith("/api/") || normalized === "/health" || normalized.startsWith("/health/"))) {
    return `${baseUrl}${normalized}`;
  }
  return normalized;
}

async function fetchWithTimeoutAndStatus(
  url: string,
  init: RequestInit,
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<Response> {
  const canAbort = typeof AbortController !== "undefined";
  const controller = canAbort ? new AbortController() : null;
  const callerSignal = init.signal;
  let timedOut = false;
  let markedSlow = false;

  const slowTimer = setTimeout(() => {
    markedSlow = true;
    markBackendWaking();
  }, COLD_START_HINT_MS);

  const timeoutTimer =
    controller && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const onCallerAbort = () => controller?.abort();
  if (controller && callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  try {
    const response = await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (response.status >= 502 && response.status <= 504) {
      markBackendOffline("Server is temporarily unavailable or waking up.");
    } else {
      markBackendOnline();
    }
    return response;
  } catch (err: unknown) {
    if (timedOut) {
      const msg = "Request timed out — server may be waking up. Please retry.";
      markBackendOffline(msg);
      throw new Error(msg);
    }
    if (err instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      markBackendOffline("Network unavailable — offline queue active.");
    }
    throw err;
  } finally {
    clearTimeout(slowTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (markedSlow) markBackendSlowDone();
    if (controller && callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

/**
 * Best-effort lightweight `/health` ping to wake a sleeping Render backend.
 * Safe no-op when offline or unconfigured; never throws.
 */
export async function pingBackendHealth(timeoutMs: number = 15_000): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    markBackendOffline("No internet connection.");
    return false;
  }
  const baseUrl = getApiBaseUrl();
  if (!baseUrl && isCapacitorNative()) {
    return false;
  }
  const healthUrl = baseUrl ? `${baseUrl}/health` : "/api/health";
  if (!baseUrl) {
    // On web without explicit backend URL, Next.js rewrites only proxy `/api/*`.
    // Avoid spurious 404 noise unless an absolute Render URL is configured.
    return false;
  }
  try {
    const resp = await fetchWithTimeoutAndStatus(healthUrl, { method: "GET" }, timeoutMs);
    return resp.ok;
  } catch {
    return false;
  }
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

  const timeoutMs = url.includes("/ocr/")
    ? OCR_REQUEST_TIMEOUT_MS
    : DEFAULT_REQUEST_TIMEOUT_MS;

  const response = await fetchWithTimeoutAndStatus(
    url,
    {
      ...init,
      headers,
    },
    timeoutMs
  );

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

  return fetchWithTimeoutAndStatus(
    url,
    {
      ...init,
      headers: retryHeaders,
    },
    timeoutMs
  );
}

/**
 * Alias for `authFetch` matching the dual-target mobile API helper contract.
 */
export const apiFetch = authFetch;
