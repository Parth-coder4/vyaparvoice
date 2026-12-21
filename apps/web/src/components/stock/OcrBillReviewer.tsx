"use client";

import * as React from "react";
import { apiClient } from "@/lib/apiClient";
import { incrementLocalStock, savePendingMutation } from "@/lib/dexieDb";
import { triggerAutoSync } from "@/lib/syncQueue";
import { usePosStore } from "@/store/posStore";
import { cn } from "@/lib/utils";
import { MASTER_SEED_SKUS, calculateBaseUnits } from "@/lib/fuzzyCatalog";
import { BlockScannerOverlay } from "@/components/stock/BlockScannerOverlay";

export type OcrEngineMode =
  | "gemini_vision"
  | "hf_rapidocr_fallback"
  | "hf_rapidocr_primary"
  | "demo_fallback"
  | "cloud"
  | "offline_fallback";

export interface GstSlabSummary {
  slab_pct: number | string;
  sgst_pct?: number | string;
  cgst_pct?: number | string;
  igst_pct?: number | string;
  row_count?: number;
  taxable_paise?: number;
  expected_sgst_paise?: number;
  expected_cgst_paise?: number;
  expected_igst_paise?: number;
  expected_total_gst_paise: number;
  printed_gst_paise?: number | null;
  passed?: boolean;
  note?: string | null;
}

export interface OcrItem {
  sku_id: string | null;
  sku_name: string;
  qty: number;
  unit: string;
  base_unit?: string | null;
  pack_unit?: string | null;
  pack?: string | null;
  pack_size?: number | null;
  price_basis_qty?: number | null;
  strength?: string | null;
  dosage_form?: string | null;
  mrp_paise?: number | null;
  cost_paise?: number | null;
  profit_paise?: number | null;
  margin_pct?: number | null;
  dis_pct?: number | null;
  rate_paise: number;
  line_total_paise: number;
  hsn_code?: string | null;
  gst_rate_bps?: number | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  spec?: string;
  warranty_months?: number;
  status?: "verified" | "needs_check" | "corrected";
  block_status?: "ok" | "needs_review";
  mismatch_reason?: string | null;
  suggested_fix_paise?: number | null;
  suggested_qty?: number | null;
  row_band?: string | null;
  hinglish_aliases?: string[];
  loose_breakdown?: string;
}

export interface OcrBillDraft {
  invoice_no: string;
  distributor_name: string;
  buyer_name?: string | null;
  invoice_date: string;
  due_date?: string | null;
  payment_mode?: string | null;
  gstin?: string | null;
  mode: string;
  engine_mode: OcrEngineMode;
  items: OcrItem[];
  total_paise: number;
  delta_paise: number;
  wholesale_cost_total_paise?: number | null;
  total_mrp_value_paise?: number | null;
  expected_profit_paise?: number | null;
  voice_note?: string | null;
  latency_ms?: number;
  template_hit?: boolean;
  tax_mode?: string;
  round_off_paise?: number;
  gst_slabs_summary?: GstSlabSummary[];
  reconciliation_passed?: boolean;
}

function formatRupees(paise: number, showDecimals = false): string {
  const value = paise / 100;
  return `₹${value.toLocaleString("en-IN", {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  })}`;
}

function getEngineBadge(engineMode: OcrEngineMode): {
  label: string;
  className: string;
} {
  if (engineMode === "gemini_vision" || engineMode === "cloud") {
    return {
      label: "Gemini Vision",
      className: "bg-secondary-container text-on-secondary-container border-secondary/30",
    };
  }
  if (engineMode === "hf_rapidocr_fallback" || engineMode === "hf_rapidocr_primary") {
    return {
      label: "Backup OCR",
      className: "bg-electrical/15 text-electrical border-electrical/30",
    };
  }
  return {
    label: "Demo",
    className: "bg-surface-container-high text-on-surface-variant border-outline-variant",
  };
}

function isRowNeedsReview(item: OcrItem): boolean {
  return item.block_status === "needs_review" || item.status === "needs_check";
}

export interface OcrBillReviewerProps {
  onCommitSuccess?: (res: any) => void;
  initialDraft?: OcrBillDraft | null;
}

