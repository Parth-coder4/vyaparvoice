import { describe, it, expect, vi } from "vitest";
import * as React from "react";
import ReactDOMServer from "react-dom/server";

import {
  THERMAL_58MM_COLUMNS,
  DEFAULT_RAJU_SHARMA_RECEIPT,
  ESCPOS_COMMANDS,
  wrapText,
  centerText,
  padColumns,
  padItemRow,
  divider,
  formatReceiptPreview,
  generateEscPosBytes,
  isWebBluetoothAvailable,
  downloadReceiptSlipFallback,
  printViaBluetooth,
  type ReceiptPrintData,
} from "@/lib/escposFormatter";

import {
  DEFAULT_EXPORT_CUSTOMERS,
  DEFAULT_EXPORT_EVENTS,
  escapeCsvField,
  exportKhataCsv,
  exportKhataJson,
  exportLedgerCsv,
  exportLedgerJson,
  verifyEventChainLocal,
  type KhataCustomerExportItem,
  type LedgerEventExportItem,
} from "@/lib/khataExporter";

import { ExportPrintControls } from "@/components/ledger/ExportPrintControls";

describe("FEAT-6: ESC/POS 58mm Thermal Print & Offline Khata Export", () => {
  // -------------------------------------------------------------------------
  // 1. 32-COLUMN LINE WRAPPING & THERMAL STRING FORMATTING
  // -------------------------------------------------------------------------
  describe("1. 32-Column Line Wrapping & String Formatting (58mm Thermal Standard)", () => {
    it("guarantees wrapText never produces any line longer than 32 characters", () => {
      const shortText = "Shree Ganesh Retail";
      const wrappedShort = wrapText(shortText, 32);
      expect(wrappedShort).toHaveLength(1);
      expect(wrappedShort[0]).toBe(shortText);

      const longSentence =
        "Mahalaxmi Distributors Jaipur Rajasthan Station Road Shop Number 402 Near Sindhi Camp Metro";
      const wrappedLong = wrapText(longSentence, 32);
      expect(wrappedLong.length).toBeGreaterThan(1);
      for (const line of wrappedLong) {
        expect(line.length).toBeLessThanOrEqual(32);
      }

      // Word longer than 32 characters unbroken
      const unbrokenWord = "SUPEREXTRALONGPRODUCTIDENTIFIERCODEWITHNOMARGINSANDNOPADDINGATALL123456789";
      const wrappedUnbroken = wrapText(unbrokenWord, 32);
      expect(wrappedUnbroken.length).toBeGreaterThan(2);
      for (const line of wrappedUnbroken) {
        expect(line.length).toBeLessThanOrEqual(32);
      }
    });

    it("verifies centerText and padColumns align within strictly 32 columns", () => {
      const centered = centerText("TAX INVOICE", 32);
      expect(centered.length).toBe(32);
      expect(centered.trim()).toBe("TAX INVOICE");

      const padded = padColumns("Prev Udhaar:", "Rs 246.00", 32);
      expect(padded.length).toBe(32);
      expect(padded.startsWith("Prev Udhaar:")).toBe(true);
      expect(padded.endsWith("Rs 246.00")).toBe(true);

      const d = divider("-", 32);
      expect(d.length).toBe(32);
      expect(d).toBe("--------------------------------");
    });

    it("verifies padItemRow handles 3-column line item formatting within 32 columns", () => {
      const rows = padItemRow("Nariyal Tel 20", "2 pkt", "Rs 40.00", 32);
      expect(rows.length).toBeGreaterThanOrEqual(1);
      for (const row of rows) {
        expect(row.length).toBe(32);
      }
      expect(rows[0]).toContain("Rs 40.00");
      expect(rows[0]).toContain("2 pkt");

      // Very long product name wraps name across multiple 32-char lines
      const longItemRows = padItemRow(
        "Finolex 2.5mm 100% Copper Flame Retardant Heavy Duty Wire",
        "15 m",
        "Rs 480.00",
        32
      );
      expect(longItemRows.length).toBeGreaterThan(1);
      for (const row of longItemRows) {
        expect(row.length).toBe(32);
      }
    });

    it("generates strict 32-column preview for 'gst_pakka' track with Store GSTIN line", () => {
      const pakkaData: ReceiptPrintData = {
        ...DEFAULT_RAJU_SHARMA_RECEIPT,
        track: "gst_pakka",
        gstin: "08AALCG4910Q1ZS",
      };

      const preview = formatReceiptPreview(pakkaData, 32);
      const lines = preview.split("\n");

      expect(lines.length).toBeGreaterThan(15);
      // Invariant: every single line must be <= 32 characters
      for (let i = 0; i < lines.length; i++) {
        expect(lines[i].length).toBeLessThanOrEqual(32);
      }

      // GST Pakka specific headers
      expect(preview).toContain("TAX INVOICE - ORIGINAL");
      expect(preview).toContain("GSTIN: 08AALCG4910Q1ZS");
      expect(preview).toContain("GST (2.5% CGST+SGST)");

      // Customer and Items
      expect(preview).toContain("Raju Sharma");
      expect(preview).toContain("Nariyal Tel 20");
      expect(preview).toContain("Chini Loose");
      expect(preview).toContain("Parle-G");

      // Reconciled Raju Sharma balance: Rs 246 + Rs 94 = Rs 340
      expect(preview).toContain("Rs 246.00"); // Prev Udhaar
      expect(preview).toContain("Rs 94.00"); // Today Bill
      expect(preview).toContain("Rs 340.00"); // Total Due
      expect(preview).toContain("Rs 246 + Rs 94 = Rs 340");

      // Truncated SHA-256 hash stamp
      expect(preview).toContain("SHA-256 AUDIT STAMP");
      expect(preview).toContain("9f4a8b71d604b901...");
    });

    it("generates strict 32-column preview for 'estimate' track with Kaccha Khata notice & DL line", () => {
      const estimateData: ReceiptPrintData = {
        ...DEFAULT_RAJU_SHARMA_RECEIPT,
        track: "estimate",
        drugLicenseNo: "DL-2026-991",
      };

      const preview = formatReceiptPreview(estimateData, 32);
      const lines = preview.split("\n");

      // Invariant: every line <= 32 characters
      for (const line of lines) {
        expect(line.length).toBeLessThanOrEqual(32);
      }

      // Estimate track specific notices
      expect(preview).toContain("ESTIMATE SLIP - KACCHA KHATA");
      expect(preview).toContain("NOT A GST TAX INVOICE");
      expect(preview).toContain("DL: DL-2026-991");

      // Raju Sharma ledger summary
      expect(preview).toContain("Rs 246 + Rs 94 = Rs 340");
      expect(preview).toContain("TOTAL DUE (KHATA):");
      expect(preview).toContain("Rs 340.00");

      // Truncated SHA-256 hash stamp
      expect(preview).toContain("SIG: 9f4a8b71d604b901...");
    });
  });

  // -------------------------------------------------------------------------
  // 2. ESC/POS BINARY INIT/CUT BYTES & BLUETOOTH FALLBACK
  // -------------------------------------------------------------------------
  describe("2. ESC/POS Binary Command Bytes (Init, Cut, Alignment)", () => {
    it("validates ESC/POS command constants (Init [0x1B, 0x40], Cut [0x1D, 0x56])", () => {
      // ESC @ (Initialize printer)
      expect(ESCPOS_COMMANDS.INIT[0]).toBe(0x1b);
      expect(ESCPOS_COMMANDS.INIT[1]).toBe(0x40);

      // GS V (Paper cut commands)
      expect(ESCPOS_COMMANDS.CUT_FULL[0]).toBe(0x1d);
      expect(ESCPOS_COMMANDS.CUT_FULL[1]).toBe(0x56);
      expect(ESCPOS_COMMANDS.CUT_FULL[2]).toBe(0x00);

      expect(ESCPOS_COMMANDS.CUT_PARTIAL[0]).toBe(0x1d);
      expect(ESCPOS_COMMANDS.CUT_PARTIAL[1]).toBe(0x56);
      expect(ESCPOS_COMMANDS.CUT_PARTIAL[2]).toBe(0x01);

      expect(ESCPOS_COMMANDS.CUT_FEED[0]).toBe(0x1d);
      expect(ESCPOS_COMMANDS.CUT_FEED[1]).toBe(0x56);
      expect(ESCPOS_COMMANDS.CUT_FEED[2]).toBe(0x42);
    });

    it("generates binary ESC/POS stream starting with INIT and ending with CUT", () => {
      const bytes = generateEscPosBytes(DEFAULT_RAJU_SHARMA_RECEIPT, 32);

      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes.length).toBeGreaterThan(100);

      // Byte 0 & 1 must be ESC @ (Init)
      expect(bytes[0]).toBe(0x1b);
      expect(bytes[1]).toBe(0x40);

      // Last bytes must include Cut command (0x1D, 0x56)
      const lastFour = bytes.slice(bytes.length - 4);
      const containsCut =
        (bytes[bytes.length - 4] === 0x1d && bytes[bytes.length - 3] === 0x56) ||
        (bytes[bytes.length - 3] === 0x1d && bytes[bytes.length - 2] === 0x56) ||
        (bytes[bytes.length - 2] === 0x1d && bytes[bytes.length - 1] === 0x56);
      expect(containsCut).toBe(true);

      // ASCII string decoding checks
      const textDecoder = new TextDecoder();
      const decoded = textDecoder.decode(bytes);

      expect(decoded).toContain("SHREE GANESH RETAIL & MEDICAL");
      expect(decoded).toContain("Raju Sharma");
      expect(decoded).toContain("Rs 246 + Rs 94 = Rs 340");
      expect(decoded).toContain("9f4a8b71d604b901...");
    });

    it("verifies Web Bluetooth detection and safe client-side fallback download", async () => {
      // In Node test environment, navigator.bluetooth is absent
      const btAvailable = isWebBluetoothAvailable();
      expect(btAvailable).toBe(false);

      // Fallback download creates valid client-side Blob
      const fallbackSlip = downloadReceiptSlipFallback(DEFAULT_RAJU_SHARMA_RECEIPT, "txt");
      expect(fallbackSlip.filename).toContain("receipt_VV-2026-0892_preview.txt");
      expect(fallbackSlip.blob).toBeInstanceOf(Blob);
      expect(fallbackSlip.blob.type).toBe("text/plain;charset=utf-8");

      const fallbackBin = downloadReceiptSlipFallback(DEFAULT_RAJU_SHARMA_RECEIPT, "bin");
      expect(fallbackBin.filename).toContain("receipt_VV-2026-0892_escpos.bin");
      expect(fallbackBin.blob).toBeInstanceOf(Blob);

      // printViaBluetooth invokes fallback without throwing
      const result = await printViaBluetooth(DEFAULT_RAJU_SHARMA_RECEIPT, { fallbackToDownload: true });
      expect(result.success).toBe(true);
      expect(result.mode).toBe("fallback_download");
      expect(result.message).toContain("Web Bluetooth unavailable");
    });
  });

  // -------------------------------------------------------------------------
  // 3. RFC 4180 CSV ESCAPING & JSON INTEGRITY
  // -------------------------------------------------------------------------
  describe("3. RFC 4180 CSV Escaping & JSON Integrity (Khata & Ledger)", () => {
    it("escapes special characters correctly according to RFC 4180", () => {
      // Normal string
      expect(escapeCsvField("Raju Sharma")).toBe("Raju Sharma");

      // Comma requires quotes
      expect(escapeCsvField("Jaipur, Rajasthan")).toBe('"Jaipur, Rajasthan"');

      // Double quotes inside require doubling and outer quotes
      expect(escapeCsvField('Raju "Bhai" Sharma')).toBe('"Raju ""Bhai"" Sharma"');

      // Newline requires quotes
      expect(escapeCsvField("Line 1\nLine 2")).toBe('"Line 1\nLine 2"');

      // Null and undefined return empty string
      expect(escapeCsvField(null)).toBe("");
      expect(escapeCsvField(undefined)).toBe("");

      // Numbers
      expect(escapeCsvField(34000)).toBe("34000");
    });

    it("exports customer Khata balances as valid RFC 4180 CSV with Raju Sharma balance", () => {
      const res = exportKhataCsv(DEFAULT_EXPORT_CUSTOMERS, { autoDownload: false });

      expect(res.totalCustomers).toBe(4);
      expect(res.totalReceivablePaise).toBe(59100); // 34000 + 12500 + 8200 + 4400 = 59100
      expect(res.blob).toBeInstanceOf(Blob);
      expect(res.blob.type).toBe("text/csv;charset=utf-8;");

      const lines = res.content.split("\r\n");
      // Header row
      expect(lines[0]).toBe(
        "Customer ID,Customer Name,Phone,Balance (Paise),Balance (INR),Last Transaction,Status,WhatsApp Reminder Note"
      );

      // Raju Sharma row
      const rajuLine = lines.find((l) => l.includes("Raju Sharma"));
      expect(rajuLine).toBeDefined();
      expect(rajuLine).toContain("CUST-001");
      expect(rajuLine).toContain("34000");
      expect(rajuLine).toContain("340.00");
      expect(rajuLine).toContain("UDHAAR_DUE");

      // Total row
      const totalLine = lines[lines.length - 1];
      expect(totalLine).toContain("TOTAL");
      expect(totalLine).toContain("59100");
      expect(totalLine).toContain("591.00");
    });

    it("exports customer Khata balances as structured JSON with 100% data integrity", () => {
      const res = exportKhataJson(DEFAULT_EXPORT_CUSTOMERS, { autoDownload: false });

      expect(res.blob).toBeInstanceOf(Blob);
      expect(res.blob.type).toBe("application/json;charset=utf-8;");

      const parsed = JSON.parse(res.content);
      expect(parsed.schema_version).toBe("2.0");
      expect(parsed.export_type).toBe("KHATA_CUSTOMERS");
      expect(parsed.total_customers).toBe(4);
      expect(parsed.total_receivable_paise).toBe(59100);
      expect(parsed.total_receivable_inr).toBe(591);

      // Reconciled example check
      expect(parsed.reconciled_example.customer).toBe("Raju Sharma");
      expect(parsed.reconciled_example.total_due_rs).toBe(340);
      expect(parsed.reconciled_example.formula).toBe("Rs 246 + Rs 94 = Rs 340");

      // Customer items
      expect(parsed.customers).toHaveLength(4);
      expect(parsed.customers[0].customer_id).toBe("CUST-001");
      expect(parsed.customers[0].name).toBe("Raju Sharma");
      expect(parsed.customers[0].balance_paise).toBe(34000);
      expect(parsed.customers[0].balance_inr).toBe(340);
    });

    it("exports verified SHA-256 ledger events as CSV with hash integrity audit status", () => {
      const res = exportLedgerCsv(DEFAULT_EXPORT_EVENTS, { autoDownload: false });

      expect(res.totalEvents).toBe(4);
      expect(res.chainValid).toBe(true);
      expect(res.blob).toBeInstanceOf(Blob);

      const lines = res.content.split("\r\n");
      expect(lines[0]).toBe(
        "Seq ID,Event ID,Event Type,Payload Summary,Previous Hash,Event Hash,Created At"
      );

      // Event 4812 (Raju Sharma checkout)
      const evt4812 = lines.find((l) => l.includes("EVT-4812-CHECKOUT"));
      expect(evt4812).toBeDefined();
      expect(evt4812).toContain("4812");
      expect(evt4812).toContain("CHECKOUT");
      expect(evt4812).toContain("9f4a8b71d604b901fc87a22e8964d9f6738b52c08a9f3b1456a099e2c82e66bf");

      // Audit status footer
      const auditStatusLine = lines[lines.length - 1];
      expect(auditStatusLine).toContain("AUDIT_STATUS");
      expect(auditStatusLine).toContain("100% SHA-256 INTACT");
    });

    it("exports verified SHA-256 ledger events as JSON and detects broken hash chain", () => {
      // Valid chain
      const res = exportLedgerJson(DEFAULT_EXPORT_EVENTS, { autoDownload: false });
      const parsed = JSON.parse(res.content);

      expect(parsed.schema_version).toBe("2.0");
      expect(parsed.export_type).toBe("IMMUTABLE_LEDGER_EVENTS");
      expect(parsed.total_events).toBe(4);
      expect(parsed.chain_valid).toBe(true);
      expect(parsed.events).toHaveLength(4);

      // Tampered chain detection test
      const tamperedEvents: LedgerEventExportItem[] = JSON.parse(JSON.stringify(DEFAULT_EXPORT_EVENTS));
      tamperedEvents[2].prev_hash = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

      const tamperedValid = verifyEventChainLocal(tamperedEvents);
      expect(tamperedValid).toBe(false);

      const tamperedRes = exportLedgerJson(tamperedEvents, { autoDownload: false });
      const tamperedParsed = JSON.parse(tamperedRes.content);
      expect(tamperedParsed.chain_valid).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // 4. ExportPrintControls UI COMPONENT
  // -------------------------------------------------------------------------
  describe("4. ExportPrintControls UI Component (SKEL-1 Primitives & Semantic Tokens)", () => {
    it("renders non-floating footer control bar with semantic tokens and touch targets >= 44px", () => {
      const html = ReactDOMServer.renderToString(
        React.createElement(ExportPrintControls, {
          receiptData: DEFAULT_RAJU_SHARMA_RECEIPT,
          customers: DEFAULT_EXPORT_CUSTOMERS,
          events: DEFAULT_EXPORT_EVENTS,
        })
      );

      // Accessible container
      expect(html).toContain('aria-label="Export and Print Controls"');
      expect(html).toContain('data-testid="export-print-controls"');

      // Semantic tokens check
      expect(html).toContain("bg-surface");
      expect(html).toContain("text-text");
      expect(html).toContain("text-primary");
      expect(html).toContain("text-secondary");

      // Header strip
      expect(html).toContain("Offline Export &amp; Thermal Print");
      expect(html).toContain("58MM (32-COL)");
      expect(html).toContain("OFFLINE BLOBS");

      // Buttons present with >= 44px hit targets (SKEL-1 Button min-h-[44px])
      expect(html).toContain('data-testid="btn-bluetooth-print"');
      expect(html).toContain("Bluetooth Thermal Print");
      expect(html).toContain("min-h-[44px]");

      expect(html).toContain('data-testid="btn-download-slip"');
      expect(html).toContain("Download Slip (.txt)");

      expect(html).toContain('data-testid="btn-export-khata-csv"');
      expect(html).toContain("Khata CSV");

      expect(html).toContain('data-testid="btn-export-khata-json"');
      expect(html).toContain("Khata JSON");

      expect(html).toContain('data-testid="btn-export-ledger-csv"');
      expect(html).toContain("Audit CSV");

      expect(html).toContain('data-testid="btn-export-ledger-json"');
      expect(html).toContain("Audit JSON");

      // Raju Sharma reference in footer
      expect(html).toContain("Raju Sharma Reconciled");
    });
  });
});
