import type { StoreMode, StoreProfile } from "@/lib/dexieDb";

export interface CartItem {
  sku_id: string;
  sku_name: string;
  qty: number;
  unit: string;
  unit_price_paise: number;
  line_total_paise: number;
  mode?: StoreMode;
  batch_no?: string;
  expiry_date?: string;
  schedule_class?: "NONE" | "OTC" | "H" | "H1";
  warranty_months?: number;
  remaining_base_qty?: number;
  confidence?: number;
  loose_breakdown?: string;
  reel_total_m?: number;
}

export interface DemoReceiptItem {
  name: string;
  hsn?: string;
  batch?: string;
  qty_display: string;
  amount_paise: number;
  rate_note?: string;
}

export interface DemoReceiptData {
  receiptId: string;
  storeName: string;
  address?: string;
  city?: string;
  gstin?: string;
  fssaiNo?: string;
  drugLicenseNo?: string;
  bisId?: string;
  phone?: string;
  customerName: string;
  customerPhone?: string;
  track: "gst_pakka" | "estimate";
  items: DemoReceiptItem[];
  subtotalPaise: number;
  gstPaise?: number;
  prevDuePaise: number;
  todayBillPaise: number;
  totalDuePaise: number;
  ledgerSeqId?: number;
  eventHash: string;
  deviceKey?: string;
  createdAt?: string;
}

export function isDemoMode(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE === "true";
}

export const DEMO_AUTH_DEFAULTS = {
  storeId: "STORE-001",
  shopName: "Shree Ganesh Retail and Medical",
  city: "Jaipur",
  counterLabel: "Counter #1",
  deviceKey: "EDL-POS-JAIPUR-04",
  phone: "9829012345",
} as const;

export const DEMO_STORE_PROFILE: StoreProfile = {
  store_id: "STORE-001",
  shop_name: "Shree Ganesh Retail and Medical",
  city: "Jaipur",
  device_key: "EDL-POS-JAIPUR-04",
  primary_mode: "kirana",
  gstin: "08ABCDE1234F1Z5",
  fssai_no: "12214024000123",
  drug_license_no: "RAJ-JPR-2024-D104",
  bis_id: "CM/L-8200145290",
  bt_printer_enabled: true,
  bt_scale_enabled: true,
};

export const DEMO_CUSTOMER = {
  customer_id: "CUST-RAJU-SHARMA",
  name: "Raju Sharma",
  phone: "+91 98290 12345",
  due_paise: 24600,
} as const;

export const DEMO_CARTS: Record<StoreMode, CartItem[]> = {
  kirana: [
    {
      sku_id: "SKU-KIR-COCONUT-20",
      sku_name: "Nariyal Tel (20 wala)",
      qty: 1,
      unit: "pkt",
      unit_price_paise: 2000,
      line_total_paise: 2000,
      mode: "kirana",
      confidence: 0.99,
      remaining_base_qty: 48,
    },
    {
      sku_id: "SKU-KIR-SUGAR-PAAV",
      sku_name: "Chini Loose",
      qty: 0.25,
      unit: "kg",
      unit_price_paise: 29600,
      line_total_paise: 7400,
      mode: "kirana",
      loose_breakdown: "Aadha Kilo (Paav / 250g)",
      confidence: 0.98,
      remaining_base_qty: 38500,
    },
  ],
  medical: [
    {
      sku_id: "SKU-MED-AUG-625",
      sku_name: "Augmentin 625 Duo",
      qty: 4,
      unit: "tab",
      unit_price_paise: 2040,
      line_total_paise: 8160,
      mode: "medical",
      schedule_class: "H",
      batch_no: "AUG-2409",
      expiry_date: "08/27",
      loose_breakdown: "4 of 10 tabs",
      confidence: 0.95,
      remaining_base_qty: 6,
    },
  ],
  electrical: [
    {
      sku_id: "SKU-ELE-FIN-25",
      sku_name: "Finolex 2.5mm FR Wire (Red)",
      qty: 15,
      unit: "m",
      unit_price_paise: 4500,
      line_total_paise: 67500,
      mode: "electrical",
      warranty_months: 24,
      remaining_base_qty: 75,
      reel_total_m: 90,
      confidence: 0.94,
    },
  ],
};

export const DEMO_CLARIFICATION = {
  prompt_hi: "Havells MCB: 16 Amp ya 32 Amp? Kaunsa rating chahiye?",
  confidence: 0.78,
  options: [
    {
      sku_id: "SKU-ELE-HAV-MCB-16A",
      label: "16A Single Pole",
      rating: "16A",
      mrp_paise: 18500,
      in_stock: true,
    },
    {
      sku_id: "SKU-ELE-HAV-MCB-32A",
      label: "32A Double Pole",
      rating: "32A",
      mrp_paise: 22000,
      in_stock: true,
    },
  ],
};

export const DEMO_SALT_SUBSTITUTE = {
  requested_sku: "Dolo 650",
  salt_name: "Paracetamol 650mg",
  substitute_sku_id: "SKU-MED-CALPOL-650",
  substitute_name: "Calpol 650",
  strips_in_stock: 12,
  mrp_paise: 3200,
  prompt_hi:
    "Dolo 650 stock mein nahi hai. Kya same salt Calpol 650 (12 strip stock mein) add karein?",
};

export const DEMO_RAJU_SHARMA_RECEIPT: DemoReceiptData = {
  receiptId: "VV-2026-0892",
  storeName: "SHREE GANESH RETAIL & MEDICAL",
  address: "Station Road, MI Road Market, Jaipur, Rajasthan",
  city: "Jaipur",
  gstin: "08AALCG4910Q1ZS",
  drugLicenseNo: "DL-2026-991",
  phone: "+91 94140 88219",
  customerName: "Raju Sharma",
  customerPhone: "+91 98290 12345",
  track: "estimate",
  items: [
    {
      name: "Nariyal Tel 20 wala",
      batch: "NR-819",
      hsn: "3305",
      qty_display: "2 pkt",
      amount_paise: 4000,
    },
    {
      name: "Chini Loose (Sugar)",
      hsn: "1701",
      rate_note: "500g @ Rs 48/kg",
      qty_display: "0.5 kg",
      amount_paise: 2400,
    },
    {
      name: "Parle-G Glucose Biscuit 80g",
      batch: "PG-44",
      hsn: "1905",
      rate_note: "MRP Rs 10",
      qty_display: "3 pkt",
      amount_paise: 3000,
    },
  ],
  subtotalPaise: 9400,
  prevDuePaise: 24600,
  todayBillPaise: 9400,
  totalDuePaise: 34000,
  ledgerSeqId: 4812,
  eventHash: "9f4a8b71d604b901fc87a22e8964d9f6738b52c08a9f3b1456a099e2c82e",
  deviceKey: "EDL-POS-JAIPUR-04",
  createdAt: "23 Nov 2026 10:14 AM",
};

export function getInitialCartsByMode(): Record<StoreMode, CartItem[]> {
  if (isDemoMode()) {
    return {
      kirana: DEMO_CARTS.kirana.map((item) => ({ ...item })),
      medical: DEMO_CARTS.medical.map((item) => ({ ...item })),
      electrical: DEMO_CARTS.electrical.map((item) => ({ ...item })),
    };
  }
  return {
    kirana: [],
    medical: [],
    electrical: [],
  };
}
