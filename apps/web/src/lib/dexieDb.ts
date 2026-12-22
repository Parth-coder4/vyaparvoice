import Dexie, { type Table } from "dexie";
import type { CheckoutItem } from "@/lib/apiClient";

export type StoreMode = "kirana" | "medical" | "electrical";
export type PaymentMode = "cash" | "upi" | "udhaar";
export type ReceiptTrack = "gst_pakka" | "estimate";
export type StockUnit = "kg" | "g" | "L" | "ml" | "pkt" | "peti" | "strip" | "tab" | "coil" | "m" | "pcs";
export type ScheduleClass = "NONE" | "OTC" | "H" | "H1";
export type PendingReceiptStatus = "pending" | "failed" | "synced";

export interface SkuBatch {
  batch_id: string;
  batch_no: string;
  expiry_date: string;
  qty_base: number;
  mrp_paise: number;
  distributor_name: string;
  returned_flag: boolean;
}

export interface SkuItem {
  sku_id: string;
  mode: StoreMode;
  name: string;
  hinglish_aliases: string[];
  salt_name: string;
  schedule_class: ScheduleClass;
  base_unit: StockUnit;
  pack_unit: StockUnit;
  pack_size: number;
  mrp_paise: number;
  price_basis_qty?: number;
  cost_paise: number;
  gst_rate_bps: number;
  warranty_months: number;
  barcode: string;
  reorder_level: number;
  velocity_score: number;
  stock_base_qty: number;
  batches: SkuBatch[];
}

export interface StoreProfile {
  store_id: string;
  shop_name: string;
  city: string;
  device_key: string;
  primary_mode: StoreMode;
  gstin: string;
  fssai_no: string;
  drug_license_no: string;
  bis_id: string;
  bt_printer_enabled: boolean;
  bt_scale_enabled: boolean;
}

export interface PendingReceipt {
  receipt_id: string;
  client_receipt_id: string;
  status: PendingReceiptStatus;
  store_id?: string;
  store_name?: string;
  device_key?: string;
  mode: StoreMode;
  track: ReceiptTrack | "kaccha_ledger";
  payment_mode: PaymentMode;
  customer_name?: string;
  customer_id?: string;
  items: CheckoutItem[] | unknown[];
  subtotal_paise?: number;
  gst_paise?: number;
  total_paise?: number;
  prev_due_paise?: number;
  new_due_paise?: number;
  ledger_seq_id?: number;
  event_hash?: string;
  prev_hash?: string;
  created_at: string;
  attempts: number;
  last_error?: string | null;
  synced: boolean;
}

export interface PendingMutation {
  id: string;
  store_id?: string;
  type: "stock_intake" | "create_customer" | "customer_transaction" | "radar_action" | string;
  endpoint: string;
  payload: unknown;
  status: PendingReceiptStatus;
  created_at: string;
  attempts: number;
  last_error?: string | null;
}

export interface LocalKhataCustomer {
  customer_id: string;
  name: string;
  phone?: string;
  balance_paise: number;
  last_tx_at?: string;
  last_tx_note?: string;
  bill_no?: string;
  prev_due_paise?: number;
  today_bill_paise?: number;
  whatsapp_reminder_text?: string;
  sync_status?: "synced" | "pending";
}

export class VyaparDexieDb extends Dexie {
  skus!: Table<SkuItem, string>;
  storeProfile!: Table<StoreProfile, string>;
  pendingReceipts!: Table<PendingReceipt, string>;
  pendingMutations!: Table<PendingMutation, string>;
  customers!: Table<LocalKhataCustomer, string>;

  constructor() {
    super("VyaparVoiceDb");
    this.version(1).stores({
      skus: "sku_id, mode, name, barcode, salt_name, reorder_level",
      storeProfile: "store_id, primary_mode",
      pendingReceipts: "receipt_id, mode, payment_mode, track, created_at, synced",
    });
    this.version(2)
      .stores({
        skus: "sku_id, mode, name, barcode, salt_name, reorder_level",
        storeProfile: "store_id, primary_mode",
        pendingReceipts:
          "receipt_id, client_receipt_id, status, mode, payment_mode, track, created_at, synced",
        pendingMutations: "id, type, status, created_at",
      })
      .upgrade(async (tx) => {
        await tx
          .table("pendingReceipts")
          .toCollection()
          .modify((r: any) => {
            if (!r.status) {
              r.status = r.synced ? "synced" : "pending";
            }
            if (!r.client_receipt_id) {
              r.client_receipt_id = r.receipt_id;
            }
            if (typeof r.attempts !== "number") {
              r.attempts = 0;
            }
            if (r.last_error === undefined) {
              r.last_error = null;
            }
          });
      });
    this.version(3).stores({
      skus: "sku_id, mode, name, barcode, salt_name, reorder_level",
      storeProfile: "store_id, primary_mode",
      pendingReceipts:
        "receipt_id, client_receipt_id, status, mode, payment_mode, track, created_at, synced",
      pendingMutations: "id, type, status, created_at",
      customers: "customer_id, name, phone, balance_paise, last_tx_at, sync_status",
    });
  }
}

