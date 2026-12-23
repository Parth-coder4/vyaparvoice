export interface ReceiptImageItem {
  name: string;
  qty_display: string;
  amount_paise?: number;
  amount_rs?: number;
  hsn?: string;
  batch?: string;
  rate_note?: string;
}

export interface ReceiptImageData {
  receiptId?: string;
  storeName?: string;
  city?: string;
  address?: string;
  gstin?: string;
  fssaiNo?: string;
  drugLicenseNo?: string;
  bisId?: string;
  phone?: string;
  customerName?: string;
  customerPhone?: string;
  track?: "gst_pakka" | "estimate";
  items?: ReceiptImageItem[];
  subtotalPaise?: number;
  gstPaise?: number;
  prevDuePaise?: number;
  todayBillPaise?: number;
  totalDuePaise?: number;
  ledgerSeqId?: number;
  eventHash?: string;
  createdAt?: string;
}

function fmtRs(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

/**
 * Renders a crisp 384px-wide thermal receipt PNG (2x retina = 768px) using Canvas 2D.
 * Zero external dependencies — works 100% offline in Capacitor WebView & desktop browsers.
 */
export function renderReceiptToDataUrl(data: ReceiptImageData): string {
  const width = 420;
  const scale = 2;
  const padX = 24;
  const contentW = width - padX * 2;
  const items = data.items ?? [];

  const isPakka = data.track === "gst_pakka";
  const lineH = 20;

  // Estimate required height dynamically
  let estH = 390;
  estH += items.length * 30;
  if (data.gstin) estH += 18;
  if (data.fssaiNo) estH += 18;
  if (data.drugLicenseNo) estH += 18;
  if (data.bisId) estH += 18;
  if (data.address) estH += 18;
  if (data.phone) estH += 18;
  if (data.gstPaise && data.gstPaise > 0) estH += 22;
  if (data.eventHash) estH += 24;

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = estH * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }
  ctx.scale(scale, scale);

  // Paper background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, estH);

  const drawDashed = (yPos: number) => {
    ctx.save();
    ctx.strokeStyle = "#cbd5e1";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, yPos);
    ctx.lineTo(width - padX, yPos);
    ctx.stroke();
    ctx.restore();
  };

  let y = 30;

  // Store Header
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 18px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(data.storeName || "VyaparVoice Store", width / 2, y);
  y += 20;

  ctx.fillStyle = "#475569";
  ctx.font = "12px monospace";
  if (data.city) {
    ctx.fillText(data.city, width / 2, y);
    y += 16;
  }
  if (data.address) {
    ctx.fillText(data.address, width / 2, y);
    y += 16;
  }
  if (data.phone) {
    ctx.fillText(`Ph: ${data.phone}`, width / 2, y);
    y += 16;
  }
  if (data.gstin) {
    ctx.fillText(`GSTIN: ${data.gstin}`, width / 2, y);
    y += 16;
  }
  if (data.fssaiNo) {
    ctx.fillText(`FSSAI: ${data.fssaiNo}`, width / 2, y);
    y += 16;
  }
  if (data.drugLicenseNo) {
    ctx.fillText(`DL: ${data.drugLicenseNo}`, width / 2, y);
    y += 16;
  }
  if (data.bisId) {
    ctx.fillText(`BIS: ${data.bisId}`, width / 2, y);
    y += 16;
  }

  y += 6;
  // Track badge
  ctx.fillStyle = isPakka ? "#1a146b" : "#0f766e";
  ctx.font = "bold 11px monospace";
  ctx.fillText(isPakka ? "TAX INVOICE (PAKKA GST)" : "ESTIMATE / KACCHA SLIP", width / 2, y);
  y += 14;
  drawDashed(y);
  y += 20;

  // Meta rows (stacked so long Bill # UUID never overlaps Date/Time)
  ctx.textAlign = "left";
  ctx.fillStyle = "#334155";
  ctx.font = "11px monospace";
  if (data.receiptId) {
    const shortId =
      data.receiptId.length > 22
        ? `${data.receiptId.slice(0, 8)}…${data.receiptId.slice(-6)}`
        : data.receiptId;
    ctx.fillText(`Bill #: ${shortId}`, padX, y);
    y += 16;
  }
  const dateStr = data.createdAt
    ? new Date(data.createdAt).toLocaleString("en-IN")
    : new Date().toLocaleString("en-IN");
  ctx.fillText(`Date: ${dateStr}`, padX, y);
  y += 16;

  ctx.textAlign = "left";
  ctx.fillText(`Customer: ${data.customerName || "Walk-in"}`, padX, y);
  y += 16;
  if (data.customerPhone) {
    ctx.fillText(`Phone: ${data.customerPhone}`, padX, y);
    y += 16;
  }
  y += 4;
  drawDashed(y);
  y += 20;

  // Column header
  ctx.fillStyle = "#64748b";
  ctx.font = "bold 11px monospace";
  ctx.textAlign = "left";
  ctx.fillText("ITEM", padX, y);
  ctx.textAlign = "right";
  ctx.fillText("QTY", width - padX - 88, y);
  ctx.fillText("AMOUNT", width - padX, y);
  y += 8;
  drawDashed(y);
  y += 18;

  // Items
  ctx.font = "12px monospace";
  if (items.length === 0) {
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "center";
    ctx.fillText("(No items)", width / 2, y);
    y += lineH;
  } else {
    for (const item of items) {
      const amountPaise =
        item.amount_paise ?? (item.amount_rs != null ? Math.round(item.amount_rs * 100) : 0);
      ctx.fillStyle = "#0f172a";
      ctx.textAlign = "left";
      const label =
        item.name.length > 22 ? `${item.name.slice(0, 21)}…` : item.name;
      ctx.fillText(label, padX, y);
      ctx.textAlign = "right";
      ctx.fillText(item.qty_display || "", width - padX - 88, y);
      ctx.fillText(fmtRs(amountPaise), width - padX, y);
      y += 22;

      if (item.batch || item.rate_note) {
        ctx.fillStyle = "#64748b";
        ctx.font = "10px monospace";
        ctx.textAlign = "left";
        const sub = [item.batch ? `Batch: ${item.batch}` : "", item.rate_note || ""]
          .filter(Boolean)
          .join("  ");
        ctx.fillText(sub.slice(0, 44), padX + 4, y - 6);
        ctx.font = "12px monospace";
        y += 8;
      }
    }
  }

  y += 4;
  drawDashed(y);
  y += 20;

  // Totals
  const row = (label: string, val: string, bold = false) => {
    ctx.fillStyle = bold ? "#0f172a" : "#334155";
    ctx.font = bold ? "bold 13px monospace" : "12px monospace";
    ctx.textAlign = "left";
    ctx.fillText(label, padX, y);
    ctx.textAlign = "right";
    ctx.fillText(val, width - padX, y);
    y += bold ? 22 : 18;
  };

  row("Subtotal", fmtRs(data.subtotalPaise ?? 0));
  if (data.gstPaise && data.gstPaise > 0) {
    row("GST", fmtRs(data.gstPaise));
  }
  row("Today's Bill", fmtRs(data.todayBillPaise ?? data.subtotalPaise ?? 0), true);
  if ((data.prevDuePaise ?? 0) > 0) {
    row("Previous Due", fmtRs(data.prevDuePaise ?? 0));
  }
  row("Total Due", fmtRs(data.totalDuePaise ?? data.todayBillPaise ?? 0), true);

  y += 6;
  drawDashed(y);
  y += 20;

  ctx.textAlign = "center";
  ctx.fillStyle = "#475569";
  ctx.font = "11px monospace";
  ctx.fillText("Thank you for shopping with us!", width / 2, y);
  y += 16;
  if (data.eventHash) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "10px monospace";
    ctx.fillText(`Ref: ${data.eventHash.slice(0, 20)}`, width / 2, y);
  }

  // Ensure no unused variable warnings
  void contentW;

  return canvas.toDataURL("image/png");
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const androidBridge =
    typeof window !== "undefined"
      ? (
          window as unknown as {
            AndroidPrint?: {
              saveBillImage?: (dataUrl: string, name: string) => string;
            };
          }
        ).AndroidPrint
      : undefined;

  if (androidBridge && typeof androidBridge.saveBillImage === "function") {
    androidBridge.saveBillImage(dataUrl, filename);
    return;
  }

  // Website / desktop browser fallback — unchanged
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
