import { apiClient, ApiError, type CheckoutCommitPayload, type CheckoutItem, type CheckoutReceiptResponse } from "@/lib/apiClient";
import {
  cacheCustomers,
  replaceCachedCustomers,
  replaceCachedSkus,
  getPendingCount,
  getPendingMutations,
  getPendingReceipts,
  markMutationFailed,
  markMutationSynced,
  markReceiptFailed,
  markReceiptSynced,
  retryFailedReceipt,
  updateLocalCustomerBalance,
  type LocalKhataCustomer,
  type PendingReceipt,
  type SkuItem,
} from "@/lib/dexieDb";
import { usePosStore } from "@/store/posStore";

export interface FlushResult {
  syncedCount: number;
  failedCount: number;
  remainingPendingCount: number;
  stoppedOnNetworkError: boolean;
  errors: Array<{ receipt_id: string; message: string }>;
}

export interface FlushOptions {
  onCatalogInvalidate?: () => void | Promise<void>;
  reconcileData?: boolean;
  retryFailed?: boolean;
}

export interface InitSyncListenersOptions extends FlushOptions {
  intervalMs?: number;
}

const SYNC_LOCK_NAME = "vyaparvoice-sync-queue";
let inMemoryMutex: Promise<void> = Promise.resolve();
let registeredCatalogRefetchCallback: (() => void | Promise<void>) | null = null;
let autoSyncTimeout: ReturnType<typeof setTimeout> | null = null;

/**
 * Triggers an immediate debounced auto-sync of pending receipts and mutations.
 */
export function triggerAutoSync(delayMs: number = 100): void {
  if (autoSyncTimeout) {
    clearTimeout(autoSyncTimeout);
  }
  autoSyncTimeout = setTimeout(() => {
    autoSyncTimeout = null;
    void flushPending({ reconcileData: true, retryFailed: true });
  }, delayMs);
}

/**
 * Registers a global callback invoked whenever one or more pending receipts finish syncing.
 * Returns an unregister function.
 */
export function registerCatalogRefetchCallback(
  cb: (() => void | Promise<void>) | null
): () => void {
  registeredCatalogRefetchCallback = cb;
  return () => {
    if (registeredCatalogRefetchCallback === cb) {
      registeredCatalogRefetchCallback = null;
    }
  };
}

async function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  if (
    typeof navigator !== "undefined" &&
    navigator.locks &&
    typeof navigator.locks.request === "function"
  ) {
    return await navigator.locks.request(SYNC_LOCK_NAME, fn);
  }

  let release!: () => void;
  const prev = inMemoryMutex;
  inMemoryMutex = new Promise<void>((resolve) => {
    release = resolve;
  });

  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

const LEGACY_SKU_ID_MAP: Record<string, string> = {
  "SKU-KIR-COCONUT-20": "SKU-KIR-001",
  "SKU-KIR-SUGAR-PAAV": "SKU-KIR-002",
  "SKU-MED-AUG-625": "SKU-MED-003",
  "SKU-MED-CALPOL-650": "SKU-MED-002",
  "SKU-ELE-FIN-25": "SKU-ELE-001",
  "SKU-ELE-HAV-MCB-16A": "SKU-ELE-002",
  "SKU-ELE-HAV-MCB-32A": "SKU-ELE-003",
};

function buildCommitPayload(receipt: PendingReceipt): CheckoutCommitPayload {
  const normalizedTrack =
    receipt.track === "kaccha_ledger" ? "estimate" : receipt.track;

  const normalizedItems = ((receipt.items || []) as CheckoutItem[]).map((it) => ({
    ...it,
    sku_id: LEGACY_SKU_ID_MAP[it.sku_id] ?? it.sku_id,
  }));

  return {
    store_id: receipt.store_id,
    mode: receipt.mode,
    client_receipt_id: receipt.client_receipt_id || receipt.receipt_id,
    track: normalizedTrack,
    payment_mode: receipt.payment_mode,
    customer_id: receipt.payment_mode === "udhaar" ? receipt.customer_id : undefined,
    customer_name: receipt.customer_name,
    items: normalizedItems,
  };
}

/**
 * Flushes pending offline receipts oldest-first, guarded by Web Locks (with in-memory fallback).
 */
