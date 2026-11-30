import uFuzzy from "@leeoniya/ufuzzy";
import type { SkuItem, StoreMode, StockUnit, ScheduleClass } from "@/lib/dexieDb";
import { dexieDb } from "@/lib/dexieDb";
import { apiClient } from "@/lib/apiClient";

export type { SkuItem, StoreMode, StockUnit, ScheduleClass };

/**
 * 24+ Seed Master Catalog Items across Kirana, Medical, and Electrical modes.
 * Anchored to 23 Nov 2026. Matches CONTRACTS v1.0, seed_data.py, C3, and C4.
 */
export const MASTER_SEED_SKUS: SkuItem[] = [
  // --- KIRANA MODE ---
  {
    sku_id: "SKU-KIR-001",
    mode: "kirana",
    name: "Nariyal Tel (20 wala pack)",
    hinglish_aliases: ["20 wala nariyal tel", "nariyal tel chhota", "parachute coconut oil 20", "chhota tel"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "pkt",
    pack_unit: "peti",
    pack_size: 24.0,
    mrp_paise: 2000,
    cost_paise: 1600,
    gst_rate_bps: 500,
    warranty_months: 0,
    barcode: "8901088012015",
    reorder_level: 20.0,
    velocity_score: 85,
    stock_base_qty: 72.0,
    batches: [
      {
        batch_id: "BAT-KIR-01",
        batch_no: "NT-2610",
        expiry_date: "2027-10-31",
        qty_base: 72.0,
        mrp_paise: 2000,
        distributor_name: "Mahalaxmi Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-KIR-002",
    mode: "kirana",
    name: "Chini (Loose)",
    hinglish_aliases: ["chini", "sugar", "sakkar", "paav chini", "adha kilo chini", "loose sugar"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "g",
    pack_unit: "kg",
    pack_size: 1000.0,
    mrp_paise: 44,
    cost_paise: 38,
    gst_rate_bps: 0,
    warranty_months: 0,
    barcode: "8901000000021",
    reorder_level: 10000.0,
    velocity_score: 98,
    stock_base_qty: 85000.0,
    batches: [
      {
        batch_id: "BAT-KIR-02",
        batch_no: "CH-2611",
        expiry_date: "2027-11-20",
        qty_base: 85000.0,
        mrp_paise: 44,
        distributor_name: "Mahalaxmi Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-KIR-003",
    mode: "kirana",
    name: "Aashirvaad Shudh Chakki Atta 5kg",
    hinglish_aliases: ["aashirvaad atta 5kg", "atta paanch kilo", "aashirvaad wheat flour 5kg", "aashirvaad atta"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "pkt",
    pack_unit: "peti",
    pack_size: 6.0,
    mrp_paise: 24500,
    cost_paise: 21500,
    gst_rate_bps: 0,
    warranty_months: 0,
    barcode: "8901725121111",
    reorder_level: 10.0,
    velocity_score: 90,
    stock_base_qty: 4.0,
    batches: [
      {
        batch_id: "BAT-KIR-03",
        batch_no: "AA-2611A",
        expiry_date: "2027-04-30",
        qty_base: 4.0,
        mrp_paise: 24500,
        distributor_name: "Mahalaxmi Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-KIR-004",
    mode: "kirana",
    name: "Fortune Premium Kachi Ghani Sarso Tel 1L",
    hinglish_aliases: ["sarso tel 1l", "sarson oil 1 litre", "mustard oil 1l", "fortune sarso tel", "fortune pure mustard"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "L",
    pack_unit: "peti",
    pack_size: 12.0,
    mrp_paise: 15500,
    cost_paise: 13800,
    gst_rate_bps: 500,
    warranty_months: 0,
    barcode: "8906007281234",
    reorder_level: 24.0,
    velocity_score: 88,
    stock_base_qty: 36.0,
    batches: [
      {
        batch_id: "BAT-KIR-04",
        batch_no: "ST-991",
        expiry_date: "2027-09-30",
        qty_base: 36.0,
        mrp_paise: 15500,
        distributor_name: "Mahalaxmi Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-KIR-005",
    mode: "kirana",
    name: "Parle-G Gold Biscuits 80g",
    hinglish_aliases: ["parle g", "parle-g 80g", "parle biscuit", "parle g packet"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "pkt",
    pack_unit: "peti",
    pack_size: 24.0,
    mrp_paise: 1000,
    cost_paise: 820,
    gst_rate_bps: 1800,
    warranty_months: 0,
    barcode: "8901719101010",
    reorder_level: 48.0,
    velocity_score: 95,
    stock_base_qty: 192.0,
    batches: [
      {
        batch_id: "BAT-KIR-05",
        batch_no: "PG-2609",
        expiry_date: "2027-05-31",
        qty_base: 192.0,
        mrp_paise: 1000,
        distributor_name: "Mahalaxmi Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-KIR-006",
    mode: "kirana",
    name: "Tata Salt Iodized 1kg",
    hinglish_aliases: ["tata namak", "tata salt", "namak ek kilo", "desh ka namak", "safed namak"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "pkt",
    pack_unit: "peti",
    pack_size: 25.0,
    mrp_paise: 2800,
    cost_paise: 2400,
    gst_rate_bps: 0,
    warranty_months: 0,
    barcode: "8901030010014",
    reorder_level: 25.0,
    velocity_score: 92,
    stock_base_qty: 75.0,
    batches: [
      {
        batch_id: "BAT-KIR-06",
        batch_no: "TS-2610",
        expiry_date: "2028-10-31",
        qty_base: 75.0,
        mrp_paise: 2800,
        distributor_name: "Mahalaxmi Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-KIR-007",
    mode: "kirana",
    name: "Red Label Tea 250g",
    hinglish_aliases: ["red label chai", "chai patti 250g", "brooke bond red label", "chai"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "pkt",
    pack_unit: "peti",
    pack_size: 20.0,
    mrp_paise: 14000,
    cost_paise: 12200,
    gst_rate_bps: 500,
    warranty_months: 0,
    barcode: "8901030383125",
    reorder_level: 15.0,
    velocity_score: 84,
    stock_base_qty: 40.0,
    batches: [
      {
        batch_id: "BAT-KIR-07",
        batch_no: "RL-2608",
        expiry_date: "2027-08-31",
        qty_base: 40.0,
        mrp_paise: 14000,
        distributor_name: "Mahalaxmi Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-KIR-008",
    mode: "kirana",
    name: "Maggi 2-Minute Noodles 70g",
    hinglish_aliases: ["maggi", "maggi noodles", "chhoti maggi", "maggi 14 rupaye"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "pkt",
    pack_unit: "peti",
    pack_size: 96.0,
    mrp_paise: 1400,
    cost_paise: 1200,
    gst_rate_bps: 1200,
    warranty_months: 0,
    barcode: "8901058852378",
    reorder_level: 50.0,
    velocity_score: 96,
    stock_base_qty: 120.0,
    batches: [
      {
        batch_id: "BAT-KIR-08",
        batch_no: "MG-2611",
        expiry_date: "2027-07-31",
        qty_base: 120.0,
        mrp_paise: 1400,
        distributor_name: "Mahalaxmi Distributors",
        returned_flag: false,
      },
    ],
  },

  // --- MEDICAL MODE ---
  {
    sku_id: "SKU-MED-001",
    mode: "medical",
    name: "Dolo 650 Tablet",
    hinglish_aliases: ["dolo 650", "dolo tablet", "paracetamol dolo", "bukhar ki goli dolo"],
    salt_name: "Paracetamol 650mg",
    schedule_class: "OTC",
    base_unit: "tab",
    pack_unit: "strip",
    pack_size: 15.0,
    mrp_paise: 340,
    cost_paise: 260,
    gst_rate_bps: 1200,
    warranty_months: 0,
    barcode: "8901117106501",
    reorder_level: 30.0,
    velocity_score: 99,
    stock_base_qty: 0.0,
    batches: [],
  },
  {
    sku_id: "SKU-MED-002",
    mode: "medical",
    name: "Calpol 650 Tablet",
    hinglish_aliases: ["calpol 650", "calpol tablet", "paracetamol calpol", "calpol bukhar"],
    salt_name: "Paracetamol 650mg",
    schedule_class: "OTC",
    base_unit: "tab",
    pack_unit: "strip",
    pack_size: 10.0,
    mrp_paise: 320,
    cost_paise: 240,
    gst_rate_bps: 1200,
    warranty_months: 0,
    barcode: "8901117106518",
    reorder_level: 150.0,
    velocity_score: 94,
    stock_base_qty: 120.0,
    batches: [
      {
        batch_id: "BAT-MED-02",
        batch_no: "CAL-901",
        expiry_date: "2027-10-31",
        qty_base: 120.0,
        mrp_paise: 320,
        distributor_name: "Rajasthan Pharma Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-MED-003",
    mode: "medical",
    name: "Augmentin 625 Duo Tablet",
    hinglish_aliases: ["augmentin 625 duo", "augmentin 625", "augmentin", "amoxyclav 625"],
    salt_name: "Amoxicillin and Potassium Clavulanate",
    schedule_class: "H",
    base_unit: "tab",
    pack_unit: "strip",
    pack_size: 10.0,
    mrp_paise: 2045,
    cost_paise: 1650,
    gst_rate_bps: 1200,
    warranty_months: 0,
    barcode: "8901117206256",
    reorder_level: 20.0,
    velocity_score: 87,
    stock_base_qty: 40.0,
    batches: [
      {
        batch_id: "BAT-MED-03",
        batch_no: "AUG-2409",
        expiry_date: "2027-08-31",
        qty_base: 40.0,
        mrp_paise: 2045,
        distributor_name: "Rajasthan Pharma Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-MED-004",
    mode: "medical",
    name: "Azithral 500 Tablet",
    hinglish_aliases: ["azithral 500", "azithromycin 500", "azithral"],
    salt_name: "Azithromycin 500mg",
    schedule_class: "H",
    base_unit: "tab",
    pack_unit: "strip",
    pack_size: 5.0,
    mrp_paise: 2400,
    cost_paise: 1900,
    gst_rate_bps: 1200,
    warranty_months: 0,
    barcode: "8901117305003",
    reorder_level: 15.0,
    velocity_score: 82,
    stock_base_qty: 25.0,
    batches: [
      {
        batch_id: "BAT-MED-04",
        batch_no: "AZ-42",
        expiry_date: "2026-12-11",
        qty_base: 25.0,
        mrp_paise: 2400,
        distributor_name: "Rajasthan Pharma Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-MED-005",
    mode: "medical",
    name: "Amoxicillin 250 DT Tablet",
    hinglish_aliases: ["amoxicillin 250 dt", "amoxicillin dispersible", "amox 250"],
    salt_name: "Amoxicillin 250mg Dispersible",
    schedule_class: "H",
    base_unit: "tab",
    pack_unit: "strip",
    pack_size: 10.0,
    mrp_paise: 850,
    cost_paise: 680,
    gst_rate_bps: 1200,
    warranty_months: 0,
    barcode: "8901117402504",
    reorder_level: 20.0,
    velocity_score: 79,
    stock_base_qty: 50.0,
    batches: [
      {
        batch_id: "BAT-MED-05",
        batch_no: "AMX-11",
        expiry_date: "2026-12-19",
        qty_base: 50.0,
        mrp_paise: 850,
        distributor_name: "Rajasthan Pharma Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-MED-006",
    mode: "medical",
    name: "Combiflam Tablet",
    hinglish_aliases: ["combiflam", "combiflam goli", "pain killer combiflam", "dard ki goli"],
    salt_name: "Ibuprofen 400mg + Paracetamol 325mg",
    schedule_class: "OTC",
    base_unit: "tab",
    pack_unit: "strip",
    pack_size: 20.0,
    mrp_paise: 250,
    cost_paise: 195,
    gst_rate_bps: 1200,
    warranty_months: 0,
    barcode: "8901117500200",
    reorder_level: 40.0,
    velocity_score: 91,
    stock_base_qty: 80.0,
    batches: [
      {
        batch_id: "BAT-MED-06",
        batch_no: "CB-881",
        expiry_date: "2027-11-30",
        qty_base: 80.0,
        mrp_paise: 250,
        distributor_name: "Rajasthan Pharma Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-MED-007",
    mode: "medical",
    name: "Pan 40 Tablet",
    hinglish_aliases: ["pan 40", "pantoprazole 40", "gas ki goli pan 40", "pan d"],
    salt_name: "Pantoprazole 40mg",
    schedule_class: "H",
    base_unit: "tab",
    pack_unit: "strip",
    pack_size: 15.0,
    mrp_paise: 1050,
    cost_paise: 820,
    gst_rate_bps: 1200,
    warranty_months: 0,
    barcode: "8901117604007",
    reorder_level: 30.0,
    velocity_score: 89,
    stock_base_qty: 60.0,
    batches: [
      {
        batch_id: "BAT-MED-07",
        batch_no: "PAN-712",
        expiry_date: "2027-09-30",
        qty_base: 60.0,
        mrp_paise: 1050,
        distributor_name: "Rajasthan Pharma Distributors",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-MED-008",
    mode: "medical",
    name: "Cetirizine 10mg Tablet",
    hinglish_aliases: ["cetirizine", "alerid", "zukham ki goli", "cetzine"],
    salt_name: "Cetirizine Hydrochloride 10mg",
    schedule_class: "OTC",
    base_unit: "tab",
    pack_unit: "strip",
    pack_size: 10.0,
    mrp_paise: 220,
    cost_paise: 150,
    gst_rate_bps: 1200,
    warranty_months: 0,
    barcode: "8901117700105",
    reorder_level: 20.0,
    velocity_score: 86,
    stock_base_qty: 70.0,
    batches: [
      {
        batch_id: "BAT-MED-08",
        batch_no: "CET-332",
        expiry_date: "2027-12-31",
        qty_base: 70.0,
        mrp_paise: 220,
        distributor_name: "Rajasthan Pharma Distributors",
        returned_flag: false,
      },
    ],
  },

  // --- ELECTRICAL MODE ---
  {
    sku_id: "SKU-ELE-001",
    mode: "electrical",
    name: "Finolex 2.5 sq mm FR PVC Insulated Wire (Red)",
    hinglish_aliases: ["finolex 2.5mm wire", "dhai mm wire finolex", "2.5 mm tar", "finolex red wire"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "m",
    pack_unit: "coil",
    pack_size: 90.0,
    mrp_paise: 3800,
    cost_paise: 3100,
    gst_rate_bps: 1800,
    warranty_months: 24,
    barcode: "8902123450012",
    reorder_level: 180.0,
    velocity_score: 89,
    stock_base_qty: 450.0,
    batches: [
      {
        batch_id: "BAT-ELE-01",
        batch_no: "FN-2610",
        expiry_date: "2031-10-31",
        qty_base: 450.0,
        mrp_paise: 3800,
        distributor_name: "Jaipur Electrical Agency",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-ELE-002",
    mode: "electrical",
    name: "Havells 16A Single Pole C-Curve MCB",
    hinglish_aliases: ["havells 16a mcb", "solah amp mcb", "16 amp havells", "havells mcb 16 amp"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "pcs",
    pack_unit: "pcs",
    pack_size: 1.0,
    mrp_paise: 19500,
    cost_paise: 15500,
    gst_rate_bps: 1800,
    warranty_months: 24,
    barcode: "8902123450166",
    reorder_level: 8.0,
    velocity_score: 85,
    stock_base_qty: 2.0,
    batches: [
      {
        batch_id: "BAT-ELE-02",
        batch_no: "HV-16A-26",
        expiry_date: "2031-12-31",
        qty_base: 2.0,
        mrp_paise: 19500,
        distributor_name: "Jaipur Electrical Agency",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-ELE-003",
    mode: "electrical",
    name: "Havells 32A Single Pole C-Curve MCB",
    hinglish_aliases: ["havells 32a mcb", "battis amp mcb", "32 amp havells", "havells mcb 32 amp"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "pcs",
    pack_unit: "pcs",
    pack_size: 1.0,
    mrp_paise: 24500,
    cost_paise: 19500,
    gst_rate_bps: 1800,
    warranty_months: 24,
    barcode: "8902123450326",
    reorder_level: 5.0,
    velocity_score: 78,
    stock_base_qty: 14.0,
    batches: [
      {
        batch_id: "BAT-ELE-03",
        batch_no: "HV-32A-26",
        expiry_date: "2031-12-31",
        qty_base: 14.0,
        mrp_paise: 24500,
        distributor_name: "Jaipur Electrical Agency",
        returned_flag: false,
      },
    ],
  },
  {
    sku_id: "SKU-ELE-004",
    mode: "electrical",
    name: "Philips Stellar 9W LED Bulb B22 Cool Day Light",
    hinglish_aliases: ["philips 9w led bulb", "9 watt bulb", "philips bulb", "led bulb b22"],
    salt_name: "",
    schedule_class: "NONE",
    base_unit: "pcs",
    pack_unit: "peti",
    pack_size: 20.0,
    mrp_paise: 11000,
    cost_paise: 8500,
    gst_rate_bps: 1800,
    warranty_months: 12,
    barcode: "8902123450099",
    reorder_level: 15.0,
    velocity_score: 93,
    stock_base_qty: 45.0,
    batches: [
      {
        batch_id: "BAT-ELE-04",
        batch_no: "PH-9W-26",
        expiry_date: "2029-12-31",
        qty_base: 45.0,
        mrp_paise: 11000,
        distributor_name: "Jaipur Electrical Agency",
        returned_flag: false,
      },
    ],
  },
];

// Active in-memory catalog
let catalogPool: SkuItem[] = [...MASTER_SEED_SKUS];

// Initialize uFuzzy instance
const UFuzzyCtor = (uFuzzy as any).default || uFuzzy;
const uf = new UFuzzyCtor({
  intraMode: 1,
  intraIns: 1,
  intraSub: 1,
  intraTrn: 1,
  intraDel: 1,
});

/**
 * Builds searchable haystacks for fuzzy searching.
 */
function buildHaystack(items: SkuItem[]): string[] {
  return items.map((item) => {
    const aliases = (item.hinglish_aliases || []).join(" ");
    const salt = item.salt_name || "";
    const barcode = item.barcode || "";
    return `${item.name} ${aliases} ${salt} ${barcode} ${item.mode}`.toLowerCase();
  });
}

/**
 * Search the catalog using uFuzzy with Hinglish alias and phonetic sensitivity.
 */
export function searchCatalog(query: string, mode?: StoreMode, limit: number = 8): SkuItem[] {
  let candidates = catalogPool;
  if (mode) {
    candidates = candidates.filter((item) => item.mode === mode);
  }

  const q = query.trim().toLowerCase();
  if (!q) {
    // Return top velocity items when empty
    return candidates
      .slice()
      .sort((a, b) => b.velocity_score - a.velocity_score)
      .slice(0, limit);
  }

  const haystack = buildHaystack(candidates);

  try {
    const idxs = uf.filter(haystack, q);
    if (idxs && idxs.length > 0) {
      const info = uf.info(idxs, haystack, q);
      const order = uf.sort(info, haystack, q);
      const results: SkuItem[] = [];
      for (let i = 0; i < Math.min(order.length, limit); i++) {
        results.push(candidates[info.idx[order[i]]]);
      }
      return results;
    }
  } catch {
    // Fallback if uFuzzy filter throws
  }

  // Graceful substring & alias fallback
  const fallback = candidates.filter((item, i) => haystack[i].includes(q));
  return fallback.slice(0, limit);
}

/**
 * Look up a SKU directly by 1D EAN-13 or 2D DataMatrix code.
 */
export function lookupByBarcode(barcode: string): SkuItem | undefined {
  const clean = barcode.trim();
  if (!clean) return undefined;

  // Direct match on barcode field
  const direct = catalogPool.find((item) => item.barcode === clean);
  if (direct) return direct;

  // 2D DataMatrix substring/payload inspection (e.g. GS1 AI (01) GTIN or custom batch)
  return catalogPool.find((item) => {
    if (item.barcode && clean.includes(item.barcode)) return true;
    if (item.sku_id && clean.toLowerCase().includes(item.sku_id.toLowerCase())) return true;
    return false;
  });
}

/**
 * Provides 1-tap quick suggestion chips for the selected mode.
 */
export function getQuickSuggestions(mode: StoreMode = "kirana"): SkuItem[] {
  return catalogPool.filter((item) => item.mode === mode).slice(0, 4);
}

/**
 * Auto-fill helper extracting default values from a selected SKU.
 */
export function autoFillFromSku(sku: SkuItem) {
  return {
    sku_id: sku.sku_id,
    mode: sku.mode,
    name: sku.name,
    salt_name: sku.salt_name || "",
    schedule_class: sku.schedule_class || "NONE",
    base_unit: sku.base_unit,
    pack_unit: sku.pack_unit,
    pack_size: sku.pack_size || 1,
    mrp_paise: sku.mrp_paise,
    cost_paise: sku.cost_paise,
    gst_rate_bps: sku.gst_rate_bps,
    warranty_months: sku.warranty_months,
    barcode: sku.barcode,
    aliases: sku.hinglish_aliases || [],
    suggested_qty: 1,
    suggested_unit: sku.pack_unit || sku.base_unit,
  };
}

/**
 * Adds a local colloquial Hinglish voice alias to a SKU in-memory.
 */
export function addLocalAlias(skuId: string, alias: string): void {
  const clean = alias.trim();
  if (!clean) return;
  const item = catalogPool.find((s) => s.sku_id === skuId);
  if (item) {
    if (!item.hinglish_aliases.includes(clean)) {
      item.hinglish_aliases.push(clean);
    }
  }
}

/**
 * Deterministic Base-Unit Math Engine (Constraint C2: Zero LLM Arithmetic).
 * Calculates exact base units and formats the descriptive preview strip.
 * E.g.,
 * "1 Strip x 10 Tabs = 10 Base Tablets"
 * "2 Peti x 24 Pkts = 48 Base Packets"
 * "2 Peti x 12 L = 24 Base Litres"
 */
export function calculateBaseUnits(params: {
  qty: number;
  unit: string;
  packUnit: string;
  packSize: number;
  baseUnit: string;
  mode?: StoreMode;
}): { baseQty: number; explanation: string } {
  const { qty, unit, packUnit, packSize, baseUnit } = params;
  const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
  const safePackSize = Number.isFinite(packSize) && packSize > 0 ? packSize : 1;
  const uLower = (unit || "").toLowerCase();
  const pLower = (packUnit || "").toLowerCase();
  const bLower = (baseUnit || "").toLowerCase();

  let baseQty = safeQty;
  let explanation = "";

  if (uLower === bLower && bLower !== "") {
    baseQty = safeQty;
    explanation = `${safeQty} ${unit} = ${baseQty} Base ${formatUnitName(baseUnit, baseQty)}`;
  } else if (uLower === "strip" || pLower === "strip") {
    baseQty = safeQty * safePackSize;
    explanation = `${safeQty} Strip x ${safePackSize} Tabs = ${baseQty} Base Tablets`;
  } else if (uLower === "peti" || pLower === "peti") {
    baseQty = safeQty * safePackSize;
    const unitLabel = bLower === "l" ? "L" : "Pkts";
    explanation = `${safeQty} Peti x ${safePackSize} ${unitLabel} = ${baseQty} Base ${formatUnitName(baseUnit, baseQty)}`;
  } else if (uLower === "coil" || pLower === "coil") {
    baseQty = safeQty * safePackSize;
    explanation = `${safeQty} Coil x ${safePackSize} m = ${baseQty} Base Metres`;
  } else if (uLower === "kg" && bLower === "g") {
    baseQty = safeQty * 1000;
    explanation = `${safeQty} Kg x 1000 g = ${baseQty} Base Grams`;
  } else if (uLower === pLower && safePackSize > 0) {
    baseQty = safeQty * safePackSize;
    explanation = `${safeQty} ${packUnit} x ${safePackSize} ${baseUnit} = ${baseQty} Base ${formatUnitName(baseUnit, baseQty)}`;
  } else {
    baseQty = safeQty;
    explanation = `${safeQty} ${unit} = ${baseQty} Base ${formatUnitName(baseUnit, baseQty)}`;
  }

  return {
    baseQty,
    explanation,
  };
}

function formatUnitName(unit: string, qty: number): string {
  const u = (unit || "").toLowerCase();
  if (u === "tab") return qty === 1 ? "Tablet" : "Tablets";
  if (u === "pkt") return qty === 1 ? "Packet" : "Packets";
  if (u === "peti") return qty === 1 ? "Peti" : "Petis";
  if (u === "strip") return qty === 1 ? "Strip" : "Strips";
  if (u === "coil") return qty === 1 ? "Coil" : "Coils";
  if (u === "m") return qty === 1 ? "Metre" : "Metres";
  if (u === "l") return qty === 1 ? "Litre" : "Litres";
  if (u === "g") return "Grams";
  if (u === "kg") return "Kilograms";
  if (u === "pcs") return "Pcs";
  return unit;
}

/**
 * Initializes catalog pool using the hybrid model:
 * 1. Immediately loads offline Dexie cache so search & verification work instantly with zero delay.
 * 2. Asynchronously reconciles with online /api/v1/catalog/skus so the catalog is 100% accurate.
 */
export async function initCatalogFromDbOrApi(): Promise<SkuItem[]> {
  try {
    const cached = await dexieDb.skus.toArray();
    if (cached && cached.length > 0) {
      catalogPool = cached;
    }
  } catch {
    // Dexie might be uninitialized in test or SSR
  }

  try {
    const res = await apiClient.get<{ items: SkuItem[] }>("/api/v1/catalog/skus");
    if (res.data && res.data.items && res.data.items.length > 0) {
      catalogPool = res.data.items;
      try {
        await dexieDb.skus.bulkPut(res.data.items);
      } catch {}
      return catalogPool;
    }
  } catch {
    // API not reachable, fallback to cached items or master seed
  }

  if (catalogPool.length === 0) {
    catalogPool = [...MASTER_SEED_SKUS];
  }
  return catalogPool;
}

/**
 * Inserts or updates a SKU in the in-memory catalogPool so searchCatalog() and
 * lookupByBarcode() immediately reflect newly added or restocked items.
 */
export function upsertCatalogSku(sku: SkuItem): void {
  const idx = catalogPool.findIndex((s) => s.sku_id === sku.sku_id);
  if (idx >= 0) {
    catalogPool[idx] = sku;
  } else {
    catalogPool = [sku, ...catalogPool];
  }
}
