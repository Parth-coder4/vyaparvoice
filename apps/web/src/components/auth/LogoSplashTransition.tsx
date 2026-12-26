"use client";

import * as React from "react";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";

export interface LogoSplashTransitionProps {
  /** Called once the logo reveal + exit animation completes. */
  onComplete: () => void;
  /** Total duration in milliseconds (default 1550ms, within 1.2s–2.0s). */
  durationMs?: number;
}

const SPLASH_WAVE_HEIGHTS = [10, 18, 26, 20, 30, 20, 26, 18, 10];

export function LogoSplashTransition({
  onComplete,
  durationMs = 1550,
}: LogoSplashTransitionProps) {
  const [exiting, setExiting] = React.useState(false);

  React.useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    if (prefersReduced) {
      const quickTimer = window.setTimeout(onComplete, 200);
      return () => window.clearTimeout(quickTimer);
    }

    const exitStart = Math.max(400, durationMs - 280);
    const exitTimer = window.setTimeout(() => setExiting(true), exitStart);
    const doneTimer = window.setTimeout(onComplete, durationMs);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [durationMs, onComplete]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Opening Vyapaar Voice Login"
      data-testid="logo-splash-transition"
      className={
        exiting
          ? "vv-splash-exit fixed inset-0 z-[100] bg-background flex flex-col items-center justify-center px-6"
          : "vv-splash-overlay fixed inset-0 z-[100] bg-background flex flex-col items-center justify-center px-6"
      }
    >
      {/* Subtle radial glow backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 vv-grid-bg opacity-60"
      />

      {/* Centered Animated Emblem */}
      <div className="relative flex flex-col items-center gap-5">
        <div className="relative flex items-center justify-center">
          {/* Expanding ring 1 */}
          <span
            aria-hidden="true"
            className="vv-splash-ring absolute w-36 h-36 sm:w-44 sm:h-44 rounded-full border-2 border-accent/40"
          />
          {/* Expanding ring 2 */}
          <span
            aria-hidden="true"
            className="vv-splash-ring-delayed absolute w-36 h-36 sm:w-44 sm:h-44 rounded-full border-2 border-primary/25"
          />
          {/* Large Logo */}
          <div className="vv-splash-logo relative z-10 w-32 h-32 sm:w-40 sm:h-40 rounded-3xl bg-surface shadow-md border border-outline-variant/50 flex items-center justify-center">
            <VyaparEmblem size={112} className="w-24 h-24 sm:w-28 sm:h-28" />
          </div>
        </div>

        {/* Wordmark */}
        <div className="vv-splash-wordmark flex flex-col items-center gap-1.5 text-center">
          <h2 className="text-2xl sm:text-3xl font-bold text-primary tracking-tight">
            Vyapaar Voice
          </h2>
          <p className="text-xs font-mono text-on-surface-variant">
            Voice-first billing &amp; khata
          </p>
        </div>

        {/* Animated voice wave indicator */}
        <div className="vv-splash-wave flex items-center gap-1 h-7" aria-hidden="true">
          {SPLASH_WAVE_HEIGHTS.map((h, i) => (
            <span
              key={i}
              className="vv-wave-bar w-1 rounded-full bg-accent"
              style={{
                height: `${h}px`,
                animationDelay: `${i * 0.08}s`,
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
