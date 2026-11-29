"use client";

import * as React from "react";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { cn } from "@/lib/utils";

interface ModeOption {
  id: StoreMode;
  label: string;
  hindiLabel: string;
  activeClass: string;
}

const MODES: ModeOption[] = [
  {
    id: "kirana",
    label: "Kirana",
    hindiLabel: "किराना",
    activeClass: "bg-secondary text-surface shadow-md",
  },
  {
    id: "medical",
    label: "Medical",
    hindiLabel: "दवा",
    activeClass: "bg-medical text-surface shadow-md",
  },
  {
    id: "electrical",
    label: "Electrical",
    hindiLabel: "बिजली",
    activeClass: "bg-electrical text-surface shadow-md",
  },
];

export interface StoreModeSwitcherProps {
  mode?: StoreMode;
  className?: string;
  onModeChange?: (mode: StoreMode) => void;
}

export function StoreModeSwitcher({
  mode: propMode,
  className,
  onModeChange,
}: StoreModeSwitcherProps) {
  const storeMode = usePosStore((state) => state.activeMode);
  const activeMode = propMode ?? storeMode;
  const setActiveMode = usePosStore((state) => state.setActiveMode);

  const handleSelect = (mode: StoreMode) => {
    setActiveMode(mode);
    onModeChange?.(mode);
  };

  return (
    <div
      role="radiogroup"
      aria-label="Store Trade Mode Switcher"
      className={cn(
        "inline-flex items-center p-1 bg-surface border border-text/15 rounded-full select-none",
        className
      )}
    >
      {MODES.map((mode) => {
        const isSelected = activeMode === mode.id;
        return (
          <button
            key={mode.id}
            type="button"
            role="radio"
            aria-checked={isSelected}
            onClick={() => handleSelect(mode.id)}
            className={cn(
              // WCAG AA requirement: >= 44x44px touch target
              "min-h-[44px] min-w-[44px] px-3 sm:px-4 py-2 rounded-full font-base text-sm font-semibold",
              "flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-base",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-primary",
              isSelected
                ? mode.activeClass
                : "text-text/70 hover:text-text hover:bg-text/5 bg-transparent"
            )}
          >
            <span>{mode.label}</span>
            <span className="text-xs opacity-80 hidden xs:inline">({mode.hindiLabel})</span>
          </button>
        );
      })}
    </div>
  );
}
