"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface PinPadProps {
  pin?: string;
  onPinChange?: (pin: string) => void;
  onSubmit?: (pin: string) => void;
  onSwitchToOtp?: () => void;
  onOpenStoreSetup?: () => void;
  phone?: string;
  loading?: boolean;
  error?: string | null;
  className?: string;
}

export function PinPad({
  pin: controlledPin,
  onPinChange,
  onSubmit,
  onSwitchToOtp,
  onOpenStoreSetup,
  phone = "+91 98230 41198",
  loading = false,
  error = null,
  className,
}: PinPadProps) {
  // Uncontrolled fallback starting strictly at 0/4 empty dots
  const [internalPin, setInternalPin] = React.useState<string>("");
  const currentPin = controlledPin !== undefined ? controlledPin : internalPin;

  const handleKeyPress = (digit: string) => {
    if (loading || currentPin.length >= 4) return;
    const nextPin = currentPin + digit;
    if (controlledPin === undefined) {
      setInternalPin(nextPin);
    }
    onPinChange?.(nextPin);
    if (nextPin.length === 4) {
      onSubmit?.(nextPin);
    }
  };

  const handleBackspace = () => {
    if (loading || currentPin.length === 0) return;
    const nextPin = currentPin.slice(0, -1);
    if (controlledPin === undefined) {
      setInternalPin(nextPin);
    }
    onPinChange?.(nextPin);
  };

  const handleSubmit = () => {
    if (loading) return;
    if (currentPin.length === 4) {
      onSubmit?.(currentPin);
    }
  };

  return (
    <div
      className={cn(
        "w-full bg-surface rounded-xl p-4 shadow-sm border border-text/10 flex flex-col gap-4",
        className
      )}
    >
      {/* Compact Read-only Number Banner */}
      <div className="w-full bg-text/5 rounded-lg px-3 py-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-text/70 text-sm">
          <span className="font-medium">User:</span>
          <span className="font-mono font-bold text-text">{phone}</span>
        </div>
        <span className="text-[10px] font-mono font-bold uppercase tracking-wider bg-secondary/15 text-secondary px-2 py-0.5 rounded">
          Local Key Ready
        </span>
      </div>

      {/* Header & Switch to OTP link */}
      <div className="flex items-center justify-between text-xs sm:text-sm">
        <label className="font-mono text-text/60 uppercase tracking-wider font-semibold text-[11px]">
          4-Digit Security PIN
        </label>
        {onSwitchToOtp && (
          <button
            type="button"
            onClick={onSwitchToOtp}
            aria-label="Forgot PIN? Reset via WhatsApp OTP"
            className="font-mono text-primary hover:underline font-bold text-[11px] min-h-[44px] flex items-center cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
          >
            Forgot PIN? Reset via WhatsApp OTP
          </button>
        )}
      </div>

      {/* Tactile Dots Display (Empty 0/4 initialized) */}
      <div
        role="status"
        aria-live="polite"
        aria-label={`4-digit PIN entry: ${currentPin.length} of 4 digits entered`}
        className="w-full bg-text/5 rounded-xl py-4 flex items-center justify-center gap-4"
      >
        {[1, 2, 3, 4].map((dotIndex) => {
          const isFilled = dotIndex <= currentPin.length;
          return (
            <div
              key={dotIndex}
              aria-label={`PIN digit ${dotIndex}: ${isFilled ? "filled" : "empty"}`}
              className={cn(
                "w-4 h-4 rounded-full transition-all duration-150",
                isFilled
                  ? "bg-primary shadow-sm scale-110"
                  : "bg-text/20 border border-text/30"
              )}
            />
          );
        })}
      </div>

      {/* Error message */}
      {error && (
        <div
          role="alert"
          className="text-xs text-error font-medium text-center bg-error/10 py-1.5 px-3 rounded-lg border border-error/20"
        >
          {error}
        </div>
      )}

      {/* Ergonomic 3x4 Touch Numeric Keypad (Minimum 44x44px touch targets) */}
      <div className="grid grid-cols-3 gap-2 pt-1 select-none">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((num) => (
          <button
            key={num}
            type="button"
            onClick={() => handleKeyPress(num)}
            disabled={loading}
            aria-label={`Key ${num}`}
            className="min-h-[44px] min-w-[44px] h-14 rounded-xl bg-text/5 hover:bg-text/10 active:scale-95 text-text font-bold text-xl transition-all shadow-sm flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          >
            {num}
          </button>
        ))}

        {/* Backspace */}
        <button
          type="button"
          onClick={handleBackspace}
          disabled={loading || currentPin.length === 0}
          aria-label="Backspace"
          className="min-h-[44px] min-w-[44px] h-14 rounded-xl bg-text/10 hover:bg-text/15 active:scale-95 text-text/80 flex items-center justify-center transition-all shadow-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40"
        >
          <svg
            className="w-6 h-6 stroke-current"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M12 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M3 12l6.5-6.5A2 2 0 0110.91 5H20a2 2 0 012 2v10a2 2 0 01-2 2h-9.09a2 2 0 01-1.41-.59L3 12z"
            />
          </svg>
        </button>

        {/* Zero */}
        <button
          type="button"
          onClick={() => handleKeyPress("0")}
          disabled={loading}
          aria-label="Key 0"
          className="min-h-[44px] min-w-[44px] h-14 rounded-xl bg-text/5 hover:bg-text/10 active:scale-95 text-text font-bold text-xl transition-all shadow-sm flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
        >
          0
        </button>

        {/* Submit */}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={loading || currentPin.length !== 4}
          aria-label="Submit PIN"
          className="min-h-[44px] min-w-[44px] h-14 rounded-xl bg-secondary text-surface hover:opacity-95 active:scale-95 flex items-center justify-center transition-all shadow-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary disabled:opacity-40"
        >
          {loading ? (
            <span className="w-5 h-5 border-2 border-surface border-t-transparent rounded-full animate-spin" />
          ) : (
            <svg
              className="w-6 h-6 fill-current"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
            </svg>
          )}
        </button>
      </div>

      {/* Trigger for New Merchant Sign Up / Store Setup */}
      {onOpenStoreSetup && (
        <div className="pt-2 border-t border-text/10 text-center">
          <button
            type="button"
            onClick={onOpenStoreSetup}
            aria-label="Create Account or Register Shop"
            className="min-h-[44px] px-4 py-2 text-primary hover:underline font-bold text-sm cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
          >
            New Dukandar? Create Account / Register Shop
          </button>
        </div>
      )}
    </div>
  );
}
