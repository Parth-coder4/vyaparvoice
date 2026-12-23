"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Capacitor } from "@capacitor/core";
import { handleNativeOAuthCallback } from "@/lib/supabaseClient";
import { useAuthStore } from "@/store/authStore";
import { usePosStore } from "@/store/posStore";

/**
 * Native Capacitor bridge mounted once at app root (`AppShell`).
 * No-op on web browsers and SSR.
 * - Configures `@capacitor/status-bar` so header icons stay readable.
 * - Registers `@capacitor/app` `appUrlOpen` listener for `com.vyaparvoice.app://auth/callback`.
 */
export function NativeAppBridge(): null {
  const router = useRouter();

  React.useEffect(() => {
    let isNative = false;
    try {
      isNative = typeof window !== "undefined" && Capacitor.isNativePlatform();
    } catch {
      isNative = false;
    }
    if (!isNative) return;

    let cancelled = false;
    let urlHandle: { remove: () => Promise<void> } | null = null;

    const initNative = async () => {
      // 1. Configure StatusBar so icons stay readable against primary #1a146b
      try {
        const { StatusBar, Style } = await import("@capacitor/status-bar");
        await StatusBar.setOverlaysWebView({ overlay: false });
        await StatusBar.setBackgroundColor({ color: "#1a146b" });
        await StatusBar.setStyle({ style: Style.Dark });
      } catch {
        // Non-fatal if plugin unavailable on target OS
      }

      // 2. Listen for deep-link Google OAuth callbacks
      try {
        const { App } = await import("@capacitor/app");
        const handle = await App.addListener("appUrlOpen", async (event) => {
          if (cancelled || !event?.url) return;
          const ok = await handleNativeOAuthCallback(event.url);
          if (!ok || cancelled) return;

          const profile = await useAuthStore.getState().syncShopProfile();
          if (profile && !cancelled) {
            router.replace("/");
          } else if (!cancelled) {
            usePosStore.getState().addToast({
              type: "error",
              title: "Sign-In Sync Failed",
              message: "Could not load your shop profile. Please try again.",
            });
          }
        });
        if (cancelled) {
          await handle.remove();
        } else {
          urlHandle = handle;
        }
      } catch {
        // Non-fatal if App plugin unavailable
      }
    };

    void initNative();

    return () => {
      cancelled = true;
      if (urlHandle) {
        void urlHandle.remove().catch(() => {});
      }
    };
  }, [router]);

  return null;
}
