"use client";

import * as React from "react";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";
import { StoreModeSwitcher } from "@/components/ui/StoreModeSwitcher";
import { usePosStore } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";
import {
  getFailedReceipts,
  getUnsyncedReceipts,
  retryFailedReceipt,
  discardPendingReceipt,
  type PendingReceipt,
} from "@/lib/dexieDb";
import { flushPending } from "@/lib/syncQueue";
import { isDemoMode } from "@/lib/demoFixtures";
import { InstallPwaButton } from "@/components/ui/InstallPwaButton";
import { cn } from "@/lib/utils";

export interface TopStatusBarProps {
  className?: string;
  shopName?: string;
  counterLabel?: string;
  deviceKey?: string;
  onOpenSettings?: () => void;
}

function getInitialBadge(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "V";
  return cleaned.charAt(0).toUpperCase();
}

export function TopStatusBar({
  className,
  shopName: propShopName,
  counterLabel: propCounterLabel,
  deviceKey: propDeviceKey,
  onOpenSettings,
}: TopStatusBarProps) {
  const offlineMode = usePosStore((state) => state.offlineMode);
  const setOfflineMode = usePosStore((state) => state.setOfflineMode);
  const syncPendingCount = usePosStore((state) => state.syncPendingCount);
  const refreshPendingCount = usePosStore((state) => state.refreshPendingCount);
  const addToast = usePosStore((state) => state.addToast);

  const storeShopName = useAuthStore((state) => state.shopName);
  const storeCounterLabel = useAuthStore((state) => state.counterLabel);
  const storeDeviceKey = useAuthStore((state) => state.deviceKey);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const shopProfile = useAuthStore((state) => state.shopProfile);
  const authProvider = useAuthStore((state) => state.authProvider);
  const signOut = useAuthStore((state) => state.signOut);

  const [mounted, setMounted] = React.useState(false);
  const [isSyncing, setIsSyncing] = React.useState(false);
  const [isQueueOpen, setIsQueueOpen] = React.useState(false);
  const [isAccountOpen, setIsAccountOpen] = React.useState(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [unsyncedReceipts, setUnsyncedReceipts] = React.useState<PendingReceipt[]>([]);
  const [failedReceipts, setFailedReceipts] = React.useState<PendingReceipt[]>([]);
  const accountMenuRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const shopName =
    propShopName ??
    ((mounted && shopProfile?.shop_name) ||
      (mounted && storeShopName) ||
      (mounted && isDemoMode()
        ? "Shree Ganesh Retail and Medical"
        : "VyaparVoice POS"));
  const counterLabel =
    propCounterLabel ?? ((mounted && storeCounterLabel) || "Counter #1");
  const deviceKey = propDeviceKey ?? ((mounted && storeDeviceKey) || "");
  const badgeInitial = getInitialBadge(
    (mounted &&
      (shopProfile?.shop_name ||
        shopProfile?.full_name ||
        shopProfile?.email)) ||
      shopName
  );

  const loadQueueDetails = React.useCallback(async () => {
    try {
      const [unsynced, failed] = await Promise.all([
        getUnsyncedReceipts(),
        getFailedReceipts(),
      ]);
      setUnsyncedReceipts(unsynced);
      setFailedReceipts(failed);
      await refreshPendingCount();
    } catch {
      // Ignore Dexie errors in SSR/test environments without IndexedDB
    }
  }, [refreshPendingCount]);

  React.useEffect(() => {
    loadQueueDetails();
  }, [loadQueueDetails, syncPendingCount]);

  React.useEffect(() => {
    if (!isAccountOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        accountMenuRef.current &&
        !accountMenuRef.current.contains(event.target as Node)
      ) {
        setIsAccountOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsAccountOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAccountOpen]);

  const handleSyncNow = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const result = await flushPending({ retryFailed: true, reconcileData: true });
      await loadQueueDetails();
      if (result.syncedCount > 0) {
        addToast({
          type: "info",
          title: "Sync Complete",
          message: `Synced ${result.syncedCount} offline ${result.syncedCount === 1 ? "receipt" : "receipts"}.`,
        });
      } else if (result.failedCount > 0) {
        addToast({
          type: "error",
          title: "Sync Needs Attention",
          message: `${result.failedCount} ${result.failedCount === 1 ? "receipt" : "receipts"} failed to sync.`,
        });
      } else if (result.stoppedOnNetworkError) {
        addToast({
          type: "offline",
          title: "Still Offline",
          message: "Network unavailable. Pending receipts remain safely queued.",
        });
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRetryFailed = async (receiptId: string) => {
    await retryFailedReceipt(receiptId);
    await loadQueueDetails();
    await handleSyncNow();
  };

  const handleDiscardFailed = async (receiptId: string) => {
    await discardPendingReceipt(receiptId);
    await loadQueueDetails();
    addToast({
      type: "info",
      title: "Receipt Discarded",
      message: `Removed failed offline receipt ${receiptId.slice(0, 8)} from queue.`,
    });
  };

  const handleSignOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    setIsAccountOpen(false);
    try {
      await signOut();
      // AppShell's auth guard reacts to cleared auth state via router.replace("/login")
      // so static Capacitor exports never trigger a hard reload 404.
    } finally {
      setIsSigningOut(false);
    }
  };

  const totalAttentionCount = Math.max(syncPendingCount, unsyncedReceipts.length);

  return (
    <header
      role="banner"
      className={cn(
        "w-full bg-surface border-b border-text/10 px-md py-2.5 pt-safe px-safe relative",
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
            {(isDemoMode() || authProvider === "demo") && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-bold uppercase">
                DEMO
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-text/60 font-mono">
            {deviceKey && (
              <>
                <span>{deviceKey}</span>
                <span>•</span>
              </>
            )}
            <button
              type="button"
              onClick={() => setOfflineMode(!offlineMode)}
              aria-label="Toggle offline simulation mode"
              className="text-[11px] font-mono hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
            >
              {offlineMode ? (
                <span className="text-error font-semibold" data-testid="status-offline">
                  Offline Mode (Queued)
                </span>
              ) : (
                <span className="text-secondary font-semibold" data-testid="status-online">
                  Online • Edge Ready
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Mode Switcher, Sync Queue Badge, Account Menu & Store Setup CTA */}
      <div className="flex items-center gap-2 ml-auto flex-wrap">
        {totalAttentionCount > 0 && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                loadQueueDetails();
                setIsQueueOpen((prev) => !prev);
              }}
              data-testid="pending-sync-badge"
              aria-label={`Pending offline receipts: ${totalAttentionCount}`}
              aria-expanded={isQueueOpen}
              className={cn(
                "min-h-[44px] px-2.5 py-1 rounded-full font-mono text-xs font-bold flex items-center gap-1.5 cursor-pointer border transition-colors",
                failedReceipts.length > 0
                  ? "bg-error/15 text-error border-error/30"
                  : "bg-amber-500/15 text-amber-700 border-amber-500/30"
              )}
            >
              <span className="w-2 h-2 rounded-full bg-current" />
              <span>{`${totalAttentionCount} pending`}</span>
              {failedReceipts.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-error text-white text-[10px]">
                  {`${failedReceipts.length} failed`}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleSyncNow}
              disabled={isSyncing}
              data-testid="btn-sync-now"
              aria-label="Sync now"
              className="min-h-[44px] px-2.5 py-1 rounded-md bg-primary text-surface font-mono text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer transition-colors"
            >
              {isSyncing ? "Syncing..." : "Sync now"}
            </button>
          </div>
        )}

        <InstallPwaButton />

        <StoreModeSwitcher />

        {mounted && isAuthenticated && (
          <div ref={accountMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setIsAccountOpen((prev) => !prev)}
              data-testid="account-menu-trigger"
              aria-label={`Account menu for ${shopName}`}
              aria-haspopup="menu"
              aria-expanded={isAccountOpen}
              className="min-h-[44px] min-w-[44px] px-2 flex items-center gap-2 rounded-md border border-text/15 bg-surface text-text hover:bg-text/5 cursor-pointer transition-all duration-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span
                aria-hidden="true"
                className="w-7 h-7 rounded-full bg-primary/10 text-primary font-base font-bold text-xs flex items-center justify-center shrink-0"
              >
                {badgeInitial}
              </span>
              <span className="hidden sm:inline text-xs font-base font-semibold text-text max-w-[120px] truncate">
                {shopName}
              </span>
            </button>

            {isAccountOpen && (
              <div
                role="menu"
                aria-label="Account menu"
                data-testid="account-menu-popover"
                className="absolute right-0 mt-1.5 w-60 rounded-md bg-surface border border-text/15 shadow-md p-2 z-50 flex flex-col gap-1.5 text-left"
              >
                <div className="px-2.5 py-1.5 border-b border-text/10">
                  <p className="text-xs font-base font-bold text-text truncate">
                    {shopName}
                  </p>
                  {shopProfile?.email ? (
                    <p className="text-[11px] font-mono text-text/60 truncate">
                      {shopProfile.email}
                    </p>
                  ) : authProvider === "demo" ? (
                    <p className="text-[11px] font-mono text-secondary font-semibold">
                      Demo Mode
                    </p>
                  ) : null}
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleSignOut}
                  disabled={isSigningOut}
                  data-testid="btn-sign-out"
                  aria-label="Sign Out"
                  className="min-h-[44px] w-full px-3 py-2 rounded-md flex items-center gap-2 text-sm font-base font-semibold text-error hover:bg-error/10 cursor-pointer transition-colors duration-base disabled:opacity-50"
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
                      d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
                    />
                  </svg>
                  <span>{isSigningOut ? "Signing out..." : "Sign Out"}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open Store Setup and Compliance"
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

      {/* Pending / Failed Sync Queue Popover */}
      {isQueueOpen && (
        <div
          role="dialog"
          aria-label="Offline Sync Queue"
          data-testid="sync-queue-popover"
          className="w-full mt-2 p-3 rounded-lg bg-background border border-text/15 shadow-md flex flex-col gap-2"
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-text">
              Offline Receipt Queue ({unsyncedReceipts.length})
            </span>
            <button
              type="button"
              onClick={() => setIsQueueOpen(false)}
              className="text-xs font-mono text-text/60 hover:text-text px-2 py-1 cursor-pointer"
            >
              Close
            </button>
          </div>

          {unsyncedReceipts.length === 0 ? (
            <p className="text-xs text-text/60 font-mono">All receipts synced.</p>
          ) : (
            <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
              {unsyncedReceipts.map((r) => (
                <div
                  key={r.receipt_id}
                  data-testid={`queued-receipt-${r.receipt_id}`}
                  className="p-2 rounded border border-text/10 bg-surface flex items-center justify-between gap-2 text-xs font-mono"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "px-1.5 py-0.5 rounded text-[10px] font-bold uppercase",
                          r.status === "failed"
                            ? "bg-error/15 text-error"
                            : "bg-amber-500/15 text-amber-700"
                        )}
                      >
                        {r.status}
                      </span>
                      <span className="font-bold truncate">
                        {r.mode.toUpperCase()} • {r.payment_mode.toUpperCase()}
                      </span>
                    </div>
                    {r.last_error && (
                      <p className="text-[11px] text-error mt-0.5 truncate">
                        {r.last_error}
                      </p>
                    )}
                  </div>

                  {r.status === "failed" && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRetryFailed(r.receipt_id)}
                        data-testid={`btn-retry-${r.receipt_id}`}
                        className="px-2 py-1 rounded bg-primary text-surface text-[11px] font-bold cursor-pointer hover:bg-primary/90"
                      >
                        Retry
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDiscardFailed(r.receipt_id)}
                        data-testid={`btn-discard-${r.receipt_id}`}
                        className="px-2 py-1 rounded bg-error/15 text-error text-[11px] font-bold cursor-pointer hover:bg-error/25"
                      >
                        Discard
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </header>
  );
}
