"use client";

import * as React from "react";
import { TopStatusBar } from "@/components/ui/TopStatusBar";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { VoiceOrbDock } from "@/components/ui/VoiceOrbDock";
import { ToastHost } from "@/components/ui/ToastHost";
import { CheckoutCart, type CartItem } from "@/components/pos/CheckoutCart";
import { ClarificationCard } from "@/components/pos/ClarificationCard";
import { SaltSubstituteCard } from "@/components/pos/SaltSubstituteCard";
import { StoreSetupModal } from "@/components/pos/StoreSetupModal";
import {
  useVoiceOrb,
  type VoiceClarification,
  type SaltSubstituteOption,
  type VoiceClarificationOption,
  type VoiceParseResponse,
} from "@/hooks/useVoiceOrb";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";
import { apiClient } from "@/lib/apiClient";
import { cn } from "@/lib/utils";

// Mode-specific initial demo carts matching contracts W1, W2, W3
export const DEFAULT_CARTS: Record<StoreMode, CartItem[]> = {
  kirana: [
    {
      sku_id: "SKU-KIR-COCONUT-20",
      sku_name: "Nariyal Tel (20 wala)",
      qty: 1,
      unit: "pkt",
      unit_price_paise: 2000,
      line_total_paise: 2000,
      mode: "kirana",
      confidence: 0.99,
      remaining_base_qty: 48,
    },
    {
      sku_id: "SKU-KIR-SUGAR-PAAV",
      sku_name: "Chini Loose",
      qty: 0.25,
      unit: "kg",
      unit_price_paise: 29600,
      line_total_paise: 7400,
      mode: "kirana",
      loose_breakdown: "Aadha Kilo (Paav / 250g)",
      confidence: 0.98,
      remaining_base_qty: 38500,
    },
  ],
  medical: [
    {
      sku_id: "SKU-MED-AUG-625",
      sku_name: "Augmentin 625 Duo",
      qty: 4,
      unit: "tab",
      unit_price_paise: 2040,
      line_total_paise: 8160,
      mode: "medical",
      schedule_class: "H",
      batch_no: "AUG-2409",
      expiry_date: "08/27",
      loose_breakdown: "4 of 10 tabs",
      confidence: 0.95,
      remaining_base_qty: 6,
    },
  ],
  electrical: [
    {
      sku_id: "SKU-ELE-FIN-25",
      sku_name: "Finolex 2.5mm FR Wire (Red)",
      qty: 15,
      unit: "m",
      unit_price_paise: 4500,
      line_total_paise: 67500,
      mode: "electrical",
      warranty_months: 24,
      remaining_base_qty: 75,
      reel_total_m: 90,
      confidence: 0.94,
    },
  ],
};

export const DEFAULT_CLARIFICATION: VoiceClarification = {
  prompt_hi: "Havells MCB: 16 Amp ya 32 Amp? Kaunsa rating chahiye?",
  confidence: 0.78,
  options: [
    {
      sku_id: "SKU-ELE-HAV-MCB-16A",
      label: "16A Single Pole",
      rating: "16A",
      mrp_paise: 18500,
      in_stock: true,
    },
    {
      sku_id: "SKU-ELE-HAV-MCB-32A",
      label: "32A Double Pole",
      rating: "32A",
      mrp_paise: 22000,
      in_stock: true,
    },
  ],
};

export const DEFAULT_SALT_SUBSTITUTE: SaltSubstituteOption = {
  requested_sku: "Dolo 650",
  salt_name: "Paracetamol 650mg",
  substitute_sku_id: "SKU-MED-CALPOL-650",
  substitute_name: "Calpol 650",
  strips_in_stock: 12,
  mrp_paise: 3200,
  prompt_hi:
    "Dolo 650 stock mein nahi hai. Kya same salt Calpol 650 (12 strip stock mein) add karein?",
};

export interface CheckoutPosContentProps {
  mode?: StoreMode;
  offlineMode?: boolean;
}

