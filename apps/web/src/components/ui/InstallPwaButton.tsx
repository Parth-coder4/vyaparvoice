"use client";

import * as React from "react";
import { isCapacitorNative } from "@/lib/authFetch";
import { cn } from "@/lib/utils";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_STORAGE_KEY = "vyaparvoice_pwa_install_dismissed";

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const displayStandalone =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone = Boolean(
    (window.navigator as unknown as { standalone?: boolean }).standalone
  );
  return displayStandalone || iosStandalone;
}

function isIosSafari(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  const ua = navigator.userAgent || "";
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIos && isSafari;
}

export interface InstallPwaButtonProps {
  className?: string;
}

/**
 * Conditional desktop/mobile PWA install button.
 * Hidden automatically when already running standalone or inside Capacitor native shell.
 */
export function InstallPwaButton({ className }: InstallPwaButtonProps) {
  const [mounted, setMounted] = React.useState(false);
  const [deferredPrompt, setDeferredPrompt] =
    React.useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(false);
  const [isHiddenEnv, setIsHiddenEnv] = React.useState(true);

  React.useEffect(() => {
    setMounted(true);

    if (isCapacitorNative() || isStandaloneMode()) {
      setIsHiddenEnv(true);
      return;
    }

    try {
      if (window.localStorage?.getItem(DISMISS_STORAGE_KEY) === "1") {
        setDismissed(true);
      }
    } catch {
      // Ignore storage restrictions
    }

    setIsHiddenEnv(false);

    if (isIosSafari()) {
      setShowIosHint(true);
    }

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setShowIosHint(false);
    };

    const onAppInstalled = () => {
      setDeferredPrompt(null);
      setShowIosHint(false);
      setIsHiddenEnv(true);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  if (!mounted || isHiddenEnv || dismissed) {
    return null;
  }

  if (!deferredPrompt && !showIosHint) {
    return null;
  }

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setIsHiddenEnv(true);
    }
    setDeferredPrompt(null);
  };

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage?.setItem(DISMISS_STORAGE_KEY, "1");
    } catch {
      // Ignore storage restrictions
    }
  };

  if (deferredPrompt) {
    return (
      <div className={cn("inline-flex items-center gap-1 shrink-0", className)}>
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          data-testid="btn-install-pwa"
          aria-label="Install VyaparVoice app"
          className="min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-md bg-secondary text-on-secondary font-base text-xs font-semibold flex items-center gap-1.5 shadow-sm hover:opacity-95 active:scale-[0.98] cursor-pointer transition-all duration-base"
        >
          <svg
            className="w-4 h-4 shrink-0"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v12m0 0l-4-4m4 4l4-4"
            />
          </svg>
          <span className="whitespace-nowrap">Install App</span>
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      data-testid="ios-install-hint"
      className={cn(
        "flex items-center justify-between gap-2 px-3 py-2 bg-primary/5 border border-primary/15 rounded-md text-xs text-text",
        className
      )}
    >
      <span>
        Install VyaparVoice: tap <strong>Share</strong> →{" "}
        <strong>Add to Home Screen</strong>
      </span>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss install tip"
        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md text-text/60 hover:text-text hover:bg-text/5 cursor-pointer shrink-0"
      >
        ×
      </button>
    </div>
  );
}