export function OcrBillReviewer({ onCommitSuccess, initialDraft = null }: OcrBillReviewerProps) {
  const { activeMode, setActiveMode, toastOcr, addToast } = usePosStore();

  const [bill, setBill] = React.useState<OcrBillDraft | null>(initialDraft);
  const [isLoading, setIsLoading] = React.useState(false);
  const [isCommitting, setIsCommitting] = React.useState(false);
  const [isScannerOpen, setIsScannerOpen] = React.useState(false);
  const [voiceEditApplied, setVoiceEditApplied] = React.useState(false);
  const [activeVoiceRowIndex, setActiveVoiceRowIndex] = React.useState<number | null>(null);
  const [rowVoiceText, setRowVoiceText] = React.useState("");
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [committedResponse, setCommittedResponse] = React.useState<any | null>(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = React.useState<string | null>(null);
  const [lastImageB64, setLastImageB64] = React.useState<string | null>(null);

  const effectiveMode = (bill?.mode || activeMode || "kirana") as "kirana" | "medical" | "electrical";

  // Normalize API response into OcrBillDraft with block_status compatibility
  const normalizeDraft = React.useCallback((data: OcrBillDraft): OcrBillDraft => {
    const normalizedItems: OcrItem[] = (data.items || []).map((it) => {
      const needsReview = it.block_status === "needs_review" || it.status === "needs_check";
      return {
        ...it,
        block_status: it.block_status ?? (needsReview ? "needs_review" : "ok"),
        status:
          it.status ??
          (needsReview ? "needs_check" : data.delta_paise !== 0 ? "corrected" : "verified"),
      };
    });

    return {
      ...data,
      items: normalizedItems,
      reconciliation_passed: data.reconciliation_passed ?? true,
      gst_slabs_summary: data.gst_slabs_summary ?? [],
      round_off_paise: data.round_off_paise ?? 0,
    };
  }, []);

  // Call POST /api/v1/stock/ocr/parse
  const parseBillRequest = React.useCallback(
    async (payload: {
      capture_mode?: "single" | "block_by_block";
      image_b64?: string;
      blocks?: { header_b64: string; table_b64: string; footer_b64: string };
      demo_bill_id?: string;
      voice_correction?: string;
    }) => {
      setIsLoading(true);
      setErrorMsg(null);
      setCommittedResponse(null);

      try {
        const res = await apiClient.post<OcrBillDraft>("/api/v1/stock/ocr/parse", {
          mode: activeMode || "kirana",
          capture_mode: payload.capture_mode ?? "single",
          image_b64: payload.image_b64,
          blocks: payload.blocks,
          demo_bill_id: payload.demo_bill_id,
          voice_correction: payload.voice_correction,
        });

        if (res.data) {
          const normalized = normalizeDraft(res.data);
          setBill(normalized);
          if (
            normalized.mode &&
            normalized.mode !== activeMode &&
            ["kirana", "medical", "electrical"].includes(normalized.mode)
          ) {
            addToast({
              type: "info",
              title: `Bill Mode Detected: ${normalized.mode.toUpperCase()}`,
              message: `Auto-selected ${normalized.mode} mode from scanned HSN/items.`,
              duration: 4500,
            });
          }
          if (normalized.delta_paise !== 0) {
            setVoiceEditApplied(true);
          }
          setIsScannerOpen(false);
          setActiveVoiceRowIndex(null);
        }
      } catch (err: any) {
        const message =
          err?.message ||
          "Could not parse distributor bill. Please retake a clearer photo or check OCR API settings.";
        setErrorMsg(message);
        setIsScannerOpen(false);
        addToast({
          type: "error",
          title: "Bill Scan Failed",
          message,
          duration: 5000,
        });
      } finally {
        setIsLoading(false);
      }
    },
    [activeMode, addToast, normalizeDraft]
  );

  // BlockScannerOverlay handlers
  const handleScanFullBill = async (payload: {
    capture_mode: "single";
    image_b64: string;
    previewUrl: string;
  }) => {
    setUploadedPreviewUrl(payload.previewUrl);
    setLastImageB64(payload.image_b64);
    await parseBillRequest({
      capture_mode: "single",
      image_b64: payload.image_b64,
    });
  };

  const handleScanBlocks = async (payload: {
    capture_mode: "block_by_block";
    blocks: { header_b64: string; table_b64: string; footer_b64: string };
    previewUrl?: string;
  }) => {
    if (payload.previewUrl) {
      setUploadedPreviewUrl(payload.previewUrl);
    }
    await parseBillRequest({
      capture_mode: "block_by_block",
      blocks: payload.blocks,
    });
  };

  const handleLoadDemoBill = () => {
    setUploadedPreviewUrl(null);
    setLastImageB64(null);
    setVoiceEditApplied(false);
    void parseBillRequest({ demo_bill_id: "INV-8821" });
  };

  // 1-Tap "Apply Suggested Fix" for rows with suggested_fix_paise
  const handleApplySuggestedFix = (rowIndex: number) => {
    setBill((prev) => {
      if (!prev) return prev;
      const target = prev.items[rowIndex];
      if (!target || typeof target.suggested_fix_paise !== "number") return prev;

      const oldLineTotal = target.line_total_paise;
      const newLineTotal = target.suggested_fix_paise;
      const newQty =
        target.rate_paise > 0
          ? Math.max(1, Math.round(newLineTotal / target.rate_paise))
          : target.qty;
      const diff = newLineTotal - oldLineTotal;

      const updatedItems: OcrItem[] = prev.items.map((it, idx) =>
        idx === rowIndex
          ? {
              ...it,
              qty: newQty,
              line_total_paise: newLineTotal,
              block_status: "ok",
              status: "corrected",
              mismatch_reason: null,
              suggested_fix_paise: null,
              suggested_qty: null,
            }
          : it
      );

      const newTotal =
        updatedItems.reduce((sum, it) => sum + it.line_total_paise, 0) +
        (prev.round_off_paise || 0);
      const anyRemainingReview = updatedItems.some(isRowNeedsReview);

      return {
        ...prev,
        items: updatedItems,
        total_paise: newTotal,
        delta_paise: diff,
        reconciliation_passed: !anyRemainingReview,
        voice_note: `Applied suggested fix on ${target.sku_name} (${formatRupees(oldLineTotal)} -> ${formatRupees(newLineTotal)})`,
      };
    });
    setVoiceEditApplied(true);
  };

  // 1-Tap "Apply Suggested Qty" when reconciliation detects vertical Qty misalignment
  const handleApplySuggestedQty = (rowIndex: number) => {
    setBill((prev) => {
      if (!prev) return prev;
      const target = prev.items[rowIndex];
      if (!target || typeof target.suggested_qty !== "number" || target.suggested_qty <= 0) {
        return prev;
      }

      const oldQty = target.qty;
      const newQty = target.suggested_qty;
      const updatedItems: OcrItem[] = prev.items.map((it, idx) =>
        idx === rowIndex
          ? {
              ...it,
              qty: newQty,
              block_status: "ok",
              status: "corrected",
              mismatch_reason: null,
              suggested_fix_paise: null,
              suggested_qty: null,
            }
          : it
      );

      const anyRemainingReview = updatedItems.some(isRowNeedsReview);
      return {
        ...prev,
        items: updatedItems,
        reconciliation_passed: !anyRemainingReview,
        voice_note: `Aligned Qty on ${target.sku_name} (${oldQty} -> ${newQty})`,
      };
    });
    setVoiceEditApplied(true);
  };

  // Inline pack-size editor for tablet/capsule rows (especially blank Pack column like DICLORAN-A TAB)
  const handleUpdatePackSize = (rowIndex: number, rawVal: string) => {
    const parsed = Math.max(1, Math.min(200, Math.round(Number(rawVal) || 1)));
    setBill((prev) => {
      if (!prev) return prev;
      const updatedItems: OcrItem[] = prev.items.map((it, idx) =>
        idx === rowIndex
          ? {
              ...it,
              pack_size: parsed,
              price_basis_qty: parsed,
              base_unit: parsed > 1 ? "tab" : it.base_unit || "tab",
              pack_unit: parsed > 1 ? "strip" : it.pack_unit || "strip",
              unit: parsed > 1 ? "strip" : it.unit || "strip",
            }
          : it
      );
      return { ...prev, items: updatedItems };
    });
  };

  // Row-targeted Hinglish Voice Correction
  const handleOpenRowVoiceFix = (rowIndex: number, item: OcrItem) => {
    if (activeVoiceRowIndex === rowIndex) {
      setActiveVoiceRowIndex(null);
      return;
    }
    setActiveVoiceRowIndex(rowIndex);
    if (item.sku_name.toLowerCase().includes("parle")) {
      setRowVoiceText("Parle-G 10 peti nahi, 8 peti aaya hai");
    } else {
      setRowVoiceText(`${item.sku_name} ${item.qty} ${item.unit} verify karo`);
    }
  };

  const handleSubmitRowVoiceFix = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = rowVoiceText.trim();
    if (!clean || !bill) return;
    await parseBillRequest({
      capture_mode: "single",
      image_b64: lastImageB64 || undefined,
      voice_correction: clean,
    });
  };

  // Commit Verified Stock to Ledger via E10
  const handleCommitStock = async () => {
    if (!bill) return;
    setIsCommitting(true);
    setErrorMsg(null);

    const intakePayload = {
      source: "ocr",
      mode: effectiveMode,
      invoice_no: bill.invoice_no,
      distributor_name: bill.distributor_name,
      tax_mode: bill.tax_mode || "exclusive",
      items: bill.items.map((it) => {
        const cleanSkuId =
          it.sku_id && !/^SKU-OCR-\d+$/i.test(it.sku_id) ? it.sku_id : null;
        const unit = (it.unit || "pcs").trim() || "pcs";
        const baseUnit = (it.base_unit || unit).trim() || unit;
        const rawPackUnit = (it.pack_unit || "").trim();
        const packUnit = rawPackUnit && !/^\d+$/.test(rawPackUnit) ? rawPackUnit : baseUnit;
        const packSize =
          typeof it.pack_size === "number" && it.pack_size > 0 ? it.pack_size : 1;
        const priceBasisQty =
          typeof it.price_basis_qty === "number" && it.price_basis_qty >= 1
            ? it.price_basis_qty
            : packSize > 1
            ? Math.round(packSize)
            : 1;
        const ratePaise = Math.max(0, it.rate_paise || 0);
        const disPct =
          typeof it.dis_pct === "number" && it.dis_pct >= 0 ? it.dis_pct : 0;
        const costPaise =
          typeof it.cost_paise === "number" && it.cost_paise >= 0
            ? it.cost_paise
            : Math.round(ratePaise * (1 - disPct / 100));
        const hasConsumerMrp =
          typeof it.mrp_paise === "number" && it.mrp_paise > 0;
        return {
          sku_id: cleanSkuId,
          sku_name: it.sku_name,
          qty: Number(it.qty) > 0 ? Number(it.qty) : 1,
          unit,
          base_unit: baseUnit,
          pack_unit: packUnit,
          pack: it.pack ?? "",
          pack_size: packSize,
          price_basis_qty: priceBasisQty,
          strength: it.strength || null,
          dosage_form: it.dosage_form || null,
          batch_no: it.batch_no || "BAT-IN",
          expiry_date:
            it.expiry_date || (effectiveMode === "medical" ? "2027-12-31" : ""),
          hsn_code: it.hsn_code || "",
          gst_rate_bps:
            typeof it.gst_rate_bps === "number" && it.gst_rate_bps >= 0
              ? it.gst_rate_bps
              : 0,
          // Keep consumer MRP strictly separated from shop owner's wholesale rate/cost.
          mrp_paise: hasConsumerMrp ? it.mrp_paise : undefined,
          cost_paise: costPaise,
          rate_paise: ratePaise,
          dis_pct: disPct,
          ...(Array.isArray(it.hinglish_aliases) && it.hinglish_aliases.length > 0
            ? { hinglish_aliases: it.hinglish_aliases }
            : {}),
        };
      }),
    };

    try {
      const res = await apiClient.post<any>("/api/v1/stock/intake/commit", intakePayload);
      setCommittedResponse(res.data);
      setActiveMode(effectiveMode);

      const serverSkuIds: string[] = Array.isArray(res.data?.updated_sku_ids)
        ? res.data.updated_sku_ids
        : [];
      const localItems = intakePayload.items
        .map((it: any, idx: number) => {
          const resolvedId = it.sku_id || serverSkuIds[idx] || "";
          if (!resolvedId) return null;
          const sku = MASTER_SEED_SKUS.find((s) => s.sku_id === resolvedId);
          const qty = sku
            ? calculateBaseUnits({
                qty: it.qty,
                unit: it.unit,
                packUnit: sku.pack_unit || it.pack_unit,
                packSize: sku.pack_size || 1,
                baseUnit: sku.base_unit,
              }).baseQty
            : it.qty;
          return { sku_id: resolvedId, qty };
        })
        .filter((x): x is { sku_id: string; qty: number } => x !== null);
      if (localItems.length > 0) {
        await incrementLocalStock(localItems);
      }

      toastOcr({
        invoiceNo: bill.invoice_no,
        editNote:
          bill.voice_note ||
          `Committed ${bill.items.length} items (${formatRupees(bill.total_paise)})`,
        totalPaise: bill.total_paise,
      });

      if (onCommitSuccess) {
        onCommitSuccess(res.data);
      }
    } catch (err: any) {
      const isNetworkFailure =
        err?.isNetworkError === true ||
        err?.status === 0 ||
        (typeof navigator !== "undefined" && navigator.onLine === false);

      if (!isNetworkFailure) {
        const detailMessage =
          err?.message ||
          "Failed to commit bill to the SHA-256 ledger. Please review line items and try again.";
        setErrorMsg(detailMessage);
        addToast({
          type: "error",
          title: "Ledger Commit Failed",
          message: detailMessage,
          duration: 5000,
        });
        return;
      }

      const localItems = intakePayload.items
        .filter((it: any) => Boolean(it.sku_id))
        .map((it: any) => {
          const sku = MASTER_SEED_SKUS.find((s) => s.sku_id === it.sku_id);
          const qty = sku
            ? calculateBaseUnits({
                qty: it.qty,
                unit: it.unit,
                packUnit: sku.pack_unit || it.pack_unit,
                packSize: sku.pack_size || 1,
                baseUnit: sku.base_unit,
              }).baseQty
            : it.qty;
          return { sku_id: it.sku_id as string, qty };
        });
      if (localItems.length > 0) {
        await incrementLocalStock(localItems);
      }
      await savePendingMutation({
        type: "stock_intake",
        endpoint: "/api/v1/stock/intake/commit",
        payload: intakePayload,
      });
      triggerAutoSync(300);

      const offlineRes = {
        ledger_seq_id: "Offline-Local",
        event_hash: "Pending cloud sync",
      };
      setCommittedResponse(offlineRes);

      toastOcr({
        invoiceNo: bill.invoice_no,
        editNote: bill.voice_note
          ? `${bill.voice_note} (Saved Offline)`
          : "Saved offline, will auto-sync with online server",
        totalPaise: bill.total_paise,
      });

      if (onCommitSuccess) {
        onCommitSuccess(offlineRes);
      }
    } finally {
      setIsCommitting(false);
    }
  };

  if (!bill) {
    return (
      <div className="w-full space-y-4">
        {isScannerOpen ? (
          <BlockScannerOverlay
            mode={effectiveMode}
            isScanning={isLoading}
            onScanFullBill={handleScanFullBill}
            onScanBlocks={handleScanBlocks}
            onLoadDemoBill={handleLoadDemoBill}
            onClose={() => setIsScannerOpen(false)}
          />
        ) : (
          <div className="w-full rounded-xl border border-dashed border-outline-variant bg-surface-container-lowest p-6 text-center space-y-3 shadow-sm">
            <div className="mx-auto w-12 h-12 rounded-xl bg-surface-container flex items-center justify-center text-primary">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"
                />
              </svg>
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-on-surface">
                {isLoading ? "Parsing Distributor Bill..." : "No Bill Scanned Yet"}
              </h3>
              <p className="text-xs text-on-surface-variant">
                Capture or upload a real distributor GST invoice to extract Distributor, MRP, Cost, Pack Size, GST, and commit directly to your SHA-256 ledger.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsScannerOpen(true)}
              className="min-h-[44px] min-w-[44px] mx-auto px-5 py-2.5 rounded-xl bg-primary text-on-primary text-sm font-bold inline-flex items-center gap-2 hover:opacity-95 active:scale-95 transition-all"
            >
              <span>{isLoading ? "Scanning..." : "Scan Bill"}</span>
            </button>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            data-testid="ocr-commit-error"
            className="p-2.5 bg-error-container/40 border border-error text-error text-xs rounded-xl"
          >
            {errorMsg}
          </div>
        )}
      </div>
    );
  }

  const engineBadge = getEngineBadge(bill.engine_mode);
  const subTotalPaise = bill.items.reduce((sum, item) => sum + item.line_total_paise, 0);
  const roundOffPaise = bill.round_off_paise ?? 0;
  const isMathVerified = bill.reconciliation_passed !== false;
  const needsReviewCount = bill.items.filter(isRowNeedsReview).length;

  return (
    <div className="w-full space-y-4">
      {/* Scanner Launch Bar / Integrated BlockScannerOverlay */}
      {isScannerOpen ? (
        <BlockScannerOverlay
          mode={effectiveMode}
          isScanning={isLoading}
          onScanFullBill={handleScanFullBill}
          onScanBlocks={handleScanBlocks}
          onLoadDemoBill={handleLoadDemoBill}
          onClose={() => setIsScannerOpen(false)}
        />
      ) : (
        <div className="flex items-center justify-between gap-2 bg-surface-container-lowest rounded-xl p-2.5 border border-outline-variant shadow-sm">
          <div className="flex items-center gap-2 min-w-0">
            {uploadedPreviewUrl ? (
              <img
                src={uploadedPreviewUrl}
                alt="Scanned bill thumbnail"
                className="w-10 h-10 rounded-lg object-cover border border-outline-variant shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                  />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-bold text-on-surface truncate">
                {isLoading ? "Parsing Distributor Bill..." : "Smart Bill Scanner Ready"}
              </div>
              <div className="text-[11px] text-on-surface-variant truncate">
                1-Tap Full Scan or 3-Block Mode
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsScannerOpen(true)}
            className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-lg bg-primary text-on-primary text-xs font-bold flex items-center gap-1.5 hover:opacity-95 active:scale-95 transition-all shrink-0"
          >
            <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
              />
            </svg>
            <span>{isLoading ? "Scanning..." : "Scan Bill"}</span>
          </button>
        </div>
      )}

      {/* ZONE 1: HEADER CARD */}
      <section
        aria-label="Bill Header Audit"
        className="w-full bg-surface-container-lowest rounded-xl p-3.5 border border-outline-variant shadow-sm space-y-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
              Distributor
            </span>
            <h2 className="text-base font-bold text-on-surface leading-tight break-words">
              {bill.distributor_name || "Unknown Distributor"}
            </h2>
            {bill.gstin && (
              <p className="font-mono text-[11px] text-on-surface-variant mt-0.5">
                GSTIN: {bill.gstin}
              </p>
            )}
            {bill.buyer_name && (
              <p className="text-[11px] text-on-surface-variant mt-0.5 break-words">
                Buyer: {bill.buyer_name}
              </p>
            )}
          </div>

          <div className="text-right shrink-0">
            <div className="font-mono text-xs font-bold text-primary">
              {bill.invoice_no || "INV-DRAFT"}
            </div>
            <div className="font-mono text-[11px] text-on-surface-variant">
              {bill.invoice_date || "—"}
            </div>
          </div>
        </div>

        {/* Compact Provenance Badges */}
        <div className="flex items-center flex-wrap gap-1.5 pt-1 border-t border-surface-container-high">
          <span
            className={cn(
              "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border",
              engineBadge.className
            )}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-current" />
            {engineBadge.label}
          </span>

          {bill.template_hit === true && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/10 text-primary border border-primary/25">
              Template Matched
            </span>
          )}

          <div
            role="group"
            aria-label="Bill Store Mode"
            className="inline-flex items-center rounded-full bg-surface-container p-0.5 ml-auto border border-outline-variant/60"
          >
            {(["kirana", "medical", "electrical"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={effectiveMode === m}
                onClick={() =>
                  setBill((prev) => (prev ? { ...prev, mode: m } : prev))
                }
                className={cn(
                  "px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase transition-colors",
                  effectiveMode === m
                    ? m === "medical"
                      ? "bg-medical text-on-primary shadow-sm"
                      : m === "electrical"
                      ? "bg-electrical text-on-primary shadow-sm"
                      : "bg-primary text-on-primary shadow-sm"
                    : "text-on-surface-variant hover:text-on-surface"
                )}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ZONE 2: LINE-ITEMS CARD */}
      <section
        aria-label="Bill Line Items Audit"
        className="w-full bg-surface-container-lowest rounded-xl p-3.5 border border-outline-variant shadow-sm space-y-3"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-on-surface">
            Line Items ({bill.items.length})
          </h3>
          <span className="font-mono text-[11px] text-on-surface-variant">
            {effectiveMode === "medical"
              ? "Batch • Exp • Pack • GST"
              : effectiveMode === "electrical"
              ? "Spec • Warranty • GST"
              : "Peti • Pack • Batch • Exp"}
          </span>
        </div>

        <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-0.5">
          {bill.items.map((item, idx) => {
            const needsReview = isRowNeedsReview(item);
            const isCorrected = item.status === "corrected";
            const gstPct = item.gst_rate_bps ? `${(item.gst_rate_bps / 100).toFixed(0)}%` : "0%";
            const isVoiceRowOpen = activeVoiceRowIndex === idx;

            return (
              <div
                key={`${item.sku_id}-${idx}`}
                className={cn(
                  "rounded-xl p-3 border transition-all space-y-2.5",
                  needsReview
                    ? "border-2 border-electrical bg-electrical/5"
                    : isCorrected
                    ? "border-secondary bg-secondary-container/15"
                    : "border-outline-variant bg-surface-container-low"
                )}
              >
                {/* Row Header: Name + Line Total */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface-variant font-bold">
                        #{idx + 1}
                      </span>
                      {needsReview ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-electrical/20 text-electrical font-bold">
                          Needs Review
                        </span>
                      ) : isCorrected ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-secondary-container text-on-secondary-container font-bold">
                          Corrected
                        </span>
                      ) : (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-secondary-container/60 text-on-secondary-container font-bold">
                          Verified
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-on-surface leading-snug break-words flex items-center gap-1.5 flex-wrap">
                      {item.row_band && (
                        <span className="font-mono text-[9px] px-1 py-0.5 rounded bg-primary/10 text-primary font-bold">
                          {item.row_band}
                        </span>
                      )}
                      <span>{item.sku_name}</span>
                    </h4>
                    {(item.strength ||
                      (item.pack_size && item.pack_size > 1) ||
                      item.dosage_form === "tablet" ||
                      item.dosage_form === "capsule" ||
                      item.base_unit === "tab" ||
                      item.pack_unit === "strip") && (
                      <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                        {item.strength && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-primary/10 text-primary font-semibold">
                            Strength: {item.strength}
                          </span>
                        )}
                        {item.pack_size && item.pack_size > 1 && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-secondary-container/60 text-on-secondary-container font-semibold">
                            {item.pack_size}/strip • Stock +{item.qty * item.pack_size} {item.base_unit || "tab"}
                          </span>
                        )}
                        {(item.dosage_form === "tablet" ||
                          item.dosage_form === "capsule" ||
                          item.base_unit === "tab" ||
                          item.pack_unit === "strip") && (
                          <label className="inline-flex items-center gap-1 font-mono text-[10px] px-1.5 py-0.5 rounded border border-outline-variant bg-surface-container-lowest">
                            <span
                              className={
                                !item.pack_size || item.pack_size <= 1
                                  ? "text-electrical font-bold"
                                  : "text-on-surface-variant"
                              }
                            >
                              {!item.pack_size || item.pack_size <= 1 ? "Set/strip:" : "Tabs/strip:"}
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={200}
                              aria-label={`Units per strip for ${item.sku_name}`}
                              value={item.pack_size || 1}
                              onChange={(e) => handleUpdatePackSize(idx, e.target.value)}
                              className="w-11 bg-transparent font-bold text-on-surface text-center focus:outline-none"
                            />
                          </label>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    {typeof item.mrp_paise === "number" && item.mrp_paise > 0 ? (
                      <>
                        <div className="font-mono text-sm font-bold text-primary">
                          MRP {formatRupees(item.mrp_paise, true)}
                        </div>
                        <div className="font-mono text-[11px] text-on-surface-variant">
                          Cost {formatRupees(item.cost_paise ?? item.rate_paise, true)}/{item.unit || "pcs"}
                          {item.dis_pct && item.dis_pct > 0 ? ` (-${item.dis_pct}%)` : ""}
                        </div>
                        {typeof item.profit_paise === "number" && item.profit_paise > 0 && (
                          <div className="font-mono text-[10px] font-semibold text-secondary">
                            Profit +{formatRupees(item.profit_paise, true)}
                            {typeof item.margin_pct === "number" ? ` (${item.margin_pct.toFixed(1)}%)` : ""}
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="font-mono text-sm font-bold text-primary">
                          {formatRupees(item.line_total_paise)}
                        </div>
                        <div className="font-mono text-[11px] text-on-surface-variant">
                          @{formatRupees(item.rate_paise)}/{item.unit || "pcs"}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* Mode-Adaptive Columns */}
                {effectiveMode === "medical" ? (
                  <div className="grid grid-cols-4 gap-1.5 bg-surface-container-lowest p-2 rounded-lg border border-surface-container-high">
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        Batch
                      </span>
                      <span className="font-mono text-xs font-semibold text-on-surface">
                        {item.batch_no || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        Exp
                      </span>
                      <span className="font-mono text-xs font-semibold text-medical">
                        {item.expiry_date || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        Pack
                      </span>
                      <span className="font-mono text-xs font-semibold text-on-surface">
                        {item.qty} {item.pack_unit || item.unit}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        GST
                      </span>
                      <span className="font-mono text-xs font-semibold text-primary">
                        {gstPct}
                      </span>
                    </div>
                  </div>
                ) : effectiveMode === "electrical" ? (
                  <div className="grid grid-cols-3 gap-1.5 bg-surface-container-lowest p-2 rounded-lg border border-surface-container-high">
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        Spec
                      </span>
                      <span className="font-mono text-xs font-semibold text-on-surface truncate block">
                        {item.spec || `${item.qty} ${item.unit}`}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        Warranty
                      </span>
                      <span className="font-mono text-xs font-semibold text-electrical">
                        {item.warranty_months ? `${item.warranty_months}m` : "12m"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        GST
                      </span>
                      <span className="font-mono text-xs font-semibold text-primary">
                        {gstPct}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-4 gap-1.5 bg-surface-container-lowest p-2 rounded-lg border border-surface-container-high">
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        Peti
                      </span>
                      <span className="font-mono text-xs font-bold text-on-surface">
                        {item.qty} {item.unit}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        Pack
                      </span>
                      <span className="font-mono text-xs font-semibold text-on-surface">
                        {item.loose_breakdown || item.pack_unit || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        Batch
                      </span>
                      <span className="font-mono text-xs font-semibold text-primary">
                        {item.batch_no || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-on-surface-variant">
                        Exp
                      </span>
                      <span className="font-mono text-xs font-semibold text-secondary">
                        {item.expiry_date || "—"}
                      </span>
                    </div>
                  </div>
                )}

                {/* Mismatch Reason Banner */}
                {needsReview && item.mismatch_reason && (
                  <div className="flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-electrical/15 text-on-surface text-xs font-medium">
                    <svg
                      className="w-4 h-4 text-electrical shrink-0 mt-0.5"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                      />
                    </svg>
                    <span>{item.mismatch_reason}</span>
                  </div>
                )}

                {/* Row Action Buttons */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  {needsReview && typeof item.suggested_qty === "number" && item.suggested_qty > 0 && (
                    <button
                      type="button"
                      onClick={() => handleApplySuggestedQty(idx)}
                      className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg bg-primary text-on-primary text-xs font-bold flex items-center gap-1.5 shadow-sm hover:opacity-95 active:scale-95 transition-all"
                    >
                      <span>Apply Suggested Qty ({item.suggested_qty})</span>
                    </button>
                  )}

                  {needsReview && typeof item.suggested_fix_paise === "number" && (
                    <button
                      type="button"
                      onClick={() => handleApplySuggestedFix(idx)}
                      className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg bg-electrical text-white text-xs font-bold flex items-center gap-1.5 shadow-sm hover:opacity-95 active:scale-95 transition-all"
                    >
                      <span>
                        Apply Suggested Fix ({formatRupees(item.suggested_fix_paise)})
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleOpenRowVoiceFix(idx, item)}
                    aria-label={`Fix ${item.sku_name} by Voice`}
                    className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container text-primary text-xs font-bold flex items-center gap-1.5 transition-colors ml-auto"
                  >
                    <svg
                      className="w-4 h-4 text-secondary shrink-0"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"
                      />
                    </svg>
                    <span>Fix by Voice</span>
                  </button>
                </div>

                {/* Inline Hinglish Voice Correction Drawer for Target Row */}
                {isVoiceRowOpen && (
                  <form
                    onSubmit={handleSubmitRowVoiceFix}
                    className="flex items-center gap-2 pt-1 border-t border-outline-variant"
                  >
                    <input
                      type="text"
                      value={rowVoiceText}
                      onChange={(e) => setRowVoiceText(e.target.value)}
                      placeholder="e.g. Parle-G 10 peti nahi, 8 peti aaya hai"
                      className="flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant text-xs text-on-surface"
                    />
                    <button
                      type="submit"
                      disabled={isLoading}
                      className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg bg-secondary text-on-secondary text-xs font-bold shrink-0 disabled:opacity-50"
                    >
                      {isLoading ? "..." : "Apply"}
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ZONE 3: 3-WAY GST & FOOTER AUDIT CARD */}
      <section
        aria-label="3-Way GST and Footer Audit"
        className="w-full bg-surface-container-lowest rounded-xl p-3.5 border border-outline-variant shadow-sm space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-on-surface">
            3-Way GST &amp; Footer Audit
          </h3>
          <span
            className={cn(
              "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border",
              isMathVerified
                ? "bg-secondary-container text-on-secondary-container border-secondary/30"
                : "bg-electrical/15 text-electrical border-electrical/40"
            )}
          >
            {isMathVerified ? "3-Way Math Verified" : "Review Mismatch"}
          </span>
        </div>

        {/* Animated Rupee Delta Badge on Voice / Suggested Edits */}
        {(voiceEditApplied || bill.delta_paise !== 0) && (
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-secondary-container/30 border border-secondary/40 animate-pulse">
            <span className="text-xs font-bold text-on-secondary-container">
              Voice / Audit Delta
            </span>
            <span className="font-mono text-xs font-bold text-error bg-error-container px-2 py-0.5 rounded">
              {bill.delta_paise < 0
                ? `-Rs ${Math.abs(bill.delta_paise / 100).toLocaleString("en-IN")}`
                : `+Rs ${(bill.delta_paise / 100).toLocaleString("en-IN")}`}{" "}
              -&gt; Rs {(bill.total_paise / 100).toLocaleString("en-IN")}
            </span>
          </div>
        )}

        {/* Per-Slab GST Breakdown */}
        {bill.gst_slabs_summary && bill.gst_slabs_summary.length > 0 && (
          <div className="space-y-1.5 bg-surface-container-low p-2.5 rounded-lg">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
              GST Slab Breakdown
            </span>
            {bill.gst_slabs_summary.map((slab, i) => (
              <div
                key={`${slab.slab_pct}-${i}`}
                className="flex items-center justify-between text-xs font-mono"
              >
                <span className="text-on-surface font-semibold">
                  GST {slab.slab_pct}%
                  {slab.sgst_pct !== undefined && slab.cgst_pct !== undefined
                    ? ` (${slab.sgst_pct}% + ${slab.cgst_pct}%)`
                    : ""}
                </span>
                <span className="text-on-surface-variant">
                  {formatRupees(slab.expected_total_gst_paise, true)}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Subtotal, Round-Off, Grand Total */}
        <div className="space-y-1.5 text-xs border-t border-surface-container-high pt-2.5">
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant font-medium">Sub Total</span>
            <span className="font-mono font-semibold text-on-surface">
              {formatRupees(subTotalPaise, true)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant font-medium">Round-Off</span>
            <span className="font-mono font-semibold text-on-surface">
              {roundOffPaise >= 0 ? "+" : ""}
              {formatRupees(roundOffPaise, true)}
            </span>
          </div>
          <div className="flex items-center justify-between pt-1.5 border-t border-surface-container-high">
            <span className="text-sm font-bold text-on-surface">
              {bill.total_mrp_value_paise && bill.total_mrp_value_paise > 0
                ? "Wholesale Payable"
                : "Grand Total"}
            </span>
            <span className="font-mono text-base font-bold text-primary">
              {formatRupees(bill.total_paise, true)}
            </span>
          </div>
          {typeof bill.total_mrp_value_paise === "number" &&
            bill.total_mrp_value_paise > 0 && (
              <>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-on-surface-variant font-medium">
                    Retail Value (MRP Checkout)
                  </span>
                  <span className="font-mono font-bold text-on-surface">
                    {formatRupees(bill.total_mrp_value_paise, true)}
                  </span>
                </div>
                {typeof bill.expected_profit_paise === "number" && (
                  <div className="flex items-center justify-between">
                    <span className="text-secondary font-semibold">
                      Expected Consumer Profit
                    </span>
                    <span className="font-mono font-bold text-secondary">
                      +{formatRupees(bill.expected_profit_paise, true)}
                    </span>
                  </div>
                )}
              </>
            )}
        </div>

        {bill.voice_note && (
          <div className="px-2.5 py-1.5 rounded-lg bg-secondary-container/25 text-on-secondary-container text-[11px] font-medium">
            Note: {bill.voice_note}
          </div>
        )}
      </section>

      {/* Committed Confirmation Banner */}
      {committedResponse && (
        <div className="p-3 bg-secondary-container/30 border border-secondary rounded-xl text-on-secondary-container space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-sm text-secondary">
            <svg className="w-5 h-5 text-secondary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
            </svg>
            <span>Stock Committed to SHA-256 Ledger (Seq #{committedResponse.ledger_seq_id})</span>
          </div>
          <div className="font-mono text-[11px] text-on-surface-variant break-all">
            Event Hash: {committedResponse.event_hash}
          </div>
        </div>
      )}

      {/* Non-blocking Review Warning Banner */}
      {!committedResponse && needsReviewCount > 0 && (
        <div
          role="status"
          className="p-2.5 bg-electrical/10 border border-electrical/40 text-on-surface text-xs rounded-xl"
        >
          {needsReviewCount} row{needsReviewCount === 1 ? "" : "s"} flagged for review. You can apply a suggested fix above or confirm to commit to the ledger as-is.
        </div>
      )}

      {/* Error Banner */}
      {errorMsg && (
        <div
          role="alert"
          data-testid="ocr-commit-error"
          className="p-2.5 bg-error-container/40 border border-error text-error text-xs rounded-xl"
        >
          {errorMsg}
        </div>
      )}

      {/* Sticky Bottom Commit Dock */}
      <div className="w-full space-y-2 pt-1">
        <div className="grid grid-cols-12 gap-2">
          <button
            type="button"
            onClick={() => {
              setVoiceEditApplied(false);
              setCommittedResponse(null);
              setActiveVoiceRowIndex(null);
              setErrorMsg(null);
              setBill(null);
              setUploadedPreviewUrl(null);
              setLastImageB64(null);
              setIsScannerOpen(true);
              addToast({
                type: "info",
                title: "Scanner Ready",
                message: "Ready to re-scan distributor bill.",
                duration: 2500,
              });
            }}
            className="col-span-4 min-h-[48px] rounded-xl bg-surface-container-high text-on-surface text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all"
          >
            <svg className="w-4 h-4 text-on-surface" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            <span>Re-Scan</span>
          </button>

          <button
            type="button"
            disabled={isCommitting || !!committedResponse}
            onClick={handleCommitStock}
            className="col-span-8 min-h-[48px] rounded-xl bg-secondary text-on-secondary text-sm font-bold flex items-center justify-center gap-2 shadow-md active:scale-95 transition-all hover:bg-secondary-container hover:text-on-secondary-container disabled:opacity-50"
          >
            {isCommitting ? (
              <span className="flex items-center gap-2">
                <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
                <span>Committing...</span>
              </span>
            ) : committedResponse ? (
              <span className="flex items-center gap-1.5">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                </svg>
                <span>Committed to Ledger ✓</span>
              </span>
            ) : (
              <span>
                {needsReviewCount > 0 ? "Confirm & Commit to Ledger" : "Commit to Ledger"}
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export default OcrBillReviewer;
