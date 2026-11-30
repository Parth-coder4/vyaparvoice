/**
 * ESC/POS Thermal Receipt Formatter for 58mm (32-character column) printers
 * Part of VyaparVoice v2.0 - Ticket FEAT-6 (companion EXPORT_IMPORT)
 * Supports:
 * - Dual-track: 'gst_pakka' (Tax Invoice) & 'estimate' (Kaccha Khata Slip)
 * - Strict 32-character line wrapping
 * - Store GSTIN / Trade License / Compliance lines
 * - Reconciled Raju Sharma ledger balance: Rs 246 prev + Rs 94 bill = Rs 340 due
 * - Truncated SHA-256 cryptographic hash stamp
 * - Standard ESC/POS byte arrays (init [0x1B, 0x40], cut [0x1D, 0x56])
 * - Web Bluetooth (`navigator.bluetooth`) with automatic client-side fallback
 */

import { DEMO_RAJU_SHARMA_RECEIPT, isDemoMode } from "@/lib/demoFixtures";

export { DEMO_RAJU_SHARMA_RECEIPT as DEFAULT_RAJU_SHARMA_RECEIPT };

export type ReceiptTrack = "gst_pakka" | "estimate";

export interface ReceiptPrintItem {
  name: string;
  hsn?: string;
  batch?: string;
  qty_display: string;
  amount_paise: number;
  rate_note?: string;
}

