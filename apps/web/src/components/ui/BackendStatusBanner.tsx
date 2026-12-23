"use client";

import * as React from "react";
import { useBackendStatus } from "@/lib/backendStatus";
import { usePosStore } from "@/store/posStore";
import { pingBackendHealth } from "@/lib/authFetch";
import { cn } from "@/lib/utils";

/**
 * Lightweight status banner surfaced only when offline or when the Render backend
 * takes >3.5s to respond (cold-start wake-up).
 */
export function BackendStatusBanner({ className }: { className?: string }) {
  const { isOffline, isWakingUp, lastError } = useBackendStatus();
  const offlineMode = usePosStore((state) => state.offlineMode);
  const [browserOffline, setBrowserOffline] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof navigator === "undefined") return;
    const syncOnline = () => {
      setBrowserOffline(navigator.onLine === false);
    };
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, []);

  const showOffline = browserOffline || isOffline || offlineMode;
  const showWaking = !showOffline && isWakingUp;

  if (!showOffline && !showWaking) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={showOffline ? "backend-offline-banner" : "backend-waking-banner"}
      className={cn(
        "w-full pt-safe px-3 py-1.5 text-center font-mono text-[11px] font-semibold flex items-center justify-center gap-2 border-b z-50",
        showOffline
          ? "bg-error-container text-error border-error/25"
          : "bg-amber-500/15 text-amber-900 border-amber-500/30",
        className
      )}
    >
      {showWaking ? (
        <>
          <span
            aria-hidden="true"
            className="w-3 h-3 rounded-full border-2 border-amber-700/30 border-t-amber-700 animate-spin shrink-0"
          />
          <span>Server waking up... please wait</span>
        </>
      ) : (
        <>
          <span
            aria-hidden="true"
            className="w-2 h-2 rounded-full bg-error shrink-0"
          />
          <span className="truncate">
            {browserOffline
              ? "Offline — changes queued locally in Dexie"
              : offlineMode
                ? "Offline Mode — local queue active"
                : lastError || "Server unreachable — offline queue active"}
          </span>
          {!browserOffline && (
            <button
              type="button"
              onClick={() => void pingBackendHealth()}
              className="underline font-bold shrink-0 px-1 py-0.5 cursor-pointer"
            >
              Retry
            </button>
          )}
        </>
      )}
    </div>
  );
}
