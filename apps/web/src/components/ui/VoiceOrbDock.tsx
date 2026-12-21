"use client";

import * as React from "react";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { cn } from "@/lib/utils";
import {
  detectBrowserAudioCapabilities,
  type AudioCapabilityStatus,
} from "@/lib/audioRecorder";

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
      className={cn(
        "fixed bottom-16 left-0 right-0 z-30",
        "bg-surface/95 backdrop-blur-md border-t border-text/10 shadow-md",
        "flex flex-col gap-2 p-2 sm:px-4 select-none",
        className
      )}
    >
      {/* Demo Hinglish Chips Carousel + Engine Status Pill */}
      <div className="flex items-center gap-2">
        <div
          role="group"
          aria-label="Suggested Hinglish Voice Commands"
          className="flex flex-1 items-center gap-2 overflow-x-auto no-scrollbar py-1 min-w-0"
        >
          <span className="text-xs font-mono font-semibold text-text/60 shrink-0 uppercase tracking-wider pl-1">
            Demo:
          </span>
          {chips.map((chip) => {
            const isSelected = activeChip === chip;
            return (
              <button
                key={chip}
                type="button"
                onClick={() => handleChipClick(chip)}
                // Minimum 44x44px touch target (NFR3)
                className={cn(
                  "min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-full font-base text-xs sm:text-sm font-medium",
                  "cursor-pointer transition-all duration-base shrink-0 border whitespace-nowrap",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  isSelected
                    ? "bg-primary text-surface border-primary shadow-sm"
                    : "bg-surface text-text/80 border-text/15 hover:border-primary hover:text-text hover:bg-text/5"
                )}
              >
                {chip}
              </button>
            );
          })}
        </div>

        {/* Compact Engine Status Pill */}
        <span
          data-testid="voice-engine-pill"
          className={cn(
            "shrink-0 px-2.5 py-1 rounded-full border text-[11px] font-mono font-semibold whitespace-nowrap",
            statusPill.className
          )}
        >
          {statusPill.label}
        </span>
      </div>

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
          className="flex-1 flex items-center gap-2 min-w-0"
        >
          <div className="flex-1 min-w-0 flex flex-col">
            <input
              type="text"
              value={typedText}
              onChange={(e) => {
                setTypedText(e.target.value);
                setTranscript(e.target.value);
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
    </aside>
  );
}
