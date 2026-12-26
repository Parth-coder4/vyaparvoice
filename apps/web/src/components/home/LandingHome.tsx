"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Mic,
  ScanLine,
  Clock,
  ShieldCheck,
  ArrowRight,
  Check,
  WifiOff,
  Smartphone,
  Calculator,
  Package,
  Store,
  Stethoscope,
  Zap,
  MessageCircle,
  Sparkles,
} from "lucide-react";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";
import { LogoSplashTransition } from "@/components/auth/LogoSplashTransition";
import { isCapacitorNative } from "@/lib/authFetch";
import "./landing.css";

interface WalkthroughStep {
  id: string;
  stepNum: string;
  label: string;
  title: string;
  description: string;
  accentClass: string;
  calloutText: string;
  arrowStroke: string;
}

const WALKTHROUGH_STEPS: WalkthroughStep[] = [
  {
    id: "voice-pos",
    stepNum: "01",
    label: "Voice POS",
    title: "Speak orders in natural Hinglish",
    description:
      "Tap the mic and say items with Indian fractions like paav, aadha, or strip. Deterministic code calculates exact rates and GST in integer paise.",
    accentClass: "text-primary",
    calloutText: "1 tap confirms the bill",
    arrowStroke: "var(--color-secondary)",
  },
  {
    id: "ocr-stock",
    stepNum: "02",
    label: "Bill OCR",
    title: "Scan supplier bills into live stock",
    description:
      "Snap a distributor invoice or scan a barcode. Extract item names, batches, expiries, and GST breakdown before committing straight to inventory.",
    accentClass: "text-secondary",
    calloutText: "Batch & expiry auto-parsed",
    arrowStroke: "var(--color-primary)",
  },
  {
    id: "expiry-radar",
    stepNum: "03",
    label: "Radar",
    title: "Catch expiring stock before it is lost",
    description:
      "FEFO batch tracking highlights medicines and groceries nearing expiry alongside low-stock items so you can return or restock in two taps.",
    accentClass: "text-medical",
    calloutText: "Return or restock fast",
    arrowStroke: "var(--color-medical)",
  },
  {
    id: "khata-ledger",
    stepNum: "04",
    label: "Khata",
    title: "Tamper-evident ledger & WhatsApp bills",
    description:
      "Track customer Udhaar balances with an append-only SHA-256 hash-chained log. Share clean receipt images or thermal slips in seconds.",
    accentClass: "text-electrical",
    calloutText: "SHA-256 verified receipt",
    arrowStroke: "var(--color-electrical)",
  },
];

const HERO_SAMPLE_COMMANDS = [
  {
    text: '"20 wala nariyal tel, paav chini"',
    mode: "Kirana",
    items: [
      { name: "Nariyal Tel", price: "₹20.00" },
      { name: "Chini Loose 250g", price: "₹74.00" },
    ],
    total: "₹94.00",
  },
  {
    text: '"Augmentin 625 Duo, 1 strip"',
    mode: "Medical",
    items: [
      { name: "Augmentin 625 Duo", price: "₹204.00" },
      { name: "Batch AUG-2409 · Exp 08/27", price: "FEFO" },
    ],
    total: "₹204.00",
  },
  {
    text: '"15m Finolex 2.5mm wire"',
    mode: "Electrical",
    items: [
      { name: "Finolex 2.5mm FR Wire", price: "₹675.00" },
      { name: "24M Warranty · 15 m", price: "Cut" },
    ],
    total: "₹675.00",
  },
];

const WAVE_HEIGHTS = [10, 20, 28, 18, 32, 22, 14, 24, 12];

function CurvedArrow({
  stroke = "var(--color-secondary)",
  className = "",
  d = "M 6 6 C 28 6, 44 18, 52 40",
}: {
  stroke?: string;
  className?: string;
  d?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 52"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        key={stroke + d}
        d={d}
        stroke={stroke}
        strokeWidth="2.5"
        strokeLinecap="round"
        className="vv-arrow-path"
      />
      <path
        d="M 45 35 L 53 42 L 57 32"
        stroke={stroke}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="vv-arrow-path"
      />
    </svg>
  );
}

