"use client";

import * as React from "react";
import { TopStatusBar } from "@/components/ui/TopStatusBar";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { VoiceOrbDock } from "@/components/ui/VoiceOrbDock";
import { ToastHost } from "@/components/ui/ToastHost";
import { OcrBillReviewer } from "@/components/stock/OcrBillReviewer";
import { BarcodeScannerPanel } from "@/components/stock/BarcodeScannerPanel";
import { ManualStockSheet } from "@/components/stock/ManualStockSheet";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";
import { apiClient } from "@/lib/apiClient";
import {
  dexieDb,
  incrementLocalStock,
  replaceCachedSkus,
  savePendingMutation,
} from "@/lib/dexieDb";
import { MASTER_SEED_SKUS, calculateBaseUnits } from "@/lib/fuzzyCatalog";
import { isDemoMode } from "@/lib/demoFixtures";
import { parseRestockTranscript } from "@/lib/offlineVoiceParser";
import { useVoiceOrb } from "@/hooks/useVoiceOrb";
import { triggerAutoSync } from "@/lib/syncQueue";
import { cn } from "@/lib/utils";

export type IntakeMode = "voice" | "ocr" | "barcode";

export default function StockIntakePage() {
  const { activeMode, addToast, setActiveTab, offlineMode } = usePosStore();
  const { storeProfile, shopName, counterLabel, deviceKey } = useAuthStore();

  const [intakeMode, setIntakeMode] = React.useState<IntakeMode>("ocr");
  const [isManualSheetOpen, setIsManualSheetOpen] = React.useState(false);
  const [manualInitialBarcode, setManualInitialBarcode] = React.useState<string>("");

  // Voice restock state
  const [voiceRestockTranscript, setVoiceRestockTranscript] = React.useState(
    "Augmentin 625 Duo 5 strip restock karo"
  );
  const [isVoiceSubmitting, setIsVoiceSubmitting] = React.useState(false);
  const [storeCatalog, setStoreCatalog] = React.useState<typeof MASTER_SEED_SKUS>(
    () => (isDemoMode() ? MASTER_SEED_SKUS : [])
  );

  React.useEffect(() => {
    let mounted = true;
    async function loadCatalog() {
      try {
        const res = await apiClient.get<{ items: typeof MASTER_SEED_SKUS }>("/api/v1/catalog/skus");
        if (mounted && Array.isArray(res.data?.items)) {
          setStoreCatalog(res.data.items);
          try {
            await replaceCachedSkus(res.data.items);
          } catch {}
          return;
        }
      } catch {
        // Offline fallback: load last cached SKUs for this shop
      }
      try {
        const cached = await dexieDb.skus.toArray();
        if (mounted && Array.isArray(cached) && cached.length > 0) {
          setStoreCatalog(cached);
        }
      } catch {}
    }
    loadCatalog();
    return () => {
      mounted = false;
    };
  }, []);

  const parsedVoicePreview = React.useMemo(
    () => parseRestockTranscript(voiceRestockTranscript, activeMode, storeCatalog),
    [voiceRestockTranscript, activeMode, storeCatalog]
  );

  const {
    isListening: isVoiceListening,
    isProcessing: isVoiceProcessing,
    transcript: liveVoiceTranscript,
    toggleListening: toggleVoiceListening,
    error: voiceError,
    rmsLevel,
    audioStatus,
    engineMode,
  } = useVoiceOrb({
    mode: activeMode,
    onParsed: (res) => {
      if (res.normalized_transcript) {
        setVoiceRestockTranscript(res.normalized_transcript);
        setIntakeMode("voice");
      }
    },
  });

  React.useEffect(() => {
    if (liveVoiceTranscript && isVoiceListening) {
      setVoiceRestockTranscript(liveVoiceTranscript);
      setIntakeMode("voice");
    }
  }, [liveVoiceTranscript, isVoiceListening]);

  React.useEffect(() => {
    setActiveTab("stock");
  }, [setActiveTab]);

  // Voice Restock commit via E10
  const handleCommitVoiceRestock = async () => {
    setIsVoiceSubmitting(true);
    try {
      const parsed = parseRestockTranscript(voiceRestockTranscript, activeMode, storeCatalog);
      if (!parsed.matched || !parsed.sku_id) {
        addToast({
          type: "error",
          title: "SKU Not Matched",
          message: `Could not match "${voiceRestockTranscript}" to any inventory SKU. Try typing the exact item name & qty or use + Manual Stock.`,
          duration: 4500,
        });
        return;
      }

      const payload = {
        source: "voice",
        mode: parsed.sku_mode || activeMode,
        distributor_name: "Voice Restock Engine",
        items: [
          {
            sku_id: parsed.sku_id,
            sku_name: parsed.sku_name,
            qty: parsed.qty,
            unit: parsed.unit,
            pack_unit: parsed.pack_unit,
            batch_no: `BAT-VC-${Date.now().toString().slice(-4)}`,
            ...(parsed.expiry_date ? { expiry_date: parsed.expiry_date } : {}),
          },
        ],
      };

      const targetItem = payload.items[0];
      const matchedSku = storeCatalog.find((s) => s.sku_id === targetItem.sku_id);
      const baseQty = matchedSku
        ? calculateBaseUnits({
            qty: targetItem.qty,
            unit: targetItem.unit,
            packUnit: matchedSku.pack_unit || targetItem.pack_unit,
            packSize: matchedSku.pack_size || 1,
            baseUnit: matchedSku.base_unit,
          }).baseQty
        : targetItem.qty;

      try {
        const res = await apiClient.post<any>("/api/v1/stock/intake/commit", payload);

        await incrementLocalStock([
          {
            sku_id: targetItem.sku_id,
            qty: baseQty,
            batch_no: targetItem.batch_no,
            expiry_date: parsed.expiry_date,
          },
        ]);

        addToast({
          type: "ocr",
          title: "Voice Restock Committed",
          message: `STOCK_IN_VOICE: ${payload.items[0].qty} ${payload.items[0].unit} ${payload.items[0].sku_name} committed to Ledger`,
          duration: 4500,
        });
      } catch {
        // Hybrid offline fallback: save to local Dexie and queue mutation for auto-sync
        await incrementLocalStock([
          {
            sku_id: targetItem.sku_id,
            qty: baseQty,
            batch_no: targetItem.batch_no,
            expiry_date: parsed.expiry_date,
          },
        ]);
        await savePendingMutation({
          type: "stock_intake",
          endpoint: "/api/v1/stock/intake/commit",
          payload,
        });
        triggerAutoSync(300);

        addToast({
          type: "offline",
          title: "Voice Restock Saved Offline",
          message: `STOCK_IN_VOICE: ${payload.items[0].qty} ${payload.items[0].unit} ${payload.items[0].sku_name} saved offline. Will sync with server when online.`,
          duration: 4500,
        });
      }
    } finally {
      setIsVoiceSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-text flex flex-col relative selection:bg-accent selection:text-white">
      {/* Toast Notification Host */}
      <ToastHost />

      {/* Fixed Header */}
      <header className="fixed top-0 w-full z-40 bg-surface/90 backdrop-blur-xl shadow-sm">
        <TopStatusBar
          shopName={shopName || storeProfile?.shop_name || "Shree Ganesh Retail and Medical"}
          counterLabel={counterLabel || "Counter #1"}
          deviceKey={deviceKey || "EDL-POS-JAIPUR-04"}
        />
      </header>

      {/* Main Content Area with pb-44 clearance above Voice Orb dock and bottom nav */}
      <main className="flex-1 flex flex-col relative w-full pt-20 pb-44 px-3 sm:px-6 max-w-lg mx-auto">
        <div className="flex flex-col w-full space-y-4">
          {offlineMode && (
            <div
              role="status"
              data-testid="stock-offline-banner"
              className="p-2.5 rounded-xl bg-primary/10 border border-primary/30 text-primary font-mono text-xs font-bold text-center"
            >
              Hybrid Edge Mode Active — Stock intakes and product verifications are saved offline and will automatically sync with online server.
            </div>
          )}
          {/* Segmented Intake Control Switcher + Compact Manual Button */}
          {/* Constrained on 390px viewports so + Manual Stock never wraps */}
          <div className="flex items-center gap-2 w-full">
            <div
              role="tablist"
              aria-label="Stock Intake Mode"
              className="flex-1 bg-surface-container-high p-1 rounded-xl flex items-center justify-between shadow-inner"
            >
              <button
                type="button"
                role="tab"
                id="tab-voice-restock"
                aria-selected={intakeMode === "voice"}
                onClick={() => setIntakeMode("voice")}
                className={cn(
                  "flex-1 py-2 px-1 rounded-lg flex items-center justify-center gap-1 transition-all min-h-[44px] min-w-[44px]",
                  intakeMode === "voice"
                    ? "bg-surface-container-lowest text-primary shadow-sm font-bold"
                    : "text-on-surface-variant hover:text-on-surface font-medium"
                )}
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"
                  />
                </svg>
                <span className="font-label-caps text-[11px] whitespace-nowrap">Voice Restock</span>
              </button>

              <button
                type="button"
                role="tab"
                id="tab-ocr-bill"
                aria-selected={intakeMode === "ocr"}
                onClick={() => setIntakeMode("ocr")}
                className={cn(
                  "flex-1 py-2 px-1 rounded-lg flex items-center justify-center gap-1 transition-all min-h-[44px] min-w-[44px]",
                  intakeMode === "ocr"
                    ? "bg-surface-container-lowest text-primary shadow-sm font-bold"
                    : "text-on-surface-variant hover:text-on-surface font-medium"
                )}
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                  />
                </svg>
                <span className="font-label-caps text-[11px] whitespace-nowrap">Distributor Bill OCR</span>
              </button>

              <button
                type="button"
                role="tab"
                id="tab-barcode-scan"
                aria-selected={intakeMode === "barcode"}
                onClick={() => setIntakeMode("barcode")}
                className={cn(
                  "flex-1 py-2 px-1 rounded-lg flex items-center justify-center gap-1 transition-all min-h-[44px] min-w-[44px]",
                  intakeMode === "barcode"
                    ? "bg-surface-container-lowest text-primary shadow-sm font-bold"
                    : "text-on-surface-variant hover:text-on-surface font-medium"
                )}
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z"
                  />
                </svg>
                <span className="font-label-caps text-[11px] whitespace-nowrap">Barcode / 2D</span>
              </button>
            </div>

            {/* Top-Right + Manual Stock Button (never wraps on 390px viewports) */}
            <button
              type="button"
              id="btn-open-manual-stock"
              aria-label="Open manual stock entry sheet"
              onClick={() => setIsManualSheetOpen(true)}
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-primary/40 bg-surface-container-lowest text-primary hover:bg-primary hover:text-white font-label-caps text-label-caps font-bold flex items-center gap-1 shadow-sm transition-all shrink-0 whitespace-nowrap"
            >
              <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
              </svg>
              <span>+ Manual Stock</span>
            </button>
          </div>

          {/* Mode View Content */}
          {intakeMode === "ocr" && <OcrBillReviewer />}

          {intakeMode === "barcode" && (
            <BarcodeScannerPanel
              onAddNewSkuWithBarcode={(code) => {
                setManualInitialBarcode(code);
                setIsManualSheetOpen(true);
              }}
            />
          )}

          {intakeMode === "voice" && (
            <div className="space-y-4">
              <div className="bg-surface-container-lowest rounded-2xl p-4 shadow-sm border border-surface-container-high space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-2.5 h-2.5 rounded-full bg-secondary animate-pulse" />
                    <h3 className="font-headline-md text-[16px] text-on-surface font-bold">
                      Hinglish Voice Restock
                    </h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-label-caps text-[10px] px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-bold">
                      Zero-LLM Math
                    </span>
                    {isVoiceProcessing && (
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-primary/10 text-primary font-semibold">
                        Analyzing voice...
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-3 bg-surface-container-low rounded-xl border border-surface-container space-y-2">
                  <div className="flex items-center gap-2 text-primary font-semibold text-body-sm">
                    <svg className="w-4 h-4 text-secondary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"
                      />
                    </svg>
                    <span>Boliye Hinglish Restock Command:</span>
                  </div>
                  <input
                    type="text"
                    value={voiceRestockTranscript}
                    onChange={(e) => setVoiceRestockTranscript(e.target.value)}
                    placeholder="e.g. 'Augmentin 625 Duo 5 strip restock karo'"
                    className="w-full px-3 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm text-on-surface"
                  />
                  {parsedVoicePreview.matched ? (
                    <div className="text-xs font-mono text-secondary font-semibold pt-1">
                      {`Matched: ${parsedVoicePreview.sku_name} • +${parsedVoicePreview.qty} ${parsedVoicePreview.unit}`}
                    </div>
                  ) : (
                    <div className="text-xs font-mono text-error font-semibold pt-1">
                      No matching SKU found — enter a valid item name and quantity.
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <span className="font-label-caps text-[10px] text-on-surface-variant font-semibold">
                    CLICKABLE SAMPLE VOICE RESTOCK CHIPS:
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setVoiceRestockTranscript("Augmentin 625 Duo 5 strip restock karo")}
                      className="min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-full bg-surface-container text-on-surface hover:bg-secondary-container/40 font-label-caps text-[10px] font-semibold transition-colors"
                    >
                      Augmentin 5 Strip
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoiceRestockTranscript("Sarso Tel 1L 2 peti inward karo")}
                      className="min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-full bg-surface-container text-on-surface hover:bg-secondary-container/40 font-label-caps text-[10px] font-semibold transition-colors"
                    >
                      Sarso Tel 2 Peti
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoiceRestockTranscript("Havells 16A MCB 10 pcs add karo")}
                      className="min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-full bg-surface-container text-on-surface hover:bg-secondary-container/40 font-label-caps text-[10px] font-semibold transition-colors"
                    >
                      Havells 16A MCB 10 pcs
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isVoiceSubmitting || offlineMode}
                  title={offlineMode ? "Disabled while offline" : undefined}
                  onClick={handleCommitVoiceRestock}
                  className="w-full h-12 rounded-xl bg-secondary text-white font-headline-md text-body-md font-bold flex items-center justify-center gap-2 shadow-md active:scale-95 transition-all hover:bg-secondary-container hover:text-on-secondary-container disabled:opacity-50 min-h-[44px]"
                >
                  {isVoiceSubmitting ? (
                    <span className="flex items-center gap-2">
                      <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                      </svg>
                      Committing Voice Restock...
                    </span>
                  ) : (
                    <>
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                      </svg>
                      <span>Commit Voice Restock to Ledger</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Voice Orb Dock (Fixed bottom-16 above bottom-0 nav) */}
      <VoiceOrbDock
        mode={activeMode}
        isListening={isVoiceListening}
        isProcessing={isVoiceProcessing}
        transcript={liveVoiceTranscript}
        error={voiceError}
        rmsLevel={rmsLevel}
        audioStatus={audioStatus}
        engineMode={engineMode}
        onToggleListening={toggleVoiceListening}
        onChipClick={(chip) => {
          setVoiceRestockTranscript(`${chip} restock karo`);
          setIntakeMode("voice");
        }}
        onSubmitTranscript={(text) => {
          setVoiceRestockTranscript(text);
          setIntakeMode("voice");
        }}
      />

      {/* Bottom Tab Navigation (Fixed bottom-0 h-16) */}
      <BottomTabNav activeTab="stock" />

      {/* Polymorphic + Manual Stock Bottom Sheet Modal */}
      <ManualStockSheet
        open={isManualSheetOpen}
        onClose={() => {
          setIsManualSheetOpen(false);
          setManualInitialBarcode("");
        }}
        initialMode={activeMode}
        initialBarcode={manualInitialBarcode}
      />
    </div>
  );
}
