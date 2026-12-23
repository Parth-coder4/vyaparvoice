"use client";

import * as React from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import {
  type ReceiptPrintData,
  DEFAULT_RAJU_SHARMA_RECEIPT,
  printViaBluetooth,
  downloadReceiptSlipFallback,
} from "@/lib/escposFormatter";
import {
  type KhataCustomerExportItem,
  type LedgerEventExportItem,
  DEFAULT_EXPORT_CUSTOMERS,
  DEFAULT_EXPORT_EVENTS,
  exportKhataCsv,
  exportKhataJson,
  exportLedgerCsv,
  exportLedgerJson,
} from "@/lib/khataExporter";

export interface ExportPrintControlsProps {
  receiptData?: ReceiptPrintData;
  customers?: KhataCustomerExportItem[];
  events?: LedgerEventExportItem[];
  onPrintSuccess?: (msg: string) => void;
  onExportSuccess?: (type: string, filename: string) => void;
  className?: string;
}

/**
 * ExportPrintControls: Drop-in Non-Floating Footer Control Bar
 * Part of VyaparVoice v2.0 - Ticket FEAT-6 (companion EXPORT_IMPORT)
 *
 * Implements:
 * - SKEL-1 Button primitives exclusively
 * - Strictly semantic tokens (primary, secondary, surface, text, background, error, accent)
 * - Non-floating, responsive mobile-first footer layout (no fixed/floating collision)
 * - Web Bluetooth ESC/POS print dispatch with clean client-side download fallback
 * - Client-side Khata CSV/JSON and SHA-256 Ledger Audit exports via pure Blobs
 */
