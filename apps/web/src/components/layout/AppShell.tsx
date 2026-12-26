"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuthStore } from "@/store/authStore";
import { usePosStore } from "@/store/posStore";
import { ShopOnboardingModal } from "@/components/auth/ShopOnboardingModal";
import { BackendStatusBanner } from "@/components/ui/BackendStatusBanner";
import { ServiceWorkerRegistrar } from "@/components/layout/ServiceWorkerRegistrar";
import { NativeAppBridge } from "@/components/layout/NativeAppBridge";
import { ToastHost } from "@/components/ui/ToastHost";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";
import { LandingHome } from "@/components/home/LandingHome";
import { apiClient } from "@/lib/apiClient";
import { pingBackendHealth } from "@/lib/authFetch";
import {
  clearStoreSessionCaches,
  replaceCachedSkus,
  type SkuItem,
} from "@/lib/dexieDb";
import { initSyncListeners } from "@/lib/syncQueue";
import { isDemoMode } from "@/lib/demoFixtures";
import { getSupabaseAccessToken, getSupabaseClient } from "@/lib/supabaseClient";

export interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();

  const token = useAuthStore((state) => state.token);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const authProvider = useAuthStore((state) => state.authProvider);
  const shopProfile = useAuthStore((state) => state.shopProfile);

  const [mounted, setMounted] = React.useState(false);
  const [authChecked, setAuthChecked] = React.useState(false);

  const normalizedPathname =
    pathname && pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const isRootPage = normalizedPathname === "/";
  const isHomePage = normalizedPathname === "/home";
  const isLoginPage = normalizedPathname === "/login";
  const isCallbackPage = normalizedPathname === "/auth/callback";
  const isPublicPage = isHomePage || isLoginPage || isCallbackPage;

  // 1. Hydrate auth state & subscribe to Supabase auth state changes
  React.useEffect(() => {
    setMounted(true);
    useAuthStore.getState().initAuth();

    const supabase = getSupabaseClient();
    if (!supabase) {
      setAuthChecked(true);
      return;
    }

    let cancelled = false;

    const hydrateSupabaseSession = async () => {
      try {
        if (normalizedPathname !== "/auth/callback") {
          // Fast local token check first so unauthenticated users redirect immediately
          // without waiting on a backend /api/v1/auth/me cold-start round-trip.
          const supabaseToken = await getSupabaseAccessToken();
          const currentState = useAuthStore.getState();
          const hasLocalAuth =
            Boolean(supabaseToken) ||
            (Boolean(currentState.token) &&
              (currentState.authProvider === "demo" ||
                currentState.authProvider === "legacy"));

          if (!hasLocalAuth) {
            if (!cancelled) {
              useAuthStore.setState({
                token: null,
                isAuthenticated: false,
                shopProfile: null,
                authProvider: null,
                isAuthLoading: false,
              });
              setAuthChecked(true);
            }
            return;
          }

          if (supabaseToken) {
            await useAuthStore.getState().syncShopProfile();
          }
        }
      } finally {
        if (!cancelled) {
          setAuthChecked(true);
        }
      }
    };

    void hydrateSupabaseSession();

    const { data: listener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === "TOKEN_REFRESHED" && session?.access_token) {
          if (useAuthStore.getState().authProvider === "supabase") {
            useAuthStore.setState({ token: session.access_token });
          }
          return;
        }

        if (event === "SIGNED_IN" && session?.access_token) {
          // Callback page handles initial exchange + sync + redirect cleanly
          if (
            typeof window !== "undefined" &&
            window.location.pathname.replace(/\/+$/, "") === "/auth/callback"
          ) {
            return;
          }
          void useAuthStore.getState().syncShopProfile();
          return;
        }

        if (event === "SIGNED_OUT") {
          const state = useAuthStore.getState();
          if (state.authProvider === "supabase") {
            void clearStoreSessionCaches().catch(() => {});
            useAuthStore.setState({
              token: null,
              storeId: "",
              shopName: "",
              city: "",
              shopProfile: null,
              storeProfile: null,
              profileLoaded: false,
              setupComplete: false,
              isAuthenticated: false,
              authProvider: null,
              isAuthLoading: false,
            });
          }
        }
      }
    );

    return () => {
      cancelled = true;
      listener?.subscription?.unsubscribe();
    };
    // Intentionally run once on mount to avoid tearing down auth listener per navigation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Auth Guard Routing (/login, /auth/callback <-> protected POS routes)
  React.useEffect(() => {
    if (!mounted || !authChecked) return;
    if (isCallbackPage) return;

    const isAuthed = isAuthenticated || Boolean(token);

    if (!isAuthed && !isPublicPage && !isRootPage) {
      router.replace("/login");
    } else if (isAuthed && isLoginPage) {
      router.replace("/");
    }
  }, [
    authChecked,
    isAuthenticated,
    isCallbackPage,
    isLoginPage,
    isPublicPage,
    isRootPage,
    mounted,
    router,
    token,
  ]);

  // 3. Dexie Catalog Sync on Boot (/api/v1/catalog/skus via apiClient -> authFetch)
  const syncCatalog = React.useCallback(async () => {
    const state = useAuthStore.getState();
    const canSync =
      state.isAuthenticated || Boolean(state.token) || isDemoMode();
    if (!canSync) return;

    try {
      const explicitToken =
        state.authProvider === "supabase" ? undefined : state.token || undefined;
      const response = await apiClient.get<{ items: SkuItem[] }>(
        "/api/v1/catalog/skus",
        { token: explicitToken }
      );

      if (Array.isArray(response.data?.items)) {
        try {
          await replaceCachedSkus(response.data.items);
        } catch (cacheErr) {
          console.debug("Dexie cache error on boot:", cacheErr);
        }
      }
    } catch (err) {
      console.debug("Boot catalog sync offline fallback:", err);
    }
  }, []);

  React.useEffect(() => {
    if (!mounted || isPublicPage) return;
    if (!isAuthenticated && !token && !isDemoMode()) return;

    void pingBackendHealth();
    void syncCatalog();
    usePosStore.getState().refreshPendingCount().catch(() => {});

    const cleanupSync = initSyncListeners({
      onCatalogInvalidate: syncCatalog,
    });

    return () => {
      cleanupSync();
    };
  }, [isAuthenticated, isPublicPage, mounted, syncCatalog, token]);

  const isAuthed = isAuthenticated || Boolean(token);
  const showLandingOnRoot = isRootPage && !isDemoMode() && !isAuthed;
  const blockProtectedRender =
    !isPublicPage &&
    !showLandingOnRoot &&
    !isDemoMode() &&
    (!mounted || !authChecked || !isAuthed);
  const showDemoBanner = mounted && !showLandingOnRoot && (isDemoMode() || authProvider === "demo");
  const showOnboardingModal =
    mounted &&
    !isPublicPage &&
    isAuthenticated &&
    authProvider === "supabase" &&
    Boolean(shopProfile && shopProfile.onboarding_completed === false);

  return (
    <>
      <ServiceWorkerRegistrar />
      <NativeAppBridge />
      <BackendStatusBanner />
      {showDemoBanner && (
        <div
          role="status"
          data-testid="demo-mode-banner"
          className="w-full bg-amber-400 text-slate-950 text-center font-mono text-xs font-bold py-1 px-3 tracking-wider uppercase z-50"
        >
          DEMO MODE ACTIVE — Sample Fixtures Loaded
        </div>
      )}
      {showLandingOnRoot ? (
        <LandingHome />
      ) : blockProtectedRender ? (
        <main
          role="status"
          aria-live="polite"
          data-testid="auth-loading-gate"
          className="min-h-dvh bg-background text-text flex flex-col items-center justify-center gap-4 px-4 pt-safe pb-safe"
        >
          <VyaparEmblem size={44} />
          <div
            aria-hidden="true"
            className="w-6 h-6 rounded-full border-2 border-primary/25 border-t-primary animate-spin"
          />
          <p className="text-xs font-mono text-text/60">
            Checking session...
          </p>
        </main>
      ) : (
        <main className="min-h-dvh flex flex-col">{children}</main>
      )}
      {showOnboardingModal && <ShopOnboardingModal open />}
      <ToastHost />
    </>
  );
}
