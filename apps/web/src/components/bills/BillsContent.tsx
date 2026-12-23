"use client";

import * as React from "react";
import { TopStatusBar } from "@/components/ui/TopStatusBar";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { ToastHost } from "@/components/ui/ToastHost";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { ThermalReceiptCard } from "@/components/ledger/ThermalReceiptCard";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";
import {
  apiClient,
  ApiError,
  type CheckoutReceiptResponse,
} from "@/lib/apiClient";
import {
  dexieDb,
  type PendingReceipt,
  type ReceiptTrack,
} from "@/lib/dexieDb";
import { cn } from "@/lib/utils";
import { DEMO_STORE_PROFILE } from "@/lib/demoFixtures";
import { MASTER_SEED_SKUS } from "@/lib/fuzzyCatalog";

export interface ReceiptSummaryItem {
  id: string;
  created_at: string;
  customer_name?: string | null;
  payment_mode: string;
  total_paise: number;
  mode: StoreMode;
  track: ReceiptTrack;
  client_receipt_id?: string | null;
}

export interface ReceiptListApiResponse {
  receipts: ReceiptSummaryItem[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface BillHistoryFilters {
  mode?: "all" | StoreMode;
  paymentMode?: "all" | "cash" | "upi" | "udhaar";
  dateFrom?: string;
  dateTo?: string;
  search?: string;
}

export interface BillHistoryEntry {
  id: string;
  client_receipt_id?: string | null;
  created_at: string;
  customer_name: string | null;
  payment_mode: string;
  total_paise: number;
  mode: StoreMode;
  track: ReceiptTrack;
  isPendingSync: boolean;
  pendingReceipt?: PendingReceipt;
}

function computePendingTotalPaise(receipt: PendingReceipt): number {
  if (typeof receipt.total_paise === "number" && Number.isFinite(receipt.total_paise)) {
    return receipt.total_paise;
  }
  const items = Array.isArray(receipt.items) ? receipt.items : [];
  return items.reduce<number>((sum, raw) => {
    const it = raw as Record<string, unknown>;
    const line = typeof it.line_total_paise === "number" ? it.line_total_paise : 0;
    return sum + line;
  }, 0);
}

function matchesFilters(
  entry: {
    id: string;
    client_receipt_id?: string | null;
    created_at: string;
    customer_name: string | null;
    payment_mode: string;
    mode: StoreMode;
  },
  filters: BillHistoryFilters
): boolean {
  if (filters.mode && filters.mode !== "all" && entry.mode !== filters.mode) {
    return false;
  }
  if (
    filters.paymentMode &&
    filters.paymentMode !== "all" &&
    entry.payment_mode !== filters.paymentMode
  ) {
    return false;
  }
  const day = entry.created_at ? entry.created_at.slice(0, 10) : "";
  if (filters.dateFrom && day && day < filters.dateFrom) {
    return false;
  }
  if (filters.dateTo && day && day > filters.dateTo) {
    return false;
  }
  if (filters.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    const nameMatch = (entry.customer_name || "").toLowerCase().includes(q);
    const idMatch = entry.id.toLowerCase().includes(q);
    const cidMatch = (entry.client_receipt_id || "").toLowerCase().includes(q);
    if (!nameMatch && !idMatch && !cidMatch) {
      return false;
    }
  }
  return true;
}

/**
 * Pure helper that merges server receipts and Dexie PendingReceipts,
 * de-duplicates by client_receipt_id (and receipt id), marks unsynced rows
 * with isPendingSync=true, applies filters, and sorts newest first.
 */
export function mergeAndDeduplicateBills(
  serverReceipts: ReceiptSummaryItem[],
  dexieReceipts: PendingReceipt[],
  filters: BillHistoryFilters = {},
  includeSyncedDexie: boolean = false
): BillHistoryEntry[] {
  const serverClientIds = new Set(
    serverReceipts
      .map((r) => r.client_receipt_id)
      .filter((cid): cid is string => Boolean(cid))
  );
  const serverIds = new Set(serverReceipts.map((r) => r.id));

  const merged: BillHistoryEntry[] = [];

  for (const r of serverReceipts) {
    const entry: BillHistoryEntry = {
      id: r.id,
      client_receipt_id: r.client_receipt_id ?? null,
      created_at: r.created_at,
      customer_name: r.customer_name ?? null,
      payment_mode: r.payment_mode,
      total_paise: r.total_paise,
      mode: r.mode,
      track: r.track,
      isPendingSync: false,
    };
    if (matchesFilters(entry, filters)) {
      merged.push(entry);
    }
  }

  for (const local of dexieReceipts) {
    const isSynced = local.status === "synced" || local.synced === true;
    if (!includeSyncedDexie && isSynced) {
      continue;
    }
    if (local.client_receipt_id && serverClientIds.has(local.client_receipt_id)) {
      continue;
    }
    if (serverIds.has(local.receipt_id)) {
      continue;
    }

    const normalizedTrack: ReceiptTrack =
      local.track === "kaccha_ledger" ? "estimate" : local.track;

    const entry: BillHistoryEntry = {
      id: local.receipt_id,
      client_receipt_id: local.client_receipt_id,
      created_at: local.created_at,
      customer_name: local.customer_name ?? null,
      payment_mode: local.payment_mode,
      total_paise: computePendingTotalPaise(local),
      mode: local.mode,
      track: normalizedTrack,
      isPendingSync: !isSynced,
      pendingReceipt: local,
    };

    if (matchesFilters(entry, filters)) {
      merged.push(entry);
    }
  }

  merged.sort((a, b) => {
    const cmp = b.created_at.localeCompare(a.created_at);
    if (cmp !== 0) return cmp;
    return b.id.localeCompare(a.id);
  });

  return merged;
}

function formatBillTimestamp(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace("T", " ");
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

export interface BillsContentProps {
  offlineMode?: boolean;
}

export function BillsContent({ offlineMode: propOffline }: BillsContentProps) {
  const setActiveTab = usePosStore((s) => s.setActiveTab);
  const storeOfflineMode = usePosStore((s) => s.offlineMode);
  const syncPendingCount = usePosStore((s) => s.syncPendingCount);
  const isOffline = propOffline ?? storeOfflineMode;

  const shopName = useAuthStore((s) => s.shopName);
  const counterLabel = useAuthStore((s) => s.counterLabel);
  const deviceKey = useAuthStore((s) => s.deviceKey);
  const storeProfile = useAuthStore((s) => s.storeProfile);

  // Filters
  const [modeFilter, setModeFilter] = React.useState<"all" | StoreMode>("all");
  const [paymentFilter, setPaymentFilter] = React.useState<"all" | "cash" | "upi" | "udhaar">("all");
  const [dateFrom, setDateFrom] = React.useState<string>("");
  const [dateTo, setDateTo] = React.useState<string>("");
  const [searchInput, setSearchInput] = React.useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = React.useState<string>("");

  // Data & pagination states
  const [serverReceipts, setServerReceipts] = React.useState<ReceiptSummaryItem[]>([]);
  const [dexieReceipts, setDexieReceipts] = React.useState<PendingReceipt[]>([]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [hasMore, setHasMore] = React.useState<boolean>(false);
  const [isLoading, setIsLoading] = React.useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = React.useState<boolean>(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [isOfflineFallback, setIsOfflineFallback] = React.useState<boolean>(false);

  // Selected bill modal state
  const [selectedBill, setSelectedBill] = React.useState<BillHistoryEntry | null>(null);
  const [selectedFullReceipt, setSelectedFullReceipt] =
    React.useState<CheckoutReceiptResponse | null>(null);
  const [isReceiptLoading, setIsReceiptLoading] = React.useState<boolean>(false);
  const [receiptError, setReceiptError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setActiveTab("bills");
  }, [setActiveTab]);

  React.useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput), 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  const buildQueryString = React.useCallback(
    (cursorVal?: string | null) => {
      const params = new URLSearchParams();
      params.set("limit", "20");
      if (modeFilter !== "all") params.set("mode", modeFilter);
      if (paymentFilter !== "all") params.set("payment_mode", paymentFilter);
      if (dateFrom) params.set("date_from", dateFrom);
      if (dateTo) params.set("date_to", dateTo);
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (cursorVal) params.set("cursor", cursorVal);
      return params.toString();
    },
    [modeFilter, paymentFilter, dateFrom, dateTo, debouncedSearch]
  );

  const loadBills = React.useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);

    let localRows: PendingReceipt[] = [];
    try {
      localRows = await dexieDb.pendingReceipts.toArray();
    } catch {
      localRows = [];
    }
    setDexieReceipts(localRows);

    const navigatorOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;

    if (isOffline || navigatorOffline) {
      setServerReceipts([]);
      setNextCursor(null);
      setHasMore(false);
      setIsOfflineFallback(true);
      setIsLoading(false);
      return;
    }

    try {
      const qs = buildQueryString(null);
      const res = await apiClient.get<ReceiptListApiResponse>(`/api/v1/receipts?${qs}`);
      setServerReceipts(res.data?.receipts ?? []);
      setNextCursor(res.data?.next_cursor ?? null);
      setHasMore(Boolean(res.data?.has_more));
      setIsOfflineFallback(false);
    } catch (err: unknown) {
      const isNetworkErr =
        (err instanceof ApiError && err.isNetworkError) ||
        err instanceof TypeError ||
        (err instanceof Error && /network|fetch|offline/i.test(err.message));

      if (isNetworkErr) {
        setServerReceipts([]);
        setNextCursor(null);
        setHasMore(false);
        setIsOfflineFallback(true);
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to load bills from server."
        );
        setIsOfflineFallback(false);
      }
    } finally {
      setIsLoading(false);
    }
  }, [buildQueryString, isOffline]);

  React.useEffect(() => {
    void loadBills();
  }, [loadBills, syncPendingCount]);

  const handleLoadMore = async () => {
    if (!nextCursor || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const qs = buildQueryString(nextCursor);
      const res = await apiClient.get<ReceiptListApiResponse>(`/api/v1/receipts?${qs}`);
      const nextItems = res.data?.receipts ?? [];
      setServerReceipts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const added = nextItems.filter((item) => !seen.has(item.id));
        return [...prev, ...added];
      });
      setNextCursor(res.data?.next_cursor ?? null);
      setHasMore(Boolean(res.data?.has_more));
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load more bills."
      );
    } finally {
      setIsLoadingMore(false);
    }
  };

  const bills = React.useMemo(
    () =>
      mergeAndDeduplicateBills(
        serverReceipts,
        dexieReceipts,
        {
          mode: modeFilter,
          paymentMode: paymentFilter,
          dateFrom,
          dateTo,
          search: debouncedSearch,
        },
        isOfflineFallback || Boolean(errorMsg)
      ),
    [
      serverReceipts,
      dexieReceipts,
      modeFilter,
      paymentFilter,
      dateFrom,
      dateTo,
      debouncedSearch,
      isOfflineFallback,
      errorMsg,
    ]
  );

  const openBillDetail = React.useCallback(
    async (bill: BillHistoryEntry) => {
      setSelectedBill(bill);
      setSelectedFullReceipt(null);
      setReceiptError(null);

      if (bill.pendingReceipt) {
        const local = bill.pendingReceipt;
        const skuNameById = new Map<string, string>(
          MASTER_SEED_SKUS.map((s) => [s.sku_id, s.name])
        );
        try {
          const cachedSkus = await dexieDb.skus.toArray();
          for (const s of cachedSkus) {
            if (s.sku_id && s.name) {
              skuNameById.set(s.sku_id, s.name);
            }
          }
        } catch {
          // Ignore Dexie lookup failure
        }

        const mappedItems = (Array.isArray(local.items) ? local.items : []).map(
          (raw) => {
            const it = raw as Record<string, unknown>;
            const skuId = String(it.sku_id ?? "");
            const qty = Number(it.qty ?? 1);
            const rawLinePaise = Number(
              it.line_total_paise ?? it.amount_paise ?? 0
            );
            const unitPricePaise = Number(it.unit_price_paise ?? 0);
            const computedLinePaise =
              rawLinePaise > 0
                ? rawLinePaise
                : unitPricePaise > 0
                ? Math.round(unitPricePaise * qty)
                : 0;
            return {
              sku_id: skuId,
              sku_name: String(
                it.sku_name ??
                  it.name ??
                  skuNameById.get(skuId) ??
                  skuId
              ),
              qty,
              unit: String(it.unit ?? ""),
              line_total_paise: computedLinePaise,
              batch_no: it.batch_no ? String(it.batch_no) : undefined,
            };
          }
        );

        const totalPaise = computePendingTotalPaise(local);
        setSelectedFullReceipt({
          receipt_id: local.receipt_id,
          store_name:
            local.store_name ||
            shopName ||
            useAuthStore.getState().storeProfile?.shop_name ||
            DEMO_STORE_PROFILE.shop_name,
          device_key: local.device_key || deviceKey || "EDL-POS-JAIPUR-04",
          mode: local.mode,
          track: local.track === "kaccha_ledger" ? "estimate" : local.track,
          payment_mode: local.payment_mode,
          customer_name: local.customer_name ?? null,
          items: mappedItems,
          subtotal_paise: local.subtotal_paise ?? totalPaise,
          gst_paise: local.gst_paise ?? 0,
          total_paise: totalPaise,
          prev_due_paise: local.prev_due_paise ?? 0,
          new_due_paise: local.new_due_paise ?? 0,
          ledger_seq_id: local.ledger_seq_id ?? 0,
          event_hash: local.event_hash || "offline-pending",
          prev_hash: local.prev_hash || "offline",
          created_at: local.created_at,
          short_hash: local.client_receipt_id.slice(-8),
        });
        return;
      }

      setIsReceiptLoading(true);
      try {
        const res = await apiClient.get<CheckoutReceiptResponse>(
          `/api/v1/receipts/${encodeURIComponent(bill.id)}`
        );
        setSelectedFullReceipt(res.data);
      } catch (err: unknown) {
        setReceiptError(
          err instanceof Error ? err.message : "Could not load receipt details."
        );
      } finally {
        setIsReceiptLoading(false);
      }
    },
    [deviceKey, shopName]
  );

  const hasActiveFilters =
    modeFilter !== "all" ||
    paymentFilter !== "all" ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    Boolean(searchInput.trim());

  const clearFilters = () => {
    setModeFilter("all");
    setPaymentFilter("all");
    setDateFrom("");
    setDateTo("");
    setSearchInput("");
    setDebouncedSearch("");
  };

  return (
    <div className="min-h-dvh bg-background text-text flex flex-col">
      <TopStatusBar
        shopName={shopName || undefined}
        counterLabel={counterLabel || undefined}
        deviceKey={deviceKey || undefined}
      />
      <ToastHost />

      <main className="flex-1 w-full max-w-md mx-auto px-4 pt-3 pb-24 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h1 className="text-xl font-bold tracking-tight text-primary">
              Bill History
            </h1>
            <p className="text-xs text-text/60">
              Recent receipts • Pending offline sync • Dual-Track view
            </p>
          </div>
          {isOfflineFallback && (
            <span
              data-testid="bills-offline-badge"
              className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-800 font-mono text-[10px] font-bold border border-amber-500/30 shrink-0"
            >
              Offline (Dexie)
            </span>
          )}
        </div>

        {/* Search & Filters */}
        <section aria-label="Filter Bills" className="space-y-2.5">
          <div className="relative">
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search customer name or receipt ID..."
              aria-label="Search bills by customer name or receipt id"
              data-testid="input-bills-search"
              className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl bg-surface border border-text/15 text-sm placeholder:text-text/40 focus:outline-none focus:ring-2 focus:ring-primary shadow-sm"
            />
            <svg
              className="w-4 h-4 text-text/40 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
          </div>

          {/* Mode filter pills */}
          <div
            role="toolbar"
            aria-label="Filter bills by mode"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          >
            {(
              [
                { id: "all", label: "All Modes" },
                { id: "kirana", label: "Kirana" },
                { id: "medical", label: "Medical" },
                { id: "electrical", label: "Electrical" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={modeFilter === opt.id}
                onClick={() => setModeFilter(opt.id)}
                className={cn(
                  "min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer",
                  modeFilter === opt.id
                    ? "bg-primary text-white shadow-sm"
                    : "bg-surface text-text/70 border border-text/15 hover:bg-text/5"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Payment mode filter pills */}
          <div
            role="toolbar"
            aria-label="Filter bills by payment mode"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          >
            {(
              [
                { id: "all", label: "All Payments" },
                { id: "cash", label: "Cash" },
                { id: "upi", label: "UPI" },
                { id: "udhaar", label: "Udhaar" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={paymentFilter === opt.id}
                onClick={() => setPaymentFilter(opt.id)}
                className={cn(
                  "min-h-[44px] px-3 py-1 rounded-lg text-[11px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer",
                  paymentFilter === opt.id
                    ? "bg-secondary text-white shadow-sm"
                    : "bg-surface text-text/70 border border-text/15 hover:bg-text/5"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Date range inputs */}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-[11px] font-mono text-text/70">
              <span>From</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="From date"
                className="min-h-[44px] px-2.5 py-1.5 rounded-lg bg-surface border border-text/15 text-xs font-mono text-text focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-mono text-text/70">
              <span>To</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="To date"
                className="min-h-[44px] px-2.5 py-1.5 rounded-lg bg-surface border border-text/15 text-xs font-mono text-text focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </label>
          </div>
        </section>

        {/* Error state */}
        {errorMsg && (
          <div
            role="alert"
            data-testid="bills-error"
            className="p-3.5 rounded-xl bg-error/10 border border-error/30 text-error flex items-center justify-between gap-3"
          >
            <div className="text-xs font-medium">
              <strong className="block font-bold">Could not fetch server bills</strong>
              <span>{errorMsg}</span>
            </div>
            <Button type="button" size="sm" variant="error" onClick={() => void loadBills()}>
              Retry
            </Button>
          </div>
        )}

        {/* Loading state */}
        {isLoading ? (
          <div data-testid="bills-loading" className="space-y-2.5" aria-busy="true">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-24 rounded-xl bg-surface border border-text/10 animate-pulse p-3.5 flex flex-col justify-between"
              >
                <div className="h-4 w-1/2 bg-text/10 rounded" />
                <div className="h-3 w-3/4 bg-text/10 rounded" />
              </div>
            ))}
          </div>
        ) : bills.length === 0 ? (
          <div data-testid="bills-empty">
            <EmptyState
              title={hasActiveFilters ? "No Matching Bills" : "No Bills Yet"}
              description={
                hasActiveFilters
                  ? "No receipts match your current search or filters."
                  : "Confirmed bills and offline receipts will appear here."
              }
              action={
                hasActiveFilters ? (
                  <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                    Clear Filters
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <section aria-label="Bills List" className="space-y-2.5">
            {bills.map((bill) => (
              <button
                key={`${bill.isPendingSync ? "pending" : "srv"}-${bill.id}`}
                type="button"
                data-testid={`bill-card-${bill.id}`}
                onClick={() => void openBillDetail(bill)}
                className="w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-xl cursor-pointer"
              >
                <Card
                  mode={bill.mode}
                  className="bg-surface text-text rounded-xl shadow-sm border border-text/10 p-3.5 hover:border-primary/40 transition-all min-h-[44px]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs font-bold text-primary">
                          {`#${bill.id}`}
                        </span>
                        {bill.isPendingSync && (
                          <span
                            data-testid="badge-pending-sync"
                            className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 font-mono text-[10px] font-bold uppercase border border-amber-500/30"
                          >
                            pending sync
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-text truncate">
                        {bill.customer_name || "Walk-in Customer"}
                      </p>
                      <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-mono">
                        <span className="px-1.5 py-0.5 rounded bg-text/5 text-text/70 uppercase font-bold">
                          {bill.mode}
                        </span>
                        <span
                          className={cn(
                            "px-1.5 py-0.5 rounded uppercase font-bold",
                            bill.payment_mode === "udhaar"
                              ? "bg-primary/10 text-primary"
                              : "bg-secondary/15 text-secondary"
                          )}
                        >
                          {bill.payment_mode}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-text/5 text-text/70">
                          {bill.track === "gst_pakka" ? "Pakka GST" : "Estimate"}
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0 space-y-1">
                      <span className="font-mono text-base font-bold text-text block">
                        {`₹${(bill.total_paise / 100).toFixed(2)}`}
                      </span>
                      <span className="font-mono text-[10px] text-text/60 block">
                        {formatBillTimestamp(bill.created_at)}
                      </span>
                    </div>
                  </div>
                </Card>
              </button>
            ))}

            {hasMore && nextCursor && (
              <div className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleLoadMore()}
                  disabled={isLoadingMore}
                  data-testid="btn-load-more-bills"
                  className="w-full min-h-[44px] font-mono text-xs font-bold"
                >
                  {isLoadingMore ? "Loading more..." : "Load More Bills"}
                </Button>
              </div>
            )}
          </section>
        )}
      </main>

      <BottomTabNav activeTab="bills" />

      {/* Full Receipt Detail Modal */}
      <Modal
        open={Boolean(selectedBill)}
        onClose={() => {
          setSelectedBill(null);
          setSelectedFullReceipt(null);
          setReceiptError(null);
        }}
        title={selectedBill ? `Bill #${selectedBill.id}` : "Receipt"}
        description={
          selectedBill?.isPendingSync
            ? "Offline pending receipt — will sync automatically"
            : selectedFullReceipt?.short_hash
              ? `Ledger Hash #${selectedFullReceipt.short_hash}`
              : undefined
        }
      >
        {isReceiptLoading ? (
          <div data-testid="receipt-detail-loading" className="py-8 text-center font-mono text-xs text-text/60">
            Loading full receipt...
          </div>
        ) : receiptError ? (
          <div data-testid="receipt-detail-error" className="p-4 text-center space-y-3">
            <p className="text-xs text-error font-mono">{receiptError}</p>
            {selectedBill && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => void openBillDetail(selectedBill)}
              >
                Retry
              </Button>
            )}
          </div>
        ) : selectedFullReceipt ? (
          <ThermalReceiptCard
            autoPrint={false}
            isPendingSync={Boolean(selectedBill?.isPendingSync)}
            receiptId={selectedFullReceipt.receipt_id}
            storeName={selectedFullReceipt.store_name}
            deviceKey={selectedFullReceipt.device_key}
            gstin={storeProfile?.gstin}
            fssaiNo={storeProfile?.fssai_no}
            drugLicenseNo={storeProfile?.drug_license_no}
            bisId={storeProfile?.bis_id}
            customerName={selectedFullReceipt.customer_name || "Walk-in Customer"}
            paymentMode={selectedFullReceipt.payment_mode}
            gstPaise={selectedFullReceipt.gst_paise}
            items={(selectedFullReceipt.items || []).map((it: Record<string, unknown>) => ({
              name: String(it.sku_name ?? it.name ?? it.sku_id ?? "Item"),
              hsn: it.hsn ? String(it.hsn) : undefined,
              batch: it.batch_no ? String(it.batch_no) : it.batch ? String(it.batch) : undefined,
              qty_display: it.qty_display
                ? String(it.qty_display)
                : `${it.qty ?? ""} ${it.unit ?? ""}`.trim(),
              amount_paise: Number(it.line_total_paise ?? it.amount_paise ?? 0),
            }))}
            subtotalPaise={selectedFullReceipt.subtotal_paise}
            prevDuePaise={selectedFullReceipt.prev_due_paise}
            todayBillPaise={selectedFullReceipt.total_paise}
            totalDuePaise={selectedFullReceipt.new_due_paise}
            ledgerSeqId={selectedFullReceipt.ledger_seq_id}
            eventHash={selectedFullReceipt.event_hash}
            createdAt={selectedFullReceipt.created_at}
            initialTrack={
              selectedFullReceipt.track === "estimate" ? "estimate" : "gst_pakka"
            }
          />
        ) : null}
      </Modal>
    </div>
  );
}

export default BillsContent;
