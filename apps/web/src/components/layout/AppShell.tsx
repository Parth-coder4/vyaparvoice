"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuthStore } from "@/store/authStore";
import { usePosStore } from "@/store/posStore";
import { ToastHost } from "@/components/ui/ToastHost";
import { apiClient } from "@/lib/apiClient";
import { cacheSkus, type SkuItem } from "@/lib/dexieDb";
import { initSyncListeners } from "@/lib/syncQueue";
import { isDemoMode } from "@/lib/demoFixtures";

export interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();

  const token = useAuthStore((state) => state.token);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
    useAuthStore.getState().initAuth();
  }, []);

  // 1. Auth Guard Routing (/login <-> /, /stock, /radar, /ledger)
  React.useEffect(() => {
    if (!mounted) return;
    const stored = typeof window !== "undefined" ? localStorage.getItem("vyaparvoice_token") : null;
    const isAuthed = isAuthenticated || Boolean(token) || Boolean(stored);
    const isLoginPage = pathname === "/login";

    if (!isAuthed && !isLoginPage) {
      router.replace("/login");
    } else if (isAuthed && isLoginPage) {
      router.replace("/");
    }
  }, [pathname, isAuthenticated, token, mounted, router]);

  // 2. Dexie Catalog Sync on Boot (E5 /api/v1/catalog/skus) & Offline Sync Listeners (Fix 18)
  const syncCatalog = React.useCallback(async () => {
    try {
      const currentToken = useAuthStore.getState().token;
      const response = await apiClient.get<{ items: SkuItem[] }>("/api/v1/catalog/skus", {
        token: currentToken || undefined,
      });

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
    syncCatalog();
    usePosStore.getState().refreshPendingCount().catch(() => {});

    const cleanupSync = initSyncListeners({
      onCatalogInvalidate: syncCatalog,
    });

    return () => {
      cleanupSync();
    };
  }, [syncCatalog]);

  const showDemoBanner = isDemoMode();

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
      <ToastHost />
    </>
  );
}