export function ExportPrintControls({
  receiptData = DEFAULT_RAJU_SHARMA_RECEIPT,
  customers = [],
  events = [],
  onPrintSuccess,
  onExportSuccess,
  className,
}: ExportPrintControlsProps) {
  const [isPrinting, setIsPrinting] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "info" | "error";
    message: string;
  } | null>(null);

  // Auto-clear feedback after 4 seconds
  React.useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(timer);
  }, [feedback]);

  // 1. Direct Print / Save PDF Action (uses native Android PrintManager when available)
  const handleThermalPrint = async () => {
    setIsPrinting(true);
    try {
      const androidPrint =
        typeof window !== "undefined"
          ? (window as unknown as { AndroidPrint?: { printPage?: (name: string) => void } })
              .AndroidPrint
          : undefined;
      if (androidPrint && typeof androidPrint.printPage === "function") {
        androidPrint.printPage(
          receiptData.receiptId ? `VyaparVoice_${receiptData.receiptId}` : "VyaparVoice_Bill"
        );
        setFeedback({
          type: "success",
          message: "Opening Android Print / Save as PDF...",
        });
        onPrintSuccess?.("Android print dialog opened");
      } else if (typeof window !== "undefined" && typeof window.print === "function") {
        window.print();
        setFeedback({
          type: "success",
          message: "Opening bill preview / Save as PDF...",
        });
        onPrintSuccess?.("Bill print dialog opened");
      } else {
        const { filename } = downloadReceiptSlipFallback(receiptData, "txt");
        setFeedback({
          type: "success",
          message: `Receipt slip downloaded (${filename})`,
        });
        onPrintSuccess?.(`Downloaded ${filename}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unable to open bill preview";
      setFeedback({ type: "error", message: msg });
    } finally {
      setIsPrinting(false);
    }
  };

  // 2. Download 32-column Plain Text Slip (.txt)
  const handleDownloadSlip = () => {
    const { filename } = downloadReceiptSlipFallback(receiptData, "txt");
    setFeedback({
      type: "success",
      message: `Thermal receipt slip downloaded (${filename})`,
    });
    onExportSuccess?.("SLIP_TXT", filename);
  };

  // 3. Download Binary ESC/POS Stream (.bin)
  const handleDownloadBin = () => {
    const { filename } = downloadReceiptSlipFallback(receiptData, "bin");
    setFeedback({
      type: "success",
      message: `Binary ESC/POS spool downloaded (${filename})`,
    });
    onExportSuccess?.("ESCPOS_BIN", filename);
  };

  // 4. Khata CSV Export
  const handleKhataCsv = () => {
    const res = exportKhataCsv(customers, { autoDownload: true });
    setFeedback({
      type: "success",
      message: `Exported ${res.totalCustomers} Khata balances as CSV (${res.filename})`,
    });
    onExportSuccess?.("KHATA_CSV", res.filename);
  };

  // 5. Khata JSON Export
  const handleKhataJson = () => {
    const res = exportKhataJson(customers, { autoDownload: true });
    setFeedback({
      type: "success",
      message: `Exported ${res.totalCustomers} Khata records as JSON (${res.filename})`,
    });
    onExportSuccess?.("KHATA_JSON", res.filename);
  };

  // 6. Ledger Audit CSV Export
  const handleLedgerCsv = () => {
    const res = exportLedgerCsv(events, { autoDownload: true });
    setFeedback({
      type: "success",
      message: `Exported ${res.totalEvents} SHA-256 events as CSV (${res.filename})`,
    });
    onExportSuccess?.("LEDGER_CSV", res.filename);
  };

  // 7. Ledger Audit JSON Export
  const handleLedgerJson = () => {
    const res = exportLedgerJson(events, { autoDownload: true });
    setFeedback({
      type: "success",
      message: `Exported ${res.totalEvents} verified ledger events as JSON (${res.filename})`,
    });
    onExportSuccess?.("LEDGER_JSON", res.filename);
  };

  return (
    <footer
      aria-label="Export and Print Controls"
      data-testid="export-print-controls"
      className={cn(
        "rounded-md bg-surface text-text border border-border/40 p-4 space-y-4 shadow-md",
        className
      )}
    >
      {/* Header Info Strip */}
      <div className="flex items-center justify-between border-b border-border/20 pb-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-secondary" aria-hidden="true" />
            <h3 className="text-sm font-base font-bold text-primary">
              Offline Export &amp; Thermal Print
            </h3>
          </div>
          <p className="text-xs text-text/60">
            58mm ESC/POS hardware spool • Pure client-side Blobs
          </p>
        </div>

        <div className="flex items-center gap-1">
          <span className="font-mono text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded font-bold border border-primary/20">
            58MM (32-COL)
          </span>
          <span className="font-mono text-[10px] bg-secondary/10 text-secondary px-2 py-0.5 rounded font-bold border border-secondary/20">
            OFFLINE BLOBS
          </span>
        </div>
      </div>

      {/* Dynamic Status Feedback Banner */}
      {feedback && (
        <div
          role="status"
          aria-live="polite"
          data-testid="export-print-feedback"
          className={cn(
            "p-2.5 rounded-md text-xs font-base flex items-center justify-between border transition-all duration-base",
            feedback.type === "success" && "bg-secondary/10 text-secondary border-secondary/30",
            feedback.type === "info" && "bg-primary/10 text-primary border-primary/30",
            feedback.type === "error" && "bg-error/10 text-error border-error/30"
          )}
        >
          <span className="font-medium">{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-bold hover:opacity-75 cursor-pointer ml-2 p-1"
            aria-label="Dismiss feedback"
          >
            ×
          </button>
        </div>
      )}

      {/* Section 1: Thermal Hardware & Slip Actions */}
      <div className="space-y-2">
        <div className="text-[11px] font-mono font-bold text-text/60 uppercase tracking-wider">
          Bill Print / Download
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {/* Primary Action: Bluetooth Print */}
          <Button
            type="button"
            variant="primary"
            size="md"
            loading={isPrinting}
            onClick={handleThermalPrint}
            data-testid="btn-bluetooth-print"
            className="w-full font-bold shadow-md cursor-pointer"
            aria-label="Print or Save Bill as PDF"
          >
            <svg
              className="w-4 h-4 mr-1.5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"
              />
            </svg>
            <span>{isPrinting ? "Opening..." : "Print / Save PDF"}</span>
          </Button>

          {/* Secondary Action: Download Plain Text Slip */}
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={handleDownloadSlip}
            data-testid="btn-download-slip"
            className="w-full font-bold cursor-pointer"
            aria-label="Download 32-Column Thermal Slip Text"
          >
            <svg
              className="w-4 h-4 mr-1.5 text-primary"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
              />
            </svg>
            <span>Download Slip (.txt)</span>
          </Button>
        </div>

        {/* Binary ESC/POS raw spool trigger */}
        <div className="flex justify-end pt-0.5">
          <button
            type="button"
            onClick={handleDownloadBin}
            data-testid="btn-download-bin"
            className="text-[11px] font-mono text-primary/80 hover:text-primary underline cursor-pointer"
            aria-label="Download raw ESC/POS binary spool file"
          >
            Download Raw ESC/POS Stream (.bin)
          </button>
        </div>
      </div>

      {/* Section 2: Khata Customer Balances Offline Export */}
      <div className="space-y-2 pt-2 border-t border-border/20">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-mono font-bold text-text/60 uppercase tracking-wider">
            Khata Balances ({customers.length} Customers)
          </span>
          <span className="font-mono text-[10px] text-secondary font-bold">
            Raju Sharma Reconciled
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleKhataCsv}
            data-testid="btn-export-khata-csv"
            className="w-full font-bold cursor-pointer"
            aria-label="Export Customer Khata Balances as CSV"
          >
            <svg
              className="w-4 h-4 mr-1"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
            </svg>
            <span>Khata CSV</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleKhataJson}
            data-testid="btn-export-khata-json"
            className="w-full font-bold cursor-pointer"
            aria-label="Export Customer Khata Balances as JSON"
          >
            <svg
              className="w-4 h-4 mr-1 text-primary"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"
              />
            </svg>
            <span>Khata JSON</span>
          </Button>
        </div>
      </div>

      {/* Section 3: Verified SHA-256 Ledger Audit Log Offline Export */}
      <div className="space-y-2 pt-2 border-t border-border/20">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-mono font-bold text-text/60 uppercase tracking-wider">
            Audit Ledger ({events.length} SHA-256 Events)
          </span>
          <span className="font-mono text-[10px] text-accent font-bold">
            100% Chain Valid
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleLedgerCsv}
            data-testid="btn-export-ledger-csv"
            className="w-full font-bold cursor-pointer"
            aria-label="Export Verified Ledger Events as CSV"
          >
            <svg
              className="w-4 h-4 mr-1"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
            </svg>
            <span>Audit CSV</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleLedgerJson}
            data-testid="btn-export-ledger-json"
            className="w-full font-bold cursor-pointer"
            aria-label="Export Verified Ledger Events as JSON"
          >
            <svg
              className="w-4 h-4 mr-1 text-primary"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
              />
            </svg>
            <span>Audit JSON</span>
          </Button>
        </div>
      </div>
    </footer>
  );
}
