"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";
import { getSupabaseClient } from "@/lib/supabaseClient";
import { useAuthStore } from "@/store/authStore";

function readHashParam(key: string): string | null {
  if (typeof window === "undefined" || !window.location.hash) {
    return null;
  }
  const rawHash = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : window.location.hash;
  if (!rawHash) return null;
  const params = new URLSearchParams(rawHash);
  return params.get(key);
}

function AuthCallbackInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const startedRef = React.useRef(false);

  const [statusMessage, setStatusMessage] = React.useState(
    "Completing Google sign-in..."
  );
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    let cancelled = false;

    const finalizeOAuth = async () => {
      const oauthError =
        searchParams.get("error") || readHashParam("error");
      const oauthErrorDescription =
        searchParams.get("error_description") ||
        readHashParam("error_description");

      if (oauthError || oauthErrorDescription) {
        if (!cancelled) {
          setErrorMessage(
            oauthErrorDescription ||
              "Google sign-in was cancelled or could not be completed."
          );
        }
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) {
        if (!cancelled) {
          setErrorMessage(
            "Authentication is not configured. Please check Supabase environment settings."
          );
        }
        return;
      }

      try {
        const code = searchParams.get("code");
        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) {
            if (!cancelled) {
              setErrorMessage(
                error.message || "Could not verify your Google sign-in session."
              );
            }
            return;
          }
        } else {
          const { data, error } = await supabase.auth.getSession();
          if (error || !data?.session) {
            if (!cancelled) {
              setErrorMessage(
                error?.message ||
                  "No active sign-in session was found. Please try signing in again."
              );
            }
            return;
          }
        }

        if (!cancelled) {
          setStatusMessage("Syncing your shop profile...");
        }

        const profile = await useAuthStore.getState().syncShopProfile();
        if (!profile) {
          if (!cancelled) {
            const storeError = useAuthStore.getState().error;
            setErrorMessage(
              storeError ||
                "Signed in with Google, but failed to load your shop profile."
            );
          }
          return;
        }

        if (!cancelled) {
          setStatusMessage("Opening your counter...");
          router.replace("/");
        }
      } catch (err: unknown) {
        if (!cancelled) {
          const message =
            err instanceof Error
              ? err.message
              : "Unexpected error while completing Google sign-in.";
          setErrorMessage(message);
        }
      }
    };

    void finalizeOAuth();

    return () => {
      cancelled = true;
    };
  }, [router, searchParams]);

  return (
    <div className="min-h-dvh bg-background text-text flex items-center justify-center px-4 py-8 pt-safe pb-safe">
      <div className="w-full max-w-[420px] bg-surface rounded-md border border-text/10 shadow-md p-6 flex flex-col items-center text-center gap-5">
        <div className="flex flex-col items-center gap-2">
          <VyaparEmblem size={48} />
          <div className="flex items-center gap-1.5">
            <span className="font-base font-bold text-lg text-primary tracking-tight">
              VyaparVoice
            </span>
            <span className="text-[10px] font-mono bg-primary/10 text-primary px-1.5 py-0.5 rounded-full font-bold">
              v2.0
            </span>
          </div>
        </div>

        {errorMessage ? (
          <div className="w-full flex flex-col items-center gap-4">
            <div
              role="alert"
              data-testid="auth-callback-error"
              className="w-full rounded-md bg-error/10 border border-error/25 px-4 py-3 text-sm text-error font-medium text-left"
            >
              {errorMessage}
            </div>
            <Link
              href="/login"
              data-testid="auth-callback-retry"
              className="w-full min-h-[48px] inline-flex items-center justify-center rounded-md bg-primary text-surface font-base font-semibold text-base px-4 py-2.5 shadow-md transition-all duration-base hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-primary"
            >
              Try Again
            </Link>
          </div>
        ) : (
          <div
            role="status"
            aria-live="polite"
            data-testid="auth-callback-loading"
            className="w-full flex flex-col items-center gap-3 py-2"
          >
            <svg
              className="animate-spin h-7 w-7 text-primary"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
            <p className="text-sm font-base font-medium text-text/80">
              {statusMessage}
            </p>
            <p className="text-xs font-mono text-text/50">
              Please wait while we verify your account
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function AuthCallbackFallback() {
  return (
    <div className="min-h-dvh bg-background text-text flex items-center justify-center px-4 py-8 pt-safe pb-safe">
      <div
        role="status"
        aria-live="polite"
        className="w-full max-w-[420px] bg-surface rounded-md border border-text/10 shadow-md p-6 flex flex-col items-center text-center gap-4"
      >
        <VyaparEmblem size={48} />
        <p className="text-sm font-base font-medium text-text/80">
          Completing Google sign-in...
        </p>
      </div>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <React.Suspense fallback={<AuthCallbackFallback />}>
      <AuthCallbackInner />
    </React.Suspense>
  );
}
