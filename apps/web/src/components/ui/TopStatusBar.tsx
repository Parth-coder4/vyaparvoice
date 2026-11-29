import * as React from "react";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";
import { StoreModeSwitcher } from "@/components/ui/StoreModeSwitcher";
import { usePosStore } from "@/store/posStore";
import { cn } from "@/lib/utils";

export interface TopStatusBarProps {
  className?: string;
  shopName?: string;
  counterLabel?: string;
  deviceKey?: string;
  onOpenSettings?: () => void;
}

export function TopStatusBar({
  className,
  shopName = "Shree Ganesh Retail and Medical",
  counterLabel = "Counter #1",
  deviceKey = "EDL-POS-JAIPUR-04",
  onOpenSettings,
}: TopStatusBarProps) {
  const offlineMode = usePosStore((state) => state.offlineMode);
  const setOfflineMode = usePosStore((state) => state.setOfflineMode);

  return (
    <header
      role="banner"
      className={cn(
        "w-full bg-surface border-b border-text/10 px-md py-2.5",
        "flex flex-wrap items-center justify-between gap-3 select-none",
        className
      )}
    >
      {/* Brand Identity & Shop Name */}
      <div className="flex items-center gap-3">
        <VyaparEmblem size={36} />
        <div className="flex flex-col text-left">
          <div className="flex items-center gap-2">
            <h1 className="font-base font-bold text-sm sm:text-base text-text leading-tight truncate max-w-[200px] sm:max-w-xs">
              {shopName}
            </h1>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-primary/10 text-primary font-semibold shrink-0">
              {counterLabel}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs text-text/60 font-mono">
            <span>{deviceKey}</span>
            <span>•</span>
            <button
              type="button"
              onClick={() => setOfflineMode(!offlineMode)}
              aria-label="Toggle offline simulation mode"
              className="text-[11px] font-mono hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
            >
              {offlineMode ? (
                <span className="text-error font-semibold">
                  Offline SQLite (Local Edge)
                </span>
              ) : (
                <span className="text-secondary font-semibold">
                  100% Offline SQLite - Zero Lag
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Mode Switcher & Store Setup CTA */}
      <div className="flex items-center gap-2 ml-auto">
        <StoreModeSwitcher />

        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open Store Setup and Compliance"
            // Minimum 44x44px touch target (NFR3)
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md border border-text/15 bg-surface text-text/70 hover:text-text hover:bg-text/5 cursor-pointer transition-all duration-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              />
            </svg>
          </button>
        )}
      </div>
    </header>
  );
}
