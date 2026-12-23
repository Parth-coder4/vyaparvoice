"use client";

import * as React from "react";
import { Modal } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { useAuthStore, type StoreSetupRequest } from "@/store/authStore";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { cn } from "@/lib/utils";
import { apiClient } from "@/lib/apiClient";

export interface StoreSetupModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  className?: string;
}

export function StoreSetupModal({
  open,
  onClose,
  onSaved,
  className,
}: StoreSetupModalProps) {
  const storeProfile = useAuthStore((state) => state.storeProfile);
  const authShopName = useAuthStore((state) => state.shopName);
  const authCity = useAuthStore((state) => state.city);
  const authActiveMode = useAuthStore((state) => state.activeMode);
  const saveSetup = useAuthStore((state) => state.saveSetup);
  const fetchProfile = useAuthStore((state) => state.fetchProfile);
  const isLoading = useAuthStore((state) => state.isLoading);

  const setActiveMode = usePosStore((state) => state.setActiveMode);
  const addToast = usePosStore((state) => state.addToast);

  const [shopName, setShopName] = React.useState(storeProfile?.shop_name || authShopName);
  const [city, setCity] = React.useState(storeProfile?.city || authCity);
  const [primaryMode, setPrimaryMode] = React.useState<StoreMode>(
    storeProfile?.primary_mode || authActiveMode || "kirana"
  );
  const [gstin, setGstin] = React.useState(storeProfile?.gstin || "08ABCDE1234F1Z5");
  const [fssaiNo, setFssaiNo] = React.useState(storeProfile?.fssai_no || "12214024000123");
  const [drugLicenseNo, setDrugLicenseNo] = React.useState(
    storeProfile?.drug_license_no || "RAJ-JPR-2024-D104"
  );
  const [bisId, setBisId] = React.useState(storeProfile?.bis_id || "CM/L-8200145290");
  const [btPrinterEnabled, setBtPrinterEnabled] = React.useState<boolean>(
    storeProfile?.bt_printer_enabled ?? true
  );
  const [btScaleEnabled, setBtScaleEnabled] = React.useState<boolean>(
    storeProfile?.bt_scale_enabled ?? true
  );
  const [counterPin, setCounterPin] = React.useState<string>("1234");
  const [isSaving, setIsSaving] = React.useState<boolean>(false);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  // Sync state when storeProfile updates or modal opens
  React.useEffect(() => {
    if (open) {
      fetchProfile().catch(() => {});
    }
  }, [open, fetchProfile]);

  React.useEffect(() => {
    if (storeProfile) {
      setShopName(storeProfile.shop_name);
      setCity(storeProfile.city);
      setPrimaryMode(storeProfile.primary_mode);
      if (storeProfile.gstin) setGstin(storeProfile.gstin);
      if (storeProfile.fssai_no) setFssaiNo(storeProfile.fssai_no);
      if (storeProfile.drug_license_no) setDrugLicenseNo(storeProfile.drug_license_no);
      if (storeProfile.bis_id) setBisId(storeProfile.bis_id);
      setBtPrinterEnabled(storeProfile.bt_printer_enabled);
      setBtScaleEnabled(storeProfile.bt_scale_enabled);
    }
  }, [storeProfile]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setStatusMessage(null);

    const payload: StoreSetupRequest = {
      shop_name: shopName.trim() || authShopName,
      city: city.trim() || authCity,
      primary_mode: primaryMode,
      gstin: gstin.trim(),
      fssai_no: fssaiNo.trim(),
      drug_license_no: drugLicenseNo.trim(),
      bis_id: bisId.trim(),
      bt_printer_enabled: btPrinterEnabled,
      bt_scale_enabled: btScaleEnabled,
      counter_pin: counterPin.trim() || "1234",
    };

    try {
      await saveSetup(payload);
      setActiveMode(primaryMode);

      const trimmedPin = counterPin.trim();
      if (/^\d{4}$/.test(trimmedPin)) {
        try {
          await apiClient.post("/api/v1/auth/change-pin", {
            new_pin: trimmedPin,
          });
        } catch {
          // Non-fatal if offline or backend not yet restarted
        }
      }

      addToast({
        type: "info",
        title: "Store Setup Saved",
        message: `Profile updated for ${payload.shop_name} (${payload.primary_mode.toUpperCase()})`,
      });

      setStatusMessage("Store Profile Saved Successfully");
      setIsSaving(false);
      onSaved?.();
      onClose();
    } catch {
      setIsSaving(false);
      setStatusMessage("Failed to save store profile. Saved offline.");
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Store Setup and Compliance"
      description="Configure shop identity, trade licenses, and Bluetooth peripherals"
      className={cn("max-w-xl", className)}
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {/* Trade Mode Selector */}
        <div className="flex flex-col gap-1.5 text-left">
          <label className="text-sm font-medium text-text">
            Select Primary Trade Mode: Kirana | Medical | Electrical
          </label>
          <div
            role="radiogroup"
            aria-label="Primary Trade Mode"
            className="grid grid-cols-3 gap-2"
          >
            {(["kirana", "medical", "electrical"] as StoreMode[]).map((mode) => {
              const isSelected = primaryMode === mode;
              const modeLabels = {
                kirana: "Kirana (Loose Scale)",
                medical: "Medical (Rx FEFO)",
                electrical: "Electrical (Wire Cuts)",
              };

              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setPrimaryMode(mode)}
                  className={cn(
                    "min-h-[44px] py-2 px-2.5 rounded-md font-base text-xs sm:text-sm font-semibold capitalize",
                    "border transition-all duration-base cursor-pointer text-center",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    isSelected
                      ? mode === "kirana"
                        ? "bg-secondary text-surface border-secondary shadow-sm"
                        : mode === "medical"
                        ? "bg-medical text-surface border-medical shadow-sm"
                        : "bg-electrical text-surface border-electrical shadow-sm"
                      : "bg-surface text-text/70 border-text/20 hover:text-text hover:bg-text/5"
                  )}
                >
                  {modeLabels[mode]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Shop Name & City */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            id="setup-shop-name"
            label="Shop Name"
            value={shopName}
            onChange={(e) => setShopName(e.target.value)}
            placeholder="e.g. Shree Ganesh Retail and Medical"
            required
          />
          <Input
            id="setup-city"
            label="City"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="e.g. Jaipur"
            required
          />
        </div>

        {/* Compliance Licenses (E3/E4) */}
        <div className="border-t border-text/10 pt-3">
          <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-text/70 mb-2">
            Compliance & Licenses
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              id="setup-gstin"
              label="GSTIN"
              value={gstin}
              onChange={(e) => setGstin(e.target.value.toUpperCase())}
              placeholder="e.g. 08ABCDE1234F1Z5"
            />
            <Input
              id="setup-fssai"
              label="FSSAI License No"
              value={fssaiNo}
              onChange={(e) => setFssaiNo(e.target.value)}
              placeholder="e.g. 12214024000123"
            />
            <Input
              id="setup-drug-license"
              label="Drug License No"
              value={drugLicenseNo}
              onChange={(e) => setDrugLicenseNo(e.target.value)}
              placeholder="e.g. RAJ-JPR-2024-D104"
            />
            <Input
              id="setup-bis-id"
              label="BIS ID"
              value={bisId}
              onChange={(e) => setBisId(e.target.value)}
              placeholder="e.g. CM/L-8200145290"
            />
          </div>
        </div>

        {/* Hardware & Peripherals (Bluetooth Printer & Scale) */}
        <div className="border-t border-text/10 pt-3">
          <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-text/70 mb-2">
            Hardware & Peripherals
          </h4>
          <div className="flex flex-col gap-2.5">
            {/* Bluetooth Thermal Printer Toggle */}
            <label className="flex items-center justify-between p-3 rounded-md bg-surface border border-text/15 cursor-pointer hover:bg-text/5 transition-colors">
              <div className="flex flex-col text-left">
                <span className="font-base text-sm font-semibold text-text">
                  Bluetooth 58mm Thermal Printer Ready
                </span>
                <span className="text-xs text-text/60 font-mono">
                  ESC/POS 58mm / 80mm wireless receipt printing
                </span>
              </div>
              <input
                type="checkbox"
                checked={btPrinterEnabled}
                onChange={(e) => setBtPrinterEnabled(e.target.checked)}
                aria-label="Bluetooth 58mm Thermal Printer Ready"
                className="w-5 h-5 accent-secondary cursor-pointer shrink-0"
              />
            </label>

            {/* Electronic Weighing Scale Toggle */}
            <label className="flex items-center justify-between p-3 rounded-md bg-surface border border-text/15 cursor-pointer hover:bg-text/5 transition-colors">
              <div className="flex flex-col text-left">
                <span className="font-base text-sm font-semibold text-text">
                  Digital Weighing Scale (Auto-Tare)
                </span>
                <span className="text-xs text-text/60 font-mono">
                  Phoenix BT Scale • 0.000 kg instant weight ingestion
                </span>
              </div>
              <input
                type="checkbox"
                checked={btScaleEnabled}
                onChange={(e) => setBtScaleEnabled(e.target.checked)}
                aria-label="Digital Weighing Scale (Auto-Tare)"
                className="w-5 h-5 accent-secondary cursor-pointer shrink-0"
              />
            </label>
          </div>
        </div>

        {/* Counter PIN */}
        <div className="border-t border-text/10 pt-3">
          <Input
            id="setup-counter-pin"
            type="password"
            maxLength={4}
            label="4-Digit Offline Counter PIN"
            value={counterPin}
            onChange={(e) => setCounterPin(e.target.value.replace(/\D/g, ""))}
            placeholder="1234"
            helperText="Used to unlock POS counter without internet access"
          />
        </div>

        {statusMessage && (
          <p className="text-xs font-mono text-secondary font-medium">
            {statusMessage}
          </p>
        )}

        {/* Modal Actions */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={isSaving || isLoading}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={isSaving || isLoading}
            disabled={isSaving || isLoading}
            aria-label="Save Store Profile"
          >
            Save Store Profile
          </Button>
        </div>
      </form>
    </Modal>
  );
}