export const dexieDb = new VyaparDexieDb();

// Offline cache helper functions
export async function cacheSkus(items: SkuItem[]): Promise<void> {
  await dexieDb.skus.bulkPut(items);
}

/**
 * Authoritatively replace cached SKUs with the active shop's latest server list,
 * removing any stale or cross-shop SKUs (including when the server returns []).
 */
export async function replaceCachedSkus(items: SkuItem[]): Promise<void> {
  await dexieDb.transaction("rw", dexieDb.skus, async () => {
    await dexieDb.skus.clear();
    if (items.length > 0) {
      await dexieDb.skus.bulkPut(items);
    }
  });
}

export async function getCachedSkus(mode?: StoreMode, search?: string): Promise<SkuItem[]> {
  let collection = dexieDb.skus.toCollection();
  if (mode) {
    collection = dexieDb.skus.where("mode").equals(mode);
  }
  const items = await collection.toArray();
  if (!search || !search.trim()) {
    return items;
  }
  const query = search.toLowerCase().trim();
  return items.filter(
    (item) =>
      item.name.toLowerCase().includes(query) ||
      (item.salt_name && item.salt_name.toLowerCase().includes(query)) ||
      (item.barcode && item.barcode.includes(query)) ||
      (item.hinglish_aliases && item.hinglish_aliases.some((a) => a.toLowerCase().includes(query)))
  );
}

export async function saveStoreProfile(profile: StoreProfile): Promise<string> {
  return await dexieDb.storeProfile.put(profile);
}

export async function getStoreProfile(storeId?: string): Promise<StoreProfile | undefined> {
  if (storeId) {
    return await dexieDb.storeProfile.get(storeId);
  }
  const all = await dexieDb.storeProfile.toArray();
  return all[0];
}

/**
 * Clear active-account local caches (SKUs, Khata customers, storeProfile) on logout or
 * when switching to a different store_id so Account B never sees Account A's cached data.
 * Pending offline receipts/mutations remain intact in IndexedDB tagged with their store_id.
 */
export async function clearStoreSessionCaches(): Promise<void> {
  await Promise.all([
    dexieDb.skus.clear(),
    dexieDb.customers.clear(),
    dexieDb.storeProfile.clear(),
  ]);
}

export type NewPendingReceiptInput = Omit<
  PendingReceipt,
  "receipt_id" | "client_receipt_id" | "status" | "created_at" | "attempts" | "synced"
> & {
  receipt_id?: string;
  client_receipt_id: string;
  status?: PendingReceiptStatus;
  created_at?: string;
  attempts?: number;
  synced?: boolean;
};

export async function savePendingReceipt(receipt: NewPendingReceiptInput): Promise<string> {
  const status: PendingReceiptStatus = receipt.status ?? (receipt.synced ? "synced" : "pending");
  const record: PendingReceipt = {
    ...receipt,
    receipt_id: receipt.receipt_id || receipt.client_receipt_id,
    client_receipt_id: receipt.client_receipt_id,
    status,
    created_at: receipt.created_at || new Date().toISOString(),
    attempts: receipt.attempts ?? 0,
    last_error: receipt.last_error ?? null,
    synced: status === "synced",
  };
  return await dexieDb.pendingReceipts.put(record);
}

