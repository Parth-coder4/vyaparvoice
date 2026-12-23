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
  const rawId = React.useId();
  const uid = rawId.replace(/[:]/g, "");

  return (
    <svg
      role="img"
      aria-label="Vyapaar Voice - Voice-Powered Business Logo"
      width={size}
      height={size}
      viewBox="130 68 318 268"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0 select-none", className)}
      {...props}
    >
      <title>Vyapaar Voice Emblem</title>
      <defs>
        <linearGradient id={`${uid}-leftArmDark`} x1="15%" y1="10%" x2="85%" y2="95%">
          <stop offset="0%" stopColor="#1B1F5C" />
          <stop offset="55%" stopColor="#0E5A9E" />
          <stop offset="100%" stopColor="#00A8D6" />
        </linearGradient>

        <linearGradient id={`${uid}-innerCyanRibbon`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#00B4D8" />
          <stop offset="60%" stopColor="#00C4E0" />
          <stop offset="100%" stopColor="#008CC9" />
        </linearGradient>

        <linearGradient id={`${uid}-arrowOrange`} x1="10%" y1="90%" x2="90%" y2="10%">
          <stop offset="0%" stopColor="#DE6B14" />
          <stop offset="55%" stopColor="#F28C18" />
          <stop offset="100%" stopColor="#FBB01A" />
        </linearGradient>

        <linearGradient id={`${uid}-arrowGold`} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#F2911B" />
          <stop offset="50%" stopColor="#FBB71C" />
          <stop offset="100%" stopColor="#FFD02C" />
        </linearGradient>

        <linearGradient id={`${uid}-waveGrad`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#00D2E8" />
          <stop offset="55%" stopColor="#0D7CC4" />
          <stop offset="100%" stopColor="#312E81" />
        </linearGradient>

        <filter id={`${uid}-softShadow`} x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="#0F172A" floodOpacity="0.08" />
        </filter>
      </defs>

      <g filter={`url(#${uid}-softShadow)`}>
        <path
          d="M 192 132 L 228 132 C 242 132, 250 142, 258 158 L 308 262 C 316 278, 332 280, 344 264 L 334 294 C 318 322, 282 322, 266 292 L 202 158 C 196 146, 193 138, 192 132 Z"
          fill={`url(#${uid}-leftArmDark)`}
        />

        <path
          d="M 242 184 L 288 276 C 299 298, 323 298, 338 278 L 348 258 C 332 276, 310 274, 298 250 L 256 170 Z"
          fill={`url(#${uid}-innerCyanRibbon)`}
          opacity="0.95"
        />

        <path
          d="M 294 252 C 302 268, 318 268, 328 250 L 374 146 L 344 130 L 415 86 L 389 138 L 334 258 C 322 284, 298 286, 286 266 Z"
          fill={`url(#${uid}-arrowOrange)`}
        />

        <path
          d="M 415 86 L 426 168 L 399 154 L 344 268 C 331 292, 306 294, 292 278 C 308 284, 324 276, 334 258 L 389 138 Z"
          fill={`url(#${uid}-arrowGold)`}
        />

        <g fill={`url(#${uid}-waveGrad)`}>
          <rect x="150" y="206" width="8" height="22" rx="4" />
          <rect x="164" y="194" width="8" height="46" rx="4" />
          <rect x="178" y="182" width="8" height="72" rx="4" />
          <rect x="192" y="166" width="8" height="106" rx="4" />
          <rect x="206" y="184" width="8" height="62" rx="4" />
          <rect x="220" y="172" width="8" height="84" rx="4" />
          <rect x="234" y="154" width="8" height="96" rx="4" />
          <rect x="248" y="178" width="8" height="72" rx="4" />
          <rect x="262" y="202" width="8" height="36" rx="4" />
        </g>
      </g>
    </svg>
  );
}
