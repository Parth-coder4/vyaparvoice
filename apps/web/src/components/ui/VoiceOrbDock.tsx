"use client";

import * as React from "react";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { cn } from "@/lib/utils";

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
  transcript?: string;
  mode?: StoreMode;
  onChipClick?: (chip: string) => void;
  onToggleListening?: (listening: boolean) => void;
}

export function VoiceOrbDock({
  className,
  isListening: propListening,
  transcript: propTranscript,
  mode: propMode,
  onChipClick,
  onToggleListening,
}: VoiceOrbDockProps = {}) {
  const storeMode = usePosStore((state) => state.activeMode);
  const storeListening = usePosStore((state) => state.isListening);
  const toggleListening = usePosStore((state) => state.toggleListening);
  const storeTranscript = usePosStore((state) => state.transcript);
  const setTranscript = usePosStore((state) => state.setTranscript);
  const activeChip = usePosStore((state) => state.activeChip);
  const setActiveChip = usePosStore((state) => state.setActiveChip);

  const activeMode = propMode ?? storeMode;
  const isListening = propListening ?? storeListening;
  const transcript = propTranscript ?? storeTranscript;

  const chips = HINGLISH_CHIPS[activeMode] || HINGLISH_CHIPS.kirana;

  const handleChipClick = (chip: string) => {
    setActiveChip(chip);
    setTranscript(chip);
    onChipClick?.(chip);
  };

  const handleToggle = () => {
    toggleListening();
    onToggleListening?.(!isListening);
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
      {/* Demo Hinglish Chips Carousel */}
      <div
        role="group"
        aria-label="Suggested Hinglish Voice Commands"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1"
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

      {/* Voice Orb Trigger & aria-live="polite" Transcript Readout */}
      <div className="flex items-center gap-3">
        {/* Pulsing Voice Orb Button */}
        <button
          type="button"
          onClick={handleToggle}
          aria-label={isListening ? "Stop voice listening" : "Start voice listening"}
          aria-pressed={isListening}
          // Minimum 56x56px touch target (> 44px)
          className={cn(
            "min-h-[56px] min-w-[56px] w-14 h-14 rounded-full",
            "flex items-center justify-center cursor-pointer transition-all duration-base shrink-0",
            "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-primary",
            isListening
              ? "bg-accent text-surface animate-pulse ring-4 ring-accent/30 shadow-md scale-105"
              : "bg-primary text-surface hover:opacity-95 shadow-md active:scale-95"
          )}
        >
          {isListening ? (
            // Waveform pulse / Stop icon
            <svg
              className="w-6 h-6 animate-spin"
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

        {/* aria-live="polite" transcript readout */}
        <div
          role="region"
          aria-live="polite"
          aria-atomic="true"
          className={cn(
            "flex-1 min-h-[44px] px-3 py-2 bg-surface text-text rounded-md border border-text/10",
            "flex items-center text-sm font-base overflow-hidden",
            isListening && "border-accent ring-1 ring-accent/30"
          )}
        >
          {transcript ? (
            <span className="text-text font-medium truncate">
              {transcript}
            </span>
          ) : isListening ? (
            <span className="text-accent font-medium animate-pulse">
              Sun rahe hain... Boliye...
            </span>
          ) : (
            <span className="text-text/50 italic text-xs sm:text-sm truncate">
              Boliye: 20 wala nariyal tel, paav chini, Raju ke khate mein...
            </span>
          )}
        </div>
      </div>
    </aside>
  );
}