export async function getPendingReceipts(
  filter: boolean | PendingReceiptStatus | PendingReceiptStatus[] = false,
  storeId?: string
): Promise<PendingReceipt[]> {
  let targetStatuses: PendingReceiptStatus[];
  if (filter === true) {
    targetStatuses = ["synced"];
  } else if (filter === false) {
    targetStatuses = ["pending"];
  } else if (Array.isArray(filter)) {
    targetStatuses = filter;
  } else {
    targetStatuses = [filter];
  }

  const rows = await dexieDb.pendingReceipts
    .filter((r) => {
      if (storeId && r.store_id && r.store_id !== storeId) {
        return false;
      }
      const effectiveStatus: PendingReceiptStatus = r.status ?? (r.synced ? "synced" : "pending");
      return targetStatuses.includes(effectiveStatus);
    })
    .toArray();

  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function getUnsyncedReceipts(storeId?: string): Promise<PendingReceipt[]> {
  return await getPendingReceipts(["pending", "failed"], storeId);
}

export async function getFailedReceipts(storeId?: string): Promise<PendingReceipt[]> {
  return await getPendingReceipts("failed", storeId);
}

export async function getPendingCount(storeId?: string): Promise<number> {
  return await dexieDb.pendingReceipts
    .filter((r) => {
      if (storeId && r.store_id && r.store_id !== storeId) {
        return false;
      }
      const effectiveStatus: PendingReceiptStatus = r.status ?? (r.synced ? "synced" : "pending");
      return effectiveStatus === "pending" || effectiveStatus === "failed";
    })
    .count();
}

export async function markReceiptSynced(receipt_id: string): Promise<number> {
  return await dexieDb.pendingReceipts.update(receipt_id, {
    status: "synced",
    synced: true,
    last_error: null,
  });
}

export async function markReceiptFailed(
  receipt_id: string,
  error: string,
  maxAttempts: number = 3
): Promise<{ attempts: number; status: PendingReceiptStatus }> {
  const existing = await dexieDb.pendingReceipts.get(receipt_id);
  const nextAttempts = (existing?.attempts ?? 0) + 1;
  const nextStatus: PendingReceiptStatus = nextAttempts >= maxAttempts ? "failed" : "pending";
  await dexieDb.pendingReceipts.update(receipt_id, {
    attempts: nextAttempts,
    last_error: error,
    status: nextStatus,
    synced: false,
  });
  return { attempts: nextAttempts, status: nextStatus };
}

export async function retryFailedReceipt(receipt_id: string): Promise<number> {
  return await dexieDb.pendingReceipts.update(receipt_id, {
    status: "pending",
    attempts: 0,
    last_error: null,
    synced: false,
  });
}

export async function discardPendingReceipt(receipt_id: string): Promise<void> {
  await dexieDb.pendingReceipts.delete(receipt_id);
}

export async function decrementLocalStock(
  items: Array<{ sku_id: string; qty: number }>
): Promise<void> {
  if (!items || items.length === 0) return;
  await dexieDb.transaction("rw", dexieDb.skus, async () => {
    for (const item of items) {
      if (!item.sku_id || !Number.isFinite(item.qty) || item.qty <= 0) continue;
      const sku = await dexieDb.skus.get(item.sku_id);
      if (sku) {
        const nextQty = Math.max(0, sku.stock_base_qty - item.qty);
        await dexieDb.skus.update(item.sku_id, { stock_base_qty: nextQty });
      }
    }
  });
}

export async function incrementLocalStock(
  items: Array<{
    sku_id: string;
    qty: number;
    batch_no?: string;
    expiry_date?: string;
    mrp_paise?: number;
    skuData?: SkuItem;
  }>
): Promise<void> {
  if (!items || items.length === 0) return;
  await dexieDb.transaction("rw", dexieDb.skus, async () => {
    for (const item of items) {
      if (!item.sku_id || !Number.isFinite(item.qty) || item.qty <= 0) continue;
      const sku = await dexieDb.skus.get(item.sku_id);
      if (sku) {
        const nextQty = sku.stock_base_qty + item.qty;
        const nextBatches = Array.isArray(sku.batches) ? [...sku.batches] : [];
        if (item.batch_no) {
          const bIdx = nextBatches.findIndex((b) => b.batch_no === item.batch_no);
          if (bIdx >= 0) {
            nextBatches[bIdx] = {
              ...nextBatches[bIdx],
              qty_base: nextBatches[bIdx].qty_base + item.qty,
              returned_flag: false,
            };
          } else {
            nextBatches.push({
              batch_id: `BAT-LOC-${Date.now().toString(36)}`,
              batch_no: item.batch_no,
              expiry_date: item.expiry_date ?? "",
              qty_base: item.qty,
              mrp_paise: item.mrp_paise ?? sku.mrp_paise,
              returned_flag: false,
              distributor_name: ""
            });
          }
        }
        await dexieDb.skus.update(item.sku_id, {
          stock_base_qty: nextQty,
          batches: nextBatches,
        });
      } else if (item.skuData) {
        await dexieDb.skus.put(item.skuData);
      }
    }
  });
}

// Khata Customers offline cache helpers
export async function cacheCustomers(items: LocalKhataCustomer[]): Promise<void> {
  await dexieDb.customers.bulkPut(items);
}

/**
 * Authoritatively replace cached Khata customers with the active shop's latest server list,
 * removing any stale or cross-shop customers (including when the server returns []).
 */
export async function replaceCachedCustomers(items: LocalKhataCustomer[]): Promise<void> {
  await dexieDb.transaction("rw", dexieDb.customers, async () => {
    await dexieDb.customers.clear();
    if (items.length > 0) {
      await dexieDb.customers.bulkPut(items);
    }
  });
}

export async function getCachedCustomers(search?: string): Promise<LocalKhataCustomer[]> {
  const all = await dexieDb.customers.toArray();
  if (!search || !search.trim()) {
    return all.sort((a, b) => (b.balance_paise || 0) - (a.balance_paise || 0));
  }
  const q = search.toLowerCase().trim();
  return all
    .filter((c) =>
      c.name.toLowerCase().includes(q) ||
      (c.phone && c.phone.toLowerCase().includes(q)) ||
      (c.customer_id && c.customer_id.toLowerCase().includes(q))
    )
    .sort((a, b) => (b.balance_paise || 0) - (a.balance_paise || 0));
}

export async function saveLocalCustomer(cust: LocalKhataCustomer): Promise<string> {
  return await dexieDb.customers.put(cust);
}

export async function updateLocalCustomerBalance(
  customerId: string,
  newBalancePaise: number,
  lastTxNote?: string,
  lastTxAt?: string
): Promise<void> {
  const existing = await dexieDb.customers.get(customerId);
  const nowIso = lastTxAt || new Date().toISOString();
  if (existing) {
    await dexieDb.customers.update(customerId, {
      balance_paise: newBalancePaise,
      today_bill_paise: Math.max(0, newBalancePaise - (existing.prev_due_paise ?? existing.balance_paise)),
      last_tx_at: nowIso,
      last_tx_note: lastTxNote || existing.last_tx_note,
    });
  } else {
    await dexieDb.customers.put({
      customer_id: customerId,
      name: customerId,
      balance_paise: newBalancePaise,
      last_tx_at: nowIso,
      last_tx_note: lastTxNote,
      sync_status: "pending",
    });
  }
}

// Pending Mutations offline queue helpers
export async function savePendingMutation(
  mutation: Omit<PendingMutation, "attempts" | "created_at" | "status" | "id"> & {
    id?: string;
    attempts?: number;
    created_at?: string;
    status?: PendingReceiptStatus;
  }
): Promise<string> {
  const record: PendingMutation = {
    ...mutation,
    id: mutation.id || `mut-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    status: mutation.status ?? "pending",
    created_at: mutation.created_at || new Date().toISOString(),
    attempts: mutation.attempts ?? 0,
    last_error: mutation.last_error ?? null,
  };
  return await dexieDb.pendingMutations.put(record);
}

export async function getPendingMutations(
  filter: PendingReceiptStatus | PendingReceiptStatus[] = "pending"
): Promise<PendingMutation[]> {
  const targetStatuses = Array.isArray(filter) ? filter : [filter];
  const all = await dexieDb.pendingMutations
    .filter((m) => targetStatuses.includes(m.status))
    .toArray();
  return all.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function markMutationSynced(id: string): Promise<number> {
  return await dexieDb.pendingMutations.update(id, {
    status: "synced",
    last_error: null,
  });
}

export async function markMutationFailed(
  id: string,
  error: string,
  maxAttempts: number = 3
): Promise<{ attempts: number; status: PendingReceiptStatus }> {
  const existing = await dexieDb.pendingMutations.get(id);
  const nextAttempts = (existing?.attempts ?? 0) + 1;
  const nextStatus: PendingReceiptStatus = nextAttempts >= maxAttempts ? "failed" : "pending";
  await dexieDb.pendingMutations.update(id, {
    attempts: nextAttempts,
    last_error: error,
    status: nextStatus,
  });
  return { attempts: nextAttempts, status: nextStatus };
}
