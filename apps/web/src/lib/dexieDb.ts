import Dexie, { type Table } from "dexie";

export type StoreMode = "kirana" | "medical" | "electrical";
export type PaymentMode = "cash" | "upi" | "udhaar";
export type ReceiptTrack = "gst_pakka" | "estimate";
export type StockUnit = "kg" | "g" | "L" | "ml" | "pkt" | "peti" | "strip" | "tab" | "coil" | "m" | "pcs";
export type ScheduleClass = "NONE" | "OTC" | "H" | "H1";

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
  store_id?: string;
  store_name?: string;
  device_key?: string;
  mode: StoreMode;
  track: ReceiptTrack;
  payment_mode: PaymentMode;
  customer_name?: string;
  customer_id?: string;
  items: unknown[];
  subtotal_paise: number;
  gst_paise: number;
  total_paise: number;
  prev_due_paise: number;
  new_due_paise: number;
  ledger_seq_id?: number;
  event_hash?: string;
  prev_hash?: string;
  created_at: string;
  synced: boolean;
}

export class VyaparDexieDb extends Dexie {
  skus!: Table<SkuItem, string>;
  storeProfile!: Table<StoreProfile, string>;
  pendingReceipts!: Table<PendingReceipt, string>;

  constructor() {
    super("VyaparVoiceDb");
    this.version(1).stores({
      skus: "sku_id, mode, name, barcode, salt_name, reorder_level",
      storeProfile: "store_id, primary_mode",
      pendingReceipts: "receipt_id, mode, payment_mode, track, created_at, synced",
    });
  }
}

export const dexieDb = new VyaparDexieDb();

// Offline cache helper functions
export async function cacheSkus(items: SkuItem[]): Promise<void> {
  await dexieDb.skus.bulkPut(items);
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

export async function getStoreProfile(): Promise<StoreProfile | undefined> {
  const all = await dexieDb.storeProfile.toArray();
  return all[0];
}

export async function savePendingReceipt(receipt: PendingReceipt): Promise<string> {
  return await dexieDb.pendingReceipts.put(receipt);
}

export async function getPendingReceipts(syncedOnly: boolean = false): Promise<PendingReceipt[]> {
  if (syncedOnly) {
    return await dexieDb.pendingReceipts.filter((r) => r.synced === true).toArray();
  }
  return await dexieDb.pendingReceipts.filter((r) => r.synced === false).toArray();
}

export async function markReceiptSynced(receipt_id: string): Promise<number> {
  return await dexieDb.pendingReceipts.update(receipt_id, { synced: true });
}
