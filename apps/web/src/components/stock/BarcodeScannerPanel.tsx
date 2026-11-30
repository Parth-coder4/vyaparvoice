"use client";

import * as React from "react";
import {
  lookupByBarcode,
  calculateBaseUnits,
  upsertCatalogSku,
  type SkuItem,
} from "@/lib/fuzzyCatalog";
import { apiClient } from "@/lib/apiClient";
import { dexieDb, incrementLocalStock, savePendingMutation } from "@/lib/dexieDb";
import { triggerAutoSync } from "@/lib/syncQueue";
import { usePosStore } from "@/store/posStore";
import { cn } from "@/lib/utils";

export interface BarcodeScannerPanelProps {
  onCommitSuccess?: (res: any) => void;
  onAddNewSkuWithBarcode?: (barcode: string) => void;
}

export function BarcodeScannerPanel({
  onCommitSuccess,
  onAddNewSkuWithBarcode,
}: BarcodeScannerPanelProps) {
  const { addToast, offlineMode } = usePosStore();

  const [scannedCode, setScannedCode] = React.useState<string>("8901030010014");
  const [manualInput, setManualInput] = React.useState<string>("8901030010014");
  const [barcodeFormat, setBarcodeFormat] = React.useState<"EAN-13" | "DataMatrix" | "1D/2D">("EAN-13");
  const [matchedSku, setMatchedSku] = React.useState<SkuItem | null>(() => lookupByBarcode("8901030010014") || null);
  const [scanQty, setScanQty] = React.useState<number>(1);
  const [selectedUnit, setSelectedUnit] = React.useState<string>("peti");
  const [isCommitting, setIsCommitting] = React.useState(false);
  const [cameraActive, setCameraActive] = React.useState(false);
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [committedResult, setCommittedResult] = React.useState<any | null>(null);

  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);

  // Initialize with a demo scan if none selected
  React.useEffect(() => {
    // Default to Kirana EAN-13 for Tata Salt on first mount
    handleLookupCode("8901030010014", "EAN-13");
  }, []);

  // Lookup barcode string against Master Catalog
  const handleLookupCode = (code: string, formatHint?: "EAN-13" | "DataMatrix") => {
    const clean = code.trim();
    if (!clean) return;

    setScannedCode(clean);
    setManualInput(clean);
    setCommittedResult(null);

    // Infer format: 13 numeric digits is EAN-13, longer alphanumeric or GS1 is DataMatrix
    let fmt: "EAN-13" | "DataMatrix" | "1D/2D" = formatHint || "1D/2D";
    if (!formatHint) {
      if (/^\d{13}$/.test(clean)) {
        fmt = "EAN-13";
      } else if (clean.length > 13 || clean.includes("01") || clean.includes("-")) {
        fmt = "DataMatrix";
      }
    }
    setBarcodeFormat(fmt);

    const found = lookupByBarcode(clean);
    if (found) {
      setMatchedSku(found);
      setSelectedUnit(found.pack_unit || found.base_unit);
      setScanQty(1);
    } else {
      setMatchedSku(null);
      // Hybrid verification: check Dexie first, then exact barcode match in online catalog
      void (async () => {
        try {
          const cached = await dexieDb.skus.toArray();
          const dexieMatch = cached.find(
            (s) => s.barcode === clean || (s.barcode && clean.includes(s.barcode))
          );
          if (dexieMatch) {
            upsertCatalogSku(dexieMatch);
            setMatchedSku(dexieMatch);
            setSelectedUnit(dexieMatch.pack_unit || dexieMatch.base_unit);
            setScanQty(1);
            return;
          }
        } catch {}

        try {
          const res = await apiClient.get<{ items: SkuItem[] }>(`/api/v1/catalog/skus?search=${encodeURIComponent(clean)}`);
          if (res.data?.items && res.data.items.length > 0) {
            const exact = res.data.items.find(
              (s) => s.barcode === clean || (s.barcode && clean.includes(s.barcode))
            );
            if (exact) {
              upsertCatalogSku(exact);
              setMatchedSku(exact);
              setSelectedUnit(exact.pack_unit || exact.base_unit);
              setScanQty(1);
              try {
                await dexieDb.skus.put(exact);
              } catch {}
            }
          }
        } catch {
          // Offline lookup finished
        }
      })();
    }
  };

  // Camera toggle & live frame decoding (BarcodeDetector + zxing-wasm fallback)
  const startCamera = async () => {
    setCameraError(null);
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access not available on this device/environment. Use manual barcode input below.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      streamRef.current = stream;
      setCameraActive(true);
    } catch {
      setCameraError("Camera permission denied or camera unavailable. Switched to manual entry mode.");
      setCameraActive(false);
    }
  };

  const stopCamera = React.useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  React.useEffect(() => {
    if (!cameraActive || !streamRef.current || !videoRef.current) return;
    const video = videoRef.current;
    video.srcObject = streamRef.current;
    void video.play().catch(() => {});

    let cancelled = false;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const DetectorCtor = (window as any).BarcodeDetector;
    const detector = DetectorCtor
      ? new DetectorCtor({ formats: ["ean_13", "ean_8", "code_128", "data_matrix", "qr_code"] })
      : null;

    const timer = setInterval(async () => {
      if (cancelled || video.readyState < 2) return;
      try {
        if (detector) {
          const codes = await detector.detect(video);
          if (codes && codes.length > 0 && codes[0].rawValue) {
            const raw = String(codes[0].rawValue);
            const fmt = codes[0].format === "data_matrix" ? "DataMatrix" : "EAN-13";
            handleLookupCode(raw, fmt);
            stopCamera();
            return;
          }
        } else if (ctx && video.videoWidth > 0 && video.videoHeight > 0) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const { readBarcodesFromImageData } = await import("zxing-wasm");
          const results = await readBarcodesFromImageData(imageData, {
            formats: ["EAN-13", "DataMatrix", "QRCode"],
          });
          if (results && results.length > 0 && results[0].text) {
            const fmt = results[0].format === "DataMatrix" ? "DataMatrix" : "EAN-13";
            handleLookupCode(results[0].text, fmt);
            stopCamera();
          }
        }
      } catch {
        // Ignore single-frame decode errors
      }
    }, 450);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [cameraActive, stopCamera]);

  React.useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  // Scan from file using zxing-wasm
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      // Dynamic import of zxing-wasm for robust client-side execution
      const { readBarcodesFromImageFile } = await import("zxing-wasm");
      const results = await readBarcodesFromImageFile(file, {
        formats: ["EAN-13", "DataMatrix", "QRCode"],
      });

      if (results && results.length > 0) {
        const text = results[0].text;
        const formatName = results[0].format === "DataMatrix" ? "DataMatrix" : "EAN-13";
        handleLookupCode(text, formatName);
        addToast({
          type: "info",
          title: "Barcode Decoded via zxing-wasm",
          message: `${formatName}: ${text}`,
          duration: 3500,
        });
      } else {
        addToast({
          type: "error",
          title: "Barcode Scan Failed",
          message: "No readable EAN-13 or 2D DataMatrix code detected in image.",
          duration: 3000,
        });
      }
    } catch (err: any) {
      addToast({
        type: "error",
        title: "zxing-wasm Engine Error",
        message: err?.message || "Could not decode barcode file.",
        duration: 3000,
      });
    }
  };

  // Deterministic math preview
  const mathPreview = matchedSku
    ? calculateBaseUnits({
        qty: scanQty,
        unit: selectedUnit,
        packUnit: matchedSku.pack_unit,
        packSize: matchedSku.pack_size,
        baseUnit: matchedSku.base_unit,
        mode: matchedSku.mode,
      })
    : null;

  // Commit via E10
  const handleCommitBarcodeStock = async () => {
    if (!matchedSku || !mathPreview) return;

    setIsCommitting(true);
    const payload = {
      source: "barcode",
      mode: matchedSku.mode,
      distributor_name: "Barcode / 2D Scanner Intake",
      items: [
        {
          sku_id: matchedSku.sku_id,
          sku_name: matchedSku.name,
          qty: scanQty,
          unit: selectedUnit,
          pack_unit: matchedSku.pack_unit,
          pack_size: matchedSku.pack_size,
          qty_base: mathPreview.baseQty,
          base_unit: matchedSku.base_unit,
          barcode: scannedCode,
          batch_no: `BAT-BC-${Date.now().toString().slice(-4)}`,
          mrp_paise: matchedSku.mrp_paise,
        },
      ],
    };

    try {
      const res = await apiClient.post<any>("/api/v1/stock/intake/commit", payload);
      setCommittedResult(res.data);

      // In hybrid model: update local Dexie stock to match server
      await incrementLocalStock([{ sku_id: matchedSku.sku_id, qty: mathPreview.baseQty }]);

      addToast({
        type: "ocr",
        title: "Barcode Restock Committed",
        message: `STOCK_IN_BARCODE: ${scanQty} ${selectedUnit} ${matchedSku.name} (${mathPreview.explanation}) committed to Ledger`,
        duration: 4500,
      });

      if (onCommitSuccess) {
        onCommitSuccess(res.data);
      }
    } catch {
      // Hybrid offline fallback: update local Dexie stock and queue mutation for auto-sync
      await incrementLocalStock([{ sku_id: matchedSku.sku_id, qty: mathPreview.baseQty }]);
      await savePendingMutation({
        type: "stock_intake",
        endpoint: "/api/v1/stock/intake/commit",
        payload,
      });
      triggerAutoSync(300);

      const offlineResult = {
        ledger_seq_id: "Offline-Local",
        event_hash: "Pending cloud sync",
      };
      setCommittedResult(offlineResult);

      addToast({
        type: "offline",
        title: "Stock Verified & Saved Offline",
        message: `STOCK_IN_BARCODE: ${scanQty} ${selectedUnit} ${matchedSku.name} saved offline. Will auto-sync when online.`,
        duration: 4500,
      });

      if (onCommitSuccess) {
        onCommitSuccess(offlineResult);
      }
    } finally {
      setIsCommitting(false);
    }
  };

  return (
    <div className="w-full space-y-4">
      {/* Scanner Viewfinder / Camera Feed */}
      <div className="relative w-full rounded-2xl overflow-hidden bg-inverse-surface shadow-md">
        <div className="relative h-60 w-full overflow-hidden bg-slate-900 flex items-center justify-center">
          <video
            ref={videoRef}
            className={cn("w-full h-full object-cover", !cameraActive && "hidden")}
            autoPlay
            playsInline
            muted
          />
          {!cameraActive && (
            <div className="flex flex-col items-center justify-center p-6 text-center text-white/80 space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center text-secondary-fixed">
                <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z"
                  />
                </svg>
              </div>
              <p className="font-body-md text-[14px] font-semibold text-white">
                zxing-wasm EAN-13 &amp; 2D DataMatrix Ready
              </p>
              <p className="font-body-sm text-[12px] text-slate-300 max-w-xs">
                Scan via camera, upload image, or select quick demo barcodes below.
              </p>
            </div>
          )}

          {/* Laser Reticle Overlay */}
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="w-64 h-36 border-2 border-secondary/60 rounded-xl relative">
              <div className="absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 border-secondary" />
              <div className="absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 border-secondary" />
              <div className="absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 border-secondary" />
              <div className="absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 border-secondary" />
              <div className="w-full h-0.5 bg-secondary-fixed shadow-[0_0_8px_rgba(78,222,163,0.8)] absolute top-1/2 -translate-y-1/2 animate-pulse" />
            </div>
          </div>

          {/* Top Status Bar inside Viewfinder */}
          <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none">
            <div className="flex items-center gap-1.5 bg-black/60 backdrop-blur-md px-2.5 py-1 rounded-full text-white">
              <span className="w-2 h-2 rounded-full bg-secondary-fixed animate-pulse" />
              <span className="font-data-mono-sm text-[11px] font-semibold">zxing-wasm v2.2</span>
            </div>
            <div className="flex items-center gap-1.5 bg-secondary-container px-2.5 py-1 rounded-full text-on-secondary-container shadow-sm">
              <span className="font-label-caps text-[10px] font-bold uppercase">{barcodeFormat} ACTIVE</span>
            </div>
          </div>
        </div>

        {/* Viewfinder Controls */}
        <div className="p-3 bg-surface-container-low border-t border-surface-container flex items-center justify-between gap-2">
          {cameraActive ? (
            <button
              type="button"
              onClick={stopCamera}
              className="px-3 py-1.5 rounded-lg bg-surface-container-high text-on-surface font-label-caps text-[11px] font-bold flex items-center gap-1 min-h-[36px]"
            >
              Stop Camera
            </button>
          ) : (
            <button
              type="button"
              onClick={startCamera}
              className="px-3 py-1.5 rounded-lg bg-primary text-white font-label-caps text-[11px] font-bold flex items-center gap-1 shadow-sm min-h-[36px]"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                />
              </svg>
              <span>Enable Camera</span>
            </button>
          )}

          <label className="cursor-pointer px-3 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-label-caps text-[11px] font-semibold flex items-center gap-1 min-h-[36px]">
            <svg className="w-4 h-4 text-on-surface-variant" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
            </svg>
            <span>Scan Image File</span>
            <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
          </label>
        </div>
      </div>

      {cameraError && (
        <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-500 text-amber-900 text-body-sm flex items-center gap-2">
          <svg className="w-4 h-4 shrink-0 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          <span>{cameraError}</span>
        </div>
      )}

      {/* Accessible Manual & Demo Barcode Input Fallback */}
      <div className="bg-surface-container rounded-xl p-3.5 space-y-3 border border-surface-container-high shadow-sm">
        <div className="flex items-center justify-between">
          <label htmlFor="manual-barcode-input" className="font-label-caps text-[11px] text-on-surface font-bold uppercase">
            Accessible Manual Barcode &amp; 2D Input
          </label>
          <span id="manual-barcode-hint" className="font-label-caps text-[10px] text-on-surface-variant">
            Desktop / Denied Camera Fallback
          </span>
        </div>

        <div className="flex items-center gap-2">
          <input
            id="manual-barcode-input"
            type="text"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder="Enter EAN-13 barcode or 2D DataMatrix..."
            aria-label="Enter Barcode or DataMatrix string"
            className="flex-1 px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm font-data-mono-sm text-on-surface"
          />
          <button
            type="button"
            onClick={() => handleLookupCode(manualInput)}
            className="h-10 px-3.5 rounded-lg bg-primary text-white font-label-caps text-[11px] font-bold shadow-sm hover:bg-primary/90 transition-all shrink-0 min-h-[44px]"
          >
            Lookup SKU
          </button>
        </div>

        {/* Quick Demo Barcode Buttons */}
        <div className="space-y-1.5 pt-1">
          <span className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
            1-TAP DEMO TEST BARCODES:
          </span>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => handleLookupCode("8901030010014", "EAN-13")}
              className="px-2.5 py-1 rounded-full bg-surface-container-lowest border border-outline-variant hover:border-primary font-label-caps text-[10px] font-semibold text-on-surface min-h-[30px]"
            >
              Kirana: Tata Salt (8901030010014)
            </button>
            <button
              type="button"
              onClick={() => handleLookupCode("8901719101010", "EAN-13")}
              className="px-2.5 py-1 rounded-full bg-surface-container-lowest border border-outline-variant hover:border-primary font-label-caps text-[10px] font-semibold text-on-surface min-h-[30px]"
            >
              Kirana: Parle-G 80g (8901719101010)
            </button>
            <button
              type="button"
              onClick={() => handleLookupCode("8901117305003", "DataMatrix")}
              className="px-2.5 py-1 rounded-full bg-surface-container-lowest border border-outline-variant hover:border-primary font-label-caps text-[10px] font-semibold text-on-surface min-h-[30px]"
            >
              Medical 2D: Azithral 500
            </button>
            <button
              type="button"
              onClick={() => handleLookupCode("8902123450166", "DataMatrix")}
              className="px-2.5 py-1 rounded-full bg-surface-container-lowest border border-outline-variant hover:border-primary font-label-caps text-[10px] font-semibold text-on-surface min-h-[30px]"
            >
              Electrical 2D: Havells 16A MCB
            </button>
          </div>
        </div>
      </div>

      {/* Scanned SKU Result Card */}
      {matchedSku ? (
        <div className="bg-surface-container-lowest rounded-xl p-3.5 shadow-sm border border-secondary-container/60 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 mb-1">
                <span className="font-label-caps text-[10px] px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-bold uppercase">
                  {matchedSku.mode}
                </span>
                <span className="font-label-caps text-[10px] px-2 py-0.5 rounded-full bg-surface-container-high text-primary font-bold">
                  {barcodeFormat} Code: {scannedCode}
                </span>
              </div>
              <h3 className="font-body-md font-bold text-on-surface leading-tight">
                {matchedSku.name}
              </h3>
              {matchedSku.salt_name && (
                <p className="font-body-sm text-[12px] text-on-surface-variant italic">
                  {matchedSku.salt_name}
                </p>
              )}
            </div>

            <div className="flex flex-col items-end shrink-0">
              <span className="font-data-display-md text-data-display-md font-bold text-primary">
                ₹{(matchedSku.mrp_paise / 100).toFixed(2)}
              </span>
              <span className="font-label-caps text-[10px] text-on-surface-variant">MRP</span>
            </div>
          </div>

          <div className="grid grid-cols-12 gap-2 bg-surface-container-low p-2.5 rounded-lg items-center">
            <div className="col-span-6 flex flex-col gap-1">
              <label htmlFor="scan-qty" className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                QUANTITY TO INWARD
              </label>
              <input
                id="scan-qty"
                type="number"
                min="1"
                step="1"
                value={scanQty}
                onChange={(e) => setScanQty(Number(e.target.value) || 1)}
                className="px-2.5 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant font-data-mono-sm font-bold text-body-sm text-on-surface"
              />
            </div>

            <div className="col-span-6 flex flex-col gap-1">
              <span className="font-label-caps text-[10px] text-on-surface-variant font-semibold">UNIT</span>
              <span className="px-2.5 py-1.5 rounded-lg bg-surface-container text-primary font-data-mono-sm font-bold text-body-sm uppercase">
                {selectedUnit} ({matchedSku.pack_size} {matchedSku.base_unit})
              </span>
            </div>
          </div>

          {/* Deterministic Math Preview */}
          {mathPreview && (
            <div className="p-2.5 rounded-lg bg-inverse-surface text-white text-[12px] font-data-mono-sm flex items-center justify-between">
              <span className="text-secondary-fixed">Base Unit Calculation:</span>
              <span className="font-bold text-white">{mathPreview.explanation}</span>
            </div>
          )}

          {/* Commit Button */}
          <button
            type="button"
            disabled={isCommitting || !matchedSku}
            onClick={handleCommitBarcodeStock}
            className="w-full h-12 rounded-xl bg-secondary text-white font-headline-md text-body-md font-bold flex items-center justify-center gap-2 shadow-md active:scale-95 transition-all hover:bg-secondary-container hover:text-on-secondary-container disabled:opacity-50 min-h-[44px]"
          >
            {isCommitting ? (
              <span className="flex items-center gap-2">
                <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
                Committing Scanned Stock...
              </span>
            ) : committedResult ? (
              <span className="flex items-center gap-1.5">
                <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                </svg>
                <span>Stock Committed (Seq #{committedResult.ledger_seq_id}) ✓</span>
              </span>
            ) : (
              <>
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                </svg>
                <span>Commit Scanned Stock to Ledger</span>
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="p-6 rounded-xl bg-surface-container-low border border-surface-container flex flex-col items-center justify-center text-center space-y-3">
          <p className="font-body-md font-semibold text-on-surface">No matching SKU found for code: {scannedCode}</p>
          <p className="font-body-sm text-[12px] text-on-surface-variant">
            Enter a valid barcode above, select a demo barcode, or add this as a new SKU.
          </p>
          {onAddNewSkuWithBarcode && scannedCode && (
            <button
              type="button"
              onClick={() => onAddNewSkuWithBarcode(scannedCode)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-primary text-white font-headline-md text-xs font-bold shadow-sm hover:opacity-95 active:scale-95 transition-all"
            >
              + Add New SKU with Barcode {scannedCode}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default BarcodeScannerPanel;