export function CheckoutPosContent({
  mode: propMode,
  offlineMode: propOffline,
}: CheckoutPosContentProps = {}) {
  const storeMode = usePosStore((state) => state.activeMode);
  const activeMode = propMode ?? storeMode;
  const setActiveMode = usePosStore((state) => state.setActiveMode);
  const toastCheckout = usePosStore((state) => state.toastCheckout);
  const addToast = usePosStore((state) => state.addToast);

  const storeOfflineMode = usePosStore((state) => state.offlineMode);
  const isOffline = propOffline ?? storeOfflineMode;

  const shopName = useAuthStore((state) => state.shopName);
  const counterLabel = useAuthStore((state) => state.counterLabel);
  const deviceKey = useAuthStore((state) => state.deviceKey);

  const [cartItems, setCartItems] = React.useState<CartItem[]>(
    () => DEFAULT_CARTS[activeMode] || DEFAULT_CARTS.kirana
  );
  const [customerName, setCustomerName] = React.useState<string>("Raju Sharma");
  const [paymentMode, setPaymentMode] = React.useState<"cash" | "upi" | "udhaar">(
    activeMode === "kirana" ? "udhaar" : "cash"
  );
  const [showSetup, setShowSetup] = React.useState<boolean>(false);

  // Active Disambiguations
  const [clarification, setClarification] = React.useState<VoiceClarification | null>(
    () => (activeMode === "electrical" ? DEFAULT_CLARIFICATION : null)
  );

  const [saltSubstitute, setSaltSubstitute] = React.useState<SaltSubstituteOption | null>(
    () => (activeMode === "medical" ? DEFAULT_SALT_SUBSTITUTE : null)
  );

  // Update cart and disambiguations when Store Mode changes
  React.useEffect(() => {
    setCartItems(DEFAULT_CARTS[activeMode] || DEFAULT_CARTS.kirana);
    setPaymentMode(activeMode === "kirana" ? "udhaar" : "cash");

    if (activeMode === "electrical") {
      setClarification(DEFAULT_CLARIFICATION);
      setSaltSubstitute(null);
    } else if (activeMode === "medical") {
      setSaltSubstitute(DEFAULT_SALT_SUBSTITUTE);
      setClarification(null);
    } else {
      setClarification(null);
      setSaltSubstitute(null);
    }
  }, [activeMode]);

  // Handle Voice Parse Response
  const handleVoiceParsed = React.useCallback(
    (response: VoiceParseResponse) => {
      if (response.customer_name) {
        setCustomerName(response.customer_name);
      }
      if (response.payment_mode) {
        setPaymentMode(response.payment_mode);
      }
      if (response.clarification) {
        setClarification(response.clarification);
      }
      if (response.salt_substitute) {
        setSaltSubstitute(response.salt_substitute);
      }

      // Process deltas
      if (response.deltas && response.deltas.length > 0) {
        response.deltas.forEach((delta) => {
          if (delta.action === "undo") {
            setCartItems((prev) => {
              if (prev.length === 0) return prev;
              const next = [...prev];
              next.pop();
              return next;
            });
          } else if (delta.action === "add" || delta.action === "update") {
            setCartItems((prev) => {
              const existingIdx = prev.findIndex((i) => i.sku_id === delta.sku_id);
              if (existingIdx >= 0) {
                const next = [...prev];
                next[existingIdx] = {
                  ...next[existingIdx],
                  qty: delta.qty_input,
                  line_total_paise: delta.line_total_paise,
                };
                return next;
              }
              const newItem: CartItem = {
                sku_id: delta.sku_id,
                sku_name: delta.sku_name,
                qty: delta.qty_input,
                unit: delta.unit_input,
                unit_price_paise: delta.unit_price_paise,
                line_total_paise: delta.line_total_paise,
                mode: activeMode,
                batch_no: delta.batch_no,
                expiry_date: delta.expiry_date,
                schedule_class: delta.schedule_class,
                warranty_months: delta.warranty_months,
                remaining_base_qty: delta.remaining_base_qty,
                confidence: delta.confidence,
              };
              return [...prev, newItem];
            });
          }
        });
      }
    },
    [activeMode]
  );

  const {
    isListening,
    transcript,
    toggleListening,
    handleChipClick,
    engineMode,
    isOfflineFallback,
    latencyMs,
  } = useVoiceOrb({
    mode: activeMode,
    onParsed: handleVoiceParsed,
  });

  const showOfflineBadge = isOfflineFallback || isOffline;

  // 2PC Clarification Acceptance
  const handleSelectClarification = (option: VoiceClarificationOption) => {
    const newItem: CartItem = {
      sku_id: option.sku_id,
      sku_name: `Havells MCB (${option.label || option.rating})`,
      qty: 1,
      unit: "pcs",
      unit_price_paise: option.mrp_paise || 18500,
      line_total_paise: option.mrp_paise || 18500,
      mode: "electrical",
      warranty_months: 24,
      confidence: 0.99,
    };

    setCartItems((prev) => [...prev, newItem]);
    setClarification(null);

    addToast({
      type: "info",
      title: "Specification Clarified",
      message: `Added Havells MCB ${option.rating || "16A"} Single Pole to basket.`,
    });
  };

  // Dolo 650 -> Calpol 650 Swap Acceptance
  const handleAcceptSubstitute = (sub: SaltSubstituteOption) => {
    const newItem: CartItem = {
      sku_id: sub.substitute_sku_id,
      sku_name: sub.substitute_name,
      qty: 1,
      unit: "strip",
      unit_price_paise: sub.mrp_paise,
      line_total_paise: sub.mrp_paise,
      mode: "medical",
      schedule_class: "OTC",
      confidence: 1.0,
    };

    setCartItems((prev) => [...prev, newItem]);
    setSaltSubstitute(null);

    addToast({
      type: "info",
      title: "Substitute Accepted",
      message: `Added ${sub.substitute_name} (1 strip) - Bio-equivalent paracetamol.`,
    });
  };

  // Cart item adjustments
  const handleUpdateQty = (skuId: string, delta: number) => {
    setCartItems((prev) =>
      prev.map((item) => {
        if (item.sku_id !== skuId) return item;
        const newQty = Math.max(1, item.qty + delta);
        return {
          ...item,
          qty: newQty,
          line_total_paise: newQty * item.unit_price_paise,
        };
      })
    );
  };

  const handleVoidItem = (skuId: string) => {
    setCartItems((prev) => prev.filter((item) => item.sku_id !== skuId));
  };

  const handleClearCart = () => {
    setCartItems([]);
  };

  // Checkout transaction commit (E8)
  const handleCommitCheckout = async () => {
    const totalPaise = cartItems.reduce((acc, it) => acc + it.line_total_paise, 0);

    try {
      await apiClient.post("/api/v1/checkout/commit", {
        mode: activeMode,
        payment_mode: paymentMode,
        track: "gst_pakka",
        customer_name: customerName,
        items: cartItems,
      });

      toastCheckout({
        customerName: paymentMode === "udhaar" ? customerName : undefined,
        totalPaise,
        paymentMode: paymentMode.toUpperCase(),
      });

      setCartItems([]);
    } catch {
      // Offline fallback checkout commit
      toastCheckout({
        customerName: paymentMode === "udhaar" ? customerName : undefined,
        totalPaise,
        paymentMode: `${paymentMode.toUpperCase()} (Offline Edge)`,
      });

      setCartItems([]);
    }
  };

  return (
    <div className="w-full min-h-screen flex flex-col bg-background text-text relative select-none">
      {/* Toast Notification Container */}
      <ToastHost />

      {/* Global Top Status Bar */}
      <TopStatusBar
        shopName={shopName}
        counterLabel={counterLabel}
        deviceKey={deviceKey}
        onOpenSettings={() => setShowSetup(true)}
      />

      {/* Main Single-Column Mobile-First Frame (390x844 responsive) */}
      <main className="w-full max-w-md mx-auto px-3 sm:px-4 flex flex-col gap-3 pt-3 flex-1">
        {/* Live Speech Parser Status & Offline Badge Strip */}
        <section
          aria-label="Live Speech Parser State"
          className="w-full bg-surface text-text rounded-md shadow-sm border border-text/10 p-3 flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span
                  className={cn(
                    "animate-ping absolute inline-flex h-full w-full rounded-full opacity-75",
                    isListening ? "bg-accent" : "bg-secondary"
                  )}
                />
                <span
                  className={cn(
                    "relative inline-flex rounded-full h-2 w-2",
                    isListening ? "bg-accent" : "bg-secondary"
                  )}
                />
              </span>
              <span className="font-mono text-xs uppercase font-bold text-secondary tracking-wider">
                Live Speech Parser
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {/* Visibly show offline badge when engine_mode === "offline_fallback" (Requirement 2) */}
              {showOfflineBadge && (
                <span
                  data-testid="offline-badge"
                  className="px-2 py-0.5 rounded-full bg-error/15 text-error font-mono text-[10px] font-bold border border-error/30"
                >
                  Offline Fallback (SQLite Edge)
                </span>
              )}

              <span className="px-2 py-0.5 rounded-full bg-text/5 text-text/70 font-mono text-[10px]">
                {`Barge-in (${latencyMs}ms)`}
              </span>
            </div>
          </div>

          {/* Transcript Display */}
          <div className="flex items-center gap-2 pt-0.5">
            <div className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <svg
                className="w-3.5 h-3.5"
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
            </div>
            <p className="font-base text-sm text-text leading-snug truncate">
              {transcript ? (
                <span>{`"${transcript}"`}</span>
              ) : activeMode === "kirana" ? (
                <span className="text-text/60 italic">
                  "20 wala nariyal tel, paav chini, Raju ke khate mein"
                </span>
              ) : activeMode === "medical" ? (
                <span className="text-text/60 italic">
                  "Augmentin 4 goli do aur Dolo 650 ek strip"
                </span>
              ) : (
                <span className="text-text/60 italic">
                  "Finolex pandrah meter do aur Havells MCB"
                </span>
              )}
            </p>
          </div>
        </section>

        {/* 2PC Clarification Card (Havells MCB 16A vs 32A) */}
        {clarification && (
          <ClarificationCard
            clarification={clarification}
            onSelectOption={handleSelectClarification}
            onDismiss={() => setClarification(null)}
          />
        )}

        {/* Salt Substitute Card (Dolo 650 OTC OOS -> Calpol 650) */}
        {saltSubstitute && (
          <SaltSubstituteCard
            saltSubstitute={saltSubstitute}
            onAccept={handleAcceptSubstitute}
            onSkip={() => setSaltSubstitute(null)}
          />
        )}

        {/* Checkout Cart (with pb-44 clearance, mode-specific badges, Raju Sharma Udhaar) */}
        <CheckoutCart
          items={cartItems}
          mode={activeMode}
          customerName={customerName}
          paymentMode={paymentMode}
          onUpdateQty={handleUpdateQty}
          onVoidItem={handleVoidItem}
          onClearCart={handleClearCart}
          onSelectPaymentMode={setPaymentMode}
          onCheckout={handleCommitCheckout}
        />
      </main>

      {/* Voice Orb Dock (Fixed bottom-16 above bottom-0 nav) */}
      <VoiceOrbDock
        isListening={isListening}
        transcript={transcript}
        mode={activeMode}
        onChipClick={(chip) => handleChipClick(chip, cartItems)}
        onToggleListening={toggleListening}
      />

      {/* Bottom Tab Navigation (Fixed bottom-0 h-16) */}
      <BottomTabNav activeTab="pos" />

      {/* Store Setup Modal (SETTINGS_PROFILE companion wired to E3/E4) */}
      <StoreSetupModal
        open={showSetup}
        onClose={() => setShowSetup(false)}
        onSaved={() => {
          // Sync activeMode with updated profile
          const updatedProfile = useAuthStore.getState().storeProfile;
          if (updatedProfile) {
            setActiveMode(updatedProfile.primary_mode);
          }
        }}
      />
    </div>
  );
}

export default CheckoutPosContent;
