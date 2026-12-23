"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import {
  printViaBluetooth,
  downloadReceiptSlipFallback,
  type ReceiptPrintData,
} from "@/lib/escposFormatter";
import { DEMO_RAJU_SHARMA_RECEIPT, isDemoMode } from "@/lib/demoFixtures";
import { downloadDataUrl, renderReceiptToDataUrl } from "@/lib/receiptImage";

export type ReceiptTrack = "gst_pakka" | "estimate";

export interface ReceiptItem {
  name: string;
  hsn?: string;
  batch?: string;
  qty_display: string;
  rate_note?: string;
  amount_paise: number;
}

export interface ThermalReceiptCardProps {
  receiptId?: string;
  storeName?: string;
  address?: string;
  gstin?: string;
  fssaiNo?: string;
  drugLicenseNo?: string;
  bisId?: string;
  phone?: string;
  customerName?: string;
  paymentMode?: string;
  isPendingSync?: boolean;
  items?: ReceiptItem[];
  subtotalPaise?: number;
  gstPaise?: number;
  prevDuePaise?: number;
  todayBillPaise?: number;
  totalDuePaise?: number;
  ledgerSeqId?: number;
  eventHash?: string;
  deviceKey?: string;
  createdAt?: string;
  initialTrack?: ReceiptTrack;
  autoPrint?: boolean;
  onWhatsAppBill?: () => void;
  onBluetoothPrint?: () => void;
  className?: string;
}