export interface ReceiptPrintData {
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
  track: ReceiptTrack;
  items: ReceiptPrintItem[];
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

const EMPTY_RECEIPT: ReceiptPrintData = {
  receiptId: "",
  storeName: "",
  customerName: "",
  track: "estimate",
  items: [],
  subtotalPaise: 0,
  prevDuePaise: 0,
  todayBillPaise: 0,
  totalDuePaise: 0,
  eventHash: "",
};

function getDefaultReceiptData(): ReceiptPrintData {
  return isDemoMode() ? DEMO_RAJU_SHARMA_RECEIPT : EMPTY_RECEIPT;
}

function formatRsCompact(paise: number): string {
  return paise % 100 === 0 ? `Rs ${paise / 100}` : `Rs ${(paise / 100).toFixed(2)}`;
}

/**
 * Standard ESC/POS Control Byte Command Sets
 */
export const ESCPOS_COMMANDS = {
  // ESC @: Initialize printer
  INIT: new Uint8Array([0x1b, 0x40]),

  // Justification
  ALIGN_LEFT: new Uint8Array([0x1b, 0x61, 0x00]),
  ALIGN_CENTER: new Uint8Array([0x1b, 0x61, 0x01]),
  ALIGN_RIGHT: new Uint8Array([0x1b, 0x61, 0x02]),

  // Font weights & modes
  BOLD_ON: new Uint8Array([0x1b, 0x45, 0x01]),
  BOLD_OFF: new Uint8Array([0x1b, 0x45, 0x00]),

  // Font sizing
  FONT_NORMAL: new Uint8Array([0x1d, 0x21, 0x00]),
  FONT_DOUBLE_HEIGHT: new Uint8Array([0x1d, 0x21, 0x01]),
  FONT_DOUBLE_WIDTH: new Uint8Array([0x1d, 0x21, 0x10]),
  FONT_DOUBLE_BOTH: new Uint8Array([0x1d, 0x21, 0x11]),

  // Paper feed & cutting
  FEED_3_LINES: new Uint8Array([0x1b, 0x64, 0x03]),
  FEED_5_LINES: new Uint8Array([0x1b, 0x64, 0x05]),

  // GS V: Paper cut commands
  CUT_FULL: new Uint8Array([0x1d, 0x56, 0x00]),
  CUT_PARTIAL: new Uint8Array([0x1d, 0x56, 0x01]),
  CUT_FEED: new Uint8Array([0x1d, 0x56, 0x42, 0x00]),

  // LF: Line feed
  LF: new Uint8Array([0x0a]),
};

// ---------------------------------------------------------------------------
// 32-COLUMN STRING FORMATTING UTILITIES (58mm Thermal Standard)
// ---------------------------------------------------------------------------

export const THERMAL_58MM_COLUMNS = 32;

/**
 * Wraps text into lines that do not exceed maxWidth characters.
 * Handles single words longer than maxWidth by breaking them into chunks.
 */
export function wrapText(text: string, maxWidth: number = THERMAL_58MM_COLUMNS): string[] {
  if (!text) return [""];
  const lines: string[] = [];

  const rawParagraphs = text.split("\n");
  for (const para of rawParagraphs) {
    if (para.length <= maxWidth) {
      lines.push(para);
      continue;
    }

    const words = para.split(" ");
    let currentLine = "";

    for (const word of words) {
      if (!currentLine) {
        if (word.length <= maxWidth) {
          currentLine = word;
        } else {
          // Word itself is longer than maxWidth: chunk it
          for (let i = 0; i < word.length; i += maxWidth) {
            lines.push(word.substring(i, i + maxWidth));
          }
          currentLine = "";
        }
      } else {
        if (currentLine.length + 1 + word.length <= maxWidth) {
          currentLine += " " + word;
        } else {
          lines.push(currentLine);
          if (word.length <= maxWidth) {
            currentLine = word;
          } else {
            // Word is longer than maxWidth
            for (let i = 0; i < word.length; i += maxWidth) {
              const chunk = word.substring(i, i + maxWidth);
              if (i + maxWidth < word.length) {
                lines.push(chunk);
              } else {
                currentLine = chunk;
              }
            }
          }
        }
      }
    }

    if (currentLine) {
      lines.push(currentLine);
    }
  }

  // Final verification: ensure strictly no line exceeds maxWidth
  const verifiedLines: string[] = [];
  for (const line of lines) {
    if (line.length <= maxWidth) {
      verifiedLines.push(line);
    } else {
      for (let i = 0; i < line.length; i += maxWidth) {
        verifiedLines.push(line.substring(i, i + maxWidth));
      }
    }
  }

  return verifiedLines.length > 0 ? verifiedLines : [""];
}

/**
 * Center aligns text within totalWidth columns.
 * If text exceeds totalWidth, it is wrapped/truncated.
 */
export function centerText(text: string, totalWidth: number = THERMAL_58MM_COLUMNS): string {
  const clean = text.trim();
  if (clean.length >= totalWidth) {
    return clean.substring(0, totalWidth);
  }
  const totalPadding = totalWidth - clean.length;
  const leftPad = Math.floor(totalPadding / 2);
  const rightPad = totalPadding - leftPad;
  return " ".repeat(leftPad) + clean + " ".repeat(rightPad);
}

/**
 * Creates a two-column row with left text and right-aligned text.
 * Fits within totalWidth columns. If left + right exceed totalWidth,
 * wraps across two lines cleanly without truncation.
 */
export function padColumns(
  left: string,
  right: string,
  totalWidth: number = THERMAL_58MM_COLUMNS
): string {
  const lClean = left.trim();
  const rClean = right.trim();

  if (!rClean) {
    return lClean.length > totalWidth ? lClean.substring(0, totalWidth) : lClean;
  }
  if (!lClean) {
    return rClean.padStart(totalWidth, " ").substring(0, totalWidth);
  }

  // If both fit with at least 1 space
  if (lClean.length + 1 + rClean.length <= totalWidth) {
    const spacesNeeded = totalWidth - lClean.length - rClean.length;
    return lClean + " ".repeat(spacesNeeded) + rClean;
  }

  // If they fit exactly with 0 spaces
  if (lClean.length + rClean.length === totalWidth) {
    return lClean + rClean;
  }

  // If they exceed, place left on line 1, right on line 2 (right-aligned)
  const lLine = lClean.length > totalWidth ? lClean.substring(0, totalWidth) : lClean;
  const rLine =
    rClean.length > totalWidth ? rClean.substring(0, totalWidth) : rClean.padStart(totalWidth, " ");
  return `${lLine}\n${rLine}`;
}

/**
 * Three-column line for item rows: Name (15 chars) | Qty (7 chars) | Amount (10 chars)
 */
export function padItemRow(
  name: string,
  qty: string,
  amount: string,
  totalWidth: number = THERMAL_58MM_COLUMNS
): string[] {
  const amtCol = amount.padStart(10, " ").substring(0, 10);
  const qtyCol = qty.padStart(7, " ").substring(0, 7);
  const nameWidth = totalWidth - 17; // 32 - 17 = 15 chars

  const nameLines = wrapText(name, nameWidth);
  const rows: string[] = [];

  // First line carries name + qty + amount
  const firstLineName = (nameLines[0] || "").padEnd(nameWidth, " ");
  rows.push(firstLineName + qtyCol + amtCol);

  // Subsequent lines carry just the wrapped name
  for (let i = 1; i < nameLines.length; i++) {
    rows.push(nameLines[i].padEnd(totalWidth, " "));
  }

  return rows;
}

/**
 * Repeated divider line
 */
export function divider(char: string = "-", totalWidth: number = THERMAL_58MM_COLUMNS): string {
  return char.repeat(totalWidth).substring(0, totalWidth);
}

// ---------------------------------------------------------------------------
// PLAIN-TEXT THERMAL PREVIEW GENERATOR
// ---------------------------------------------------------------------------

/**
 * Generates an exact 32-column plain text receipt preview string.
 * Supports 'gst_pakka' and 'estimate' tracks.
 * Includes store GSTIN/license line, Raju Sharma Rs 246 + Rs 94 = Rs 340 ledger summary,
 * and truncated SHA-256 hash stamp.
 */
export function formatReceiptPreview(
  data: ReceiptPrintData = getDefaultReceiptData(),
  columnWidth: number = THERMAL_58MM_COLUMNS
): string {
  const lines: string[] = [];
  const isPakka = data.track === "gst_pakka";

  // 1. Top Decorative Bar
  lines.push(divider("=", columnWidth));

  // 2. Store Header
  if (data.storeName && data.storeName.trim()) {
    for (const nameLine of wrapText(data.storeName.toUpperCase(), columnWidth)) {
      lines.push(centerText(nameLine, columnWidth));
    }
  }

  if (data.address && data.address.trim()) {
    for (const addrLine of wrapText(data.address, columnWidth)) {
      lines.push(centerText(addrLine, columnWidth));
    }
  }

  // Store GSTIN & License Lines (omit missing IDs)
  if (isPakka && data.gstin && data.gstin.trim()) {
    lines.push(centerText(`GSTIN: ${data.gstin.trim()}`, columnWidth));
  }
  if (data.drugLicenseNo && data.drugLicenseNo.trim()) {
    lines.push(centerText(`DL: ${data.drugLicenseNo.trim()}`, columnWidth));
  }
  if (data.fssaiNo && data.fssaiNo.trim()) {
    lines.push(centerText(`FSSAI: ${data.fssaiNo.trim()}`, columnWidth));
  }
  if (data.bisId && data.bisId.trim()) {
    lines.push(centerText(`BIS ID: ${data.bisId.trim()}`, columnWidth));
  }

  if (data.phone && data.phone.trim()) {
    lines.push(centerText(`Ph: ${data.phone.trim()}`, columnWidth));
  }

  // 3. Track-Specific Banner
  lines.push(divider("-", columnWidth));
  if (isPakka) {
    lines.push(centerText("TAX INVOICE - ORIGINAL", columnWidth));
    lines.push(centerText("FOR RECIPIENT (GST PAKKA)", columnWidth));
  } else {
    lines.push(centerText("ESTIMATE SLIP - KACCHA KHATA", columnWidth));
    lines.push(centerText("NOT A GST TAX INVOICE", columnWidth));
  }
  lines.push(divider("-", columnWidth));

  // 4. Receipt Metadata
  lines.push(`Bill: #${data.receiptId}`);
  if (data.createdAt) {
    lines.push(padColumns("Date:", data.createdAt, columnWidth));
  }
  lines.push(`Customer: ${data.customerName}`);
  lines.push(padColumns("Account:", "Udhaar (Khata)", columnWidth));
  if (data.customerPhone) {
    lines.push(padColumns("Phone:", data.customerPhone, columnWidth));
  }

  // 5. Line Items Header
  lines.push(divider("-", columnWidth));
  lines.push(padItemRow("ITEM", "QTY", "AMOUNT", columnWidth)[0]);
  lines.push(divider("-", columnWidth));

  // 6. Line Items Table
  for (const item of data.items) {
    const itemAmountRs = `Rs ${(item.amount_paise / 100).toFixed(2)}`;
    const itemRows = padItemRow(item.name, item.qty_display, itemAmountRs, columnWidth);
    for (const row of itemRows) {
      lines.push(row);
    }

    // Optional batch / HSN details
    const metaParts: string[] = [];
    if (isPakka && item.hsn) metaParts.push(`HSN:${item.hsn}`);
    if (item.batch) metaParts.push(`B:${item.batch}`);
    if (item.rate_note) metaParts.push(item.rate_note);

    if (metaParts.length > 0) {
      const metaStr = "  " + metaParts.join(" ");
      for (const metaLine of wrapText(metaStr, columnWidth)) {
        lines.push(metaLine);
      }
    }
  }

  // 7. Totals & Raju Sharma Rs 246 + Rs 94 = Rs 340 Ledger Summary
  lines.push(divider("-", columnWidth));

  const subtotalRs = `Rs ${(data.subtotalPaise / 100).toFixed(2)}`;
  lines.push(padColumns(`Subtotal (${data.items.length} items)`, subtotalRs, columnWidth));

  if (isPakka) {
    const calculatedGstPaise = data.gstPaise ?? Math.round(data.subtotalPaise * 0.05);
    const gstRs = `Rs ${(calculatedGstPaise / 100).toFixed(2)}`;
    lines.push(padColumns("GST (2.5% CGST+SGST)", gstRs, columnWidth));
  }

  const prevDueRs = `Rs ${(data.prevDuePaise / 100).toFixed(2)}`;
  const todayBillRs = `Rs ${(data.todayBillPaise / 100).toFixed(2)}`;
  const totalDueRs = `Rs ${(data.totalDuePaise / 100).toFixed(2)}`;

  lines.push(padColumns("Previous Udhaar:", prevDueRs, columnWidth));
  lines.push(padColumns("Today's Bill:", todayBillRs, columnWidth));
  lines.push(divider("-", columnWidth));
  lines.push(padColumns("TOTAL DUE (KHATA):", totalDueRs, columnWidth));

  // Dynamic ledger reconciliation summary formula
  const formulaStr = `${formatRsCompact(data.prevDuePaise)} + ${formatRsCompact(data.todayBillPaise)} = ${formatRsCompact(data.totalDuePaise)}`;
  lines.push(centerText(formulaStr, columnWidth));
  lines.push(centerText("Prev Due + Today Bill = Total", columnWidth));

  // 8. Truncated Cryptographic SHA-256 Hash Stamp
  lines.push(divider("=", columnWidth));
  lines.push(centerText("SHA-256 AUDIT STAMP", columnWidth));
  const shortHash = (data.eventHash || "00000000").substring(0, 8);
  lines.push(centerText(`HEAD HASH: ${shortHash}`, columnWidth));
  const truncatedHash = (data.eventHash || "0000000000000000").substring(0, 16) + "...";
  lines.push(centerText(`SIG: ${truncatedHash}`, columnWidth));
  if (data.ledgerSeqId) {
    lines.push(
      padColumns(
        `SEQ: #${data.ledgerSeqId}`,
        data.deviceKey ? `DEV: ${data.deviceKey}` : "SQLITE WAL",
        columnWidth
      )
    );
  }

  // 9. Footer
  lines.push(divider("-", columnWidth));
  lines.push(centerText("Shukriya! Dobara Padhaarein.", columnWidth));
  lines.push(centerText("VyaparVoice Edge POS (58mm)", columnWidth));
  lines.push(divider("=", columnWidth));

  // Strict invariant: verify no line exceeds columnWidth
  return lines
    .join("\n")
    .split("\n")
    .map((line) => (line.length > columnWidth ? line.substring(0, columnWidth) : line))
    .join("\n");
}

// ---------------------------------------------------------------------------
// BINARY ESC/POS BYTE ARRAY GENERATOR
// ---------------------------------------------------------------------------

/**
 * Concatenates multiple Uint8Array instances into a single buffer.
 */
export function concatByteArrays(...arrays: (Uint8Array | number[])[]): Uint8Array {
  const normalized = arrays.map((arr) => (arr instanceof Uint8Array ? arr : new Uint8Array(arr)));
  const totalLength = normalized.reduce((acc, curr) => acc + curr.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const arr of normalized) {
    result.set(arr, offset);
    offset += arr.length;
  }
  return result;
}

/**
 * Encodes ASCII / Latin text into a byte array.
 * Replaces currency symbol with 'Rs' for robust 7-bit thermal printer compatibility.
 */
export function encodeAsciiText(text: string): Uint8Array {
  const safeText = text.replace(/₹/g, "Rs ");
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(safeText);
  }
  const buf = new Uint8Array(safeText.length);
  for (let i = 0; i < safeText.length; i++) {
    buf[i] = safeText.charCodeAt(i) & 0xff;
  }
  return buf;
}