function PhoneScreenContent({ stepIndex }: { stepIndex: number }) {
  if (stepIndex === 0) {
    return (
      <div className="vv-screen-enter flex flex-col gap-2.5 h-full">
        {/* Top bar */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold text-primary">Kirana POS</span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-secondary/15 text-secondary font-bold">
              Online
            </span>
          </div>
          <span className="text-[9px] font-mono text-on-surface-variant">Counter #1</span>
        </div>

        {/* Parsed speech bar */}
        <div className="rounded-lg bg-surface-container-low border border-outline-variant/60 p-2 flex items-center gap-2">
          <div className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Mic className="w-3.5 h-3.5" />
          </div>
          <p className="text-[10px] font-medium text-text truncate">
            &ldquo;20 wala nariyal tel, paav chini&rdquo;
          </p>
        </div>

        {/* Payment pills */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="py-1 rounded bg-secondary text-on-secondary text-[9px] font-mono font-bold text-center">
            CASH
          </div>
          <div className="py-1 rounded bg-surface-container-low text-on-surface-variant text-[9px] font-mono font-bold text-center">
            UPI
          </div>
          <div className="py-1 rounded bg-surface-container-low text-on-surface-variant text-[9px] font-mono font-bold text-center">
            UDHAAR
          </div>
        </div>

        {/* Basket items */}
        <div className="rounded-lg bg-surface border border-outline-variant/60 p-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-text leading-tight">
                Nariyal Tel (20 wala)
              </p>
              <p className="text-[9px] font-mono text-on-surface-variant">1 pkt × ₹20.00</p>
            </div>
            <span className="text-[11px] font-mono font-bold text-text">₹20.00</span>
          </div>
          <div className="h-px bg-outline-variant/40" />
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-text leading-tight">
                Chini Loose (250g)
              </p>
              <p className="text-[9px] font-mono text-secondary">Paav / 0.25 kg</p>
            </div>
            <span className="text-[11px] font-mono font-bold text-text">₹74.00</span>
          </div>
        </div>

        {/* Confirm CTA target */}
        <div className="mt-auto relative">
          <div className="w-full py-2.5 px-3 rounded-lg bg-secondary text-on-secondary flex items-center justify-between shadow-sm ring-2 ring-secondary/25">
            <span className="text-[11px] font-bold">Confirm Bill (₹94.00)</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </div>
        </div>
      </div>
    );
  }

  if (stepIndex === 1) {
    return (
      <div className="vv-screen-enter flex flex-col gap-2.5 h-full">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-primary">Stock Intake OCR</span>
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary/10 text-primary font-bold">
            INV-8821
          </span>
        </div>

        {/* Invoice scanner frame */}
        <div className="relative h-20 rounded-lg bg-surface-container-low border border-dashed border-primary/40 overflow-hidden p-2 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[9px] font-mono text-on-surface-variant">
            <span>Mahalaxmi Distributors</span>
            <span>GST OK</span>
          </div>
          <div className="flex flex-col gap-1">
            <div className="h-1.5 w-4/5 rounded bg-primary/15" />
            <div className="h-1.5 w-3/5 rounded bg-primary/10" />
            <div className="h-1.5 w-2/3 rounded bg-primary/15" />
          </div>
          <div
            aria-hidden="true"
            className="vv-scan-line absolute left-2 right-2 top-2 h-0.5 bg-secondary rounded-full"
          />
        </div>

        {/* Extracted rows */}
        <div className="rounded-lg bg-surface border border-outline-variant/60 p-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-text">Augmentin 625 Duo</p>
              <p className="text-[9px] font-mono text-medical">Batch AUG-2409 · Exp 08/27</p>
            </div>
            <span className="text-[10px] font-mono font-bold text-secondary">+5 strip</span>
          </div>
          <div className="h-px bg-outline-variant/40" />
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-text">Calpol 650</p>
              <p className="text-[9px] font-mono text-medical">Batch CP-118 · Exp 11/27</p>
            </div>
            <span className="text-[10px] font-mono font-bold text-secondary">+12 strip</span>
          </div>
        </div>

        <div className="mt-auto w-full py-2.5 px-3 rounded-lg bg-primary text-on-primary flex items-center justify-between shadow-sm ring-2 ring-primary/25">
          <span className="text-[11px] font-bold">Commit to Inventory</span>
          <Check className="w-3.5 h-3.5" />
        </div>
      </div>
    );
  }

  if (stepIndex === 2) {
    return (
      <div className="vv-screen-enter flex flex-col gap-2.5 h-full">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-primary">Inventory Radar</span>
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-error-container text-error font-bold">
            2 Alerts
          </span>
        </div>

        {/* Expiry alert */}
        <div className="rounded-lg bg-surface border border-error/25 p-2.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-text">Azithral 500</span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-error-container text-error font-bold">
              18d left
            </span>
          </div>
          <p className="text-[9px] font-mono text-on-surface-variant">
            Batch AZ-42 · 12 strips in stock
          </p>
          <div className="flex gap-1.5 pt-0.5">
            <span className="flex-1 text-center py-1 rounded bg-error text-on-primary text-[9px] font-bold">
              Mark Return
            </span>
            <span className="flex-1 text-center py-1 rounded bg-surface-container-low text-text text-[9px] font-bold">
              Alert Supplier
            </span>
          </div>
        </div>

        {/* Low stock alert */}
        <div className="rounded-lg bg-surface border border-electrical/35 p-2.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-text">Aashirvaad Atta 5kg</span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-electrical/15 text-electrical font-bold">
              Low
            </span>
          </div>
          <p className="text-[9px] font-mono text-on-surface-variant">
            2 pkt left · Reorder level 20
          </p>
          <div className="w-full text-center py-1 rounded bg-secondary text-on-secondary text-[9px] font-bold">
            Quick Restock +20 pkt
          </div>
        </div>

        <div className="mt-auto rounded-lg bg-medical/10 text-medical p-2 text-center text-[9px] font-mono font-bold">
          FEFO picks earliest valid batch automatically
        </div>
      </div>
    );
  }

  return (
    <div className="vv-screen-enter flex flex-col gap-2.5 h-full">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold text-primary">Udhaar Ledger</span>
        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-secondary/15 text-secondary font-bold">
          Verified
        </span>
      </div>

      {/* Receipt preview */}
      <div className="rounded-lg bg-surface border border-outline-variant/60 p-2.5 flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold text-text">Raju Sharma</span>
          <span className="text-[10px] font-mono font-bold text-error">₹340 Due</span>
        </div>
        <div className="h-px bg-outline-variant/50 border-dashed" />
        <div className="flex items-center justify-between text-[9px] font-mono text-on-surface-variant">
          <span>Prev balance</span>
          <span>₹246.00</span>
        </div>
        <div className="flex items-center justify-between text-[9px] font-mono text-text font-bold">
          <span>Today&apos;s bill</span>
          <span>+₹94.00</span>
        </div>
      </div>

      {/* Hash verification box */}
      <div className="rounded-lg bg-surface-container-low border border-secondary/25 p-2 flex flex-col gap-1">
        <div className="flex items-center gap-1 text-secondary">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span className="text-[9px] font-bold">SHA-256 Hash Chain</span>
        </div>
        <span className="text-[9px] font-mono text-on-surface-variant break-all">
          9f4a8b71...c82e5b61
        </span>
      </div>

      {/* Share action */}
      <div className="mt-auto grid grid-cols-2 gap-1.5">
        <div className="py-2 rounded-lg bg-secondary text-on-secondary flex items-center justify-center gap-1 text-[10px] font-bold">
          <MessageCircle className="w-3 h-3" />
          WhatsApp
        </div>
        <div className="py-2 rounded-lg bg-primary text-on-primary flex items-center justify-center text-[10px] font-bold">
          Receipt Image
        </div>
      </div>
    </div>
  );
}

export function LandingHome() {
  const router = useRouter();
  const [activeStep, setActiveStep] = React.useState(0);
  const [heroCommandIdx, setHeroCommandIdx] = React.useState(0);
  const [isNativeApp, setIsNativeApp] = React.useState(false);
  const [showLoginSplash, setShowLoginSplash] = React.useState(false);
  const stepRefs = React.useRef<Array<HTMLDivElement | null>>([]);
  const stickyBarRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    setIsNativeApp(isCapacitorNative());
    router.prefetch("/login");
  }, [router]);

  const handleLoginClick = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      // Preserve normal browser behavior for modified/middle clicks
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
        return;
      }
      e.preventDefault();
      if (showLoginSplash) return;
      setShowLoginSplash(true);
    },
    [showLoginSplash]
  );

  const handleSplashComplete = React.useCallback(() => {
    router.push("/login");
  }, [router]);

  // Cycle hero voice command preview gently
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setHeroCommandIdx((prev) => (prev + 1) % HERO_SAMPLE_COMMANDS.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, []);

  // Scroll-driven screen switching using exact card viewport positions (works reliably on desktop & mobile)
  React.useEffect(() => {
    let rafId = 0;

    const updateActiveFromScroll = () => {
      rafId = 0;
      const cards = stepRefs.current.filter(Boolean) as HTMLDivElement[];
      if (cards.length === 0) return;

      const isDesktop = typeof window !== "undefined" && window.innerWidth >= 1024;
      // Dynamically compute the focal line inside the visible scroll band below the sticky stage
      const stickyBottom = stickyBarRef.current
        ? Math.max(64, stickyBarRef.current.getBoundingClientRect().bottom)
        : isDesktop
          ? 128
          : 420;
      const focalY = stickyBottom + (window.innerHeight - stickyBottom) * 0.35;

      let closestIdx = 0;
      let closestDist = Number.POSITIVE_INFINITY;

      for (let i = 0; i < cards.length; i++) {
        const rect = cards[i].getBoundingClientRect();
        const cardCenter = rect.top + rect.height / 2;
        const dist = Math.abs(cardCenter - focalY);
        if (dist < closestDist) {
          closestDist = dist;
          closestIdx = i;
        }
      }

      setActiveStep((prev) => (prev === closestIdx ? prev : closestIdx));
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateActiveFromScroll);
      }
    };

    updateActiveFromScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  const handleSelectStep = (idx: number, shouldScroll = false) => {
    setActiveStep(idx);
    if (shouldScroll) {
      const target = stepRefs.current[idx];
      if (target) {
        const stickyBottom = stickyBarRef.current
          ? Math.max(64, stickyBarRef.current.getBoundingClientRect().bottom)
          : 128;
        const rect = target.getBoundingClientRect();
        const top = window.scrollY + rect.top - stickyBottom - 24;
        window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      }
    }
  };

  const currentStep = WALKTHROUGH_STEPS[activeStep] ?? WALKTHROUGH_STEPS[0];
  const heroCmd = HERO_SAMPLE_COMMANDS[heroCommandIdx];

  return (
    <div className={`vv-landing min-h-dvh pt-16 flex flex-col ${isNativeApp ? "pb-24" : "pb-20 md:pb-0"}`}>
      {/* Fixed Minimal Header (immune to sticky scroll quirks on all browsers & WebViews) */}
      <header className="fixed top-0 left-0 right-0 z-40 bg-surface/95 backdrop-blur-md border-b border-outline-variant/50 pt-safe">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <Link
            href="/home"
            className="vv-focus inline-flex items-center gap-2.5 rounded-md min-h-[44px]"
          >
            <VyaparEmblem size={34} />
            <span className="font-bold text-base sm:text-lg text-primary tracking-tight">
              Vyapaar Voice
            </span>
          </Link>

          <Link
            href="/login"
            onClick={handleLoginClick}
            className="vv-focus inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-md bg-primary text-on-primary text-sm font-semibold shadow-md hover:opacity-95 active:scale-[0.98] transition-transform"
          >
            Login
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </header>

      {/* HERO SECTION */}
      <section className="vv-grid-bg relative overflow-x-clip pt-8 pb-12 sm:pt-14 sm:pb-16">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8 items-center">
          {/* Copy Column */}
          <div className="lg:col-span-6 flex flex-col items-start gap-5">
            <h1 className="text-4xl sm:text-5xl font-bold text-primary tracking-tight leading-[1.08] min-w-0 [overflow-wrap:break-word]">
              Speak it. Bill it.{" "}
              <br className="hidden lg:block" />
              Track it.
            </h1>

            <p className="text-base sm:text-lg text-on-surface-variant leading-relaxed max-w-md">
              Voice-first billing, bill scanning, and khata built for Kirana, Medical, and Electrical counters.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1 w-full sm:w-auto">
              <Link
                href="/login"
                onClick={handleLoginClick}
                data-testid="landing-get-started"
                className="vv-focus inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-md bg-primary text-on-primary font-semibold text-base shadow-md hover:opacity-95 active:scale-[0.98] transition-transform flex-1 sm:flex-initial"
              >
                Get Started
                <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href="#how-it-works"
                className="vv-focus inline-flex items-center justify-center min-h-[48px] px-5 rounded-md bg-surface text-primary border border-outline-variant font-semibold text-sm hover:bg-surface-container-low active:scale-[0.98] transition-transform flex-1 sm:flex-initial"
              >
                See how it works
              </a>
            </div>
          </div>

          {/* Hero Animated Showcase: frameless full-width on mobile/native, phone bezel on desktop */}
          <div className="lg:col-span-6 flex flex-col items-center relative py-2 w-full">
            {/* Floating annotation callout pointing to the mic / listening showcase */}
            <div className="vv-callout-pop flex items-end gap-1 self-start sm:self-center lg:self-start ml-1 sm:-ml-24 -mb-2 md:-mb-3 z-20">
              <div className="bg-surface border border-secondary/30 rounded-md px-3 py-1.5 shadow-md">
                <p className="text-xs font-semibold text-secondary leading-tight">
                  Tap &amp; speak Hinglish
                </p>
              </div>
              <CurvedArrow
                stroke="var(--color-secondary)"
                className="w-11 h-9 -mb-1.5 md:-mb-2 shrink-0"
                d="M 4 10 C 26 8, 42 20, 50 42"
              />
            </div>

            <div
              className={
                isNativeApp
                  ? "relative w-full max-w-[420px] rounded-2xl bg-surface p-4 shadow-md border border-outline-variant/60"
                  : "vv-phone-float relative w-full max-w-[400px] md:w-[292px] md:max-w-none rounded-2xl md:rounded-[34px] bg-surface md:bg-inverse-surface p-4 md:p-2.5 shadow-md border border-outline-variant/60 md:border-text/15"
              }
            >
              {/* Speaker notch (desktop bezel only — hidden on mobile phones and Capacitor app) */}
              {!isNativeApp && (
                <div className="hidden md:flex w-20 h-4 rounded-full bg-inverse-surface mx-auto mb-1.5 items-center justify-center">
                  <div className="w-10 h-1 rounded-full bg-surface/20" />
                </div>
              )}

              {/* Live Animated Screen Content */}
              <div
                className={
                  isNativeApp
                    ? "bg-background rounded-xl p-3.5 min-h-[300px] flex flex-col gap-3 overflow-hidden"
                    : "rounded-xl md:rounded-[26px] bg-background p-3.5 min-h-[300px] md:min-h-[372px] flex flex-col gap-3 overflow-hidden"
                }
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <VyaparEmblem size={20} />
                    <span className="text-xs font-bold text-primary">Vyapaar Voice</span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-secondary/15 text-secondary font-semibold">
                    {heroCmd.mode}
                  </span>
                </div>

                {/* Live cycling voice command */}
                <div className="rounded-md bg-surface border border-outline-variant/60 p-3 shadow-sm flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-secondary flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5" />
                      Listening
                    </span>
                    <div className="flex items-center gap-0.5 h-6" aria-hidden="true">
                      {WAVE_HEIGHTS.map((h, i) => (
                        <span
                          key={i}
                          className="vv-wave-bar w-1 rounded-full bg-accent"
                          style={{
                            height: `${h}px`,
                            animationDelay: `${i * 0.11}s`,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  <p
                    key={heroCommandIdx}
                    className="vv-screen-enter text-xs font-medium text-text leading-snug"
                  >
                    {heroCmd.text}
                  </p>
                </div>

                {/* Quick parsed summary (synced with cycling voice command) */}
                <div
                  key={`summary-${heroCommandIdx}`}
                  className="vv-screen-enter rounded-md bg-surface border border-outline-variant/60 p-3 flex flex-col gap-2"
                >
                  {heroCmd.items.map((item) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-semibold text-text truncate">
                        {item.name}
                      </span>
                      <span className="font-mono font-bold text-text shrink-0">
                        {item.price}
                      </span>
                    </div>
                  ))}
                  <div className="h-px bg-outline-variant/50" />
                  <div className="flex items-center justify-between text-xs font-mono font-bold text-primary">
                    <span>Total</span>
                    <span>{heroCmd.total}</span>
                  </div>
                </div>

                {/* Pulsing Mic Orb at bottom of phone */}
                <div className="mt-auto pt-2 flex flex-col items-center gap-2">
                  <div className="relative flex items-center justify-center">
                    <span
                      aria-hidden="true"
                      className="vv-orb-pulse absolute w-14 h-14 rounded-full bg-accent/40"
                    />
                    <div className="relative z-10 w-14 h-14 rounded-full bg-primary text-on-primary flex items-center justify-center shadow-md">
                      <Mic className="w-6 h-6" />
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-on-surface-variant">
                    Works online &amp; offline
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* INTERACTIVE SCROLL-DRIVEN HOW IT WORKS */}
      <section
        id="how-it-works"
        className="scroll-mt-16 py-12 sm:py-20 bg-surface border-y border-outline-variant/50"
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col gap-6 lg:gap-8">
          <div className="flex flex-col gap-2 max-w-xl">
            <h2 className="text-2xl sm:text-3xl font-bold text-primary tracking-tight">
              How every counter task flows
            </h2>
            <p className="text-sm sm:text-base text-on-surface-variant">
              Scroll through the four screens—or tap a step—to see the view update live.
            </p>
          </div>

          {/* Sticky Tabs (+ Sticky Compact Frameless Preview on Mobile/Native so it ALWAYS stays visible while scrolling!) */}
          <div
            ref={stickyBarRef}
            className="sticky top-16 z-30 -mx-4 px-4 sm:-mx-6 sm:px-6 bg-surface/95 backdrop-blur-md border-b border-outline-variant/40 flex flex-col gap-2 py-2.5"
          >
            <div
              role="tablist"
              aria-label="Workflow steps"
              className="grid grid-cols-4 sm:flex sm:items-center gap-1.5 sm:gap-2"
            >
              {WALKTHROUGH_STEPS.map((step, idx) => {
                const isActive = idx === activeStep;
                return (
                  <button
                    key={step.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => handleSelectStep(idx, true)}
                    className={
                      isActive
                        ? "vv-focus min-h-[44px] px-1.5 sm:px-4 rounded-md bg-primary text-on-primary text-[11px] sm:text-sm font-semibold cursor-pointer transition-transform active:scale-95 shadow-sm whitespace-nowrap text-center"
                        : "vv-focus min-h-[44px] px-1.5 sm:px-4 rounded-md bg-surface-container-low text-on-surface-variant text-[11px] sm:text-sm font-semibold hover:bg-surface-container cursor-pointer transition-transform active:scale-95 whitespace-nowrap text-center"
                    }
                  >
                    <span className="sm:hidden">{step.stepNum} {step.label.replace("Voice ", "").replace("Bill ", "")}</span>
                    <span className="hidden sm:inline">{step.stepNum} · {step.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Mobile / Tablet / Native sticky frameless animated screen */}
            <div className="lg:hidden flex flex-col items-center w-full pt-1 pb-1">
              <div className="vv-callout-pop flex items-center gap-2 mb-1" key={`mobile-callout-${currentStep.id}`}>
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-surface-container-low text-text border border-outline-variant/60">
                  {currentStep.calloutText}
                </span>
                <CurvedArrow
                  stroke={currentStep.arrowStroke}
                  className="w-8 h-6 -mb-2 shrink-0"
                  d="M 4 8 C 22 8, 36 16, 48 38"
                />
              </div>
              <div className="w-full max-w-[420px] rounded-2xl bg-background p-2.5 border border-outline-variant/60 shadow-sm h-[250px] overflow-hidden flex flex-col">
                <PhoneScreenContent key={`mobile-screen-${activeStep}`} stepIndex={activeStep} />
              </div>
              <div className="flex items-center gap-2 mt-2" aria-hidden="true">
                {WALKTHROUGH_STEPS.map((step, idx) => (
                  <button
                    key={`mobile-dot-${step.id}`}
                    type="button"
                    tabIndex={-1}
                    onClick={() => handleSelectStep(idx, true)}
                    className={
                      idx === activeStep
                        ? "h-1.5 w-6 rounded-full bg-primary transition-transform cursor-pointer"
                        : "h-1.5 w-1.5 rounded-full bg-outline-variant cursor-pointer"
                    }
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Interactive Step Showcase: sticky phone bezel on desktop + scrollable story cards on both */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-start">
            {/* Desktop Sticky Phone Bezel Column (hidden on mobile where sticky frameless preview is pinned above) */}
            <div className="hidden lg:flex lg:col-span-5 lg:sticky lg:top-[148px] flex-col items-center w-full">
              {/* Dynamic callout arrow matching active step */}
              <div className="vv-callout-pop flex items-center gap-2 mb-2" key={`callout-${currentStep.id}`}>
                <span className="text-xs font-semibold px-3 py-1 rounded-md bg-surface-container-low text-text border border-outline-variant/60">
                  {currentStep.calloutText}
                </span>
                <CurvedArrow
                  stroke={currentStep.arrowStroke}
                  className="w-10 h-8 -mb-3 shrink-0"
                  d="M 4 8 C 22 8, 36 16, 48 38"
                />
              </div>

              <div
                className={
                  isNativeApp
                    ? "relative w-full max-w-[420px] rounded-2xl bg-surface p-3 shadow-md border border-outline-variant/60"
                    : "relative w-[290px] rounded-[34px] bg-inverse-surface p-2.5 shadow-md border border-text/15"
                }
              >
                {!isNativeApp && (
                  <div className="flex w-16 h-3.5 rounded-full bg-inverse-surface mx-auto mb-1.5 items-center justify-center">
                    <div className="w-9 h-1 rounded-full bg-surface/20" />
                  </div>
                )}
                <div
                  className={
                    isNativeApp
                      ? "rounded-xl bg-background p-3.5 h-[360px] overflow-hidden flex flex-col"
                      : "rounded-[26px] bg-background p-3.5 h-[360px] overflow-hidden flex flex-col"
                  }
                >
                  <PhoneScreenContent key={activeStep} stepIndex={activeStep} />
                </div>
              </div>

              {/* Animated step progress dots */}
              <div className="flex items-center gap-2 mt-4" aria-hidden="true">
                {WALKTHROUGH_STEPS.map((step, idx) => (
                  <button
                    key={`dot-${step.id}`}
                    type="button"
                    tabIndex={-1}
                    onClick={() => handleSelectStep(idx, true)}
                    className={
                      idx === activeStep
                        ? "h-2 w-6 rounded-full bg-primary transition-transform cursor-pointer"
                        : "h-2 w-2 rounded-full bg-outline-variant cursor-pointer"
                    }
                  />
                ))}
              </div>
            </div>

            {/* Scrollable Story Steps Column (generous vertical height so every step cleanly triggers as you scroll) */}
            <div className="relative z-10 lg:col-span-7 flex flex-col gap-5 lg:gap-8 pb-20 lg:pb-24">
              {WALKTHROUGH_STEPS.map((step, idx) => {
                const isActive = idx === activeStep;
                return (
                  <div
                    key={step.id}
                    data-step-index={idx}
                    ref={(el) => {
                      stepRefs.current[idx] = el;
                    }}
                    onClick={() => handleSelectStep(idx, false)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleSelectStep(idx, false);
                      }
                    }}
                    className={
                      isActive
                        ? "vv-focus rounded-md p-5 sm:p-7 min-h-[168px] lg:min-h-[240px] flex items-center bg-background border-2 border-primary/40 shadow-md cursor-pointer transition-transform"
                        : "vv-focus rounded-md p-5 sm:p-7 min-h-[168px] lg:min-h-[240px] flex items-center bg-surface border border-outline-variant/60 hover:bg-surface-container-low cursor-pointer transition-transform opacity-75"
                    }
                  >
                    <div className="flex items-start gap-4">
                      <span
                        className={`font-mono text-lg font-bold shrink-0 ${step.accentClass}`}
                      >
                        {step.stepNum}
                      </span>
                      <div className="flex flex-col gap-1.5 min-w-0">
                        <h3 className="text-lg sm:text-xl font-bold text-text leading-snug">
                          {step.title}
                        </h3>
                        <p className="text-sm sm:text-base text-on-surface-variant leading-relaxed">
                          {step.description}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* THREE TRADE VERTICALS */}
      <section className="py-12 sm:py-16">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col gap-8">
          <div className="flex flex-col gap-2 max-w-xl">
            <h2 className="text-2xl sm:text-3xl font-bold text-primary tracking-tight">
              Built for three trade counters
            </h2>
            <p className="text-sm sm:text-base text-on-surface-variant">
              Switch modes anytime from the header without losing local cart or stock data.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            <article className="rounded-md bg-surface border border-outline-variant/60 border-t-4 border-t-secondary p-5 flex flex-col gap-3 shadow-sm">
              <div className="w-10 h-10 rounded-md bg-secondary/10 text-secondary flex items-center justify-center">
                <Store className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-text">Kirana</h3>
              <p className="text-sm text-on-surface-variant leading-relaxed">
                Loose weight fractions like paav and aadha kilo, price-based packs, and instant Udhaar khata.
              </p>
            </article>

            <article className="rounded-md bg-surface border border-outline-variant/60 border-t-4 border-t-medical p-5 flex flex-col gap-3 shadow-sm">
              <div className="w-10 h-10 rounded-md bg-medical/10 text-medical flex items-center justify-center">
                <Stethoscope className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-text">Medical</h3>
              <p className="text-sm text-on-surface-variant leading-relaxed">
                FEFO batch picking, Schedule H tags, expiry return alerts, and salt-substitute lookup.
              </p>
            </article>

            <article className="rounded-md bg-surface border border-outline-variant/60 border-t-4 border-t-electrical p-5 flex flex-col gap-3 shadow-sm">
              <div className="w-10 h-10 rounded-md bg-electrical/10 text-electrical flex items-center justify-center">
                <Zap className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-text">Electrical</h3>
              <p className="text-sm text-on-surface-variant leading-relaxed">
                Wire coil-to-meter cutting, warranty badges, barcode intake, and spec clarification cards.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* ENGINEERING TRUST STRIP (Real product facts only) */}
      <section className="py-10 sm:py-14 bg-surface border-t border-outline-variant/50">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="flex items-start gap-3">
            <WifiOff className="w-5 h-5 text-primary shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-text">Offline-first edge</h3>
              <p className="text-xs text-on-surface-variant leading-relaxed">
                IndexedDB writes first and syncs back when internet returns.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <Calculator className="w-5 h-5 text-secondary shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-text">Exact paise math</h3>
              <p className="text-xs text-on-surface-variant leading-relaxed">
                Zero floating-point rounding and zero LLM arithmetic.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <ScanLine className="w-5 h-5 text-medical shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-text">Hybrid OCR &amp; barcode</h3>
              <p className="text-xs text-on-surface-variant leading-relaxed">
                Scan invoices or barcodes straight into batch-tracked stock.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <Smartphone className="w-5 h-5 text-electrical shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-text">Web, PWA &amp; Android</h3>
              <p className="text-xs text-on-surface-variant leading-relaxed">
                Use in any browser or install the native Capacitor app.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* CLOSING CTA */}
      <section className="py-12 sm:py-16">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <div className="rounded-md bg-primary text-on-primary p-7 sm:p-10 flex flex-col items-center text-center gap-4 shadow-md">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Try your counter by voice
            </h2>
            <p className="text-sm sm:text-base text-on-primary/80 max-w-md">
              Sign in with Google or your 4-digit shop PIN and start billing in seconds.
            </p>
            <Link
              href="/login"
              onClick={handleLoginClick}
              data-testid="landing-cta-bottom"
              className="vv-focus mt-1 inline-flex items-center justify-center gap-2 min-h-[48px] px-7 rounded-md bg-surface text-primary font-bold text-base hover:bg-surface-container-low active:scale-[0.98] transition-transform shadow-sm"
            >
              Get Started
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Minimal Footer */}
      <footer className="mt-auto border-t border-outline-variant/50 bg-surface py-6 pb-safe">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <VyaparEmblem size={24} />
            <span className="text-sm font-bold text-primary">Vyapaar Voice</span>
          </div>
          <div className="flex items-center gap-5 text-sm text-on-surface-variant">
            <a href="#how-it-works" className="vv-focus hover:text-primary rounded">
              How it works
            </a>
            <Link href="/login" onClick={handleLoginClick} className="vv-focus hover:text-primary rounded">
              Login
            </Link>
          </div>
        </div>
      </footer>

      {/* Sticky Thumb-Reach Action Bar on Mobile & Capacitor Native App */}
      <div
        className={
          isNativeApp
            ? "fixed bottom-0 left-0 right-0 z-40 bg-surface/95 backdrop-blur-md border-t border-outline-variant/60 px-4 py-3 pb-safe flex items-center gap-3 shadow-md"
            : "md:hidden fixed bottom-0 left-0 right-0 z-40 bg-surface/95 backdrop-blur-md border-t border-outline-variant/60 px-4 py-3 pb-safe flex items-center gap-3 shadow-md"
        }
      >
        <Link
          href="/login"
          onClick={handleLoginClick}
          data-testid="landing-mobile-sticky-cta"
          className="vv-focus flex-1 inline-flex items-center justify-center gap-2 min-h-[48px] px-5 rounded-md bg-primary text-on-primary font-semibold text-base shadow-md active:scale-[0.98] transition-transform"
        >
          Get Started
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>

      {showLoginSplash && (
        <LogoSplashTransition onComplete={handleSplashComplete} durationMs={1550} />
      )}
    </div>
  );
}
