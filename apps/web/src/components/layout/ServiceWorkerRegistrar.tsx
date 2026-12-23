"use client";

import * as React from "react";
import { isCapacitorNative } from "@/lib/authFetch";

/**
 * Registers the static-assets-only PWA Service Worker on web browsers only.
 * Strictly skipped inside Capacitor native shells and unsupported browsers.
 */
export function ServiceWorkerRegistrar(): null {
  React.useEffect(() => {
    if (typeof window === "undefined" || typeof navigator === "undefined") {
      return;
    }
    if (isCapacitorNative()) {
      return;
    }
    if (process.env.NODE_ENV !== "production") {
      return;
    }
    if (!("serviceWorker" in navigator)) {
      return;
    }

    const register = () => {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .catch(() => {
          // Non-fatal: app still runs normally without SW
        });
    };

    if (document.readyState === "complete") {
      register();
    } else {
      window.addEventListener("load", register, { once: true });
      return () => window.removeEventListener("load", register);
    }
  }, []);

  return null;
}