/**
 * Generates raw ESC/POS binary byte stream for 58mm thermal printers.
 * Begins with INIT ([0x1B, 0x40]) and ends with FEED + CUT ([0x1D, 0x56]).
 */
export function generateEscPosBytes(
  data: ReceiptPrintData = getDefaultReceiptData(),
  columnWidth: number = THERMAL_58MM_COLUMNS
): Uint8Array {
  const chunks: Uint8Array[] = [];

  // 1. Initialize printer
  chunks.push(ESCPOS_COMMANDS.INIT);

  // 2. Centered Store Name in Bold Double-Height
  chunks.push(ESCPOS_COMMANDS.ALIGN_CENTER);
  if (data.storeName && data.storeName.trim()) {
    chunks.push(ESCPOS_COMMANDS.BOLD_ON);
    chunks.push(ESCPOS_COMMANDS.FONT_DOUBLE_HEIGHT);
    chunks.push(encodeAsciiText(data.storeName.toUpperCase() + "\n"));
    chunks.push(ESCPOS_COMMANDS.FONT_NORMAL);
    chunks.push(ESCPOS_COMMANDS.BOLD_OFF);
  }

  // 3. Store Address & License (omit missing IDs)
  if (data.address && data.address.trim()) {
    chunks.push(encodeAsciiText(data.address.trim() + "\n"));
  }
  if (data.track === "gst_pakka" && data.gstin && data.gstin.trim()) {
    chunks.push(encodeAsciiText(`GSTIN: ${data.gstin.trim()}\n`));
  }
  if (data.drugLicenseNo && data.drugLicenseNo.trim()) {
    chunks.push(encodeAsciiText(`DL: ${data.drugLicenseNo.trim()}\n`));
  }
  if (data.fssaiNo && data.fssaiNo.trim()) {
    chunks.push(encodeAsciiText(`FSSAI: ${data.fssaiNo.trim()}\n`));
  }
  if (data.bisId && data.bisId.trim()) {
    chunks.push(encodeAsciiText(`BIS ID: ${data.bisId.trim()}\n`));
  }
  if (data.phone && data.phone.trim()) {
    chunks.push(encodeAsciiText(`Ph: ${data.phone.trim()}\n`));
  }

  // 4. Track Banner
  chunks.push(encodeAsciiText(divider("=", columnWidth) + "\n"));
  chunks.push(ESCPOS_COMMANDS.BOLD_ON);
  if (data.track === "gst_pakka") {
    chunks.push(encodeAsciiText("TAX INVOICE - ORIGINAL\n"));
  } else {
    chunks.push(encodeAsciiText("ESTIMATE SLIP - KACCHA KHATA\n"));
    chunks.push(encodeAsciiText("NOT A GST TAX INVOICE\n"));
  }
  chunks.push(ESCPOS_COMMANDS.BOLD_OFF);
  chunks.push(encodeAsciiText(divider("=", columnWidth) + "\n"));

  // 5. Left Aligned Bill Info & Items
  chunks.push(ESCPOS_COMMANDS.ALIGN_LEFT);
  chunks.push(encodeAsciiText(`Bill: #${data.receiptId}\n`));
  if (data.createdAt) {
    chunks.push(encodeAsciiText(padColumns("Date:", data.createdAt, columnWidth) + "\n"));
  }
  chunks.push(encodeAsciiText(`Customer: ${data.customerName}\n`));
  chunks.push(encodeAsciiText(padColumns("Account:", "Udhaar (Khata)", columnWidth) + "\n"));

  chunks.push(encodeAsciiText(divider("-", columnWidth) + "\n"));
  chunks.push(encodeAsciiText(padItemRow("ITEM", "QTY", "AMOUNT", columnWidth)[0] + "\n"));
  chunks.push(encodeAsciiText(divider("-", columnWidth) + "\n"));

  for (const item of data.items) {
    const itemAmountRs = `Rs ${(item.amount_paise / 100).toFixed(2)}`;
    const itemRows = padItemRow(item.name, item.qty_display, itemAmountRs, columnWidth);
    for (const row of itemRows) {
      chunks.push(encodeAsciiText(row + "\n"));
    }
  }

  // 6. Totals and Ledger Reconciliation
  chunks.push(encodeAsciiText(divider("-", columnWidth) + "\n"));
  const subtotalRs = `Rs ${(data.subtotalPaise / 100).toFixed(2)}`;
  chunks.push(encodeAsciiText(padColumns(`Subtotal (${data.items.length})`, subtotalRs, columnWidth) + "\n"));

  if (data.track === "gst_pakka") {
    const gstPaise = data.gstPaise ?? Math.round(data.subtotalPaise * 0.05);
    const gstRs = `Rs ${(gstPaise / 100).toFixed(2)}`;
    chunks.push(encodeAsciiText(padColumns("GST (5%)", gstRs, columnWidth) + "\n"));
  }

  const prevDueRs = `Rs ${(data.prevDuePaise / 100).toFixed(2)}`;
  const todayBillRs = `Rs ${(data.todayBillPaise / 100).toFixed(2)}`;
  const totalDueRs = `Rs ${(data.totalDuePaise / 100).toFixed(2)}`;

  chunks.push(encodeAsciiText(padColumns("Prev Udhaar:", prevDueRs, columnWidth) + "\n"));
  chunks.push(encodeAsciiText(padColumns("Today's Bill:", todayBillRs, columnWidth) + "\n"));

  chunks.push(encodeAsciiText(divider("-", columnWidth) + "\n"));
  chunks.push(ESCPOS_COMMANDS.BOLD_ON);
  chunks.push(encodeAsciiText(padColumns("TOTAL DUE:", totalDueRs, columnWidth) + "\n"));

  chunks.push(ESCPOS_COMMANDS.ALIGN_CENTER);
  chunks.push(
    encodeAsciiText(
      `${formatRsCompact(data.prevDuePaise)} + ${formatRsCompact(data.todayBillPaise)} = ${formatRsCompact(data.totalDuePaise)}\n`
    )
  );
  chunks.push(ESCPOS_COMMANDS.BOLD_OFF);

  // 7. Truncated SHA-256 Hash
  chunks.push(encodeAsciiText(divider("=", columnWidth) + "\n"));
  chunks.push(encodeAsciiText("SHA-256 AUDIT STAMP\n"));
  const shortHash = (data.eventHash || "00000000").substring(0, 8);
  chunks.push(encodeAsciiText(`HEAD HASH: ${shortHash}\n`));
  const truncatedHash = (data.eventHash || "0000000000000000").substring(0, 16) + "...";
  chunks.push(encodeAsciiText(`SIG: ${truncatedHash}\n`));
  if (data.ledgerSeqId) {
    const devPart = data.deviceKey ? ` | DEV: ${data.deviceKey}` : "";
    chunks.push(encodeAsciiText(`SEQ: #${data.ledgerSeqId}${devPart}\n`));
  }

  // 8. Footer & Paper Cut
  chunks.push(encodeAsciiText(divider("-", columnWidth) + "\n"));
  chunks.push(encodeAsciiText("Shukriya! Dobara Padhaarein.\n"));
  chunks.push(encodeAsciiText("VyaparVoice Edge POS\n"));
  chunks.push(encodeAsciiText("\n\n\n")); // Feed lines before cut

  // Feed & Cut Paper
  chunks.push(ESCPOS_COMMANDS.FEED_3_LINES);
  chunks.push(ESCPOS_COMMANDS.CUT_FEED);

  return concatByteArrays(...chunks);
}

