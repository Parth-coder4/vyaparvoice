"use client";

import * as React from "react";
import { usePosStore, type ToastItem } from "@/store/posStore";
import { cn } from "@/lib/utils";

const badgeStyles: Record<ToastItem["type"], { bg: string; label: string }> = {
  checkout: { bg: "bg-secondary text-surface", label: "Hinglish Checkout" },
  ocr: { bg: "bg-primary text-surface", label: "OCR Restock" },
  return: { bg: "bg-electrical text-surface", label: "Return Alert" },
  offline: { bg: "bg-error text-surface", label: "Offline Mode" },
  info: { bg: "bg-accent text-surface", label: "Notice" },
  error: { bg: "bg-error text-surface", label: "System Error" },
};

export interface ToastHostProps {
  toasts?: ToastItem[];
  onDismiss?: (id: string) => void;
}

export function ToastHost({ toasts: propToasts, onDismiss }: ToastHostProps = {}) {
  const storeToasts = usePosStore((state) => state.toasts);
  const removeToast = usePosStore((state) => state.removeToast);
  const toasts = propToasts ?? storeToasts;

  const handleDismiss = (id: string) => {
    removeToast(id);
    onDismiss?.(id);
  };

  // Auto-dismiss timers
  React.useEffect(() => {
    if (toasts.length === 0) return;

    const timers = toasts.map((t) => {
      const remainingTime = Math.max(0, (t.duration ?? 4000) - (Date.now() - t.timestamp));
      return setTimeout(() => {
        handleDismiss(t.id);
      }, remainingTime);
    });

    return () => {
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [toasts]);

  if (toasts.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Notifications"
      className="fixed top-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)] pointer-events-none"
    >
      {toasts.map((toast) => {
        const config = badgeStyles[toast.type] || badgeStyles.info;
        return (
          <div
            key={toast.id}
            role="status"
            aria-live="polite"
            className={cn(
              "pointer-events-auto w-full bg-surface text-text rounded-md shadow-md border border-text/10 p-md",
              "flex items-start justify-between gap-3 animate-in fade-in slide-in-from-top-2",
              "transition-all duration-base"
            )}
          >
            <div className="flex flex-col gap-1 text-left flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "text-xs px-2 py-0.5 rounded-full font-mono uppercase tracking-wider font-semibold",
                    config.bg
                  )}
                >
                  {config.label}
                </span>
                {toast.title && (
                  <span className="text-sm font-bold text-text truncate">
                    {toast.title}
                  </span>
                )}
              </div>
              <p className="text-sm text-text/80 leading-snug break-words">
                {toast.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleDismiss(toast.id)}
              aria-label="Dismiss toast"
              className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-md text-text/60 hover:text-text hover:bg-text/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer transition-all duration-base shrink-0"
            >
              <svg
                className="w-4 h-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>
        );
      })}
    </div>
  );
}
