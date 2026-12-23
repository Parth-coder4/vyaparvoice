"use client";

import * as React from "react";
import type { VoiceLineDelta } from "@/hooks/useVoiceOrb";
import type { RetailIntent } from "@/lib/offlineVoiceParser";
import { cn } from "@/lib/utils";

export interface ParsedVoiceChipsProps {
  deltas: VoiceLineDelta[];
  customerName?: string | null;
  retailIntent?: RetailIntent;
  confidenceTier?: "high" | "low";
  onUpdateQty?: (skuId: string, nextQty: number) => void;
  onRemoveDelta?: (skuId: string) => void;
  onChangeIntent?: (intent: RetailIntent) => void;
  onClearCustomer?: () => void;
  onRetryWithAi?: () => void;
  className?: string;
}

const INTENT_OPTIONS: Array<{ id: RetailIntent; label: string }> = [
  { id: "SALE", label: "Sale" },
  { id: "CREDIT", label: "Udhaar" },
  { id: "PAYMENT", label: "Jama" },
];

/**
 * Live Tap-to-Fix UI Chips rendered below the voice transcript so shopkeepers
 * can adjust quantities, remove an item, switch intent, or trigger Groq rescue
 * with a single tap instead of re-speaking.
 */
export function ParsedVoiceChips({
  deltas,
  customerName,
  retailIntent = "SALE",
  confidenceTier = "high",
  onUpdateQty,
  onRemoveDelta,
  onChangeIntent,
  onClearCustomer,
  onRetryWithAi,
  className,
}: ParsedVoiceChipsProps) {
  if (deltas.length === 0 && !customerName && confidenceTier !== "low") {
    return null;
  }

  return (
    <div
      data-testid="parsed-voice-chips"
      className={cn(
        "flex flex-wrap items-center gap-1.5 pt-1 border-t border-text/10",
        className
      )}
    >
      {/* Intent chip */}
      {onChangeIntent && (
        <div
          role="radiogroup"
          aria-label="Voice entry intent"
          className="inline-flex items-center rounded-full bg-surface-container border border-text/10 p-0.5 shrink-0"
        >
          {INTENT_OPTIONS.map((opt) => {
            const active = retailIntent === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChangeIntent(opt.id)}
                className={cn(
                  "min-h-[44px] px-2.5 rounded-full text-[11px] font-mono font-bold transition-colors cursor-pointer",
                  active
                    ? opt.id === "CREDIT"
                      ? "bg-error text-surface"
                      : opt.id === "PAYMENT"
                        ? "bg-secondary text-surface"
                        : "bg-primary text-surface"
                    : "text-text/70 hover:text-text"
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Customer chip */}
      {customerName && (
        <span className="inline-flex items-center gap-1 min-h-[44px] pl-3 pr-1 rounded-full bg-primary/10 text-primary border border-primary/20 text-xs font-semibold shrink-0">
          <span>{customerName}</span>
          {onClearCustomer && (
            <button
              type="button"
              onClick={onClearCustomer}
              aria-label={`Remove customer ${customerName}`}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-primary/15 cursor-pointer"
            >
              ×
            </button>
          )}
        </span>
      )}

      {/* Editable item chips */}
      {deltas.map((delta, idx) => (
        <div
          key={`${delta.sku_id || delta.sku_name}-${idx}`}
          className="inline-flex items-center gap-1 min-h-[44px] px-2 rounded-full bg-surface border border-text/15 shadow-xs text-xs font-medium max-w-full"
        >
          {onUpdateQty && delta.action !== "undo" && (
            <button
              type="button"
              onClick={() =>
                onUpdateQty(delta.sku_id, Math.max(0.25, Number((delta.qty_input - 1).toFixed(2))))
              }
              aria-label={`Decrease ${delta.sku_name} quantity`}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-text/5 font-bold cursor-pointer"
            >
              −
            </button>
          )}
          <span className="font-mono font-bold text-primary whitespace-nowrap">
            {delta.qty_input} {delta.unit_input}
          </span>
          <span className="truncate max-w-[140px]">{delta.sku_name}</span>
          {onUpdateQty && delta.action !== "undo" && (
            <button
              type="button"
              onClick={() =>
                onUpdateQty(delta.sku_id, Number((delta.qty_input + 1).toFixed(2)))
              }
              aria-label={`Increase ${delta.sku_name} quantity`}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-text/5 font-bold cursor-pointer"
            >
              +
            </button>
          )}
          {onRemoveDelta && delta.sku_id && (
            <button
              type="button"
              onClick={() => onRemoveDelta(delta.sku_id)}
              aria-label={`Remove ${delta.sku_name}`}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-error hover:bg-error/10 cursor-pointer"
            >
              ×
            </button>
          )}
        </div>
      ))}

      {/* Low-confidence AI rescue chip */}
      {confidenceTier === "low" && onRetryWithAi && (
        <button
          type="button"
          onClick={onRetryWithAi}
          data-testid="btn-retry-with-ai"
          className="min-h-[44px] px-3 rounded-full bg-electrical/15 text-electrical border border-electrical/30 text-xs font-bold hover:bg-electrical/25 cursor-pointer transition-colors"
        >
          Retry with AI
        </button>
      )}
    </div>
  );
}
