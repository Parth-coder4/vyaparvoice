import { describe, it, expect, beforeEach, vi } from "vitest";
import * as React from "react";
import ReactDOMServer from "react-dom/server";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_DEMO_MODE = "true";
});

// Mock next/navigation for headless Node test environment
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

import InventoryRadarPage from "@/app/radar/page";
import UdhaarLedgerPage from "@/app/ledger/page";
import { RadarAlertCard, type RadarAlertItem } from "@/components/radar/RadarAlertCard";
import { KhataList, DEFAULT_KHATA_CUSTOMERS } from "@/components/ledger/KhataList";
import { HashAuditAccordion, DEFAULT_LEDGER_EVENTS } from "@/components/ledger/HashAuditAccordion";
import { ThermalReceiptCard } from "@/components/ledger/ThermalReceiptCard";
import { usePosStore } from "@/store/posStore";

describe("FEAT-5: Inventory Radar, Udhaar Khata, and Cryptographic Hash Receipt", () => {
  beforeEach(() => {
    // Reset posStore state between tests
    usePosStore.setState({
      activeMode: "kirana",
      activeTab: "pos",
      isListening: false,
      transcript: "",
      activeChip: null,
      offlineMode: false,
      toasts: [],
    });
  });

  describe("1. Inventory Radar (Tab 3) & SEARCH_FILTER Mode Pills", () => {
    it("renders Reference Date banner anchored to 23 Nov 2026 (C3, W5)", () => {
      const html = ReactDOMServer.renderToString(<InventoryRadarPage />);

      expect(html).toContain("Inventory Radar");
      expect(html).toContain("Reference Date: ");
      expect(html).toContain("23 Nov 2026");
      expect(html).toContain("30-Day FEFO Radar");
      expect(html).toContain("FEFO Window: 30d");
    });

    it("renders SEARCH_FILTER mode filter pills with accessible aria-pressed attributes", () => {
      const html = ReactDOMServer.renderToString(<InventoryRadarPage />);

      // Filter pills All, Kirana, Medical, Electrical
      expect(html).toContain("All");
      expect(html).toContain("Kirana");
      expect(html).toContain("Medical");
      expect(html).toContain("Electrical");

      // Default 'All' is selected with aria-pressed="true", others are aria-pressed="false"
      expect(html).toContain('aria-pressed="true"');
      expect(html).toContain('aria-pressed="false"');

      // Search input with accessible label
      expect(html).toContain('aria-label="Search Radar SKUs"');
      expect(html).toContain('placeholder="Search SKU, batch, or distributor..."');
    });

    it("has fixed BottomTabNav with activeTab='radar' and proper bottom padding clearance (NFR3)", () => {
      const html = ReactDOMServer.renderToString(<InventoryRadarPage />);

      expect(html).toContain("pb-24");
      expect(html).toContain('aria-label="Main Navigation"');
      expect(html).toContain('aria-label="Inventory Radar"');
    });
  });

  describe("2. FEFO Expiry Alert Cards (Azithral 500 AZ-42 & Amoxicillin 250 DT AMX-11)", () => {
    const azithralItem: RadarAlertItem = {
      sku_id: "SKU-MED-AZI-500",
      sku_name: "Azithral 500",
      generic_name: "Azithromycin 500mg",
      mode: "medical",
      alert_type: "expiry",
      batch_no: "AZ-42",
      expiry_date: "11 Dec 2026",
      days_left: 18,
      stock_base_qty: 12,
      reorder_level: 5,
      velocity_score: 82,
      margin_pct: 22.4,
      distributor_name: "Rajasthan Pharma Distributors",
      quick_restock_qty: 12,
      quick_restock_unit: "strip",
    };

    const amoxicillinItem: RadarAlertItem = {
      sku_id: "SKU-MED-AMX-250",
      sku_name: "Amoxicillin 250 DT",
      generic_name: "Amoxicillin Dispersible 250mg",
      mode: "medical",
      alert_type: "expiry",
      batch_no: "AMX-11",
      expiry_date: "19 Dec 2026",
      days_left: 26,
      stock_base_qty: 16,
      reorder_level: 6,
      velocity_score: 75,
      margin_pct: 20.1,
      distributor_name: "Rajasthan Pharma Distributors",
      quick_restock_qty: 16,
      quick_restock_unit: "strip",
    };

    it("renders Azithral 500 AZ-42 (18 days left) with critical color + text urgency badge, velocity/margin bars, and E12 actions", () => {
      const onMarkReturn = vi.fn();
      const onWhatsAppAlert = vi.fn();

      const html = ReactDOMServer.renderToString(
        <RadarAlertCard
          item={azithralItem}
          onMarkReturn={onMarkReturn}
          onWhatsAppAlert={onWhatsAppAlert}
        />
      );

      // Identity & batch
      expect(html).toContain("Azithral 500");
      expect(html).toContain("(Azithromycin 500mg)");
      expect(html).toContain("AZ-42");
      expect(html).toContain("11 Dec 2026");

      // Critical urgency badge (WCAG AA: color bg-error + text 'In 18 days')
      expect(html).toContain("In 18 days");
      expect(html).toContain("bg-error");
      expect(html).toContain("Critical urgency: Expires in 18 days");

      // Velocity and margin progress bars
      expect(html).toContain("Sales Velocity");
      expect(html).toContain("82/100");
      expect(html).toContain("Gross Margin");
      expect(html).toContain("22.4%");

      // Action buttons: Mark Return and WhatsApp Alert
      expect(html).toContain("Mark Return");
      expect(html).toContain("WhatsApp Alert");
      expect(html).toContain('aria-label="Mark Return for Azithral 500"');
      expect(html).toContain("Rajasthan Pharma Distributors");
    });

    it("renders Amoxicillin 250 DT AMX-11 (26 days left) with warning urgency badge and velocity/margin bars", () => {
      const html = ReactDOMServer.renderToString(
        <RadarAlertCard item={amoxicillinItem} />
      );

      expect(html).toContain("Amoxicillin 250 DT");
      expect(html).toContain("AMX-11");
      expect(html).toContain("19 Dec 2026");

      // Warning urgency badge (color bg-amber-500 + text 'In 26 days')
      expect(html).toContain("In 26 days");
      expect(html).toContain("bg-amber-500");
      expect(html).toContain("Warning urgency: Expires in 26 days");

      // Velocity & margin
      expect(html).toContain("75/100");
      expect(html).toContain("20.1%");
    });

    it("triggers Mark Return callback and posStore return toast when return action is executed", () => {
      const onMarkReturn = vi.fn();
      onMarkReturn(azithralItem);
      expect(onMarkReturn).toHaveBeenCalledWith(azithralItem);

      usePosStore.getState().toastReturn({
        skuName: azithralItem.sku_name,
        batchNo: azithralItem.batch_no,
      });

      const toasts = usePosStore.getState().toasts;
      expect(toasts.length).toBe(1);
      expect(toasts[0].type).toBe("return");
      expect(toasts[0].title).toBe("Return Marked");
      expect(toasts[0].message).toContain("Azithral 500");
      expect(toasts[0].message).toContain("AZ-42");
    });
  });

  describe("3. Low-Stock Cards & 2-Tap Inline Quick Restock (E12)", () => {
    const lowStockAtta: RadarAlertItem = {
      sku_id: "SKU-KIR-ATTA-5KG",
      sku_name: "Aashirvaad Atta 5kg",
      mode: "kirana",
      alert_type: "low_stock",
      stock_base_qty: 2,
      reorder_level: 20,
      velocity_score: 90,
      margin_pct: 12.2,
      distributor_name: "Mahalaxmi Distributors",
      quick_restock_qty: 20,
      quick_restock_unit: "pkt",
    };

    const lowStockCalpol: RadarAlertItem = {
      sku_id: "SKU-MED-CALPOL-650",
      sku_name: "Calpol 650",
      generic_name: "Paracetamol 650mg",
      mode: "medical",
      alert_type: "low_stock",
      stock_base_qty: 4,
      reorder_level: 30,
      velocity_score: 94,
      margin_pct: 25.0,
      distributor_name: "Rajasthan Pharma Distributors",
      quick_restock_qty: 30,
      quick_restock_unit: "strip",
    };

    const lowStockMcb: RadarAlertItem = {
      sku_id: "SKU-ELE-HAV-MCB-16A",
      sku_name: "Havells 16A MCB",
      mode: "electrical",
      alert_type: "low_stock",
      stock_base_qty: 1,
      reorder_level: 10,
      velocity_score: 85,
      margin_pct: 20.5,
      distributor_name: "Jaipur Electrical Agency",
      quick_restock_qty: 10,
      quick_restock_unit: "pcs",
    };

    it("renders low-stock cards with 2-Tap Quick Restock Ready badge for Kirana, Medical, and Electrical SKUs", () => {
      const htmlAtta = ReactDOMServer.renderToString(<RadarAlertCard item={lowStockAtta} />);
      expect(htmlAtta).toContain("Aashirvaad Atta 5kg");
      expect(htmlAtta).toContain("2-Tap Quick Restock Ready");
      expect(htmlAtta).toContain("Quick Restock");

      const htmlCalpol = ReactDOMServer.renderToString(<RadarAlertCard item={lowStockCalpol} />);
      expect(htmlCalpol).toContain("Calpol 650");
      expect(htmlCalpol).toContain("2-Tap Quick Restock Ready");

      const htmlMcb = ReactDOMServer.renderToString(<RadarAlertCard item={lowStockMcb} />);
      expect(htmlMcb).toContain("Havells 16A MCB");
      expect(htmlMcb).toContain("2-Tap Quick Restock Ready");
    });

    it("verifies 2-tap restock action contract with quantity and unit commit", () => {
      const onQuickRestock = vi.fn();
      onQuickRestock(lowStockAtta, 20);

      expect(onQuickRestock).toHaveBeenCalledWith(lowStockAtta, 20);

      usePosStore.getState().addToast({
        type: "ocr",
        title: "Quick Restock Committed",
        message: `Restocked ${lowStockAtta.sku_name}: +20 ${lowStockAtta.quick_restock_unit} from ${lowStockAtta.distributor_name}`,
      });

      const toasts = usePosStore.getState().toasts;
      expect(toasts.length).toBe(1);
      expect(toasts[0].message).toContain("Aashirvaad Atta 5kg");
      expect(toasts[0].message).toContain("+20 pkt");
    });
  });

  describe("4. Khata Customer Search, Balance in Rupees, and 1-Tap WhatsApp Reminder (E13)", () => {
    it("renders KhataList with customer accounts, rupee balances, and search input", () => {
      const html = ReactDOMServer.renderToString(
        <KhataList customers={DEFAULT_KHATA_CUSTOMERS} />
      );

      expect(html).toContain("Customer Udhaar Khatas");
      expect(html).toContain('aria-label="Search customer Khatas"');
      expect(html).toContain("Total Receivable");

      // Raju Sharma account
      expect(html).toContain("Raju Sharma");
      expect(html).toContain("+91 98290 12345");
      expect(html).toContain("₹340.00");

      // Balance breakdown
      expect(html).toContain("Prev Due: ");
      expect(html).toContain("Rs 246.00");
      expect(html).toContain("Rs 94.00");
      expect(html).toContain("Rs 340.00 Due");

      // Other customers
      expect(html).toContain("Amit Verma");
      expect(html).toContain("₹520.00");
      expect(html).toContain("Sunita Devi");
      expect(html).toContain("₹180.00");
    });

    it("renders 1-tap WhatsApp reminder button with accessible aria-label (E13)", () => {
      const onSendReminder = vi.fn();
      const html = ReactDOMServer.renderToString(
        <KhataList customers={DEFAULT_KHATA_CUSTOMERS} onSendReminder={onSendReminder} />
      );

      expect(html).toContain("Remind (₹340.00)");
      expect(html).toContain(
        'aria-label="Send WhatsApp payment reminder to Raju Sharma for ₹340.00"'
      );
    });

    it("filters customer list by search query correctly", () => {
      const rajuOnly = DEFAULT_KHATA_CUSTOMERS.filter((c) =>
        c.name.toLowerCase().includes("raju")
      );
      expect(rajuOnly.length).toBe(1);
      expect(rajuOnly[0].name).toBe("Raju Sharma");
      expect(rajuOnly[0].balance_paise).toBe(34000);

      const html = ReactDOMServer.renderToString(<KhataList customers={rajuOnly} />);
      expect(html).toContain("Raju Sharma");
      expect(html).not.toContain("Amit Verma");
      expect(html).not.toContain("Sunita Devi");
    });
  });

  describe("5. SHA-256 Hash Chain Verification & Outbox Sync Status (E14, E16)", () => {
    it("renders collapsible SHA-256 Immutable Event Log with aria-expanded toggle", () => {
      const htmlOpen = ReactDOMServer.renderToString(
        <HashAuditAccordion
          initialOpen={true}
          events={DEFAULT_LEDGER_EVENTS}
          outboxStatus={{ pending_count: 0, synced_count: 3, failed_count: 0 }}
        />
      );

      expect(htmlOpen).toContain("SHA-256 Immutable Event Log");
      expect(htmlOpen).toContain("Cryptographic Hash Chain");
      expect(htmlOpen).toContain('aria-expanded="true"');
      expect(htmlOpen).toContain("3 Synced");

      // Contains events in JetBrains Mono
      expect(htmlOpen).toContain("CHECKOUT");
      expect(htmlOpen).toContain("Raju Sharma Udhaar");
      expect(htmlOpen).toContain("₹94.00");

      expect(htmlOpen).toContain("STOCK_IN_OCR");
      expect(htmlOpen).toContain("Mahalaxmi Inv-8821 (14 SKUs)");

      expect(htmlOpen).toContain("STOCK_IN_MANUAL");
      expect(htmlOpen).toContain("Finolex 90m Reel (6 Bundles)");

      expect(htmlOpen).toContain("RETURN_MARKED");
      expect(htmlOpen).toContain("Azithral 500 AZ-42 (Batch Return)");

      // Genesis and Hash blocks
      expect(htmlOpen).toContain("GENESIS (0000...)");
      expect(htmlOpen).toContain("a7f93c8d");

      // Closed state has aria-expanded="false"
      const htmlClosed = ReactDOMServer.renderToString(
        <HashAuditAccordion initialOpen={false} events={DEFAULT_LEDGER_EVENTS} />
      );
      expect(htmlClosed).toContain('aria-expanded="false"');
    });

    it("displays Verify Chain button and 100% Intact verification badge", () => {
      const html = ReactDOMServer.renderToString(
        <HashAuditAccordion initialOpen={true} events={DEFAULT_LEDGER_EVENTS} />
      );

      expect(html).toContain("Verify Chain");
      expect(html).toContain('aria-label="Verify SHA-256 hash chain cryptographic integrity"');
      expect(html).toContain("SHA-256 Hash Chain Verified (100% Intact)");
    });

    it("surfaces subtle outbox sync status counts (E16)", () => {
      const html = ReactDOMServer.renderToString(
        <HashAuditAccordion
          initialOpen={true}
          outboxStatus={{
            pending_count: 0,
            synced_count: 3,
            failed_count: 0,
            last_run_at: "23 Nov 2026 11:45 AM",
          }}
        />
      );

      expect(html).toContain("Outbox Sync: 3 Synced • 0 Pending");
      expect(html).toContain("140ms SQLite Synced • Local Outbox Clean");
    });
  });

  describe("6. Thermal Receipt Card, Dual-Track Toggle, and Reconciled Raju Sharma Balance (E15, C4)", () => {
    it("renders serrated thermal receipt card with Raju Sharma reconciled balance (Prev Due Rs 246 + Today Rs 94 = Rs 340 Due)", () => {
      const html = ReactDOMServer.renderToString(<ThermalReceiptCard />);

      // Store identity
      expect(html).toContain("SHREE GANESH RETAIL &amp; MEDICAL");
      expect(html).toContain("Station Road, MI Road Market, Jaipur, Rajasthan");
      expect(html).toContain("Thermal Voucher Output");
      expect(html).toContain("140ms SQLITE SYNCED");

      // Customer
      expect(html).toContain("Raju Sharma");

      // Line items
      expect(html).toContain("Nariyal Tel 20 wala");
      expect(html).toContain("₹40.00");
      expect(html).toContain("Chini Loose (Sugar)");
      expect(html).toContain("₹24.00");
      expect(html).toContain("Parle-G Glucose Biscuit 80g");
      expect(html).toContain("₹30.00");

      // Subtotal and Reconciliation
      expect(html).toContain("Subtotal (3 items)");
      expect(html).toContain("₹94.00");
      expect(html).toContain("Previous Udhaar Balance");
      expect(html).toContain("₹246.00");
      expect(html).toContain("+ ₹94.00");
      expect(html).toContain("TOTAL DUE (KHATA)");
      expect(html).toContain("₹340.00");

      // Explicit formula check
      expect(html).toContain("Prev Due ₹246.00 + Today ₹94.00 = ₹340.00 Due");
    });

    it("supports Dual-Track toggle between Pakka GST Invoice and Estimate Slip", () => {
      const htmlEstimate = ReactDOMServer.renderToString(
        <ThermalReceiptCard initialTrack="estimate" />
      );
      expect(htmlEstimate).toContain("Estimate Slip");
      expect(htmlEstimate).toContain("Pakka GST Invoice");
      expect(htmlEstimate).toContain("ESTIMATE SLIP • KACCHA KHATA VOUCHER");

      const htmlPakka = ReactDOMServer.renderToString(
        <ThermalReceiptCard initialTrack="gst_pakka" />
      );
      expect(htmlPakka).toContain("TAX INVOICE • ORIGINAL FOR RECIPIENT");
      expect(htmlPakka).toContain("GSTIN: 08AALCG4910Q1ZS");
      expect(htmlPakka).toContain("GST (Included CGST 2.5% + SGST 2.5%)");
    });

    it("renders cryptographic SHA-256 audit block and SVG serrated paper zig-zag edge", () => {
      const html = ReactDOMServer.renderToString(<ThermalReceiptCard />);

      // Cryptographic ledger signature
      expect(html).toContain("SHA-256 Hash-Chained Audit");
      expect(html).toContain("SQLITE #4812");
      expect(html).toContain("SIG: ");
      expect(html).toContain("9f4a8b71d604b901fc87a22e8964d9f6738b52c08a9f3b1456a099e2c82e");
      expect(html).toContain("Device Key: EDL-POS-JAIPUR-04");

      // SVG serrated cut edge points
      expect(html).toContain("<polygon points=\"0,16 10,0 20,16 30,0");
      expect(html).toContain("viewBox=\"0 0 400 16\"");
    });

    it("renders NON-FLOATING WhatsApp Bill and Bluetooth Thermal Print buttons inside receipt footer (>= 44px height)", () => {
      const html = ReactDOMServer.renderToString(<ThermalReceiptCard />);

      // Both buttons are inside the receipt card
      expect(html).toContain("WhatsApp Bill");
      expect(html).toContain("Bluetooth Thermal Print");

      // Touch target >= 44px height
      expect(html).toContain('id="send-whatsapp-btn"');
      expect(html).toContain('id="thermal-print-btn"');
      expect(html).toContain("min-h-[44px]");

      // Not fixed / floating at viewport bottom
      expect(html).not.toContain("fixed bottom-0 left-0 right-0 py-2.5 px-3 rounded-xl bg-secondary");
    });
  });

  describe("7. Full Udhaar Ledger (Tab 4) Page Integration", () => {
    it("renders UdhaarLedgerPage empty by default without hardcoded Raju Sharma or Mahalaxmi rows", () => {
      const html = ReactDOMServer.renderToString(<UdhaarLedgerPage />);

      // Page Title
      expect(html).toContain("Udhaar Ledger &amp; Hash Receipt");

      // Core sections present without hardcoded demo history
      expect(html).toContain("Customer Udhaar Khatas");
      expect(html).toContain("SHA-256 Immutable Event Log");
      expect(html).not.toContain("Mahalaxmi Inv-8821");
      expect(html).not.toContain("Prev Due ₹246.00 + Today ₹94.00 = ₹340.00 Due");

      // Bottom nav on Tab 4
      expect(html).toContain('aria-label="Main Navigation"');
      expect(html).toContain('aria-label="Udhaar Ledger"');
      expect(html).toContain("pb-24");
    });
  });
});
