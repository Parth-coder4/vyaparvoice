"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/authStore";
import { usePosStore } from "@/store/posStore";
import { PinPad } from "@/components/auth/PinPad";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";
import { ToastHost } from "@/components/ui/ToastHost";
import type { StoreMode } from "@/lib/dexieDb";

export default function LoginPage() {
  const router = useRouter();

  // Auth Store
  const {
    phone,
    setPhone,
    authMethod,
    setAuthMethod,
    demoHint,
    shopName,
    counterLabel,
    deviceKey,
    activeMode,
    isLoading,
    error,
    clearError,
    sendOtp,
    verifyOtp,
    verifyPin,
    saveSetup,
    fetchProfile,
  } = useAuthStore();

  const addToast = usePosStore((state) => state.addToast);

  // Local component states
  const [otpDigits, setOtpDigits] = React.useState<string[]>(["", "", "", ""]);
  const [pinInput, setPinInput] = React.useState<string>("");
  const [otpSentChannel, setOtpSentChannel] = React.useState<string | null>(null);
  const [countdown, setCountdown] = React.useState<number>(0);
  const [isSetupOpen, setIsSetupOpen] = React.useState<boolean>(false);

  // Store Setup Form state
  const [setupShopName, setSetupShopName] = React.useState<string>(shopName);
  const [setupCity, setSetupCity] = React.useState<string>("Jaipur");
  const [setupMode, setSetupMode] = React.useState<StoreMode>(activeMode || "kirana");
  const [setupGstin, setSetupGstin] = React.useState<string>("08ABCDE1234F1Z5");
  const [setupFssai, setSetupFssai] = React.useState<string>("12214024000123");
  const [setupDrugLicense, setSetupDrugLicense] = React.useState<string>("RAJ-JPR-2024-D104");
  const [setupBisId, setSetupBisId] = React.useState<string>("CM/L-8200145290");
  const [setupBtPrinter, setSetupBtPrinter] = React.useState<boolean>(true);
  const [setupBtScale, setSetupBtScale] = React.useState<boolean>(true);
  const [setupCounterPin, setSetupCounterPin] = React.useState<string>("");
  const [setupSaving, setSetupSaving] = React.useState<boolean>(false);

  // Input refs for 4-box OTP
  const otpInputRefs = [
    React.useRef<HTMLInputElement>(null),
    React.useRef<HTMLInputElement>(null),
    React.useRef<HTMLInputElement>(null),
    React.useRef<HTMLInputElement>(null),
  ];

  // Load existing profile once mounted
  React.useEffect(() => {
    fetchProfile().then((prof) => {
      if (prof) {
        setSetupShopName(prof.shop_name);
        setSetupCity(prof.city);
        setSetupMode(prof.primary_mode);
        setSetupGstin(prof.gstin || "");
        setSetupFssai(prof.fssai_no || "");
        setSetupDrugLicense(prof.drug_license_no || "");
        setSetupBisId(prof.bis_id || "");
        setSetupBtPrinter(prof.bt_printer_enabled);
        setSetupBtScale(prof.bt_scale_enabled);
      }
    }).catch(() => {});
  }, []);

  // Countdown timer effect
  React.useEffect(() => {
    if (countdown <= 0) return;
    const interval = setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [countdown]);

  // Handle OTP digit changes
  const handleOtpBoxChange = (index: number, val: string) => {
    clearError();
    const clean = val.replace(/\D/g, "");
    const char = clean.slice(-1);
    const updated = [...otpDigits];
    updated[index] = char;
    setOtpDigits(updated);

    if (char && index < 3) {
      otpInputRefs[index + 1].current?.focus();
    }

    const fullCode = updated.join("");
    if (fullCode.length === 4) {
      executeVerifyOtp(fullCode);
    }
  };

  const handleOtpBoxKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !otpDigits[index] && index > 0) {
      otpInputRefs[index - 1].current?.focus();
    }
  };

  // Dispatch OTP
  const handleSendOtp = async (channel: "whatsapp" | "sms") => {
    clearError();
    try {
      const res = await sendOtp(phone, channel);
      setOtpSentChannel(channel === "whatsapp" ? "WhatsApp" : "SMS");
      setCountdown(res.resend_after_sec || 30);
      addToast({
        type: "info",
        title: `OTP Dispatched (${channel.toUpperCase()})`,
        message: res.demo_hint
          ? `${res.demo_hint} sent to +91 ${phone}`
          : `Verification OTP dispatched to +91 ${phone}`,
      });
      otpInputRefs[0].current?.focus();
    } catch {
      // Handled in store
    }
  };

  // Verify OTP
  const executeVerifyOtp = async (codeOverride?: string) => {
    const code = codeOverride || otpDigits.join("");
    if (code.length !== 4) return;
    try {
      await verifyOtp(phone, code, deviceKey);
      addToast({
        type: "checkout",
        title: "Authentication Verified",
        message: `Welcome back to ${shopName} (${counterLabel})`,
      });
      router.push("/");
    } catch {
      // Error in store
    }
  };

  // Verify PIN
  const executeVerifyPin = async (pinVal: string) => {
    if (pinVal.length !== 4) return;
    try {
      await verifyPin(phone, pinVal, deviceKey);
      addToast({
        type: "checkout",
        title: "Counter PIN Verified",
        message: `Unlocked ${counterLabel} [${deviceKey}]`,
      });
      router.push("/");
    } catch {
      // Error in store
    }
  };

  // Save Store Setup
  const handleSaveSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSetupSaving(true);
    try {
      await saveSetup({
        shop_name: setupShopName,
        city: setupCity,
        primary_mode: setupMode,
        gstin: setupGstin,
        fssai_no: setupFssai,
        drug_license_no: setupDrugLicense,
        bis_id: setupBisId,
        bt_printer_enabled: setupBtPrinter,
        bt_scale_enabled: setupBtScale,
        counter_pin: setupCounterPin || undefined,
      });
      setIsSetupOpen(false);
      addToast({
        type: "checkout",
        title: "Store Setup Saved",
        message: "Shop profile and hardware flags synchronized offline.",
      });
    } catch (err: any) {
      addToast({
        type: "error",
        title: "Setup Error",
        message: err.message || "Failed to save store setup.",
      });
    } finally {
      setSetupSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface flex flex-col items-center justify-start text-text select-none">
      <ToastHost />

      {/* Main Container - 390x844 mobile frame or centered on desktop */}
      <main className="w-full max-w-[420px] px-4 py-6 flex flex-col gap-4">
        {/* Header Branding */}
        <header className="flex items-center justify-between pb-2">
          <div className="flex items-center gap-2.5">
            <VyaparEmblem size={40} />
            <div className="flex flex-col text-left">
              <div className="flex items-center gap-1.5">
                <span className="font-base font-bold text-lg text-primary tracking-tight">
                  VyaparVoice
                </span>
                <span className="text-[10px] font-mono bg-text/10 text-primary px-1.5 py-0.5 rounded-full font-bold">
                  v2.0
                </span>
              </div>
              <span className="text-xs font-mono text-secondary font-medium">
                Offline-First Retail ERP
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsSetupOpen(true)}
            aria-label="Store Setup & Compliance Settings"
            className="min-h-[44px] px-3 bg-text/5 hover:bg-text/10 rounded-full flex items-center gap-1.5 text-text transition-colors text-xs font-mono font-semibold"
          >
            <span>SETTINGS</span>
          </button>
        </header>

        {/* Offline Resilience Notice */}
        <div className="w-full bg-secondary/15 rounded-xl px-3 py-2 flex items-center justify-between border border-secondary/25 shadow-sm">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-secondary shrink-0 animate-pulse" />
            <span className="font-mono text-xs text-secondary font-semibold truncate tracking-wider uppercase">
              100% Offline SQLite Auth - Zero Lag
            </span>
          </div>
          <div className="flex items-center gap-1 text-secondary text-xs font-mono font-bold shrink-0">
            <span>140ms</span>
          </div>
        </div>

        {/* Store Identification & Counter Card */}
        <div className="w-full bg-surface rounded-xl p-3.5 shadow-sm border border-text/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center shrink-0 text-surface shadow-sm">
              <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20 4H4v2h16V4zm1 10v-2l-1-5H4l-1 5v2h1v6h10v-6h4v6h2v-6h1zm-9 4H6v-4h6v4z" />
              </svg>
            </div>
            <div className="flex flex-col min-w-0 text-left">
              <div className="flex items-center gap-1.5">
                <span className="font-base font-bold text-sm text-primary truncate">
                  {shopName}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-text/60 flex-wrap text-xs font-mono">
                <span>{counterLabel}</span>
                <span>•</span>
                <span className="text-secondary font-semibold">Active Ledger</span>
                <span>•</span>
                <span className="bg-text/5 px-1 py-0.5 rounded font-mono text-[10px]">
                  {deviceKey}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsSetupOpen(true)}
            aria-label="Change store setup configuration"
            className="min-h-[44px] px-2.5 rounded-lg bg-text/5 hover:bg-text/10 text-primary flex items-center gap-1 shrink-0 transition-colors active:scale-95 text-xs font-mono font-bold cursor-pointer"
          >
            <span>CHANGE</span>
          </button>
        </div>

        {/* Full Identity Subtitle Microcopy */}
        <p className="text-[11px] font-mono text-text/50 text-center -mt-2">
          {`${shopName} | ${counterLabel} | ${deviceKey}`}
        </p>

        {/* Auth Mode Segmented Control (Tabs) */}
        <div
          role="tablist"
          aria-label="Authentication Method"
          className="w-full bg-text/5 p-1 rounded-xl grid grid-cols-2 gap-1"
        >
          <button
            id="tab-otp"
            role="tab"
            aria-selected={authMethod === "otp"}
            aria-controls="panel-otp"
            onClick={() => setAuthMethod("otp")}
            className={`min-h-[44px] rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
              authMethod === "otp"
                ? "bg-surface text-primary shadow-sm font-bold"
                : "text-text/70 hover:text-text"
            }`}
            type="button"
          >
            <svg className="w-4 h-4 fill-current text-secondary" viewBox="0 0 24 24">
              <path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z" />
            </svg>
            <span>WhatsApp / SMS OTP</span>
          </button>

          <button
            id="tab-pin"
            role="tab"
            aria-selected={authMethod === "pin"}
            aria-controls="panel-pin"
            onClick={() => setAuthMethod("pin")}
            className={`min-h-[44px] rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
              authMethod === "pin"
                ? "bg-surface text-primary shadow-sm font-bold"
                : "text-text/70 hover:text-text"
            }`}
            type="button"
          >
            <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 14H9v-2h2v2zm0-4H9V7h2v5zm4 4h-2v-2h2v2zm0-4h-2V7h2v5z" />
            </svg>
            <span>4-Digit Offline PIN</span>
          </button>
        </div>

        {/* TAB 1: WhatsApp / SMS OTP Section */}
        {authMethod === "otp" && (
          <div
            id="panel-otp"
            role="tabpanel"
            aria-labelledby="tab-otp"
            className="w-full flex flex-col gap-4"
          >
            <div className="w-full bg-surface rounded-xl p-4 shadow-sm border border-text/10 flex flex-col gap-4">
              {/* Phone Field */}
              <div className="flex flex-col gap-1.5 text-left">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="registered-mobile"
                    className="font-mono text-[11px] text-text/70 uppercase tracking-wider font-semibold"
                  >
                    Registered Mobile Number
                  </label>
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-secondary font-semibold bg-secondary/15 px-2 py-0.5 rounded-full">
                    Auto-Detect SIM
                  </span>
                </div>

                <div className="min-h-[48px] bg-text/5 rounded-xl px-3 flex items-center justify-between border border-transparent focus-within:border-primary/40 transition-colors">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span className="font-mono text-sm font-bold text-text/70">+91</span>
                    <span className="w-px h-5 bg-text/20 shrink-0" />
                    <input
                      id="registered-mobile"
                      type="tel"
                      maxLength={10}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="Mobile Number"
                      className="bg-transparent font-mono text-base text-text font-semibold tracking-wide w-full outline-none focus:outline-none"
                    />
                  </div>
                  <span className="text-secondary text-sm font-bold font-mono">✓</span>
                </div>
              </div>

              {/* Dual OTP Dispatch Buttons */}
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => handleSendOtp("whatsapp")}
                  disabled={isLoading || countdown > 0}
                  className="flex items-center justify-center gap-1.5 text-xs font-semibold"
                >
                  <svg className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                    <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2z" />
                  </svg>
                  <span>Send WhatsApp</span>
                </Button>

                <Button
                  variant="outline"
                  size="md"
                  onClick={() => handleSendOtp("sms")}
                  disabled={isLoading || countdown > 0}
                  className="flex items-center justify-center gap-1.5 text-xs font-semibold"
                >
                  <svg className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                    <path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z" />
                  </svg>
                  <span>Send via SMS</span>
                </Button>
              </div>

              {/* OTP Numeric Input Boxes */}
              <div className="flex flex-col gap-2 pt-2 border-t border-text/10">
                <div className="flex items-center justify-between text-left">
                  <label className="font-mono text-[11px] text-text/70 uppercase tracking-wider font-semibold">
                    Enter 4-Digit OTP Code
                  </label>
                  <span className="font-mono text-xs text-secondary font-bold">
                    {countdown > 0
                      ? `Resend in 0:${countdown < 10 ? `0${countdown}` : countdown}`
                      : demoHint
                      ? demoHint
                      : "Resend available"}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 my-1">
                  {[0, 1, 2, 3].map((idx) => (
                    <input
                      key={idx}
                      ref={otpInputRefs[idx]}
                      type="text"
                      inputMode="numeric"
                      maxLength={1}
                      aria-label={`OTP digit ${idx + 1}`}
                      value={otpDigits[idx]}
                      onChange={(e) => handleOtpBoxChange(idx, e.target.value)}
                      onKeyDown={(e) => handleOtpBoxKeyDown(idx, e)}
                      className="w-14 h-14 rounded-xl bg-text/5 text-center font-mono text-2xl font-bold text-primary border-2 border-text/15 focus:border-primary focus:bg-surface outline-none shadow-sm transition-all"
                    />
                  ))}
                </div>

                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="font-mono text-text/60">Sent to +91 {phone}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSendOtp("whatsapp")}
                      disabled={countdown > 0}
                      className="font-mono text-[11px] text-secondary font-bold hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      Resend WhatsApp
                    </button>
                    <span className="text-text/30">•</span>
                    <button
                      type="button"
                      onClick={() => handleSendOtp("sms")}
                      disabled={countdown > 0}
                      className="font-mono text-[11px] text-primary font-bold hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      Try SMS
                    </button>
                  </div>
                </div>
              </div>

              {/* Error display */}
              {error && (
                <div role="alert" className="text-xs text-error font-medium text-center bg-error/10 py-1.5 px-3 rounded-lg border border-error/20">
                  {error}
                </div>
              )}

              {/* Primary Verify CTA */}
              <Button
                variant="secondary"
                size="lg"
                onClick={() => executeVerifyOtp()}
                loading={isLoading}
                disabled={otpDigits.join("").length !== 4}
                className="w-full flex items-center justify-center gap-2 font-bold text-base min-h-[56px]"
              >
                <span>Verify & Login to POS Counter</span>
                <span className="text-lg">→</span>
              </Button>
            </div>
          </div>
        )}

        {/* TAB 2: 4-Digit Offline Quick PIN Section */}
        {authMethod === "pin" && (
          <div
            id="panel-pin"
            role="tabpanel"
            aria-labelledby="tab-pin"
            className="w-full flex flex-col gap-4"
          >
            <PinPad
              pin={pinInput}
              onPinChange={(p) => {
                clearError();
                setPinInput(p);
              }}
              onSubmit={(p) => executeVerifyPin(p)}
              onSwitchToOtp={() => setAuthMethod("otp")}
              onOpenStoreSetup={() => setIsSetupOpen(true)}
              phone={`+91 ${phone || "9829012345"}`}
              loading={isLoading}
              error={error}
            />
          </div>
        )}

        {/* Bottom Navigation & Secondary Pathways */}
        <div className="w-full flex flex-col items-center gap-2 pt-2 text-center">
          <button
            type="button"
            onClick={() => setIsSetupOpen(true)}
            className="min-h-[44px] px-4 py-1 text-primary hover:bg-text/5 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <span className="text-sm font-bold">New Dukandar?</span>
            <span className="text-sm font-bold underline">Create Account / Register Shop</span>
          </button>

          <div className="flex items-center gap-1.5 text-text/50 text-[11px] font-mono">
            <span>Hardware-backed SQLite Keystore • AES-256</span>
          </div>
        </div>
      </main>

      {/* Store Setup and Compliance Modal Dialog */}
      <Modal
        open={isSetupOpen}
        onClose={() => setIsSetupOpen(false)}
        title="Store Setup and Compliance"
        description="Configure shop identity, trade mode, statutory licenses, and Bluetooth POS peripherals."
      >
        <form onSubmit={handleSaveSetup} className="flex flex-col gap-4 text-left">
          {/* Shop Name & City */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Shop Name *"
              id="setup-shop-name"
              required
              value={setupShopName}
              onChange={(e) => setSetupShopName(e.target.value)}
              placeholder="e.g. Shree Ganesh Retail"
            />
            <Input
              label="City *"
              id="setup-city"
              required
              value={setupCity}
              onChange={(e) => setSetupCity(e.target.value)}
              placeholder="e.g. Jaipur"
            />
          </div>

          {/* Primary Trade Mode Selector */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-mono font-semibold text-text uppercase tracking-wide">
              Select Primary Trade Mode: Kirana | Medical | Electrical
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(["kirana", "medical", "electrical"] as StoreMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setSetupMode(mode)}
                  className={`min-h-[44px] rounded-lg font-mono text-xs font-bold capitalize transition-all cursor-pointer border ${
                    setupMode === mode
                      ? mode === "kirana"
                        ? "bg-secondary text-surface border-secondary shadow-sm"
                        : mode === "medical"
                        ? "bg-medical text-surface border-medical shadow-sm"
                        : "bg-electrical text-surface border-electrical shadow-sm"
                      : "bg-surface text-text/80 border-text/15 hover:bg-text/5"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          {/* Compliance Licenses */}
          <div className="flex flex-col gap-2 pt-2 border-t border-text/10">
            <span className="text-xs font-mono font-bold text-text/70 uppercase tracking-wider">
              Statutory Compliance IDs
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="GSTIN"
                id="setup-gstin"
                value={setupGstin}
                onChange={(e) => setSetupGstin(e.target.value)}
                placeholder="08ABCDE1234F1Z5"
              />
              <Input
                label="FSSAI License No."
                id="setup-fssai"
                value={setupFssai}
                onChange={(e) => setSetupFssai(e.target.value)}
                placeholder="12214024000123"
              />
              <Input
                label="Drug License No."
                id="setup-drug-license"
                value={setupDrugLicense}
                onChange={(e) => setSetupDrugLicense(e.target.value)}
                placeholder="RAJ-JPR-2024-D104"
              />
              <Input
                label="BIS Certification ID"
                id="setup-bis"
                value={setupBisId}
                onChange={(e) => setSetupBisId(e.target.value)}
                placeholder="CM/L-8200145290"
              />
            </div>
          </div>

          {/* Hardware & Peripherals */}
          <div className="flex flex-col gap-2 pt-2 border-t border-text/10">
            <span className="text-xs font-mono font-bold text-text/70 uppercase tracking-wider">
              Bluetooth Peripherals
            </span>

            <label className="flex items-center justify-between p-2.5 rounded-lg bg-text/5 cursor-pointer">
              <div className="flex flex-col">
                <span className="text-sm font-semibold text-text">
                  Bluetooth 58mm Thermal Printer Ready
                </span>
                <span className="text-xs text-text/60">
                  Auto-print ESC/POS thermal receipts offline
                </span>
              </div>
              <input
                type="checkbox"
                checked={setupBtPrinter}
                onChange={(e) => setSetupBtPrinter(e.target.checked)}
                className="w-5 h-5 accent-secondary rounded"
              />
            </label>

            <label className="flex items-center justify-between p-2.5 rounded-lg bg-text/5 cursor-pointer">
              <div className="flex flex-col">
                <span className="text-sm font-semibold text-text">
                  Digital Weighing Scale Integration
                </span>
                <span className="text-xs text-text/60">
                  Read live gram/kg weights for loose Kirana items
                </span>
              </div>
              <input
                type="checkbox"
                checked={setupBtScale}
                onChange={(e) => setSetupBtScale(e.target.checked)}
                className="w-5 h-5 accent-secondary rounded"
              />
            </label>
          </div>

          {/* Optional Counter PIN change */}
          <div className="flex flex-col gap-1.5 pt-2 border-t border-text/10">
            <Input
              label="Update 4-Digit Offline Counter PIN (Optional)"
              id="setup-pin"
              type="password"
              maxLength={4}
              value={setupCounterPin}
              onChange={(e) => setSetupCounterPin(e.target.value)}
              placeholder="Leave blank to keep existing PIN"
            />
          </div>

          {/* Modal Actions */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-text/10">
            <Button
              variant="ghost"
              size="md"
              type="button"
              onClick={() => setIsSetupOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="secondary"
              size="md"
              type="submit"
              loading={setupSaving}
              className="font-bold min-w-[140px]"
            >
              Save Store Profile
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
