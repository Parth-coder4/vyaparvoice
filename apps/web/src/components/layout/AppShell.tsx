"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuthStore } from "@/store/authStore";
import { usePosStore } from "@/store/posStore";
import { ShopOnboardingModal } from "@/components/auth/ShopOnboardingModal";
import { ToastHost } from "@/components/ui/ToastHost";
import { apiClient } from "@/lib/apiClient";
import { cacheSkus, clearStoreSessionCaches, type SkuItem } from "@/lib/dexieDb";
import { initSyncListeners } from "@/lib/syncQueue";
import { isDemoMode } from "@/lib/demoFixtures";
import { getSupabaseClient } from "@/lib/supabaseClient";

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

  const isLoginPage = pathname === "/login";
  const isCallbackPage = pathname === "/auth/callback";
  const isPublicPage = isLoginPage || isCallbackPage;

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
        if (pathname !== "/auth/callback") {
          await useAuthStore.getState().syncShopProfile();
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
            window.location.pathname === "/auth/callback"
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

    if (!isAuthed && !isLoginPage) {
      router.replace("/login");
    } else if (isAuthed && isLoginPage) {
      router.replace("/");
    }
  }, [
    authChecked,
    isAuthenticated,
    isCallbackPage,
    isLoginPage,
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

      if (response.data?.items && response.data.items.length > 0) {
        try {
          await cacheSkus(response.data.items);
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

    void syncCatalog();
    usePosStore.getState().refreshPendingCount().catch(() => {});

    const cleanupSync = initSyncListeners({
      onCatalogInvalidate: syncCatalog,
    });

    return () => {
      cleanupSync();
    };
  }, [isAuthenticated, isPublicPage, mounted, syncCatalog, token]);

  const showDemoBanner = mounted && (isDemoMode() || authProvider === "demo");
  const showOnboardingModal =
    mounted &&
    !isPublicPage &&
    isAuthenticated &&
    authProvider === "supabase" &&
    Boolean(shopProfile && shopProfile.onboarding_completed === false);

  return (
    <>
      {showDemoBanner && (
        <div
          role="status"
          data-testid="demo-mode-banner"
          className="w-full bg-amber-400 text-slate-950 text-center font-mono text-xs font-bold py-1 px-3 tracking-wider uppercase z-50"
        >
          DEMO MODE ACTIVE — Sample Fixtures Loaded
        </div>
      )}
      <main className="min-h-screen flex flex-col">{children}</main>
      {showOnboardingModal && <ShopOnboardingModal open />}
      <ToastHost />
    </>
  );
}