// ---------------------------------------------------------------------------
// WEB BLUETOOTH & FALLBACK DOWNLOAD LOGIC
// ---------------------------------------------------------------------------

export interface BluetoothPrintResult {
  success: boolean;
  mode: "bluetooth" | "fallback_download" | "fallback_preview";
  message: string;
  bytesSent?: number;
}

/**
 * Checks whether Web Bluetooth API is accessible in current execution environment.
 */
export function isWebBluetoothAvailable(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "bluetooth" in navigator &&
    typeof (navigator as unknown as { bluetooth?: { requestDevice: unknown } }).bluetooth?.requestDevice ===
      "function"
  );
}

/**
 * Client-side download fallback for receipt preview text or ESC/POS binary file.
 */
export function downloadReceiptSlipFallback(
  data: ReceiptPrintData = getDefaultReceiptData(),
  format: "txt" | "bin" = "txt"
): { filename: string; blob: Blob; triggered: boolean } {
  let blob: Blob;
  let filename: string;

  if (format === "bin") {
    const bytes = generateEscPosBytes(data);
    blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/octet-stream" });
    filename = `receipt_${data.receiptId}_escpos.bin`;
  } else {
    const text = formatReceiptPreview(data);
    blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    filename = `receipt_${data.receiptId}_preview.txt`;
  }

  let triggered = false;
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      triggered = true;
    } catch {
      triggered = false;
    }
  }

  return { filename, blob, triggered };
}