export function ThermalReceiptCard({
  receiptId: receiptIdProp,
  storeName: storeNameProp,
  address: addressProp,
  gstin: gstinProp,
  fssaiNo: fssaiNoProp,
  drugLicenseNo: drugLicenseNoProp,
  bisId: bisIdProp,
  phone: phoneProp,
  customerName: customerNameProp,
  paymentMode: paymentModeProp,
  isPendingSync = false,
  items: itemsProp,
  subtotalPaise: subtotalPaiseProp,
  gstPaise: gstPaiseProp,
  prevDuePaise: prevDuePaiseProp,
  todayBillPaise: todayBillPaiseProp,
  totalDuePaise: totalDuePaiseProp,
  ledgerSeqId: ledgerSeqIdProp,
  eventHash: eventHashProp,
  deviceKey: deviceKeyProp,
  createdAt: createdAtProp,
  initialTrack,
  autoPrint = false,
  onWhatsAppBill,
  onBluetoothPrint,
  className,
}: ThermalReceiptCardProps) {
  const demo = isDemoMode() ? DEMO_RAJU_SHARMA_RECEIPT : null;

  const receiptId = receiptIdProp ?? demo?.receiptId ?? "";
  const storeName = storeNameProp ?? demo?.storeName ?? "";
  const address = addressProp ?? demo?.address ?? "";
  const gstin = gstinProp ?? demo?.gstin ?? "";
  const fssaiNo = fssaiNoProp ?? demo?.fssaiNo ?? "";
  const drugLicenseNo = drugLicenseNoProp ?? demo?.drugLicenseNo ?? "";
  const bisId = bisIdProp ?? demo?.bisId ?? "";
  const phone = phoneProp ?? demo?.phone ?? "";
  const customerName = customerNameProp ?? demo?.customerName ?? "";
  const items = itemsProp ?? demo?.items ?? [];
  const subtotalPaise = subtotalPaiseProp ?? demo?.subtotalPaise ?? 0;
  const prevDuePaise = prevDuePaiseProp ?? demo?.prevDuePaise ?? 0;
  const todayBillPaise = todayBillPaiseProp ?? demo?.todayBillPaise ?? 0;
  const totalDuePaise = totalDuePaiseProp ?? demo?.totalDuePaise ?? 0;
  const ledgerSeqId = ledgerSeqIdProp ?? demo?.ledgerSeqId;
  const eventHash = eventHashProp ?? demo?.eventHash ?? "";
  const deviceKey = deviceKeyProp ?? demo?.deviceKey ?? "";
  const createdAt = createdAtProp ?? demo?.createdAt ?? "";

  const [track, setTrack] = React.useState<ReceiptTrack>(
    initialTrack ?? demo?.track ?? "estimate"
  );
  React.useEffect(() => {
    if (initialTrack) {
      setTrack(initialTrack);
    }
  }, [receiptId, initialTrack]);
  const [isPrinting, setIsPrinting] = React.useState(false);
  const [previewImageUrl, setPreviewImageUrl] = React.useState<string | null>(null);
  const autoPrintedReceiptIdRef = React.useRef<string | null>(null);

  const isPakka = track === "gst_pakka";

  const subtotalRs = (subtotalPaise / 100).toFixed(2);
  const prevDueRs = (prevDuePaise / 100).toFixed(2);
  const todayBillRs = (todayBillPaise / 100).toFixed(2);
  const totalDueRs = (totalDuePaise / 100).toFixed(2);

  const gstPaise = isPakka
    ? gstPaiseProp !== undefined && track === initialTrack
      ? gstPaiseProp
      : Math.round(subtotalPaise * 0.05)
    : 0;
  const gstRs = (gstPaise / 100).toFixed(2);
  const isUdhaarAccount =
    paymentModeProp === "udhaar" || (!paymentModeProp && (prevDuePaise > 0 || totalDuePaise > 0));

  const receiptPrintData: ReceiptPrintData = {
    receiptId,
    storeName,
    address: address || undefined,
    gstin: gstin || undefined,
    fssaiNo: fssaiNo || undefined,
    drugLicenseNo: drugLicenseNo || undefined,
    bisId: bisId || undefined,
    phone: phone || undefined,
    customerName,
    track,
    items,
    subtotalPaise,
    gstPaise: isPakka ? gstPaise : undefined,
    prevDuePaise,
    todayBillPaise,
    totalDuePaise,
    ledgerSeqId,
    eventHash,
    deviceKey: deviceKey || undefined,
    createdAt: createdAt || undefined,
  };

  const handleWhatsApp = () => {
    onWhatsAppBill?.();
    const invoiceType = isPakka ? "Pakka GST Tax Invoice" : "Estimate Voucher";
    const msg =
      `*${storeName || "VyaparVoice POS"}*\n${invoiceType} #${receiptId}\n` +
      (customerName ? `Customer: ${customerName}\n` : "") +
      (createdAt ? `Date: ${createdAt}\n` : "") +
      `\nToday's Bill: Rs ${todayBillRs}\nPrevious Udhaar: Rs ${prevDueRs}\n*TOTAL DUE: Rs ${totalDueRs}*\n\n` +
      `Ledger Hash: ${eventHash.substring(0, 16)}...\nShukriya! Dobara Padhaarein.`;
    const waUrl = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    if (typeof window !== "undefined") {
      window.open(waUrl, "_blank", "noopener,noreferrer");
    }
  };

  const escapeHtml = (val: string) =>
    val
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const printReceiptInIframe = React.useCallback(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;

    const itemRows = items
      .map((it) => {
        const amt = (it.amount_paise / 100).toFixed(2);
        const meta = [
          it.hsn ? `HSN:${escapeHtml(it.hsn)}` : "",
          it.batch ? `Batch:${escapeHtml(it.batch)}` : "",
          it.rate_note ? escapeHtml(it.rate_note) : "",
        ]
          .filter(Boolean)
          .join(" | ");
        return `
          <tr>
            <td class="item-name">${escapeHtml(it.name)}${meta ? `<div class="item-meta">${meta}</div>` : ""}</td>
            <td class="num">${escapeHtml(it.qty_display)}</td>
            <td class="num">&#8377;${amt}</td>
          </tr>
        `;
      })
      .join("");

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Bill #${escapeHtml(receiptId)}</title>
  <style>
    @page { size: 80mm auto; margin: 4mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 4mm;
      width: 72mm;
      font-family: "Courier New", Courier, monospace;
      font-size: 11px;
      line-height: 1.35;
      color: #000;
      background: #fff;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .shop { font-size: 14px; font-weight: 700; text-transform: uppercase; margin-bottom: 2px; }
    .meta { font-size: 10px; }
    .dash { border-top: 1px dashed #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; margin: 2px 0; }
    .title-box { border: 1px solid #000; padding: 3px 4px; text-align: center; font-weight: 700; font-size: 10px; margin: 5px 0; }
    table { width: 100%; border-collapse: collapse; margin: 4px 0; }
    th { text-align: left; font-size: 10px; border-bottom: 1px dashed #000; padding-bottom: 3px; }
    th.num, td.num { text-align: right; white-space: nowrap; vertical-align: top; }
    td { padding: 3px 0; vertical-align: top; }
    .item-name { padding-right: 4px; }
    .item-meta { font-size: 9px; color: #333; }
    .total-row { font-size: 13px; font-weight: 700; border-top: 1px solid #000; border-bottom: 1px solid #000; padding: 4px 0; margin: 4px 0; }
    .audit { font-size: 9px; word-break: break-all; margin-top: 4px; }
  </style>
</head>
<body>
  <div class="center">
    <div class="shop">${escapeHtml(storeName || "VyaparVoice Retail POS")}</div>
    ${address ? `<div class="meta">${escapeHtml(address)}</div>` : ""}
    ${gstin ? `<div class="meta">GSTIN: ${escapeHtml(gstin)}</div>` : ""}
    ${fssaiNo ? `<div class="meta">FSSAI: ${escapeHtml(fssaiNo)}</div>` : ""}
    ${drugLicenseNo ? `<div class="meta">DL: ${escapeHtml(drugLicenseNo)}</div>` : ""}
    ${phone ? `<div class="meta">Ph: ${escapeHtml(phone)}</div>` : ""}
  </div>
  <div class="dash"></div>
  <div class="row"><span>Bill: #${escapeHtml(receiptId)}</span><span>${escapeHtml(createdAt ? createdAt.slice(0, 19).replace("T", " ") : "")}</span></div>
  ${customerName ? `<div class="row"><span>Customer: ${escapeHtml(customerName)}</span><span></span></div>` : ""}
  <div class="title-box">${isPakka ? "TAX INVOICE &bull; ORIGINAL FOR RECIPIENT" : "KACCHA ESTIMATE SLIP"}</div>
  <table>
    <thead>
      <tr>
        <th>ITEM</th>
        <th class="num">QTY</th>
        <th class="num">AMT</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows}
    </tbody>
  </table>
  <div class="dash"></div>
  <div class="row"><span>Subtotal (${items.length} items)</span><span>&#8377;${subtotalRs}</span></div>
  ${isPakka ? `<div class="row"><span>GST (CGST 2.5% + SGST 2.5%)</span><span>&#8377;${gstRs}</span></div>` : ""}
  <div class="row"><span>Prev Udhaar</span><span>&#8377;${prevDueRs}</span></div>
  <div class="row bold"><span>Current Bill</span><span>&#8377;${todayBillRs}</span></div>
  <div class="row total-row"><span>TOTAL DUE</span><span>&#8377;${totalDueRs}</span></div>
  ${eventHash ? `<div class="audit"><div>AUDIT: SHA-256 ${ledgerSeqId !== undefined ? `(SQLITE #${ledgerSeqId})` : ""}</div><div>HEAD: ${escapeHtml(eventHash.slice(0, 16))}</div></div>` : ""}
  <div class="dash"></div>
  <div class="center meta">
    <div class="bold">Shukriya! Dobara Padhaarein.</div>
    <div>Powered by VyaparVoice Edge POS</div>
  </div>
</body>
</html>`;

    const existing = document.getElementById("vyaparvoice-print-frame");
    if (existing) existing.remove();

    const iframe = document.createElement("iframe");
    iframe.id = "vyaparvoice-print-frame";
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      iframe.remove();
      window.print();
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Ignore print dialog errors
      }
      setTimeout(() => {
        iframe.remove();
      }, 1500);
    }, 100);
  }, [
    address,
    createdAt,
    customerName,
    drugLicenseNo,
    eventHash,
    fssaiNo,
    gstRs,
    gstin,
    isPakka,
    items,
    ledgerSeqId,
    phone,
    prevDueRs,
    receiptId,
    storeName,
    subtotalRs,
    todayBillRs,
    totalDueRs,
  ]);

  const handlePrint = React.useCallback(async () => {
    setIsPrinting(true);
    try {
      const dataUrl = renderReceiptToDataUrl({
        receiptId: receiptPrintData.receiptId,
        storeName: receiptPrintData.storeName,
        city: receiptPrintData.city,
        address: receiptPrintData.address,
        gstin: receiptPrintData.gstin,
        fssaiNo: receiptPrintData.fssaiNo,
        drugLicenseNo: receiptPrintData.drugLicenseNo,
        bisId: receiptPrintData.bisId,
        phone: receiptPrintData.phone,
        customerName: receiptPrintData.customerName,
        customerPhone: receiptPrintData.customerPhone,
        track: isPakka ? "gst_pakka" : "estimate",
        items: items.map((item) => ({
          name: item.name,
          qty_display: item.qty_display,
          amount_paise: item.amount_paise,
          hsn: item.hsn,
          batch: item.batch,
          rate_note: item.rate_note,
        })),
        subtotalPaise: Math.round((Number(subtotalRs) || 0) * 100),
        gstPaise: Math.round((Number(gstRs) || 0) * 100),
        prevDuePaise: Math.round((Number(prevDueRs) || 0) * 100),
        todayBillPaise: Math.round((Number(todayBillRs) || 0) * 100),
        totalDuePaise: Math.round((Number(totalDueRs) || 0) * 100),
        ledgerSeqId: receiptPrintData.ledgerSeqId,
        eventHash: receiptPrintData.eventHash,
        createdAt: receiptPrintData.createdAt,
      });
      setPreviewImageUrl(dataUrl);
    } catch {
      try {
        downloadReceiptSlipFallback(receiptPrintData, "txt");
      } catch {
        // Ignore fallback errors
      }
    } finally {
      onBluetoothPrint?.();
      setIsPrinting(false);
    }
  }, [isPakka, items, subtotalRs, gstRs, prevDueRs, todayBillRs, totalDueRs, receiptPrintData, onBluetoothPrint]);

  React.useEffect(() => {
    if (!autoPrint) return;
    const printKey = receiptId || "__default__";
    if (autoPrintedReceiptIdRef.current === printKey) return;
    autoPrintedReceiptIdRef.current = printKey;

    const timer = setTimeout(() => {
      handlePrint();
    }, 350);
    return () => clearTimeout(timer);
  }, [autoPrint, receiptId, handlePrint]);

  return (
    <div
      className={cn(
        "rounded-t-2xl bg-white text-neutral-900 shadow-lg border border-neutral-200 overflow-hidden font-sans",
        className
      )}
      data-testid="thermal-receipt-card"
    >
      {/* Top Banner: Real Digital GST Thermal Invoice Header */}
      <div className="no-print bg-primary/5 border-b border-dashed border-neutral-300 p-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <svg
            className="w-4 h-4 text-primary"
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
          <span className="text-xs font-bold text-primary tracking-wide">
            Thermal Voucher Output
          </span>
        </div>
        {isPendingSync ? (
          <span className="font-mono text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-bold">
            PENDING SYNC
          </span>
        ) : (
          <span className="font-mono text-[10px] bg-secondary/15 text-secondary px-2 py-0.5 rounded-full font-bold">
            140ms SQLITE SYNCED
          </span>
        )}
      </div>

      <div className="p-4 space-y-3.5">
        {/* Dual-Track Toggle: Pakka GST Invoice vs Estimate Slip */}
        <div className="flex items-center justify-center">
          <div
            role="tablist"
            aria-label="Receipt track mode"
            className="inline-flex p-1 rounded-xl bg-neutral-100 border border-neutral-300 shadow-inner"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isPakka}
              onClick={() => setTrack("gst_pakka")}
              className={cn(
                "min-h-[44px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all duration-base cursor-pointer",
                isPakka
                  ? "bg-primary text-white shadow-sm"
                  : "text-neutral-600 hover:text-neutral-900"
              )}
            >
              Pakka GST Invoice
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isPakka}
              onClick={() => setTrack("estimate")}
              className={cn(
                "min-h-[44px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all duration-base cursor-pointer",
                !isPakka
                  ? "bg-primary text-white shadow-sm"
                  : "text-neutral-600 hover:text-neutral-900"
              )}
            >
              Estimate Slip
            </button>
          </div>
        </div>

        {/* Store Header & Licensing Details */}
        <div className="text-center space-y-1 pb-2 border-b border-dashed border-neutral-300">
          <div className="w-8 h-8 rounded-full bg-primary/10 text-primary mx-auto flex items-center justify-center font-bold text-xs">
            <svg
              className="w-4 h-4"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
              />
            </svg>
          </div>
          {storeName && (
            <h2 className="text-base font-bold tracking-tight text-primary">
              {storeName}
            </h2>
          )}
          {address && (
            <p className="text-xs text-neutral-600 leading-snug">
              {address}
            </p>
          )}
          {(gstin || drugLicenseNo || fssaiNo || bisId || phone) && (
            <div className="flex items-center justify-center gap-2 text-[11px] text-neutral-500 font-mono flex-wrap">
              {isPakka && gstin && <span>{`GSTIN: ${gstin}`}</span>}
              {drugLicenseNo && <span>{`DL: ${drugLicenseNo}`}</span>}
              {fssaiNo && <span>{`FSSAI: ${fssaiNo}`}</span>}
              {bisId && <span>{`BIS: ${bisId}`}</span>}
              {phone && <span>{`Ph: ${phone}`}</span>}
            </div>
          )}
          <div className="pt-1 flex items-center justify-between text-xs text-neutral-600 font-mono">
            <span>{receiptId ? `Bill: #${receiptId}` : "Bill"}</span>
            {createdAt && <span>{createdAt}</span>}
          </div>
          {customerName && (
            <div className="text-left text-xs text-neutral-800 font-semibold pt-0.5">
              Customer: <span className="text-primary font-bold">{customerName}</span>{" "}
              {isUdhaarAccount
                ? "(Udhaar Account)"
                : paymentModeProp
                  ? `(${paymentModeProp.toUpperCase()})`
                  : ""}
            </div>
          )}
        </div>

        {/* Track-Specific Header Notice */}
        {isPakka ? (
          <div className="p-2 rounded bg-primary/5 text-primary text-[11px] font-mono text-center font-semibold border border-primary/15">
            TAX INVOICE • ORIGINAL FOR RECIPIENT
          </div>
        ) : (
          <div className="p-2 rounded bg-amber-50 text-amber-800 text-[11px] font-mono text-center font-semibold border border-amber-200">
            ESTIMATE SLIP • KACCHA KHATA VOUCHER
          </div>
        )}

        {/* Itemized Line Items Table */}
        <div className="space-y-1.5 pt-1">
          <div className="grid grid-cols-12 text-[11px] font-bold text-neutral-500 pb-1 border-b border-neutral-200 uppercase font-mono">
            <span className="col-span-6">Item</span>
            <span className="col-span-3 text-center">Qty</span>
            <span className="col-span-3 text-right">Amount</span>
          </div>

          <div className="divide-y divide-dashed divide-neutral-200 text-xs">
            {items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 py-1.5 items-start">
                <div className="col-span-6 pr-1">
                  <span className="font-semibold text-neutral-900 block leading-tight">
                    {item.name}
                  </span>
                  <div className="text-[10px] text-neutral-500 font-mono flex items-center gap-1">
                    {item.hsn && isPakka && <span>HSN: {item.hsn}</span>}
                    {item.batch && <span>Batch: {item.batch}</span>}
                    {item.rate_note && <span>{item.rate_note}</span>}
                  </div>
                </div>
                <div className="col-span-3 text-center font-mono text-neutral-700">
                  {item.qty_display}
                </div>
                <div className="col-span-3 text-right font-mono font-bold text-neutral-900">
                  {`₹${(item.amount_paise / 100).toFixed(2)}`}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Summary Totals & Reconciled Udhaar Balance */}
        <div className="rounded-xl bg-neutral-50 p-3 space-y-1.5 border border-neutral-200 text-xs">
          <div className="flex justify-between text-neutral-600 font-mono">
            <span>{`Subtotal (${items.length} items)`}</span>
            <span className="font-medium text-neutral-900">{`₹${subtotalRs}`}</span>
          </div>

          {isPakka && (
            <div className="flex justify-between text-neutral-600 font-mono">
              <span>{`GST (Included CGST 2.5% + SGST 2.5%)`}</span>
              <span className="font-medium text-neutral-900">{`₹${gstRs}`}</span>
            </div>
          )}

          <div className="flex justify-between text-neutral-600 font-mono">
            <span>Previous Udhaar Balance</span>
            <span className="font-medium text-neutral-900">{`₹${prevDueRs}`}</span>
          </div>

          <div className="flex justify-between text-neutral-600 font-mono">
            <span>{`Current Bill (#${receiptId})`}</span>
            <span className="font-bold text-primary">{`+ ₹${todayBillRs}`}</span>
          </div>

          {isUdhaarAccount ? (
            <div className="pt-2 border-t border-neutral-300 flex justify-between items-baseline">
              <div>
                <span className="text-sm font-bold text-primary block">
                  TOTAL DUE (KHATA)
                </span>
                <span className="font-mono text-[11px] font-bold text-error block">
                  {`Prev Due ₹${prevDueRs} + Today ₹${todayBillRs} = ₹${totalDueRs} Due`}
                </span>
              </div>
              <span className="font-mono text-xl font-bold text-error">
                {`₹${totalDueRs}`}
              </span>
            </div>
          ) : (
            <div className="pt-2 border-t border-neutral-300 flex justify-between items-baseline">
              <div>
                <span className="text-sm font-bold text-primary block">
                  {`TOTAL PAID (${(paymentModeProp || "CASH").toUpperCase()})`}
                </span>
              </div>
              <span className="font-mono text-xl font-bold text-secondary">
                {`₹${todayBillRs}`}
              </span>
            </div>
          )}
        </div>

        {/* Tamper-Proof Cryptographic Audit Verification */}
        <div className="rounded-lg bg-neutral-100 p-2.5 space-y-1 text-xs border border-neutral-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1 text-secondary font-bold text-[11px]">
              <svg
                className="w-3.5 h-3.5 text-secondary"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2.5}
                  d="M5 13l4 4L19 7"
                />
              </svg>
              <span>SHA-256 Hash-Chained Audit</span>
            </div>
            {ledgerSeqId !== undefined && (
              <span className="font-mono text-[10px] bg-white text-secondary px-1.5 py-0.5 rounded font-bold border border-secondary/20">
                {`SQLITE #${ledgerSeqId}`}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between text-[10px] text-neutral-600 font-mono bg-white p-1 rounded border border-neutral-200">
            <span className="font-bold text-neutral-500">HEAD HASH:</span>
            <span className="font-bold text-primary tracking-wider">{eventHash ? eventHash.slice(0, 8) : "--------"}</span>
          </div>

          <div className="p-1.5 rounded bg-white text-neutral-600 font-mono text-[10px] break-all leading-tight border border-neutral-200">
            <span className="text-neutral-400 font-bold">SIG: </span>
            {eventHash}
          </div>

          <div className="flex items-center justify-between text-[10px] text-neutral-500 font-mono pt-0.5">
            {deviceKey ? <span>{`Device Key: ${deviceKey}`}</span> : <span />}
            <span>Immutable Receipt Ledger</span>
          </div>
        </div>

        <div className="text-center py-1 text-neutral-500 text-xs">
          <p className="italic">&ldquo;Shukriya! Dobara Padhaarein.&rdquo;</p>
          <span className="font-mono text-[10px] text-neutral-400">
            Powered by VyaparVoice Edge POS
          </span>
        </div>

        {/* NON-FLOATING RECEIPT FOOTER ACTION BUTTONS (>= 44px height) */}
        <div className="no-print grid grid-cols-2 gap-2 pt-1 border-t border-dashed border-neutral-300">
          <button
            type="button"
            id="send-whatsapp-btn"
            onClick={handleWhatsApp}
            aria-label="Send WhatsApp Bill"
            className="min-h-[44px] py-2.5 px-3 rounded-xl bg-secondary text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm hover:bg-secondary/90 active:scale-95 transition-all cursor-pointer"
          >
            <svg
              className="w-4 h-4"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
              />
            </svg>
            <span>WhatsApp Bill</span>
          </button>

          <button
            type="button"
            id="thermal-print-btn"
            disabled={isPrinting}
            onClick={handlePrint}
            aria-label="View or Download Bill Image"
            className="min-h-[44px] py-2.5 px-3 rounded-xl bg-primary text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm hover:bg-primary/90 active:scale-95 transition-all cursor-pointer"
          >
            <svg
              className={cn("w-4 h-4", isPrinting && "animate-pulse")}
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
            <span>{isPrinting ? "Rendering..." : "View / Download Bill"}</span>
          </button>
        </div>
      </div>

      {/* Bill Image Preview Modal */}
      {previewImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Bill Image Preview"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewImageUrl(null)}
        >
          <div
            className="w-full max-w-sm bg-surface rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-text/10">
              <h3 className="text-sm font-bold text-text">Bill Preview</h3>
              <button
                type="button"
                onClick={() => setPreviewImageUrl(null)}
                className="text-xs font-semibold text-text/70 hover:text-text px-2 py-1 rounded cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="overflow-y-auto p-3 bg-slate-100 flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewImageUrl}
                alt="Bill Receipt"
                className="w-full h-auto rounded shadow-sm bg-white"
              />
            </div>
            <div className="p-3 border-t border-text/10 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const name = receiptId
                    ? `VyaparVoice_${receiptId}.png`
                    : "VyaparVoice_Bill.png";
                  downloadDataUrl(previewImageUrl, name);
                }}
                className="flex-1 min-h-[44px] rounded-lg bg-primary text-white font-bold text-xs cursor-pointer hover:bg-primary/90"
              >
                Download Image
              </button>
              <button
                type="button"
                onClick={() => setPreviewImageUrl(null)}
                className="min-h-[44px] px-4 rounded-lg border border-text/20 text-text font-semibold text-xs cursor-pointer hover:bg-text/5"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pure SVG Real Thermal Paper Serrated Zig-Zag Cut Edge */}
      <div className="no-print w-full h-4 relative -mb-0.5 overflow-hidden" aria-hidden="true">
        <svg
          className="absolute bottom-0 left-0 w-full h-4 text-background fill-current"
          preserveAspectRatio="none"
          viewBox="0 0 400 16"
        >
          <polygon points="0,16 10,0 20,16 30,0 40,16 50,0 60,16 70,0 80,16 90,0 100,16 110,0 120,16 130,0 140,16 150,0 160,16 170,0 180,16 190,0 200,16 210,0 220,16 230,0 240,16 250,0 260,16 270,0 280,16 290,0 300,16 310,0 320,16 330,0 340,16 350,0 360,16 370,0 380,16 390,0 400,16" />
        </svg>
      </div>
    </div>
  );
}
