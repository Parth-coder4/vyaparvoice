"use client";

import * as React from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";
import type { StoreMode } from "@/lib/dexieDb";
import {
  useAuthStore,
  type OnboardingPayload,
  type ShopProfile,
} from "@/store/authStore";
import { usePosStore } from "@/store/posStore";
import { cn } from "@/lib/utils";

export interface ShopOnboardingModalProps {
  open?: boolean;
  initialShopName?: string;
  initialStoreMode?: StoreMode;
  initialShopPhone?: string;
  onComplete?: (profile: ShopProfile) => void;
  onSubmit?: (payload: OnboardingPayload) => Promise<ShopProfile | void>;
  className?: string;
}

const MODE_OPTIONS: Array<{
  id: StoreMode;
  label: string;
  activeClass: string;
}> = [
  {
    id: "kirana",
    label: "Kirana",
    activeClass: "bg-secondary text-surface border-secondary shadow-md",
  },
  {
    id: "medical",
    label: "Medical",
    activeClass: "bg-medical text-surface border-medical shadow-md",
  },
  {
    id: "electrical",
    label: "Electrical",
    activeClass: "bg-electrical text-surface border-electrical shadow-md",
  },
];

export function ShopOnboardingModal({
  open: openProp,
  initialShopName,
  initialStoreMode,
  initialShopPhone,
  onComplete,
  onSubmit,
  className,
}: ShopOnboardingModalProps) {
  const shopProfile = useAuthStore((state) => state.shopProfile);
  const authProvider = useAuthStore((state) => state.authProvider);
  const completeOnboarding = useAuthStore((state) => state.completeOnboarding);
  const signOut = useAuthStore((state) => state.signOut);
  const addToast = usePosStore((state) => state.addToast);

  const isOpen =
    openProp ??
    Boolean(
      shopProfile &&
        shopProfile.onboarding_completed === false &&
        authProvider !== "demo"
    );

  const [shopName, setShopName] = React.useState(
    initialShopName ?? shopProfile?.shop_name ?? ""
  );
  const [storeMode, setStoreMode] = React.useState<StoreMode>(
    initialStoreMode ?? shopProfile?.store_mode ?? "kirana"
  );
  const [shopPhone, setShopPhone] = React.useState(
    initialShopPhone ?? shopProfile?.shop_phone ?? ""
  );
  const [shopPin, setShopPin] = React.useState("");
  const [seedSampleCatalog, setSeedSampleCatalog] = React.useState(false);

  const [shopNameError, setShopNameError] = React.useState<string | null>(null);
  const [shopPinError, setShopPinError] = React.useState<string | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const titleId = React.useId();
  const descId = React.useId();

  // Sync defaults when modal opens for a freshly provisioned profile
  React.useEffect(() => {
    if (!isOpen) return;
    if (initialShopName !== undefined) {
      setShopName(initialShopName);
    } else if (shopProfile?.shop_name) {
      setShopName(shopProfile.shop_name);
    }
    if (initialStoreMode !== undefined) {
      setStoreMode(initialStoreMode);
    } else if (shopProfile?.store_mode) {
      setStoreMode(shopProfile.store_mode);
    }
    if (initialShopPhone !== undefined) {
      setShopPhone(initialShopPhone);
    } else if (shopProfile?.shop_phone) {
      setShopPhone(shopProfile.shop_phone);
    }
  }, [
    isOpen,
    initialShopName,
    initialStoreMode,
    initialShopPhone,
    shopProfile?.shop_name,
    shopProfile?.store_mode,
    shopProfile?.shop_phone,
  ]);

  if (!isOpen) return null;

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShopNameError(null);
    setShopPinError(null);
    setSubmitError(null);

    const trimmedName = shopName.trim();
    const trimmedPhone = shopPhone.trim();
    const trimmedPin = shopPin.trim();

    let hasValidationError = false;
    if (!trimmedName) {
      setShopNameError("Shop name is required.");
      hasValidationError = true;
    }

    if (trimmedPin && !/^\d{4}$/.test(trimmedPin)) {
      setShopPinError("Shop PIN must be exactly 4 numeric digits.");
      hasValidationError = true;
    }

    if (hasValidationError) return;

    const payload: OnboardingPayload = {
      shop_name: trimmedName,
      store_mode: storeMode,
      shop_phone: trimmedPhone || null,
      ...(trimmedPin ? { shop_pin: trimmedPin } : {}),
      seed_sample_catalog: seedSampleCatalog,
    };

    setIsSubmitting(true);
    try {
      let updatedProfile: ShopProfile | void;
      if (onSubmit) {
        updatedProfile = await onSubmit(payload);
        if (updatedProfile) {
          useAuthStore.getState().setShopProfile(updatedProfile);
          usePosStore.getState().setActiveMode(updatedProfile.store_mode);
        }
      } else {
        updatedProfile = await completeOnboarding(payload);
      }

      if (updatedProfile) {
        addToast({
          type: "checkout",
          title: "Shop Ready",
          message: `${updatedProfile.shop_name || trimmedName} is set up for ${storeMode} billing.`,
        });
        onComplete?.(updatedProfile);
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Could not save your shop setup. Please try again.";
      setSubmitError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSwitchAccount = async () => {
    await signOut();
    if (typeof window !== "undefined") {
      window.location.assign("/login");
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="shop-onboarding-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-text/50 backdrop-blur-sm"
    >
      <div
        className={cn(
          "w-full max-w-[440px] max-h-[90dvh] overflow-y-auto bg-surface text-text rounded-md border border-text/10 shadow-md p-5 pb-safe flex flex-col gap-4",
          className
        )}
      >
        <div className="flex items-start gap-3">
          <VyaparEmblem size={40} />
          <div className="flex flex-col text-left min-w-0">
            <h2
              id={titleId}
              className="font-base font-bold text-lg text-primary leading-tight"
            >
              Set Up Your Shop
            </h2>
            <p id={descId} className="text-sm text-text/70 mt-0.5">
              One-time setup to personalize bills, mode, and inventory.
            </p>
            {shopProfile?.email && (
              <span className="text-xs font-mono text-secondary truncate mt-1">
                {shopProfile.email}
              </span>
            )}
          </div>
        </div>

        <form
          onSubmit={handleFormSubmit}
          noValidate
          className="flex flex-col gap-4 text-left"
        >
          {/* 1. Shop Name (required) */}
          <Input
            id="onboarding-shop-name"
            name="shop_name"
            label="Shop Name *"
            value={shopName}
            onChange={(e) => {
              setShopName(e.target.value);
              if (shopNameError) setShopNameError(null);
            }}
            placeholder="Om Medical & General Store"
            error={shopNameError || undefined}
            autoComplete="organization"
            disabled={isSubmitting}
          />

          {/* 2. Store Mode Selector Pills */}
          <div className="flex flex-col gap-1.5">
            <span
              id="onboarding-store-mode-label"
              className="text-sm font-medium text-text"
            >
              Store Mode
            </span>
            <div
              role="radiogroup"
              aria-labelledby="onboarding-store-mode-label"
              className="grid grid-cols-3 gap-2"
            >
              {MODE_OPTIONS.map((option) => {
                const isSelected = storeMode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    data-testid={`onboarding-mode-${option.id}`}
                    disabled={isSubmitting}
                    onClick={() => setStoreMode(option.id)}
                    className={cn(
                      "min-h-[44px] min-w-[44px] px-2 py-2 rounded-md border font-base text-sm font-semibold",
                      "flex items-center justify-center cursor-pointer transition-all duration-base",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-primary",
                      isSelected
                        ? option.activeClass
                        : "bg-surface text-text/80 border-text/15 hover:bg-text/5"
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Shop Phone (optional) */}
          <Input
            id="onboarding-shop-phone"
            name="shop_phone"
            type="tel"
            inputMode="tel"
            label="Shop Phone (Optional)"
            value={shopPhone}
            onChange={(e) => setShopPhone(e.target.value)}
            placeholder="e.g. 9876543210"
            helperText="Printed on bills & receipts — no OTP required"
            autoComplete="tel"
            disabled={isSubmitting}
          />

          {/* 4. 4-Digit Shop PIN (optional) */}
          <Input
            id="onboarding-shop-pin"
            name="shop_pin"
            type="password"
            inputMode="numeric"
            maxLength={4}
            label="4-Digit Shop PIN (Optional)"
            value={shopPin}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
              setShopPin(digits);
              if (shopPinError) setShopPinError(null);
            }}
            placeholder="Quick counter lock"
            helperText="Optional quick lock for counter staff"
            error={shopPinError || undefined}
            autoComplete="new-password"
            disabled={isSubmitting}
          />

          {/* 5. Load sample starter items (unchecked by default) */}
          <label
            htmlFor="onboarding-seed-sample"
            className="min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-md bg-background border border-text/10 cursor-pointer select-none"
          >
            <input
              id="onboarding-seed-sample"
              name="seed_sample_catalog"
              type="checkbox"
              checked={seedSampleCatalog}
              onChange={(e) => setSeedSampleCatalog(e.target.checked)}
              disabled={isSubmitting}
              className="w-5 h-5 accent-secondary shrink-0 cursor-pointer"
            />
            <span className="text-sm font-base text-text leading-snug">
              Load sample starter items for testing
            </span>
          </label>

          {submitError && (
            <div
              role="alert"
              data-testid="onboarding-error"
              className="rounded-md bg-error/10 border border-error/25 px-3 py-2.5 text-xs text-error font-medium"
            >
              {submitError}
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            <Button
              type="submit"
              variant="secondary"
              size="lg"
              loading={isSubmitting}
              data-testid="onboarding-submit"
              className="w-full min-h-[48px] font-bold"
            >
              Save &amp; Open Counter
            </Button>

            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={isSubmitting}
              className="min-h-[44px] w-full rounded-md text-xs font-mono text-text/60 hover:text-error hover:bg-error/5 transition-colors cursor-pointer"
            >
              Use a different Google account (Sign Out)
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
