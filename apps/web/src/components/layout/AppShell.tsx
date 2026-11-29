"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuthStore } from "@/store/authStore";
import { ToastHost } from "@/components/ui/ToastHost";
import { apiClient } from "@/lib/apiClient";
import { cacheSkus, type SkuItem } from "@/lib/dexieDb";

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

  // 2. Dexie Catalog Sync on Boot (E5 /api/v1/catalog/skus)
  React.useEffect(() => {
    let active = true;

    async function syncCatalogOnBoot() {
      try {
        const currentToken = useAuthStore.getState().token;
        const response = await apiClient.get<{ items: SkuItem[] }>("/api/v1/catalog/skus", {
          token: currentToken || undefined,
        });

        if (active && response.data?.items && response.data.items.length > 0) {
          try {
            await cacheSkus(response.data.items);
          } catch (cacheErr) {
            // Dexie might be unavailable in simulated test runners
            console.debug("Dexie cache error on boot:", cacheErr);
          }
        }
      } catch (err) {
        // Offline-first graceful fallback: preserve local Dexie cache if network is down
        console.debug("Boot catalog sync offline fallback:", err);
      }
    }

    syncCatalogOnBoot();

    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      <main className="min-h-screen flex flex-col">{children}</main>
      <ToastHost />
    </>
  );
}
