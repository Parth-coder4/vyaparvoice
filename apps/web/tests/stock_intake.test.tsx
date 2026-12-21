import { describe, it, expect, beforeEach, vi } from "vitest";
import * as React from "react";
import ReactDOMServer from "react-dom/server";

// Mock next/navigation for headless Node test environment
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

import StockIntakePage from "@/app/stock/page";
import { OcrBillReviewer } from "@/components/stock/OcrBillReviewer";
import { BarcodeScannerPanel } from "@/components/stock/BarcodeScannerPanel";
import { ManualStockSheet } from "@/components/stock/ManualStockSheet";
import {
  searchCatalog,
  lookupByBarcode,
  autoFillFromSku,
  addLocalAlias,
  calculateBaseUnits,
  MASTER_SEED_SKUS,
} from "@/lib/fuzzyCatalog";
import { usePosStore } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";

describe("VyaparVoice Tab 2 Stock Intake & Hybrid OCR (FEAT-4)", () => {
  beforeEach(() => {
    // Reset posStore state
    usePosStore.setState({
      activeMode: "kirana",
      activeTab: "stock",
      isListening: false,
      transcript: "",
      activeChip: null,
      offlineMode: false,
      toasts: [],
    });

    // Reset authStore state
    useAuthStore.setState({
      token: "mock-test-token",
      storeId: "STORE-001",
      shopName: "Shree Ganesh Retail and Medical",
      city: "Jaipur",
      counterLabel: "Counter #1",
      deviceKey: "EDL-POS-JAIPUR-04",
      activeMode: "kirana",
      setupComplete: true,
      isAuthenticated: true,
      storeProfile: {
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
      },
      authMethod: "otp",
      phone: "98230 41198",
      otpCooldownSec: 0,
      isLoading: false,
      error: null,
    });
  });

  describe("1. Tab 2 (/stock) Shell, Clearance & Non-Wrapping Manual Trigger", () => {
    it("renders Tab 2 with 3 intake mode pills and + Manual Stock button without wrapping on 390px", () => {
      const html = ReactDOMServer.renderToString(<StockIntakePage />);

      // 3 intake mode pills
      expect(html).toContain("Voice Restock");
      expect(html).toContain("Distributor Bill OCR");
      expect(html).toContain("Barcode / 2D");

      // + Manual Stock button has shrink-0 and whitespace-nowrap to prevent wrapping on 390px viewports
      expect(html).toContain("+ Manual Stock");
      expect(html).toContain("shrink-0");
      expect(html).toContain("whitespace-nowrap");
    });

    it("enforces pb-44 bottom clearance so intake content never collides with fixed bottom Voice Orb and nav (NFR3)", () => {
      const html = ReactDOMServer.renderToString(<StockIntakePage />);
      expect(html).toContain("pb-44");
    });

    it("wires BottomTabNav with activeTab='stock'", () => {
      const html = ReactDOMServer.renderToString(<StockIntakePage />);
      expect(html).toContain("Stock In");
    });
  });

  describe("2. OcrBillReviewer: Empty Default & Explicit Draft Rendering", () => {
    const SAMPLE_KIRANA_DRAFT = {
      invoice_no: "INV-8821",
      distributor_name: "Mahalaxmi Distributors",
      invoice_date: "2026-11-23",
      gstin: "08AABCM9012D1Z2",
      mode: "kirana",
      engine_mode: "demo_fallback" as const,
      tax_mode: "exclusive",
      round_off_paise: 0,
      reconciliation_passed: false,
      gst_slabs_summary: [
        {
          slab_pct: 5,
          sgst_pct: 2.5,
          cgst_pct: 2.5,
          row_count: 2,
          taxable_paise: 525714,
          expected_sgst_paise: 13143,
          expected_cgst_paise: 13143,
          expected_total_gst_paise: 26286,
          passed: true,
        },
      ],
      items: [
        {
          sku_id: "SKU-KIR-004",
          sku_name: "Sarso Tel 1L Poly Pouch",
          qty: 2,
          unit: "peti",
          pack_unit: "peti",
          rate_paise: 156000,
          line_total_paise: 312000,
          hsn_code: "1514",
          gst_rate_bps: 500,
          batch_no: "ST-902",
          expiry_date: "11/27",
          status: "verified" as const,
          block_status: "ok" as const,
          loose_breakdown: "24 pcs",
        },
        {
          sku_id: "SKU-KIR-005",
          sku_name: "Parle-G 80g Biscuit",
          qty: 10,
          unit: "peti",
          pack_unit: "peti",
          rate_paise: 24000,
          line_total_paise: 240000,
          hsn_code: "1905",
          gst_rate_bps: 500,
          batch_no: "PG-104",
          expiry_date: "06/27",
          status: "needs_check" as const,
          block_status: "needs_review" as const,
          mismatch_reason: "Billed 10 Peti vs physical count 8 Peti (-Rs 480)",
          suggested_fix_paise: 192000,
          loose_breakdown: "240 pcs",
        },
      ],
      total_paise: 552000,
      delta_paise: 0,
      voice_note: null,
    };

    it("starts empty without hardcoded Mahalaxmi Distributors bill data", () => {
      const html = ReactDOMServer.renderToString(<OcrBillReviewer />);
      expect(html).toContain("No Bill Scanned Yet");
      expect(html).not.toContain("Mahalaxmi Distributors");
      expect(html).not.toContain("INV-8821");
    });

    it("renders single-mode Kirana bill draft when passed explicitly via initialDraft", () => {
      const html = ReactDOMServer.renderToString(
        <OcrBillReviewer initialDraft={SAMPLE_KIRANA_DRAFT} />
      );

      // Distributor header & reference date 2026-11-23 (C3, C4)
      expect(html).toContain("Mahalaxmi Distributors");
      expect(html).toContain("INV-8821");
      expect(html).toContain("2026-11-23");

      // Line 1: Sarso Tel 1L Poly Pouch (2 Peti / 24 pcs, ₹3,120) - Verified
      const plain = html.replace(/<!--\s*-->/g, "");
      expect(plain).toContain("Sarso Tel 1L Poly Pouch");
      expect(plain).toContain("2 peti");
      expect(plain).toContain("₹3,120");
      expect(plain).toContain("Verified");

      // Line 2: Parle-G 80g Biscuit (10 Peti / 240 pcs, ₹2,400) - Needs Review
      expect(plain).toContain("Parle-G 80g Biscuit");
      expect(plain).toContain("10 peti");
      expect(plain).toContain("₹2,400");
      expect(plain).toContain("Needs Review");

      // Initial Total ₹5,520.00
      expect(plain).toContain("₹5,520.00");
    });

    it("displays the suggested fix trigger and row-targeted Fix by Voice action for mismatched items", () => {
      const html = ReactDOMServer.renderToString(
        <OcrBillReviewer initialDraft={SAMPLE_KIRANA_DRAFT} />
      ).replace(/<!--\s*-->/g, "");

      expect(html).toContain("Billed 10 Peti vs physical count 8 Peti (-Rs 480)");
      expect(html).toContain("Apply Suggested Fix (₹1,920)");
      expect(html).toContain("Fix by Voice");
    });

    it("includes commit to ledger button and 3-Way GST & Footer Audit section", () => {
      const html = ReactDOMServer.renderToString(
        <OcrBillReviewer initialDraft={SAMPLE_KIRANA_DRAFT} />
      );
      expect(html).toContain("Commit to Ledger");
      expect(html).toContain("3-Way GST &amp; Footer Audit");
      expect(html).toContain("GST Slab Breakdown");
    });

    it("triggers Hinglish confirmation toast via toastOcr on restock commit", () => {
      const store = usePosStore.getState();
      expect(store.toasts).toHaveLength(0);

      store.toastOcr({
        invoiceNo: "INV-8821",
        editNote: "Voice Edit Applied: Parle-G 80g 8 Peti (-Rs 480 -> Rs 5,040)",
        totalPaise: 504000,
      });

      const updatedToasts = usePosStore.getState().toasts;
      expect(updatedToasts).toHaveLength(1);
      expect(updatedToasts[0].title).toBe("OCR Restock Verified");
      expect(updatedToasts[0].message).toContain("INV-8821");
      expect(updatedToasts[0].message).toContain("-Rs 480 -> Rs 5,040");
    });
  });

  describe("3. uFuzzy Master Catalog Search & Hinglish Auto-Fill (fuzzyCatalog.ts)", () => {
    it("instant fuzzy matches Kirana items by name and Hinglish colloquial alias", () => {
      // Direct name query
      const resSalt = searchCatalog("tata salt", "kirana");
      expect(resSalt.length).toBeGreaterThan(0);
      expect(resSalt[0].sku_id).toBe("SKU-KIR-006");

      // Hinglish colloquial alias "desh ka namak"
      const resAlias = searchCatalog("desh ka namak", "kirana");
      expect(resAlias.length).toBeGreaterThan(0);
      expect(resAlias[0].name).toContain("Tata Salt");

      // Mustard oil query
      const resMustard = searchCatalog("sarso tel", "kirana");
      expect(resMustard.length).toBeGreaterThan(0);
      expect(resMustard[0].sku_id).toBe("SKU-KIR-004");
    });

    it("matches Medical Schedule H and OTC items and provides salt details", () => {
      // Schedule H Augmentin
      const resAug = searchCatalog("augmentin", "medical");
      expect(resAug.length).toBeGreaterThan(0);
      expect(resAug[0].sku_id).toBe("SKU-MED-003");
      expect(resAug[0].schedule_class).toBe("H");
      expect(resAug[0].salt_name).toContain("Amoxicillin and Potassium Clavulanate");

      // OTC Calpol 650
      const resCalpol = searchCatalog("calpol 650", "medical");
      expect(resCalpol.length).toBeGreaterThan(0);
      expect(resCalpol[0].sku_id).toBe("SKU-MED-002");
      expect(resCalpol[0].salt_name).toBe("Paracetamol 650mg");
    });

    it("matches Electrical MCB and Wire items with specification and warranty metadata", () => {
      // Havells 16A MCB
      const resMcb = searchCatalog("solah amp mcb", "electrical");
      expect(resMcb.length).toBeGreaterThan(0);
      expect(resMcb[0].sku_id).toBe("SKU-ELE-002");
      expect(resMcb[0].warranty_months).toBe(24);

      // Finolex 2.5mm wire
      const resWire = searchCatalog("finolex 2.5mm", "electrical");
      expect(resWire.length).toBeGreaterThan(0);
      expect(resWire[0].sku_id).toBe("SKU-ELE-001");
      expect(resWire[0].base_unit).toBe("m");
      expect(resWire[0].pack_unit).toBe("coil");
      expect(resWire[0].pack_size).toBe(90.0);
    });

    it("autoFillFromSku accurately extracts pack and base unit metadata", () => {
      const saltSku = MASTER_SEED_SKUS.find((s) => s.sku_id === "SKU-KIR-006")!;
      const filled = autoFillFromSku(saltSku);

      expect(filled.name).toBe("Tata Salt Iodized 1kg");
      expect(filled.pack_unit).toBe("peti");
      expect(filled.pack_size).toBe(25.0);
      expect(filled.base_unit).toBe("pkt");
      expect(filled.mrp_paise).toBe(2800);
      expect(filled.cost_paise).toBe(2400);
    });

    it("lookupByBarcode resolves 1D EAN-13 and 2D DataMatrix accurately", () => {
      // EAN-13 for Tata Salt: 8901030010014
      const foundSalt = lookupByBarcode("8901030010014");
      expect(foundSalt).toBeDefined();
      expect(foundSalt?.sku_id).toBe("SKU-KIR-006");

      // EAN-13 for Parle-G: 8901719101010
      const foundParle = lookupByBarcode("8901719101010");
      expect(foundParle).toBeDefined();
      expect(foundParle?.sku_id).toBe("SKU-KIR-005");

      // 2D DataMatrix containing Azithral GTIN / barcode
      const foundAzithral = lookupByBarcode("8901117305003");
      expect(foundAzithral).toBeDefined();
      expect(foundAzithral?.sku_id).toBe("SKU-MED-004");
    });

    it("addLocalAlias allows storing local nickname in memory", () => {
      addLocalAlias("SKU-KIR-006", "Safed Pooda Namak");
      const matched = searchCatalog("Safed Pooda Namak", "kirana");
      expect(matched.length).toBeGreaterThan(0);
      expect(matched[0].sku_id).toBe("SKU-KIR-006");
    });
  });

  describe("4. Deterministic Base-Unit Math Engine (Constraint C2: Zero LLM Arithmetic)", () => {
    it("computes Medical strip-to-tab base units: 1 Strip x 10 Tabs = 10 Base Tablets", () => {
      const math = calculateBaseUnits({
        qty: 1,
        unit: "strip",
        packUnit: "strip",
        packSize: 10,
        baseUnit: "tab",
      });

      expect(math.baseQty).toBe(10);
      expect(math.explanation).toBe("1 Strip x 10 Tabs = 10 Base Tablets");
    });

    it("computes Kirana peti-to-pkt base units: 2 Peti x 24 Pkts = 48 Base Packets", () => {
      const math = calculateBaseUnits({
        qty: 2,
        unit: "peti",
        packUnit: "peti",
        packSize: 24,
        baseUnit: "pkt",
      });

      expect(math.baseQty).toBe(48);
      expect(math.explanation).toBe("2 Peti x 24 Pkts = 48 Base Packets");
    });

    it("computes Kirana peti-to-litre base units: 2 Peti x 12 L = 24 Base Litres", () => {
      const math = calculateBaseUnits({
        qty: 2,
        unit: "peti",
        packUnit: "peti",
        packSize: 12,
        baseUnit: "L",
      });

      expect(math.baseQty).toBe(24);
      expect(math.explanation).toBe("2 Peti x 12 L = 24 Base Litres");
    });

    it("computes Electrical coil-to-metre base units: 1 Coil x 90 m = 90 Base Metres", () => {
      const math = calculateBaseUnits({
        qty: 1,
        unit: "coil",
        packUnit: "coil",
        packSize: 90,
        baseUnit: "m",
      });

      expect(math.baseQty).toBe(90);
      expect(math.explanation).toBe("1 Coil x 90 m = 90 Base Metres");
    });

    it("computes kg-to-g base units: 0.5 Kg x 1000 g = 500 Base Grams", () => {
      const math = calculateBaseUnits({
        qty: 0.5,
        unit: "kg",
        packUnit: "kg",
        packSize: 1000,
        baseUnit: "g",
      });

      expect(math.baseQty).toBe(500);
      expect(math.explanation).toBe("0.5 Kg x 1000 g = 500 Base Grams");
    });
  });

  describe("5. ManualStockSheet: Mode-Specific Compliance & Commit Flow", () => {
    it("renders accessible bottom-sheet modal dialog with aria-labelledby and role='dialog'", () => {
      const html = ReactDOMServer.renderToString(
        <ManualStockSheet open={true} onClose={vi.fn()} initialMode="kirana" />
      );

      expect(html).toContain('role="dialog"');
      expect(html).toContain('aria-modal="true"');
      expect(html).toContain('aria-labelledby="manual-stock-title"');
      expect(html).toContain("+ Manual Stock Entry");
      expect(html).toContain("Close manual stock entry");
    });

    it("renders Kirana mode with mandatory FSSAI License field and unit toggle", () => {
      const html = ReactDOMServer.renderToString(
        <ManualStockSheet open={true} onClose={vi.fn()} initialMode="kirana" />
      );

      expect(html).toContain("FSSAI LICENSE NO. (MANDATORY)");
      expect(html).toContain("12214024000123");
      expect(html).toContain("Peti→Pkt");
      expect(html).toContain("Kg→gm");
      expect(html).toContain("COLLOQUIAL VOICE ALIAS");
      expect(html).toContain("Tap to Record Hinglish Alias");
    });

    it("renders Medical mode with mandatory Batch No, Expiry MM/YY, and Schedule H Rx badge", () => {
      const html = ReactDOMServer.renderToString(
        <ManualStockSheet open={true} onClose={vi.fn()} initialMode="medical" />
      );

      expect(html).toContain("DRUG NAME");
      expect(html).toContain("STRIP PACKING");
      expect(html).toContain("SALT COMPOSITION");
      expect(html).toContain("BATCH NO. (MANDATORY) *");
      expect(html).toContain("EXPIRY MM/YY *");
      expect(html).toContain("Schedule H Warning Required");
      expect(html).toContain("Rx Only");
    });

    it("renders Electrical mode with mandatory BIS certification, 24M warranty, and specification chips", () => {
      const html = ReactDOMServer.renderToString(
        <ManualStockSheet open={true} onClose={vi.fn()} initialMode="electrical" />
      );

      expect(html).toContain("BRAND &amp; ITEM");
      expect(html).toContain("PACKING TYPE");
      expect(html).toContain("90m Coil");
      expect(html).toContain("SPECIFICATION CHIPS");
      expect(html).toContain("2.5mm²");
      expect(html).toContain("16A Modular");
      expect(html).toContain("WARRANTY");
      expect(html).toContain("24M");
      expect(html).toContain("BIS CERTIFICATION / LICENSE (MANDATORY) *");
      expect(html).toContain("CM/L-8200145290");
    });

    it("displays the live deterministic math preview strip before saving (Zero LLM Math)", () => {
      const html = ReactDOMServer.renderToString(
        <ManualStockSheet open={true} onClose={vi.fn()} initialMode="kirana" />
      );

      expect(html).toContain("Deterministic Math:");
      expect(html).toContain("Zero LLM Math");
      expect(html).toContain("Save &amp; Hash-Chain to SQLite");
    });
  });

  describe("6. BarcodeScannerPanel: zxing-wasm Integration & Accessible Fallback", () => {
    it("renders zxing-wasm engine badge, laser reticle, and accessible manual barcode input", () => {
      const html = ReactDOMServer.renderToString(<BarcodeScannerPanel />);

      expect(html).toContain("zxing-wasm v2.2");
      expect(html).toContain("Accessible Manual Barcode &amp; 2D Input");
      expect(html).toContain("Desktop / Denied Camera Fallback");
      expect(html).toContain('aria-label="Enter Barcode or DataMatrix string"');
      expect(html).toContain("Lookup SKU");
    });

    it("renders 1-tap demo test barcodes for Kirana EAN-13, Medical 2D, and Electrical 2D", () => {
      const html = ReactDOMServer.renderToString(<BarcodeScannerPanel />);

      expect(html).toContain("1-TAP DEMO TEST BARCODES:");
      expect(html).toContain("Kirana: Tata Salt (8901030010014)");
      expect(html).toContain("Kirana: Parle-G 80g (8901719101010)");
      expect(html).toContain("Medical 2D: Azithral 500");
      expect(html).toContain("Electrical 2D: Havells 16A MCB");
    });

    it("displays scanned SKU details with deterministic base-unit preview and commit button", () => {
      const html = ReactDOMServer.renderToString(<BarcodeScannerPanel />);

      // Defaults to Tata Salt EAN-13
      expect(html).toContain("Tata Salt Iodized 1kg");
      expect(html).toContain("EAN-13");
      expect(html).toContain("8901030010014");
      expect(html).toContain("Commit Scanned Stock to Ledger");
      expect(html).toContain("Base Unit Calculation:");
    });
  });
});
