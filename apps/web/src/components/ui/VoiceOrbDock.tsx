"use client";

import * as React from "react";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { cn } from "@/lib/utils";
import {
  detectBrowserAudioCapabilities,
  type AudioCapabilityStatus,
} from "@/lib/audioRecorder";
import {
  ParsedVoiceChips,
  type ParsedVoiceChipsProps,
} from "@/components/ui/ParsedVoiceChips";
import { dexieDb, type SkuItem } from "@/lib/dexieDb";
import { MASTER_SEED_SKUS } from "@/lib/fuzzyCatalog";
import { isDemoMode } from "@/lib/demoFixtures";

const MAX_SUGGESTIONS = 5;
const QTY_PREFIX_RE = /^(.*?(?:,\s*|\band\s+|\baur\s+|\b\d+(?:\.\d+)?\s*(?:kg|g|gm|gms|l|ltr|ml|pkt|pkts|peti|strip|strips|tab|tabs|coil|coils|m|mtr|pcs|pc|nos)?\s+))?([a-zA-Z\u0900-\u097F][a-zA-Z0-9\u0900-\u097F\s.-]*)$/;

function splitAutocompleteQuery(input: string): { prefix: string; query: string } {
  const trimmedStart = input.trimStart();
  if (!trimmedStart || trimmedStart.endsWith(" ")) {
    return { prefix: "", query: trimmedStart.trim() };
  }
  const match = trimmedStart.match(QTY_PREFIX_RE);
  if (!match) {
    return { prefix: "", query: trimmedStart.trim() };
  }
  const leading = match[1] || "";
  const tail = (match[2] || "").trim();
  return { prefix: leading, query: tail };
}

function rankSkuMatch(sku: SkuItem, q: string): number {
  const name = (sku.name || "").toLowerCase();
  if (name.startsWith(q)) return 0;
  const words = name.split(/[\s\-()/,]+/);
  if (words.some((w) => w.startsWith(q))) return 1;
  if (name.includes(q)) return 2;
  return 99;
}

function formatSuggestionPrice(sku: SkuItem): string {
  const paise = Number(sku.mrp_paise || 0);
  if (paise <= 0) return "";
  return `₹${(paise / 100).toFixed(paise % 100 === 0 ? 0 : 2)}`;
}

const HINGLISH_CHIPS: Record<StoreMode, string[]> = {
  kirana: [
    "20 wala nariyal tel",
    "paav chini",
    "Raju ke khate mein",
    "1kg refined oil",
  ],
  medical: [
    "Augmentin 625 Duo",
    "Calpol 650",
    "FEFO batch pick",
    "Schedule H loose tabs",
  ],
  electrical: [
    "Havells MCB 16A",
    "15m Finolex wire",
    "Anchor socket 5 pin",
    "2PC clarification check",
  ],
};

export interface VoiceOrbDockProps {
  className?: string;
  isListening?: boolean;
  isProcessing?: boolean;
  transcript?: string;
  mode?: StoreMode;
  error?: string | null;
  rmsLevel?: number;
  audioStatus?: AudioCapabilityStatus;
  engineMode?: string;
  onChipClick?: (chip: string) => void;
  onToggleListening?: (listening: boolean) => void;
  onSubmitTranscript?: (text: string) => void;
  onAiDeepListen?: () => void;
  isAiDeepListening?: boolean;
  lastAudioUrl?: string | null;
  onReplayLastAudio?: () => void;
  parsedChips?: ParsedVoiceChipsProps | null;
  catalog?: SkuItem[];
}

