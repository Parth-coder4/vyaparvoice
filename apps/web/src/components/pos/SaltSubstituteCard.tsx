"use client";

import * as React from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import type { SaltSubstituteOption } from "@/hooks/useVoiceOrb";
import { cn } from "@/lib/utils";

export interface SaltSubstituteCardProps {
  saltSubstitute?: SaltSubstituteOption | null;
  onAccept: (substitute: SaltSubstituteOption) => void;
  onSkip?: () => void;
  className?: string;
}

const DEFAULT_SUBSTITUTE: SaltSubstituteOption = {
  requested_sku: "Dolo 650",
  salt_name: "Paracetamol 650mg",
  substitute_sku_id: "SKU-MED-CALPOL-650",
  substitute_name: "Calpol 650",
  strips_in_stock: 12,
  mrp_paise: 3200,
  prompt_hi:
    "Dolo 650 stock mein nahi hai. Kya same salt Calpol 650 (12 strip stock mein) add karein?",
};

export function SaltSubstituteCard({
  saltSubstitute,
  onAccept,
  onSkip,
  className,
}: SaltSubstituteCardProps) {
  const sub = saltSubstitute || DEFAULT_SUBSTITUTE;
  const formattedPrice = (sub.mrp_paise / 100).toFixed(2);

  return (
    <Card
      mode="medical"
      aria-label="Out of Stock Salt Substitute Disambiguation"
      className={cn(
        "bg-surface text-text rounded-md shadow-md border-2 border-medical/50 p-md relative overflow-hidden",
        "flex flex-col gap-3",
        className
      )}
    >
      {/* Alert Banner & Salt Match Tag */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-md bg-medical/15 text-medical flex items-center justify-center shrink-0">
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
                strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
          </div>
          <div>
            <span className="font-mono text-[10px] uppercase font-bold text-medical block tracking-wider">
              Out of Stock Disambiguation
            </span>
            <h3 className="font-base text-sm sm:text-base font-bold text-text">
              {`${sub.requested_sku} (Micro Labs) is 0 Stock`}
            </h3>
          </div>
        </div>
        <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-medical/15 text-medical border border-medical/30">
          Salt Match 100%
        </span>
      </div>

      {/* Assistant Suggestion Box */}
      <div className="p-3 rounded-md bg-surface border border-medical/25 text-left text-sm space-y-1">
        {sub.requires_prescription_confirmation && (
          <div className="mb-2 p-1.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs font-semibold flex items-center gap-1.5">
            <span>⚠️</span>
            <span>Schedule H/H1: Requires Prescription Confirmation</span>
          </div>
        )}
        <p className="text-text leading-snug">
          {`Suggesting bio-equivalent OTC salt substitute: `}
          <span className="font-bold text-medical">{sub.substitute_name}</span>
        </p>
        <div className="flex items-center justify-between text-xs text-text/70 font-mono pt-1">
          <span>{`${sub.salt_name} • GSK`}</span>
          <span className="text-secondary font-bold">
            {`${sub.strips_in_stock} strips in stock • ₹${formattedPrice}`}
          </span>
        </div>
      </div>

      {/* Interactive 1-tap Actions */}
      <div className="flex items-center gap-2 pt-1">
        <Button
          type="button"
          variant="medical"
          size="md"
          onClick={() => onAccept(sub)}
          aria-label={`Yes, Add ${sub.substitute_name} for ₹${formattedPrice}`}
          className="flex-1 font-bold shadow-sm"
        >
          <svg
            className="w-4 h-4"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 4v16m8-8H4"
            />
          </svg>
          <span>{`Yes, Add ${sub.substitute_name} (₹${formattedPrice})`}</span>
        </Button>

        {onSkip && (
          <Button
            type="button"
            variant="ghost"
            size="md"
            onClick={onSkip}
            aria-label="Skip salt substitute"
            className="text-text/70 hover:text-text font-mono text-xs"
          >
            Skip
          </Button>
        )}
      </div>
    </Card>
  );
}
