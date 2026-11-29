"use client";

import * as React from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import type { VoiceClarification, VoiceClarificationOption } from "@/hooks/useVoiceOrb";
import { cn } from "@/lib/utils";

export interface ClarificationCardProps {
  clarification?: VoiceClarification | null;
  onSelectOption: (option: VoiceClarificationOption) => void;
  onDismiss?: () => void;
  className?: string;
}

const DEFAULT_OPTIONS: VoiceClarificationOption[] = [
  {
    sku_id: "SKU-ELE-HAV-MCB-16A",
    label: "16A Single Pole",
    rating: "16A",
    curve: "C-Curve",
    location: "Shelf A2 (24 pcs)",
    mrp_paise: 18500,
    voice_hint: 'Say "Solah"',
    in_stock: true,
  },
  {
    sku_id: "SKU-ELE-HAV-MCB-32A",
    label: "32A Double Pole",
    rating: "32A",
    curve: "Heavy Load",
    location: "Shelf A2 (11 pcs)",
    mrp_paise: 22000,
    voice_hint: 'Say "Battis"',
    in_stock: true,
  },
];

export function ClarificationCard({
  clarification,
  onSelectOption,
  onDismiss,
  className,
}: ClarificationCardProps) {
  const promptText =
    clarification?.prompt_hi ||
    "Havells MCB: 16 Amp ya 32 Amp? Kaunsa rating chahiye?";
  const confidence = clarification?.confidence ?? 0.78;
  const rawOptions = clarification?.options && clarification.options.length > 0
    ? clarification.options
    : DEFAULT_OPTIONS;

  return (
    <Card
      mode="electrical"
      aria-label="2PC Specification Clarification"
      className={cn(
        "bg-surface text-text rounded-md shadow-md border-2 border-electrical/50 p-md relative overflow-hidden",
        "flex flex-col gap-3",
        className
      )}
    >
      {/* Card Header & Confidence Badge */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-electrical opacity-75"></span>
            <span className="relative inline-flex rounded-full h-3 w-3 bg-electrical"></span>
          </span>
          <h3 className="font-base text-base sm:text-lg font-bold text-text leading-tight">
            Awaiting Specification
          </h3>
        </div>
        <div className="px-2.5 py-1 rounded-full bg-electrical/15 text-text font-mono text-xs font-bold border border-electrical/30">
          {`${confidence.toFixed(2)} Acoustic Conf.`}
        </div>
      </div>

      {/* Spoken Query Prompt Callout */}
      <div className="p-3 rounded-md bg-surface border border-electrical/25 text-left">
        <span className="font-mono text-xs font-bold text-electrical uppercase tracking-wider block">
          Pending Clarification Question:
        </span>
        <p className="font-base text-base font-bold text-text italic mt-0.5">
          {`"${promptText}"`}
        </p>
        <p className="text-xs text-text/70 mt-1">
          Item requested: Havells Euro-II Series C-Curve
        </p>
      </div>

      {/* Disambiguation Option Buttons (minimum 44x44px target) */}
      <div className="flex flex-col gap-2">
        <span className="font-mono text-xs uppercase font-bold text-text/70 px-0.5">
          Choose or Speak Option:
        </span>

        {rawOptions.map((opt, idx) => {
          const rating = opt.rating || (idx === 0 ? "16A" : "32A");
          const label = opt.label || (idx === 0 ? "16A Single Pole" : "32A Double Pole");
          const curve = opt.curve || (idx === 0 ? "C-Curve" : "Heavy Load");
          const location = opt.location || (idx === 0 ? "Shelf A2 (24 pcs)" : "Shelf A2 (11 pcs)");
          const pricePaise = opt.mrp_paise || (idx === 0 ? 18500 : 22000);
          const voiceHint = opt.voice_hint || (idx === 0 ? 'Say "Solah"' : 'Say "Battis"');

          return (
            <button
              key={opt.sku_id || idx}
              type="button"
              onClick={() => onSelectOption(opt)}
              aria-label={`Select option ${label} for ₹${(pricePaise / 100).toFixed(2)}`}
              className={cn(
                "w-full text-left bg-surface hover:bg-electrical/5 active:scale-[0.98] transition-all",
                "rounded-md p-3 flex items-center justify-between gap-3 min-h-[56px] border-2 border-electrical/30 shadow-sm cursor-pointer",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-electrical"
              )}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-md bg-electrical text-surface font-mono text-sm font-bold flex items-center justify-center shrink-0 shadow-sm">
                  {rating}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-base text-sm sm:text-base font-bold text-text truncate">
                      {label}
                    </span>
                    <span className="px-1.5 py-0.5 bg-secondary/15 text-secondary font-mono text-[10px] rounded font-semibold">
                      {curve}
                    </span>
                  </div>
                  <span className="text-xs text-text/70 flex items-center gap-1 mt-0.5 font-mono">
                    {location}
                  </span>
                </div>
              </div>

              <div className="flex flex-col items-end shrink-0">
                <span className="font-mono text-base font-bold text-text">
                  {`₹${(pricePaise / 100).toFixed(2)}`}
                </span>
                <span className="mt-1 px-2 py-0.5 rounded-full bg-electrical/15 text-text border border-electrical/30 font-mono text-[10px] font-bold">
                  {voiceHint}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Footer / Dismiss */}
      <div className="flex items-center justify-between pt-1">
        <span className="text-xs text-text/60 font-mono">
          10kA Breaking Capacity
        </span>
        {onDismiss && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onDismiss}
            aria-label="Skip clarification"
            className="text-xs font-mono text-text/70 hover:text-text"
          >
            Skip
          </Button>
        )}
      </div>
    </Card>
  );
}
