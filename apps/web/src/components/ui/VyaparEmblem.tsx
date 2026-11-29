import * as React from "react";
import { cn } from "@/lib/utils";

export interface VyaparEmblemProps extends React.SVGAttributes<SVGSVGElement> {
  size?: number;
}

export function VyaparEmblem({
  size = 36,
  className,
  ...props
}: VyaparEmblemProps) {
  return (
    <svg
      role="img"
      aria-label="VyaparVoice Emblem"
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0 select-none", className)}
      {...props}
    >
      <title>VyaparVoice Emblem</title>
      {/* Outer tactile rounded shield container */}
      <rect
        x="2"
        y="2"
        width="44"
        height="44"
        rx="12"
        className="fill-primary"
      />

      {/* Internal subtle geometric grid / ledger texture */}
      <path
        d="M10 14h28M10 34h28"
        stroke="var(--color-surface)"
        strokeOpacity="0.15"
        strokeWidth="1.5"
        strokeDasharray="2 3"
      />

      {/* The Central Monogram "V" with Stylized Retail Scale & Acoustic Wave */}
      {/* Left arm of V: Robust mechanical bar */}
      <path
        d="M12 16L24 38L27 32L17 16H12Z"
        className="fill-surface"
      />

      {/* Right arm of V / Voice Sound Waves: Dynamic progressive arcs */}
      <path
        d="M24 38L36 16H31L24 30L21 24L19 28L24 38Z"
        stroke="var(--color-surface)"
        strokeWidth="0.5"
        className="fill-surface"
      />

      {/* Acoustic Voice Wave Arcs emitting from the right horn */}
      <path
        d="M32 17C34.5 19.5 36 23 36 27C36 30.5 34.5 33.5 32 36"
        stroke="var(--color-accent)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M37 20C38.8 22 40 24.5 40 27C40 29.5 38.8 32 37 34"
        stroke="var(--color-secondary)"
        strokeWidth="2"
        strokeLinecap="round"
      />

      {/* Central Tactile Balance Pivot Dot */}
      <circle
        cx="24"
        cy="24"
        r="3"
        className="fill-accent"
      />
    </svg>
  );
}