export async function flushPending(options?: FlushOptions): Promise<FlushResult> {
  return await withSyncLock(async () => {
    if (options?.retryFailed) {
      try {
        const failed = await getPendingReceipts("failed");
        for (const r of failed) {
          await retryFailedReceipt(r.receipt_id);
        }
      } catch {
        // Ignore retry errors
      }
    }

    const pending = await getPendingReceipts("pending");
    let syncedCount = 0;
    let failedCount = 0;
    let stoppedOnNetworkError = false;
    const errors: Array<{ receipt_id: string; message: string }> = [];

    for (const receipt of pending) {
      try {
        const payload = buildCommitPayload(receipt);
        const res = await apiClient.post<CheckoutReceiptResponse>("/api/v1/checkout/commit", payload);
        await markReceiptSynced(receipt.receipt_id);
        syncedCount += 1;

        if (res.data && payload.customer_id && typeof res.data.new_due_paise === "number") {
          await updateLocalCustomerBalance(
            payload.customer_id,
            res.data.new_due_paise,
            "Bill synced",
            res.data.created_at
          );
        }
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 409) {
          // Already processed on server (idempotent replay)
          await markReceiptSynced(receipt.receipt_id);
          syncedCount += 1;
          continue;
        }

        const isAuthError = err instanceof ApiError && err.status === 401;
        if (isAuthError && typeof window !== "undefined" && window.localStorage) {
          try {
            localStorage.removeItem("vyaparvoice_token");
          } catch {
            // Ignore
          }
        }

        const isNetworkFailure =
          (err instanceof ApiError && err.isNetworkError) ||
          err instanceof TypeError;

        if (isNetworkFailure) {
          stoppedOnNetworkError = true;
          usePosStore.getState().setOfflineMode(true);
          break;
        }

        const message =
          err instanceof Error ? err.message : "Failed to sync receipt";
        const result = await markReceiptFailed(receipt.receipt_id, message);
        errors.push({ receipt_id: receipt.receipt_id, message });
        if (result.status === "failed") {
          failedCount += 1;
        }
        usePosStore.getState().setLastSyncError(message);
      }
    }

    // 2. Flush pending mutations (stock intake, customer creations, transactions)
    if (!stoppedOnNetworkError) {
      try {
        const mutations = await getPendingMutations("pending");
        for (const mut of mutations) {
          try {
            if (mut.type === "stock_intake") {
              await apiClient.post("/api/v1/stock/intake/commit", mut.payload);
              await markMutationSynced(mut.id);
              syncedCount += 1;
            } else if (mut.type === "create_customer") {
              const res = await apiClient.post<LocalKhataCustomer>("/api/v1/khata/customers", mut.payload);
              if (res.data) {
                await cacheCustomers([res.data]);
              }
              await markMutationSynced(mut.id);
              syncedCount += 1;
            } else if (mut.type === "customer_transaction") {
              const payload = mut.payload as any;
              const custId = payload?.customer_id;
              if (custId) {
                await apiClient.post(`/api/v1/khata/customers/${custId}/transaction`, payload);
              }
              await markMutationSynced(mut.id);
              syncedCount += 1;
            }
          } catch (mErr: unknown) {
            const isNet =
              (mErr instanceof ApiError && mErr.isNetworkError) ||
              mErr instanceof TypeError;
            if (isNet) {
              stoppedOnNetworkError = true;
              usePosStore.getState().setOfflineMode(true);
              break;
            }
            const errMsg = mErr instanceof Error ? mErr.message : "Failed to sync mutation";
            await markMutationFailed(mut.id, errMsg);
          }
        }
      } catch {
        // Ignore mutations lookup errors
      }
    }

    const remainingPendingCount = await getPendingCount();
    const posState = usePosStore.getState();
    posState.setSyncPendingCount(remainingPendingCount);

    if (!stoppedOnNetworkError) {
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        posState.setOfflineMode(false);
      }
      if (errors.length === 0) {
        posState.setLastSyncError(null);
      }
    }

    if (syncedCount > 0) {
      try {
        await options?.onCatalogInvalidate?.();
      } catch {
        // Ignore callback errors
      }
      try {
        await registeredCatalogRefetchCallback?.();
      } catch {
        // Ignore callback errors
      }

      // Reconcile online authoritative data to local Dexie if requested
      if (options?.reconcileData && !stoppedOnNetworkError) {
        try {
          const [catRes, custRes] = await Promise.allSettled([
            apiClient.get<{ items: SkuItem[] }>("/api/v1/catalog/skus"),
            apiClient.get<{ customers: LocalKhataCustomer[] }>("/api/v1/khata/customers"),
          ]);
          if (catRes.status === "fulfilled" && Array.isArray(catRes.value.data?.items)) {
            await replaceCachedSkus(catRes.value.data.items);
          }
          if (custRes.status === "fulfilled" && Array.isArray(custRes.value.data?.customers)) {
            await replaceCachedCustomers(custRes.value.data.customers);
          }
        } catch {
          // Ignore background reconciliation errors
        }
      }
    }

    return {
      syncedCount,
      failedCount,
      remainingPendingCount,
      stoppedOnNetworkError,
      errors,
    };
  });
}

/**
 * Registers online/offline listeners, runs an initial flush on startup,
 * and polls every 30s while pending items exist. Returns a cleanup function.
 */
export function initSyncListeners(options?: InitSyncListenersOptions): () => void {
  const intervalMs = options?.intervalMs ?? 30_000;

  const handleOnline = () => {
    usePosStore.getState().setOfflineMode(false);
    void flushPending({ ...options, retryFailed: true });
  };

  const handleOffline = () => {
    usePosStore.getState().setOfflineMode(true);
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
  }

  // Initial count & flush on app start (do not re-queue permanently failed 4xx receipts)
  void getPendingCount()
    .then((count) => {
      usePosStore.getState().setSyncPendingCount(count);
      if (
        count > 0 &&
        (typeof navigator === "undefined" || navigator.onLine !== false)
      ) {
        return flushPending({ ...options, retryFailed: false });
      }
    })
    .catch(() => {
      // Ignore startup Dexie errors in restricted environments
    });

  const timer = setInterval(() => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return;
    }
    void getPendingCount()
      .then((count) => {
        usePosStore.getState().setSyncPendingCount(count);
        if (count > 0) {
          return flushPending({ ...options, retryFailed: false });
        }
      })
      .catch(() => {
        // Ignore polling errors
      });
  }, intervalMs);

  return () => {
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    }
    clearInterval(timer);
  };
}

/**
 * Triggers a hybrid sync: flushes local pending offline receipts/mutations to the online
 * server and synchronizes authoritative online records back to local Dexie storage.
 */
export async function syncHybridOnlineOffline(options?: FlushOptions): Promise<FlushResult> {
  return await flushPending(options);
}