/**
 * Dispatches thermal print via Web Bluetooth (Standard Bluetooth Printer UUID 0x18F0),
 * falling back automatically to pure client-side downloadable receipt when unavailable.
 */
export async function printViaBluetooth(
  data: ReceiptPrintData = getDefaultReceiptData(),
  options?: { fallbackToDownload?: boolean }
): Promise<BluetoothPrintResult> {
  const fallback = options?.fallbackToDownload ?? true;

  // Environment check: if Web Bluetooth is unavailable, trigger clean download fallback
  if (!isWebBluetoothAvailable()) {
    if (fallback) {
      const { filename } = downloadReceiptSlipFallback(data, "txt");
      return {
        success: true,
        mode: "fallback_download",
        message: `Web Bluetooth unavailable in this browser. Fallback thermal slip downloaded (${filename}).`,
      };
    }
    return {
      success: false,
      mode: "fallback_preview",
      message: "Web Bluetooth is not supported in this browser.",
    };
  }

  try {
    const rawNavigator = navigator as unknown as {
      bluetooth: {
        requestDevice: (opts: unknown) => Promise<{
          gatt?: {
            connect: () => Promise<{
              getPrimaryService: (uuid: string) => Promise<{
                getCharacteristic: (uuid: string) => Promise<{
                  writeValue: (buf: BufferSource) => Promise<void>;
                }>;
              }>;
            }>;
          };
        }>;
      };
    };

    // Standard Bluetooth ESC/POS printer service & characteristic
    const PRINTER_SERVICE_UUID = "000018f0-0000-1000-8000-00805f9b34fb";
    const PRINTER_CHAR_UUID = "00002af1-0000-1000-8000-00805f9b34fb";

    const device = await rawNavigator.bluetooth.requestDevice({
      filters: [{ services: [PRINTER_SERVICE_UUID] }],
      optionalServices: [PRINTER_SERVICE_UUID, "49535343-fe7d-4ae5-8fa9-9fafd205e455"],
    });

    if (!device.gatt) {
      throw new Error("GATT server unavailable on selected device");
    }

    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(PRINTER_SERVICE_UUID);
    const characteristic = await service.getCharacteristic(PRINTER_CHAR_UUID);

    const bytes = generateEscPosBytes(data);
    await characteristic.writeValue(bytes.buffer as ArrayBuffer);

    return {
      success: true,
      mode: "bluetooth",
      message: `Successfully printed ${bytes.length} bytes to thermal printer.`,
      bytesSent: bytes.length,
    };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    if (fallback) {
      downloadReceiptSlipFallback(data, "txt");
      return {
        success: true,
        mode: "fallback_download",
        message: `Bluetooth printing skipped (${errorMsg}). Offline receipt slip downloaded.`,
      };
    }
    return {
      success: false,
      mode: "fallback_preview",
      message: `Bluetooth printing failed: ${errorMsg}`,
    };
  }
}