export function VoiceOrbDock({
  className,
  isListening: propListening,
  isProcessing = false,
  transcript: propTranscript,
  mode: propMode,
  error,
  rmsLevel = 0,
  audioStatus: propAudioStatus,
  engineMode: propEngineMode,
  onChipClick,
  onToggleListening,
  onSubmitTranscript,
  onAiDeepListen,
  isAiDeepListening = false,
  lastAudioUrl = null,
  onReplayLastAudio,
  parsedChips = null,
  catalog: propCatalog,
}: VoiceOrbDockProps) {
  const storeMode = usePosStore((state) => state.activeMode);
  const storeListening = usePosStore((state) => state.isListening);
  const toggleListening = usePosStore((state) => state.toggleListening);
  const storeTranscript = usePosStore((state) => state.transcript);
  const setTranscript = usePosStore((state) => state.setTranscript);
  const activeChip = usePosStore((state) => state.activeChip);
  const setActiveChip = usePosStore((state) => state.setActiveChip);
  const offlineMode = usePosStore((state) => state.offlineMode);

  const activeMode = propMode ?? storeMode;
  const isListening = propListening ?? storeListening;
  const transcript = propTranscript ?? storeTranscript;

  const [typedText, setTypedText] = React.useState(transcript);
  const [detectedAudioStatus, setDetectedAudioStatus] =
    React.useState<AudioCapabilityStatus>("ready");
  const [inventorySkus, setInventorySkus] = React.useState<SkuItem[]>(
    () => propCatalog ?? (isDemoMode() ? (MASTER_SEED_SKUS as unknown as SkuItem[]) : [])
  );
  const [isInputFocused, setIsInputFocused] = React.useState(false);
  const [highlightedIdx, setHighlightedIdx] = React.useState(-1);

  React.useEffect(() => {
    if (propCatalog) {
      setInventorySkus(propCatalog);
      return;
    }
    let active = true;
    async function loadSkusFromInventory() {
      try {
        const cached = await dexieDb.skus.toArray();
        if (active && Array.isArray(cached) && cached.length > 0) {
          setInventorySkus(cached);
          return;
        }
      } catch {
        // Dexie unavailable in SSR/tests
      }
      if (active && isDemoMode()) {
        setInventorySkus(MASTER_SEED_SKUS as unknown as SkuItem[]);
      }
    }
    void loadSkusFromInventory();
    return () => {
      active = false;
    };
  }, [propCatalog, activeMode, isInputFocused]);

  const { prefix: queryPrefix, query: activeQuery } = React.useMemo(
    () => splitAutocompleteQuery(typedText),
    [typedText]
  );

  const suggestions = React.useMemo(() => {
    const q = activeQuery.trim().toLowerCase();
    if (!isInputFocused || isListening || q.length < 2 || inventorySkus.length === 0) {
      return [];
    }
    const scored: Array<{ sku: SkuItem; rank: number; inMode: boolean }> = [];
    const seen = new Set<string>();
    for (const sku of inventorySkus) {
      if (!sku?.name || seen.has(sku.sku_id)) continue;
      const rank = rankSkuMatch(sku, q);
      if (rank < 99) {
        seen.add(sku.sku_id);
        scored.push({ sku, rank, inMode: sku.mode === activeMode });
      }
    }
    scored.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.inMode !== b.inMode) return a.inMode ? -1 : 1;
      const aStock = a.sku.stock_base_qty > 0 ? 1 : 0;
      const bStock = b.sku.stock_base_qty > 0 ? 1 : 0;
      if (aStock !== bStock) return bStock - aStock;
      return a.sku.name.localeCompare(b.sku.name);
    });
    return scored.slice(0, MAX_SUGGESTIONS).map((s) => s.sku);
  }, [activeQuery, isInputFocused, isListening, inventorySkus, activeMode]);

  React.useEffect(() => {
    setHighlightedIdx(-1);
  }, [activeQuery, suggestions.length]);

  const handleSelectSuggestion = (sku: SkuItem) => {
    const nextValue = `${queryPrefix}${sku.name}`;
    setTypedText(nextValue);
    setTranscript(nextValue);
    setActiveChip(null);
    setIsInputFocused(false);
    setHighlightedIdx(-1);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        prev <= 0 ? suggestions.length - 1 : prev - 1
      );
    } else if (e.key === "Enter" && highlightedIdx >= 0) {
      e.preventDefault();
      handleSelectSuggestion(suggestions[highlightedIdx]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setIsInputFocused(false);
      setHighlightedIdx(-1);
    }
  };

  React.useEffect(() => {
    setTypedText(transcript);
  }, [transcript]);

  React.useEffect(() => {
    if (propAudioStatus !== undefined) return;
    const caps = detectBrowserAudioCapabilities();
    setDetectedAudioStatus(caps.status);
  }, [propAudioStatus]);

  const effectiveAudioStatus = propAudioStatus ?? detectedAudioStatus;
  const effectiveEngineMode =
    propEngineMode ?? (offlineMode ? "offline_fallback" : "cloud");
  const clampedRms = Math.min(1, Math.max(0, rmsLevel));

  const chips = HINGLISH_CHIPS[activeMode] || HINGLISH_CHIPS.kirana;

  const handleChipClick = (chip: string) => {
    setActiveChip(chip);
    setTranscript(chip);
    setTypedText(chip);
    onChipClick?.(chip);
  };

  const handleToggle = () => {
    if (isProcessing) return;
    if (onToggleListening) {
      onToggleListening(!isListening);
    } else {
      toggleListening();
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = typedText.trim();
    if (!clean) return;
    setActiveChip(null);
    setTranscript(clean);
    setIsInputFocused(false);
    setHighlightedIdx(-1);
    if (onSubmitTranscript) {
      onSubmitTranscript(clean);
    } else if (onChipClick) {
      onChipClick(clean);
    }
  };

  const statusPill =
    effectiveAudioStatus === "https_required"
      ? {
          label: "HTTPS Required",
          className: "bg-error-container text-error border-error/20",
        }
      : effectiveEngineMode === "offline_fallback"
      ? {
          label: "Offline Edge",
          className: "bg-electrical/15 text-electrical border-electrical/30",
        }
      : effectiveEngineMode === "web_speech" ||
        effectiveEngineMode === "browser_web_speech"
      ? {
          label: "Web Speech",
          className: "bg-primary/10 text-primary border-primary/25",
        }
      : effectiveEngineMode === "groq_hinglish"
      ? {
          label: "Groq",
          className:
            "bg-secondary-container text-on-secondary-container border-secondary/20",
        }
      : {
          label: "Hinglish AI",
          className:
            "bg-secondary-container text-on-secondary-container border-secondary/20",
        };

  return (
    // CRITICAL layout contract (NFR3): VoiceOrbDock is fixed bottom-16 directly above fixed bottom-0 h-16 nav
    <aside
      aria-label="Voice Input Dock"
      style={{ bottom: "calc(4rem + env(safe-area-inset-bottom, 0px))" }}
      className={cn(
        "fixed bottom-16 left-0 right-0 z-30 px-safe",
        "bg-surface/95 backdrop-blur-md border-t border-text/10 shadow-md",
        "flex flex-col gap-2 p-2 sm:px-4 select-none",
        className
      )}
    >
      {/* Compact Voice Input Bar (Demo chips / AI Deep / Replay / Engine pill removed for clean UX) */}

      {/* Voice Orb Trigger & aria-live="polite" Transcript Readout */}
      <div className="flex items-center gap-3">
        {/* Pulsing Voice Orb Button with RMS-driven outer ring */}
        <div className="relative flex items-center justify-center shrink-0">
          {isListening && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full bg-accent/30 transition-transform duration-base motion-reduce:hidden"
              style={{
                transform: `scale(${(1 + clampedRms * 0.42).toFixed(3)})`,
                opacity: Number((0.3 + clampedRms * 0.55).toFixed(3)),
              }}
            />
          )}
          <button
            type="button"
            onClick={handleToggle}
            disabled={isProcessing}
            aria-busy={isProcessing}
            aria-label={isListening ? "Stop voice listening" : "Start voice listening"}
            aria-pressed={isListening}
            // Minimum 56x56px touch target (> 44px)
            className={cn(
              "relative z-10 min-h-[56px] min-w-[56px] w-14 h-14 rounded-full",
              "flex items-center justify-center transition-all duration-base shrink-0",
              "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-primary",
              isProcessing
                ? "bg-secondary text-surface cursor-wait opacity-90 shadow-md"
                : isListening
                ? "bg-accent text-surface ring-4 ring-accent/30 shadow-md scale-105 motion-reduce:scale-100 cursor-pointer"
                : effectiveAudioStatus === "https_required"
                ? "bg-error text-surface hover:opacity-95 shadow-md active:scale-95 motion-reduce:active:scale-100 cursor-pointer"
                : "bg-primary text-surface hover:opacity-95 shadow-md active:scale-95 motion-reduce:active:scale-100 cursor-pointer"
            )}
          >
            {isProcessing ? (
              <svg
                className="w-6 h-6 animate-spin motion-reduce:animate-none"
                fill="none"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8v8H4z"
                />
              </svg>
            ) : isListening ? (
              // Active listening microphone icon
              <svg
                className="w-6 h-6 animate-pulse motion-reduce:animate-none"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2.5}
                  d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 100-6 3 3 0 000 6z"
                />
              </svg>
            ) : (
              // Microphone icon
              <svg
                className="w-6 h-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 100-6 3 3 0 000 6z"
                />
              </svg>
            )}
          </button>
        </div>

        {/* Typeable Command Input & Submit + aria-live="polite" status */}
        <form
          onSubmit={handleFormSubmit}
          className="relative flex-1 flex items-center gap-2 min-w-0"
        >
          {suggestions.length > 0 && (
            <ul
              role="listbox"
              aria-label="Inventory product suggestions"
              data-testid="autocomplete-suggestions"
              className={cn(
                "absolute bottom-full left-0 right-0 mb-2 z-50",
                "bg-surface border border-text/15 rounded-lg shadow-lg overflow-hidden",
                "max-h-64 overflow-y-auto divide-y divide-text/10"
              )}
            >
              {suggestions.map((sku, idx) => {
                const isActive = idx === highlightedIdx;
                const priceLabel = formatSuggestionPrice(sku);
                const stockQty = Number(sku.stock_base_qty || 0);
                return (
                  <li key={sku.sku_id} role="option" aria-selected={isActive}>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectSuggestion(sku);
                      }}
                      className={cn(
                        "w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer",
                        isActive
                          ? "bg-primary/10 text-primary"
                          : "hover:bg-text/5 text-text"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold truncate">
                          {sku.name}
                        </span>
                        {sku.salt_name && (
                          <span className="block text-[11px] font-mono text-text/60 truncate">
                            {sku.salt_name}
                          </span>
                        )}
                      </div>
                      <div className="shrink-0 flex items-center gap-2 font-mono text-[11px]">
                        {priceLabel && (
                          <span className="font-bold text-text">
                            {priceLabel}
                          </span>
                        )}
                        <span
                          className={cn(
                            "px-1.5 py-0.5 rounded font-bold",
                            stockQty > 0
                              ? "bg-secondary/15 text-secondary"
                              : "bg-error/15 text-error"
                          )}
                        >
                          {stockQty > 0
                            ? `${stockQty} ${sku.base_unit}`
                            : "OOS"}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex-1 min-w-0 flex flex-col">
            <input
              type="text"
              value={typedText}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={suggestions.length > 0}
              onFocus={() => setIsInputFocused(true)}
              onBlur={() => setIsInputFocused(false)}
              onKeyDown={handleInputKeyDown}
              onChange={(e) => {
                setTypedText(e.target.value);
                setTranscript(e.target.value);
                setIsInputFocused(true);
              }}
              aria-label="Type voice command or item"
              placeholder={
                isProcessing
                  ? "Analyzing voice..."
                  : isListening
                  ? "Sun rahe hain... Boliye ya type karein..."
                  : effectiveAudioStatus === "https_required"
                  ? "Mic ke liye HTTPS zaroori — yahan type karein..."
                  : "Boliye ya type karein: 20 wala nariyal tel, paav chini..."
              }
              className={cn(
                "w-full min-h-[44px] px-3 py-2 bg-surface text-text rounded-md border border-text/15",
                "text-sm font-base placeholder:text-text/50",
                "focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary",
                isListening && "border-accent ring-1 ring-accent/30",
                isProcessing && "border-secondary ring-1 ring-secondary/30"
              )}
            />
            <div
              role="region"
              aria-live="polite"
              aria-atomic="true"
              className={
                error
                  ? "text-[11px] text-error font-medium mt-0.5 truncate"
                  : isProcessing
                  ? "text-[11px] text-secondary font-medium mt-0.5 truncate"
                  : effectiveAudioStatus === "https_required"
                  ? "text-[11px] text-error font-medium mt-0.5 truncate"
                  : isListening || transcript
                  ? "text-[11px] text-on-surface-variant font-medium mt-0.5 truncate"
                  : "sr-only"
              }
            >
              {error
                ? error
                : isProcessing
                ? "Analyzing voice..."
                : effectiveAudioStatus === "https_required" && !transcript
                ? "Mic ke liye HTTPS ya localhost zaroori hai — niche type karein"
                : transcript
                ? transcript
                : isListening
                ? "Sun rahe hain... Boliye..."
                : ""}
            </div>
          </div>

          <button
            type="submit"
            disabled={!typedText.trim()}
            aria-label="Submit typed command"
            className={cn(
              "min-h-[44px] min-w-[44px] px-3 rounded-md shrink-0",
              "flex items-center justify-center font-semibold text-sm transition-all",
              "bg-primary text-surface hover:opacity-95 active:scale-95 motion-reduce:active:scale-100",
              "disabled:opacity-40 disabled:cursor-not-allowed",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            )}
          >
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2.2}
                d="M5 12h14M12 5l7 7-7 7"
              />
            </svg>
          </button>
        </form>
      </div>

      {/* Duplicate ParsedVoiceChips (Sale/Udhaar/Jama + mini item chip) removed */}
    </aside>
  );
}
