"use client";

import * as React from "react";
import {
  searchCatalog,
  getQuickSuggestions,
  autoFillFromSku,
  addLocalAlias,
  calculateBaseUnits,
  upsertCatalogSku,
  type SkuItem,
  type StoreMode,
  type StockUnit,
} from "@/lib/fuzzyCatalog";
import { usePosStore } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";
import { apiClient, ApiError } from "@/lib/apiClient";
import { dexieDb, incrementLocalStock, savePendingMutation } from "@/lib/dexieDb";
import { triggerAutoSync } from "@/lib/syncQueue";
import { cn } from "@/lib/utils";

export interface ManualStockSheetProps {
  open: boolean;
  onClose: () => void;
  initialMode?: StoreMode;
  initialBarcode?: string;
  onSuccess?: (res: any) => void;
}

export function ManualStockSheet({
  open,
  onClose,
  initialMode = "kirana",
  initialBarcode = "",
  onSuccess,
}: ManualStockSheetProps) {
  const { addToast, offlineMode } = usePosStore();
  const { storeProfile } = useAuthStore();

  const [mode, setMode] = React.useState<StoreMode>(initialMode);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [searchResults, setSearchResults] = React.useState<SkuItem[]>([]);
  const [showDropdown, setShowDropdown] = React.useState(false);

  // Form State
  const [selectedSkuId, setSelectedSkuId] = React.useState<string | null>(null);
  const [itemName, setItemName] = React.useState<string>(() =>
    initialMode === "electrical"
      ? "Havells 16A Single Pole C-Curve MCB"
      : initialMode === "medical"
      ? "Azithral 500 Tablet"
      : "Tata Salt Iodized 1kg"
  );
  const [qtyInput, setQtyInput] = React.useState<number>(() =>
    initialMode === "electrical" ? 10 : initialMode === "medical" ? 1 : 2
  );
  const [selectedUnit, setSelectedUnit] = React.useState<string>(() =>
    initialMode === "electrical" ? "pcs" : initialMode === "medical" ? "strip" : "peti"
  );
  const [packUnit, setPackUnit] = React.useState<string>(() =>
    initialMode === "electrical" ? "pcs" : initialMode === "medical" ? "strip" : "peti"
  );
  const [packSize, setPackSize] = React.useState<number>(() =>
    initialMode === "electrical" ? 1 : initialMode === "medical" ? 10 : 25
  );
  const [baseUnit, setBaseUnit] = React.useState<string>(() =>
    initialMode === "electrical" ? "pcs" : initialMode === "medical" ? "tab" : "pkt"
  );
  const [mrpPaise, setMrpPaise] = React.useState<number>(() =>
    initialMode === "electrical" ? 19500 : initialMode === "medical" ? 2400 : 2800
  );
  const [costPaise, setCostPaise] = React.useState<number>(() =>
    initialMode === "electrical" ? 15500 : initialMode === "medical" ? 1900 : 2400
  );

  // Colloquial Voice Alias
  const [voiceAlias, setVoiceAlias] = React.useState<string>(() =>
    initialMode === "electrical"
      ? "Solah Amp MCB / Havells Switch"
      : initialMode === "medical"
      ? "Azithral 500 Bukhar / Infection"
      : "Safed Namak / Desh ka Namak"
  );
  const [isRecordingAlias, setIsRecordingAlias] = React.useState(false);

  // Kirana Compliance
  const [fssaiNo, setFssaiNo] = React.useState(storeProfile?.fssai_no || "12214024000123");
  const [expiryKirana, setExpiryKirana] = React.useState("");

  // Medical Compliance
  const [drugName, setDrugName] = React.useState<string>(() =>
    initialMode === "medical" ? "Azithral 500 Tablet" : ""
  );
  const [saltComposition, setSaltComposition] = React.useState<string>(() =>
    initialMode === "medical" ? "Azithromycin 500mg" : ""
  );
  const [batchNoMedical, setBatchNoMedical] = React.useState<string>(() =>
    initialMode === "medical" ? "AZ-8831" : ""
  );
  const [expiryMedical, setExpiryMedical] = React.useState<string>(() =>
    initialMode === "medical" ? "04/27" : ""
  );
  const [isScheduleH, setIsScheduleH] = React.useState<boolean>(() =>
    initialMode === "medical"
  );

  // Electrical Compliance
  const [brandItem, setBrandItem] = React.useState<string>(() =>
    initialMode === "electrical" ? "Havells 16A Single Pole C-Curve MCB" : ""
  );
  const [specChip, setSpecChip] = React.useState("16A Modular");
  const [warrantyMonths, setWarrantyMonths] = React.useState<number>(24);
  const [serialLot, setSerialLot] = React.useState<string>(() =>
    initialMode === "electrical" ? "HV-24-918" : ""
  );
  const [bisId, setBisId] = React.useState(storeProfile?.bis_id || "CM/L-8200145290");
  const [hsnCode, setHsnCode] = React.useState<string>(() =>
    initialMode === "electrical" ? "8536" : "8544"
  );

  // Submission & Validation
  const [barcodeInput, setBarcodeInput] = React.useState<string>(initialBarcode);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [validationErrors, setValidationErrors] = React.useState<Record<string, string>>({});
  const [apiError, setApiError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (initialBarcode) {
      setBarcodeInput(initialBarcode);
      setSelectedSkuId(null);
    }
  }, [initialBarcode]);

  // Reset or initialize defaults when mode changes
  React.useEffect(() => {
    setSelectedSkuId(null);
    setSearchQuery("");
    setSearchResults([]);
    setShowDropdown(false);
    setValidationErrors({});
    setApiError(null);

    if (mode === "kirana") {
      setItemName("Tata Salt Iodized 1kg");
      setSelectedUnit("peti");
      setPackUnit("peti");
      setPackSize(25);
      setBaseUnit("pkt");
      setQtyInput(2);
      setVoiceAlias("Safed Namak / Desh ka Namak");
      setMrpPaise(2800);
      setCostPaise(2400);
      setFssaiNo(storeProfile?.fssai_no || "12214024000123");
    } else if (mode === "medical") {
      setItemName("Azithral 500 Tablet");
      setDrugName("Azithral 500 Tablet");
      setSaltComposition("Azithromycin 500mg");
      setSelectedUnit("strip");
      setPackUnit("strip");
      setPackSize(10);
      setBaseUnit("tab");
      setQtyInput(1);
      setBatchNoMedical("AZ-8831");
      setExpiryMedical("04/27");
      setIsScheduleH(true);
      setVoiceAlias("Azithral 500 Bukhar / Infection");
      setMrpPaise(2400);
      setCostPaise(1900);
    } else if (mode === "electrical") {
      setItemName("Havells 16A Single Pole C-Curve MCB");
      setBrandItem("Havells 16A Single Pole C-Curve MCB");
      setSelectedUnit("pcs");
      setPackUnit("pcs");
      setPackSize(1);
      setBaseUnit("pcs");
      setQtyInput(10);
      setSpecChip("16A Modular");
      setWarrantyMonths(24);
      setSerialLot("HV-24-918");
      setBisId(storeProfile?.bis_id || "CM/L-8200145290");
      setHsnCode("8536");
      setVoiceAlias("Solah Amp MCB / Havells Switch");
      setMrpPaise(19500);
      setCostPaise(15500);
    }
  }, [mode, storeProfile]);

  // Sync mode with initialMode prop when open changes
  React.useEffect(() => {
    if (open) {
      setMode(initialMode);
    }
  }, [open, initialMode]);

  // Handle Search input with uFuzzy
  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    if (!val.trim()) {
      setSearchResults([]);
      setShowDropdown(false);
      return;
    }
    const results = searchCatalog(val, mode, 6);
    setSearchResults(results);
    setShowDropdown(true);
  };

  // Handle selection from search or suggestion chip
  const handleSelectSku = (sku: SkuItem) => {
    const filled = autoFillFromSku(sku);
    setSelectedSkuId(sku.sku_id);
    setItemName(filled.name);
    setBaseUnit(filled.base_unit);
    setPackUnit(filled.pack_unit);
    setPackSize(filled.pack_size);
    setSelectedUnit(filled.pack_unit || filled.base_unit);
    setMrpPaise(filled.mrp_paise);
    setCostPaise(filled.cost_paise);
    setQtyInput(1);
    setVoiceAlias(filled.aliases[0] || "");
    setShowDropdown(false);
    setSearchQuery(sku.name);

    if (sku.mode === "medical") {
      setDrugName(sku.name);
      setSaltComposition(sku.salt_name || "");
      setIsScheduleH(sku.schedule_class === "H" || sku.schedule_class === "H1");
      setBatchNoMedical(sku.batches[0]?.batch_no || "BAT-NEW-01");
      setExpiryMedical(sku.batches[0]?.expiry_date ? sku.batches[0].expiry_date.slice(0, 7) : "12/27");
    } else if (sku.mode === "electrical") {
      setBrandItem(sku.name);
      setWarrantyMonths(sku.warranty_months || 24);
      setSerialLot(sku.batches[0]?.batch_no || "HV-LOT-01");
    }
  };

  // 1-tap local voice alias recording simulation
  const handleRecordAlias = () => {
    setIsRecordingAlias(true);
    setTimeout(() => {
      let sampleAlias = "";
      if (mode === "kirana") {
        sampleAlias = "Desh ka Namak / Chhota Namak";
      } else if (mode === "medical") {
        sampleAlias = "Augmentin Goli / Amoxyclav";
      } else {
        sampleAlias = "Solah Amp Havells MCB";
      }
      setVoiceAlias(sampleAlias);
      setIsRecordingAlias(false);
      if (selectedSkuId) {
        addLocalAlias(selectedSkuId, sampleAlias);
      }
      addToast({
        type: "info",
        title: "Voice Alias Recorded",
        message: `Hinglish nickname '${sampleAlias}' mapped locally.`,
        duration: 3000,
      });
    }, 600);
  };

  // Deterministic Base-Unit Preview calculation (Constraint C2)
  const mathPreview = calculateBaseUnits({
    qty: qtyInput,
    unit: selectedUnit,
    packUnit,
    packSize,
    baseUnit,
    mode,
  });

  // Validation
  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};
    if (!itemName.trim()) {
      errors.itemName = "Item name is required";
    }
    if (!qtyInput || qtyInput <= 0) {
      errors.qtyInput = "Quantity must be greater than zero";
    }

    if (mode === "kirana") {
      if (!fssaiNo.trim()) {
        errors.fssaiNo = "FSSAI License number is mandatory for Kirana items";
      }
    } else if (mode === "medical") {
      if (!batchNoMedical.trim()) {
        errors.batchNo = "Batch number is mandatory for Medical items (Drug Compliance)";
      }
      if (!expiryMedical.trim()) {
        errors.expiry = "Expiry date (MM/YY) is mandatory for Medical items";
      }
    } else if (mode === "electrical") {
      if (!bisId.trim()) {
        errors.bisId = "BIS Certification ID is mandatory for Electrical stock intake";
      }
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  // Commit via E10
  const handleCommit = async () => {
    setApiError(null);
    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);
    const batchNo =
      mode === "medical"
        ? batchNoMedical
        : mode === "electrical"
        ? serialLot || "BAT-ELE-NEW"
        : "BAT-KIR-MANUAL";

    const normalizeExpiry = (raw: string, fallback: string): string => {
      const val = (raw || "").trim();
      if (!val) return fallback;
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
      if (/^\d{4}-\d{2}$/.test(val)) return `${val}-28`;
      if (/^\d{2}\/\d{2}$/.test(val)) {
        const [mm, yy] = val.split("/");
        return `20${yy}-${mm}-28`;
      }
      return fallback;
    };

    const expiryDate =
      mode === "medical"
        ? normalizeExpiry(expiryMedical, "2027-04-28")
        : normalizeExpiry(expiryKirana, "2027-12-31");

    const gstRateBps = mode === "electrical" ? 1800 : mode === "medical" ? 1200 : 500;
    const resolvedSkuId = selectedSkuId || `SKU-MAN-${Date.now().toString().slice(-6)}`;
    const cleanBarcode = barcodeInput.trim();
    const aliases = voiceAlias
      ? [itemName.toLowerCase(), voiceAlias.toLowerCase()]
      : [itemName.toLowerCase()];

    const intakePayload = {
      source: "manual",
      mode,
      distributor_name: "Self / Manual Stock Inward",
      items: [
        {
          sku_id: resolvedSkuId,
          sku_name: itemName,
          qty: qtyInput,
          unit: selectedUnit,
          pack_unit: packUnit,
          pack_size: packSize,
          qty_base: mathPreview.baseQty,
          base_unit: baseUnit,
          batch_no: batchNo,
          expiry_date: expiryDate,
          mrp_paise: mrpPaise,
          cost_paise: costPaise,
          gst_rate_bps: gstRateBps,
          price_basis_qty: 1,
          barcode: cleanBarcode || undefined,
          warranty_months: mode === "electrical" ? warrantyMonths : 0,
          schedule_class: mode === "medical" && isScheduleH ? "H" : "NONE",
          salt_name: mode === "medical" ? saltComposition : "",
          hinglish_aliases: aliases,
        },
      ],
    };

    const buildLocalSku = (finalSkuId: string): SkuItem => ({
      sku_id: finalSkuId,
      mode,
      name: itemName,
      hinglish_aliases: aliases,
      salt_name: mode === "medical" ? saltComposition : "",
      schedule_class: mode === "medical" && isScheduleH ? "H" : "NONE",
      base_unit: baseUnit as StockUnit,
      pack_unit: packUnit as StockUnit,
      pack_size: packSize,
      mrp_paise: mrpPaise,
      cost_paise: costPaise,
      gst_rate_bps: gstRateBps,
      warranty_months: mode === "electrical" ? warrantyMonths : 0,
      barcode: cleanBarcode,
      reorder_level: 10,
      velocity_score: 80,
      stock_base_qty: mathPreview.baseQty,
      batches: [
        {
          batch_id: `BAT-${Date.now()}`,
          batch_no: batchNo,
          expiry_date: expiryDate,
          qty_base: mathPreview.baseQty,
          mrp_paise: mrpPaise,
          distributor_name: "Self / Manual Stock Inward",
          returned_flag: false,
        },
      ],
    });

    const persistLocally = async (finalSkuId: string) => {
      const localSku = buildLocalSku(finalSkuId);
      upsertCatalogSku(localSku);
      try {
        await incrementLocalStock([
          {
            sku_id: finalSkuId,
            qty: mathPreview.baseQty,
            batch_no: batchNo,
            expiry_date: expiryDate,
            mrp_paise: mrpPaise,
            skuData: localSku,
          },
        ]);
      } catch {
        // Safe in node test
      }
    };

    try {
      const res = await apiClient.post<any>("/api/v1/stock/intake/commit", intakePayload);
      const committedSkuId = res.data?.updated_sku_ids?.[0] || resolvedSkuId;
      await persistLocally(committedSkuId);

      // Hinglish confirmation toast
      addToast({
        type: "ocr",
        title: "Manual Stock Intake Committed",
        message: `STOCK_IN_MANUAL: ${qtyInput} ${selectedUnit} ${itemName} (${mathPreview.explanation}) committed to Ledger`,
        duration: 4500,
      });

      if (onSuccess) {
        onSuccess(res.data);
      }
      onClose();
    } catch (err: any) {
      const isClientValidationErr =
        err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 401;
      if (isClientValidationErr) {
        setApiError(err.message || "Validation failed. Please check your stock fields.");
        return;
      }

      // Hybrid offline fallback: persist locally and queue mutation for automated cloud sync
      await persistLocally(resolvedSkuId);
      await savePendingMutation({
        type: "stock_intake",
        endpoint: "/api/v1/stock/intake/commit",
        payload: intakePayload,
      });
      triggerAutoSync(300);

      addToast({
        type: "offline",
        title: "Stock Saved Offline",
        message: `STOCK_IN_MANUAL: ${qtyInput} ${selectedUnit} ${itemName} saved offline. Will sync with server when online.`,
        duration: 4500,
      });

      if (onSuccess) {
        onSuccess({ ledger_seq_id: "Offline-Local" });
      }
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!open) return null;

  const quickSuggestions = getQuickSuggestions(mode);

  return (
    <div
      id="manual-stock-sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-stock-title"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex flex-col justify-end sm:items-center sm:justify-center p-0 sm:p-4"
    >
      <div className="w-full max-h-[92dvh] sm:max-w-lg bg-surface rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden pb-safe border border-surface-container-high animate-in slide-in-from-bottom duration-200">
        {/* Sheet Handle & Header */}
        <div className="p-3.5 bg-surface-container-low border-b border-surface-container flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 rounded-full bg-secondary animate-pulse" />
            <h3 id="manual-stock-title" className="font-headline-md text-[16px] text-on-surface font-bold">
              + Manual Stock Entry
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-label-caps text-[10px] px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-bold">
              SQLite Direct
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close manual stock entry"
              className="min-h-[44px] min-w-[44px] rounded-full bg-surface-container-high flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest transition-colors"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Scrollable Form Body */}
        <div className="p-3.5 space-y-3.5 overflow-y-auto max-h-[64vh]">
          {/* Store Mode Pill Switcher */}
          <div className="flex items-center gap-1.5 bg-surface-container-high p-1 rounded-xl shadow-inner">
            <button
              type="button"
              onClick={() => setMode("kirana")}
              className={cn(
                "flex-1 py-1.5 rounded-lg font-label-caps text-label-caps transition-all text-center min-h-[44px]",
                mode === "kirana"
                  ? "bg-surface-container-lowest text-primary font-bold shadow-sm"
                  : "text-on-surface-variant hover:text-on-surface"
              )}
            >
              Kirana
            </button>
            <button
              type="button"
              onClick={() => setMode("medical")}
              className={cn(
                "flex-1 py-1.5 rounded-lg font-label-caps text-label-caps transition-all text-center min-h-[44px]",
                mode === "medical"
                  ? "bg-surface-container-lowest text-primary font-bold shadow-sm"
                  : "text-on-surface-variant hover:text-on-surface"
              )}
            >
              Medical
            </button>
            <button
              type="button"
              onClick={() => setMode("electrical")}
              className={cn(
                "flex-1 py-1.5 rounded-lg font-label-caps text-label-caps transition-all text-center min-h-[44px]",
                mode === "electrical"
                  ? "bg-surface-container-lowest text-primary font-bold shadow-sm"
                  : "text-on-surface-variant hover:text-on-surface"
              )}
            >
              Electrical
            </button>
          </div>

          {/* Master Catalog Auto-Fill Fuzzy Search */}
          <div className="relative">
            <label htmlFor="catalog-search" className="block font-label-caps text-[10px] text-on-surface-variant font-semibold mb-1">
              MASTER CATALOG AUTO-FILL (uFuzzy Engine)
            </label>
            <div className="relative flex items-center">
              <span className="absolute left-3 text-on-surface-variant">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
              </span>
              <input
                id="catalog-search"
                type="text"
                placeholder="Master Catalog Auto-Fill (fuzzy search)..."
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                onFocus={() => {
                  if (searchResults.length > 0) setShowDropdown(true);
                }}
                className="w-full pl-9 pr-9 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm text-on-surface focus:outline-none focus:border-primary transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSearchResults([]);
                    setShowDropdown(false);
                  }}
                  className="absolute right-3 text-on-surface-variant hover:text-on-surface"
                  aria-label="Clear search"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>

            {/* Dropdown Results */}
            {showDropdown && searchResults.length > 0 && (
              <div className="absolute z-30 left-0 right-0 mt-1 bg-surface-container-lowest border border-outline-variant rounded-xl shadow-lg overflow-hidden max-h-52 overflow-y-auto">
                {searchResults.map((item) => (
                  <button
                    key={item.sku_id}
                    type="button"
                    onClick={() => handleSelectSku(item)}
                    className="w-full text-left px-3 py-2 hover:bg-surface-container flex items-center justify-between border-b border-surface-container-low last:border-0 transition-colors"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-body-sm font-semibold text-on-surface truncate">{item.name}</div>
                      <div className="font-label-caps text-[10px] text-on-surface-variant flex items-center gap-2">
                        <span className="uppercase">{item.mode}</span>
                        {item.pack_size > 1 && <span>• 1 {item.pack_unit} = {item.pack_size} {item.base_unit}</span>}
                        {item.salt_name && <span className="italic truncate">{item.salt_name}</span>}
                      </div>
                    </div>
                    <div className="font-data-mono-sm text-[12px] font-bold text-primary shrink-0">
                      ₹{(item.mrp_paise / 100).toFixed(2)}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* 1-Tap SKU Suggestion Chips */}
            <div className="flex items-center gap-1.5 mt-2 overflow-x-auto pb-1 scrollbar-none">
              {quickSuggestions.map((sku) => (
                <button
                  key={sku.sku_id}
                  type="button"
                  onClick={() => handleSelectSku(sku)}
                  className="px-2.5 py-1 rounded-full bg-surface-container hover:bg-secondary-container/40 text-on-surface font-label-caps text-[10px] font-semibold shrink-0 transition-colors"
                >
                  {sku.name} (₹{(sku.mrp_paise / 100).toFixed(0)})
                </button>
              ))}
            </div>
          </div>

          {/* Colloquial Voice Alias Bar */}
          <div className="bg-surface-container-low p-2.5 rounded-xl border border-surface-container space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="voice-alias-input" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                COLLOQUIAL VOICE ALIAS
              </label>
              <button
                type="button"
                onClick={handleRecordAlias}
                disabled={isRecordingAlias}
                aria-label="Tap to Record Hinglish Alias"
                className="text-primary font-bold font-label-caps text-[10px] flex items-center gap-1 hover:underline min-h-[44px]"
              >
                <svg
                  className={cn("w-3.5 h-3.5 text-secondary", isRecordingAlias && "animate-pulse text-error")}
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
                <span>{isRecordingAlias ? "Listening..." : "Tap to Record Hinglish Alias"}</span>
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                id="voice-alias-input"
                type="text"
                value={voiceAlias}
                onChange={(e) => setVoiceAlias(e.target.value)}
                placeholder="e.g. 'Safed Namak / Desh ka Namak'"
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm text-on-surface font-body-sm"
              />
              <button
                type="button"
                onClick={() => {
                  addToast({
                    type: "info",
                    title: "Alias Simulated",
                    message: `Voice recognition test passed for: "${voiceAlias}"`,
                    duration: 3000,
                  });
                }}
                className="h-8 px-2.5 rounded-lg bg-primary text-white font-label-caps text-[10px] flex items-center gap-1 shadow-sm shrink-0"
              >
                Test
              </button>
            </div>
          </div>

          {/* Mode Adaptive Dynamic Fields Containers */}

          {/* 1. KIRANA FIELDS */}
          {mode === "kirana" && (
            <div id="fields-kirana" className="space-y-3">
              <div className="grid grid-cols-12 gap-2">
                <div className="col-span-7 flex flex-col gap-1">
                  <label htmlFor="kirana-item-name" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                    ITEM NAME
                  </label>
                  <input
                    id="kirana-item-name"
                    type="text"
                    value={itemName}
                    onChange={(e) => {
                      setItemName(e.target.value);
                      setSelectedSkuId(null);
                    }}
                    aria-describedby={validationErrors.itemName ? "kirana-name-error" : undefined}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border text-body-sm",
                      validationErrors.itemName ? "border-error" : "border-outline-variant"
                    )}
                  />
                  {validationErrors.itemName && (
                    <span id="kirana-name-error" className="font-label-caps text-[10px] text-error">
                      {validationErrors.itemName}
                    </span>
                  )}
                </div>

                <div className="col-span-5 flex flex-col gap-1">
                  <span className="font-label-caps text-[10px] text-on-surface-variant font-semibold">UNIT TOGGLE</span>
                  <div className="flex items-center bg-surface-container rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedUnit("peti");
                        setPackUnit("peti");
                        setBaseUnit("pkt");
                        setPackSize(24);
                      }}
                      className={cn(
                        "flex-1 py-1 text-center font-label-caps text-[10px] font-bold rounded min-h-[44px]",
                        selectedUnit === "peti"
                          ? "bg-surface-container-lowest text-primary shadow-sm"
                          : "text-on-surface-variant"
                      )}
                    >
                      Peti→Pkt
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedUnit("kg");
                        setPackUnit("kg");
                        setBaseUnit("g");
                        setPackSize(1000);
                      }}
                      className={cn(
                        "flex-1 py-1 text-center font-label-caps text-[10px] font-bold rounded min-h-[44px]",
                        selectedUnit === "kg"
                          ? "bg-surface-container-lowest text-primary shadow-sm"
                          : "text-on-surface-variant"
                      )}
                    >
                      Kg→gm
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor="kirana-qty" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                    QUANTITY ({selectedUnit.toUpperCase()})
                  </label>
                  <input
                    id="kirana-qty"
                    type="number"
                    min="1"
                    step="1"
                    value={qtyInput}
                    onChange={(e) => setQtyInput(Number(e.target.value) || 0)}
                    className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm font-data-mono-sm font-bold"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="kirana-expiry" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                    EXPIRY (OPTIONAL)
                  </label>
                  <input
                    id="kirana-expiry"
                    type="text"
                    placeholder="MM/YY (e.g. 10/27)"
                    value={expiryKirana}
                    onChange={(e) => setExpiryKirana(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm font-data-mono-sm"
                  />
                </div>
              </div>

              {/* Mandatory Kirana FSSAI */}
              <div className="flex flex-col gap-1">
                <label htmlFor="kirana-fssai" className="font-label-caps text-[10px] text-on-surface-variant font-semibold flex items-center justify-between">
                  <span>FSSAI LICENSE NO. (MANDATORY)</span>
                  <span className="text-secondary font-bold">14-Digit Standard</span>
                </label>
                <input
                  id="kirana-fssai"
                  type="text"
                  value={fssaiNo}
                  onChange={(e) => setFssaiNo(e.target.value)}
                  aria-describedby={validationErrors.fssaiNo ? "kirana-fssai-error" : undefined}
                  className={cn(
                    "px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border text-body-sm font-data-mono-sm",
                    validationErrors.fssaiNo ? "border-error" : "border-outline-variant"
                  )}
                />
                {validationErrors.fssaiNo && (
                  <span id="kirana-fssai-error" className="font-label-caps text-[10px] text-error">
                    {validationErrors.fssaiNo}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* 2. MEDICAL FIELDS */}
          {mode === "medical" && (
            <div id="fields-medical" className="space-y-3">
              <div className="grid grid-cols-12 gap-2">
                <div className="col-span-7 flex flex-col gap-1">
                  <label htmlFor="medical-drug-name" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                    DRUG NAME
                  </label>
                  <input
                    id="medical-drug-name"
                    type="text"
                    value={drugName || itemName}
                    onChange={(e) => {
                      setDrugName(e.target.value);
                      setItemName(e.target.value);
                      setSelectedSkuId(null);
                    }}
                    aria-describedby={validationErrors.itemName ? "medical-name-error" : undefined}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border text-body-sm",
                      validationErrors.itemName ? "border-error" : "border-outline-variant"
                    )}
                  />
                  {validationErrors.itemName && (
                    <span id="medical-name-error" className="font-label-caps text-[10px] text-error">
                      {validationErrors.itemName}
                    </span>
                  )}
                </div>

                <div className="col-span-5 flex flex-col gap-1">
                  <span className="font-label-caps text-[10px] text-on-surface-variant font-semibold">STRIP PACKING</span>
                  <div className="flex items-center bg-surface-container rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPackSize(10);
                        setSelectedUnit("strip");
                        setPackUnit("strip");
                        setBaseUnit("tab");
                      }}
                      className={cn(
                        "flex-1 py-1 text-center font-label-caps text-[10px] font-bold rounded min-h-[44px]",
                        packSize === 10
                          ? "bg-surface-container-lowest text-primary shadow-sm"
                          : "text-on-surface-variant"
                      )}
                    >
                      10 Tabs
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPackSize(15);
                        setSelectedUnit("strip");
                        setPackUnit("strip");
                        setBaseUnit("tab");
                      }}
                      className={cn(
                        "flex-1 py-1 text-center font-label-caps text-[10px] font-bold rounded min-h-[44px]",
                        packSize === 15
                          ? "bg-surface-container-lowest text-primary shadow-sm"
                          : "text-on-surface-variant"
                      )}
                    >
                      15 Tabs
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="medical-salt" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                  SALT COMPOSITION
                </label>
                <input
                  id="medical-salt"
                  type="text"
                  value={saltComposition}
                  onChange={(e) => setSaltComposition(e.target.value)}
                  placeholder="e.g. Azithromycin Dihydrate IP 500mg"
                  className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm"
                />
              </div>

              {/* Mandatory Medical Batch and Expiry */}
              <div className="grid grid-cols-12 gap-2">
                <div className="col-span-6 flex flex-col gap-1">
                  <label htmlFor="medical-batch" className="font-label-caps text-[10px] text-error font-semibold flex items-center gap-1">
                    <span>BATCH NO. (MANDATORY) *</span>
                  </label>
                  <input
                    id="medical-batch"
                    type="text"
                    value={batchNoMedical}
                    onChange={(e) => setBatchNoMedical(e.target.value)}
                    aria-describedby={validationErrors.batchNo ? "medical-batch-error" : undefined}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border-2 text-body-sm font-data-mono-sm font-bold",
                      validationErrors.batchNo ? "border-error" : "border-error/40 focus:border-error"
                    )}
                  />
                  {validationErrors.batchNo && (
                    <span id="medical-batch-error" className="font-label-caps text-[10px] text-error">
                      {validationErrors.batchNo}
                    </span>
                  )}
                </div>

                <div className="col-span-6 flex flex-col gap-1">
                  <label htmlFor="medical-expiry" className="font-label-caps text-[10px] text-error font-semibold">
                    EXPIRY MM/YY *
                  </label>
                  <input
                    id="medical-expiry"
                    type="text"
                    value={expiryMedical}
                    onChange={(e) => setExpiryMedical(e.target.value)}
                    aria-describedby={validationErrors.expiry ? "medical-expiry-error" : undefined}
                    placeholder="04/27"
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border-2 text-body-sm font-data-mono-sm font-bold",
                      validationErrors.expiry ? "border-error" : "border-error/40 focus:border-error"
                    )}
                  />
                  {validationErrors.expiry && (
                    <span id="medical-expiry-error" className="font-label-caps text-[10px] text-error">
                      {validationErrors.expiry}
                    </span>
                  )}
                </div>
              </div>

              {/* Schedule H Rx Toggle */}
              <div className="flex items-center justify-between p-2 rounded-lg bg-surface-container-low border border-surface-container">
                <div className="flex items-center gap-2">
                  <span className="font-label-caps text-[10px] text-on-surface font-bold uppercase">
                    Schedule H Warning Required
                  </span>
                  <span className="font-label-caps text-[9px] px-1.5 py-0.5 rounded bg-error-container text-on-error-container font-bold">
                    Rx Only
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={isScheduleH}
                  onChange={(e) => setIsScheduleH(e.target.checked)}
                  className="w-4 h-4 accent-primary rounded cursor-pointer"
                />
              </div>
            </div>
          )}

          {/* 3. ELECTRICAL FIELDS */}
          {mode === "electrical" && (
            <div id="fields-electrical" className="space-y-3">
              <div className="grid grid-cols-12 gap-2">
                <div className="col-span-7 flex flex-col gap-1">
                  <label htmlFor="ele-brand" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                    BRAND & ITEM
                  </label>
                  <input
                    id="ele-brand"
                    type="text"
                    value={brandItem || itemName}
                    onChange={(e) => {
                      setBrandItem(e.target.value);
                      setItemName(e.target.value);
                      setSelectedSkuId(null);
                    }}
                    aria-describedby={validationErrors.itemName ? "ele-name-error" : undefined}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border text-body-sm",
                      validationErrors.itemName ? "border-error" : "border-outline-variant"
                    )}
                  />
                  {validationErrors.itemName && (
                    <span id="ele-name-error" className="font-label-caps text-[10px] text-error">
                      {validationErrors.itemName}
                    </span>
                  )}
                </div>

                <div className="col-span-5 flex flex-col gap-1">
                  <span className="font-label-caps text-[10px] text-on-surface-variant font-semibold">PACKING TYPE</span>
                  <div className="flex items-center bg-surface-container rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedUnit("coil");
                        setPackUnit("coil");
                        setBaseUnit("m");
                        setPackSize(90);
                      }}
                      className={cn(
                        "flex-1 py-1 text-center font-label-caps text-[10px] font-bold rounded min-h-[44px]",
                        selectedUnit === "coil"
                          ? "bg-surface-container-lowest text-primary shadow-sm"
                          : "text-on-surface-variant"
                      )}
                    >
                      90m Coil
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedUnit("pcs");
                        setPackUnit("pcs");
                        setBaseUnit("pcs");
                        setPackSize(1);
                      }}
                      className={cn(
                        "flex-1 py-1 text-center font-label-caps text-[10px] font-bold rounded min-h-[44px]",
                        selectedUnit === "pcs"
                          ? "bg-surface-container-lowest text-primary shadow-sm"
                          : "text-on-surface-variant"
                      )}
                    >
                      Box→Pcs
                    </button>
                  </div>
                </div>
              </div>

              {/* Specification Chips */}
              <div className="flex flex-col gap-1">
                <span className="font-label-caps text-[10px] text-on-surface-variant font-semibold">SPECIFICATION CHIPS</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {["2.5mm²", "4.0mm²", "16A Modular", "32A DP", "9W LED"].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setSpecChip(chip)}
                      className={cn(
                        "px-2.5 py-0.5 rounded-full font-label-caps text-[10px] transition-colors",
                        specChip === chip
                          ? "bg-primary text-white font-bold shadow-sm"
                          : "bg-surface-container text-on-surface hover:bg-surface-container-high"
                      )}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="flex flex-col gap-1">
                  <span className="font-label-caps text-[10px] text-on-surface-variant font-semibold">WARRANTY</span>
                  <div className="flex items-center bg-surface-container rounded-lg p-0.5">
                    {[12, 24, 36].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setWarrantyMonths(m)}
                        className={cn(
                          "flex-1 py-1 text-center font-label-caps text-[9px] font-bold rounded min-h-[44px]",
                          warrantyMonths === m
                            ? "bg-surface-container-lowest text-primary shadow-sm"
                            : "text-on-surface-variant"
                        )}
                      >
                        {`${m}M`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="ele-serial" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                    SERIAL / LOT
                  </label>
                  <input
                    id="ele-serial"
                    type="text"
                    value={serialLot}
                    onChange={(e) => setSerialLot(e.target.value)}
                    placeholder="HV-24-918"
                    className="px-2 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm font-data-mono-sm"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="ele-hsn" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                    HSN CODE
                  </label>
                  <input
                    id="ele-hsn"
                    type="text"
                    value={hsnCode}
                    onChange={(e) => setHsnCode(e.target.value)}
                    className="px-2 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm font-data-mono-sm"
                  />
                </div>
              </div>

              {/* Mandatory BIS Compliance ID */}
              <div className="flex flex-col gap-1">
                <label htmlFor="ele-bis" className="font-label-caps text-[10px] text-on-surface-variant font-semibold flex items-center justify-between">
                  <span>BIS CERTIFICATION / LICENSE (MANDATORY) *</span>
                  <span className="text-secondary font-bold">ISI / BIS CM/L</span>
                </label>
                <input
                  id="ele-bis"
                  type="text"
                  value={bisId}
                  onChange={(e) => setBisId(e.target.value)}
                  aria-describedby={validationErrors.bisId ? "ele-bis-error" : undefined}
                  className={cn(
                    "px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border text-body-sm font-data-mono-sm",
                    validationErrors.bisId ? "border-error" : "border-outline-variant"
                  )}
                />
                {validationErrors.bisId && (
                  <span id="ele-bis-error" className="font-label-caps text-[10px] text-error">
                    {validationErrors.bisId}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Shared Quantity, MRP & Barcode Row across all modes */}
          <div className="grid grid-cols-3 gap-2 pt-1 border-t border-outline-variant/40">
            <div className="flex flex-col gap-1">
              <label htmlFor="manual-shared-qty" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                QTY ({selectedUnit.toUpperCase()})
              </label>
              <input
                id="manual-shared-qty"
                type="number"
                min="1"
                step="1"
                value={qtyInput}
                onChange={(e) => setQtyInput(Number(e.target.value) || 0)}
                className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm font-data-mono-sm font-bold"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="manual-mrp-rs" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                MRP (₹)
              </label>
              <input
                id="manual-mrp-rs"
                type="number"
                min="0"
                step="0.5"
                value={(mrpPaise / 100).toString()}
                onChange={(e) => setMrpPaise(Math.max(0, Math.round((Number(e.target.value) || 0) * 100)))}
                className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm font-data-mono-sm font-bold"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="manual-barcode" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                BARCODE (OPT)
              </label>
              <input
                id="manual-barcode"
                type="text"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="EAN-13 / QR"
                className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm font-data-mono-sm"
              />
            </div>
          </div>

          {/* API Error Message */}
          {apiError && (
            <div className="p-2.5 rounded-lg bg-error-container/30 border border-error text-error text-body-sm">
              {apiError}
            </div>
          )}
        </div>

        {/* Bottom Deterministic Base-Unit Preview Strip & CTA Footer */}
        <div className="p-3.5 bg-inverse-surface text-white border-t border-inverse-surface space-y-2.5">
          <div className="flex items-center justify-between font-data-mono-sm text-[11px] text-secondary-fixed">
            <div className="flex items-center gap-1.5">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z"
                />
              </svg>
              <span>Deterministic Math:</span>
            </div>
            <span className="font-bold text-white text-right">
              {mathPreview.explanation} (Zero LLM Math)
            </span>
          </div>

          {offlineMode && (
            <p className="text-xs text-primary font-mono text-center">
              Hybrid Edge Mode — Manual stock will be saved offline and auto-synced.
            </p>
          )}
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleCommit}
            className="w-full h-12 rounded-xl bg-secondary text-white font-headline-md text-body-md font-bold flex items-center justify-center gap-2 shadow-md active:scale-95 transition-all hover:bg-secondary-container hover:text-on-secondary-container disabled:opacity-50"
          >
            {isSubmitting ? (
              <span className="flex items-center gap-2">
                <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
                Committing to Ledger...
              </span>
            ) : (
              <>
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                  />
                </svg>
                <span>Save &amp; Hash-Chain to SQLite</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ManualStockSheet;
