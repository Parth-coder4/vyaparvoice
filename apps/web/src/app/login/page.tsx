"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/authStore";
import { usePosStore } from "@/store/posStore";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";
import { ToastHost } from "@/components/ui/ToastHost";
import {
  isSupabaseConfigured,
  signInWithGoogleWeb,
} from "@/lib/supabaseClient";
import { resolveApiUrl } from "@/lib/authFetch";

function GoogleGlyph() {
  return (
    <svg
      className="w-5 h-5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M21.8 12.23c0-.71-.06-1.4-.18-2.06H12v3.9h5.5a4.71 4.71 0 01-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.49z"
      />
      <path
        fill="currentColor"
        fillOpacity="0.88"
        d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.98-3.46.98-2.66 0-4.91-1.8-5.72-4.21H2.87v2.64A10 10 0 0012 22z"
      />
      <path
        fill="currentColor"
        fillOpacity="0.72"
        d="M6.28 13.74a6 6 0 010-3.48V7.62H2.87a10 10 0 000 8.76l3.41-2.64z"
      />
      <path
        fill="currentColor"
        fillOpacity="0.95"
        d="M12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.06 2.99 14.75 2 12 2a10 10 0 00-9.13 5.62l3.41 2.64C7.09 7.85 9.34 6.05 12 6.05z"
      />
    </svg>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const storeError = useAuthStore((state) => state.error);
  const clearError = useAuthStore((state) => state.clearError);
  const enterDemoMode = useAuthStore((state) => state.enterDemoMode);
  const addToast = usePosStore((state) => state.addToast);

  const [isGoogleLoading, setIsGoogleLoading] = React.useState(false);
  const [isPinLoading, setIsPinLoading] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [pin, setPin] = React.useState("");
  const [localError, setLocalError] = React.useState<string | null>(null);

  const supabaseConfigured = isSupabaseConfigured();
  const showDemoOption =
    process.env.NEXT_PUBLIC_DEMO_MODE === "true" || !supabaseConfigured;
  const activeError = localError || storeError;

  const handlePinLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearError();
    const cleanedEmail = email.trim();
    const cleanedPin = pin.trim();
    if (!cleanedEmail || !cleanedEmail.includes("@")) {
      setLocalError("Please enter your registered email address.");
      return;
    }
    if (!/^\d{4}$/.test(cleanedPin)) {
      setLocalError("Please enter your 4-digit shop PIN.");
      return;
    }
    setIsPinLoading(true);
    try {
      const resp = await fetch(resolveApiUrl("/api/v1/auth/pin-login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanedEmail, pin: cleanedPin }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.access_token) {
        const msg =
          data?.error?.message ||
          data?.detail ||
          "Invalid email or 4-digit PIN.";
        throw new Error(msg);
      }
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem("vyaparvoice_token", data.access_token);
      }
      useAuthStore.setState({
        token: data.access_token,
        storeId: data.shop_id || data.store_id || "",
        shopName: data.shop_name || "",
        city: data.city || "",
        isAuthenticated: true,
        authProvider: "legacy",
        isAuthLoading: false,
        error: null,
      });
      addToast({
        type: "info",
        title: "Signed in",
        message: `Welcome back${data.shop_name ? `, ${data.shop_name}` : ""}!`,
      });
      router.push("/");
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Unable to sign in with email and PIN.";
      setLocalError(message);
    } finally {
      setIsPinLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    clearError();
    setIsGoogleLoading(true);
    try {
      await signInWithGoogleWeb();
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Unable to start Google sign-in. Please try again.";
      setLocalError(message);
      setIsGoogleLoading(false);
    }
  };

  const handleTryDemoMode = () => {
    setLocalError(null);
    clearError();
    enterDemoMode();
    addToast({
      type: "info",
      title: "Demo Mode Active",
      message: "Exploring with sample store fixtures.",
    });
    router.push("/");
  };

  return (
    <div className="min-h-dvh bg-background text-text flex flex-col items-center justify-center px-4 py-8 pt-safe pb-safe">
      <ToastHost />

      <main className="w-full max-w-[420px] flex flex-col gap-5">
        <section
          aria-label="VyaparVoice Google Sign-In"
          className="w-full bg-surface rounded-md border border-text/10 shadow-md p-6 sm:p-7 flex flex-col items-center text-center gap-6"
        >
          {/* Brand Identity */}
          <div className="flex flex-col items-center gap-3">
            <VyaparEmblem size={56} />
            <div className="flex flex-col items-center gap-1">
              <div className="flex items-center gap-2">
                <h1 className="font-base font-bold text-2xl text-primary tracking-tight">
                  VyaparVoice
                </h1>
                <span className="text-[11px] font-mono bg-primary/10 text-primary px-2 py-0.5 rounded-full font-bold">
                  v2.0
                </span>
              </div>
              <p className="text-sm text-text/70 max-w-[280px] leading-relaxed">
                Voice-first billing, stock, and khata for Kirana, Medical &amp; Electrical shops.
              </p>
            </div>
          </div>

          {/* Primary Action */}
          <div className="w-full flex flex-col gap-3">
            {/* Email + 4-Digit Profile PIN Login Form */}
            <form onSubmit={handlePinLoginSubmit} className="w-full flex flex-col gap-2.5 text-left">
              <div className="flex flex-col gap-1">
                <label htmlFor="login-email" className="text-xs font-medium text-text/80">
                  Registered Email
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="shop@example.com"
                  className="w-full min-h-[44px] px-3 rounded-md bg-background border border-text/15 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="login-pin" className="text-xs font-medium text-text/80">
                  4-Digit Shop PIN
                </label>
                <input
                  id="login-pin"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  autoComplete="one-time-code"
                  required
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  className="w-full min-h-[44px] px-3 rounded-md bg-background border border-text/15 text-sm tracking-[0.4em] font-mono text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
              <button
                type="submit"
                disabled={isPinLoading}
                data-testid="btn-pin-signin"
                className="w-full min-h-[46px] mt-1 px-4 py-2.5 rounded-md bg-primary text-surface font-base font-semibold text-sm shadow-sm hover:opacity-95 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed transition-all"
              >
                {isPinLoading ? "Verifying PIN..." : "Sign in with Email & PIN"}
              </button>
            </form>

            <div className="w-full flex items-center gap-2 my-0.5">
              <div className="h-px flex-1 bg-text/10" />
              <span className="text-[11px] font-mono text-text/50 uppercase">or</span>
              <div className="h-px flex-1 bg-text/10" />
            </div>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={isGoogleLoading}
              data-testid="btn-google-signin"
              aria-label="Continue with Google"
              className="w-full min-h-[48px] px-5 py-3 rounded-md bg-background border border-text/15 text-text font-base font-semibold text-base shadow-sm inline-flex items-center justify-center gap-3 cursor-pointer transition-all duration-base hover:bg-text/5 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-primary"
            >
              {isGoogleLoading ? (
                <svg
                  className="animate-spin h-5 w-5 text-current shrink-0"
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
              ) : (
                <GoogleGlyph />
              )}
              <span>
                {isGoogleLoading ? "Connecting to Google..." : "Continue with Google"}
              </span>
            </button>

            {activeError && (
              <div
                role="alert"
                data-testid="login-error-banner"
                className="w-full rounded-md bg-error/10 border border-error/25 px-3.5 py-2.5 text-xs text-error font-medium text-left"
              >
                {activeError}
              </div>
            )}

            {!supabaseConfigured && !activeError && (
              <p
                role="status"
                className="text-xs font-mono text-text/60 bg-background border border-text/10 rounded-md px-3 py-2"
              >
                Google sign-in is unavailable until Supabase environment keys are configured.
              </p>
            )}
          </div>

          {/* Subtle Demo Mode fallback (only in demo mode or when Supabase isn't configured) */}
          {showDemoOption && (
            <div className="w-full pt-3 border-t border-text/10 flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={handleTryDemoMode}
                disabled={isGoogleLoading}
                data-testid="btn-try-demo"
                className="min-h-[44px] min-w-[44px] px-4 py-2 rounded-md text-sm font-base font-medium text-text/70 hover:text-primary hover:bg-text/5 transition-colors duration-base cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Try Demo Mode
              </button>
            </div>
          )}
        </section>

        <p className="text-[11px] font-mono text-text/50 text-center px-2">
          Isolated multi-tenant cloud sync • Secure Google OAuth
        </p>
      </main>
    </div>
  );
}
