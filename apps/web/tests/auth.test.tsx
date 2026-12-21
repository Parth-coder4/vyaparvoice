// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import ReactDOMServer from "react-dom/server";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_DEMO_MODE = "true";
});

// Mock next/navigation for headless Node test environment
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

import { PinPad } from "@/components/auth/PinPad";
import LoginPage from "@/app/login/page";
import { useAuthStore } from "@/store/authStore";

describe("VyaparVoice Merchant Auth & Store Setup Gate (AUTH-1)", () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    // Reset auth store before each test
    useAuthStore.setState({
      token: null,
      storeId: "STORE-001",
      shopName: "Shree Ganesh Retail and Medical",
      city: "Jaipur",
      counterLabel: "Counter #1",
      deviceKey: "EDL-POS-JAIPUR-04",
      activeMode: "kirana",
      setupComplete: true,
      isAuthenticated: false,
      storeProfile: null,
      lastLoggedInShop: null,
      authMethod: "otp",
      phone: "98230 41198",
      demoHint: "Demo OTP: 1234 | Resend in 30s",
      otpCooldownSec: 0,
      isLoading: false,
      error: null,
    });
  });

  describe("1. PinPad Component Specification & Tactile Dot States", () => {
    it("PinPad MUST start at 0/4 empty dots initially", () => {
      const html = ReactDOMServer.renderToString(
        <PinPad phone="+91 98230 41198" />
      );

      // Status region announces 0 of 4 digits entered
      expect(html).toContain('aria-label="4-digit PIN entry: 0 of 4 digits entered"');

      // All 4 dots MUST be empty
      expect(html).toContain('aria-label="PIN digit 1: empty"');
      expect(html).toContain('aria-label="PIN digit 2: empty"');
      expect(html).toContain('aria-label="PIN digit 3: empty"');
      expect(html).toContain('aria-label="PIN digit 4: empty"');

      // Must NOT contain filled dots initially
      expect(html).not.toContain('aria-label="PIN digit 1: filled"');
    });

    it("PinPad reflects filled dots dynamically when PIN digits are entered", () => {
      const html = ReactDOMServer.renderToString(
        <PinPad pin="12" phone="+91 98230 41198" />
      );

      expect(html).toContain('aria-label="4-digit PIN entry: 2 of 4 digits entered"');
      expect(html).toContain('aria-label="PIN digit 1: filled"');
      expect(html).toContain('aria-label="PIN digit 2: filled"');
      expect(html).toContain('aria-label="PIN digit 3: empty"');
      expect(html).toContain('aria-label="PIN digit 4: empty"');
    });

    it("PinPad keypad buttons enforce minimum 44x44px touch targets and explicit aria-labels", () => {
      const html = ReactDOMServer.renderToString(<PinPad />);

      // All digits 0-9, backspace, and submit must have explicit aria-label
      for (let i = 0; i <= 9; i++) {
        expect(html).toContain(`aria-label="Key ${i}"`);
      }
      expect(html).toContain('aria-label="Backspace"');
      expect(html).toContain('aria-label="Submit PIN"');

      // Keypad buttons must enforce min-h-[44px] and min-w-[44px]
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
    });

    it("PinPad supports triggers for OTP switch and New Merchant Sign Up", () => {
      const onSwitchToOtp = vi.fn();
      const onOpenStoreSetup = vi.fn();

      const html = ReactDOMServer.renderToString(
        <PinPad
          onSwitchToOtp={onSwitchToOtp}
          onOpenStoreSetup={onOpenStoreSetup}
        />
      );

      expect(html).toContain("Forgot PIN? Reset via WhatsApp OTP");
      expect(html).toContain("New Dukandar? Create Account / Register Shop");
      expect(html).toContain('aria-label="Forgot PIN? Reset via WhatsApp OTP"');
      expect(html).toContain('aria-label="Create Account or Register Shop"');
    });
  });

  describe("2. Merchant Google Sign-In Page Render & UX Ledger Compliance", () => {
    it("renders VyaparVoice branding and Google Sign-In primary CTA with >= 48px touch target", () => {
      const html = ReactDOMServer.renderToString(<LoginPage />);

      expect(html).toContain("VyaparVoice");
      expect(html).toContain("v2.0");
      expect(html).toContain("Continue with Google");
      expect(html).toContain('data-testid="btn-google-signin"');
      expect(html).toContain("min-h-[48px]");
      expect(html).toContain("Isolated multi-tenant cloud sync");
    });

    it("strictly excludes voiceprint and biometric elements (Constraint C1)", () => {
      const html = ReactDOMServer.renderToString(<LoginPage />);

      expect(html.toLowerCase()).not.toContain("voiceprint");
      expect(html.toLowerCase()).not.toContain("voice key");
      expect(html.toLowerCase()).not.toContain("biometric");
      expect(html.toLowerCase()).not.toContain("voiceprint_lock");
    });

    it("renders subtle Try Demo Mode button when demo mode is enabled and omits legacy OTP controls", () => {
      const html = ReactDOMServer.renderToString(<LoginPage />);

      expect(html).toContain('data-testid="btn-google-signin"');
      expect(html).toContain('data-testid="btn-try-demo"');
      expect(html).toContain("Try Demo Mode");
      expect(html).not.toContain("Send WhatsApp");
      expect(html).not.toContain("Send via SMS");
    });
  });

  describe("3. Auth Store Logic: OTP 1234, PIN, and Invalid Code Rejection", () => {
    it("verifies demo OTP 1234 successfully and creates active session", async () => {
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockRejectedValue(new Error("offline"));
      try {
        const store = useAuthStore.getState();
        expect(store.isAuthenticated).toBe(false);

        const session = await store.verifyOtp("9829012345", "1234");
        expect(session.store_id).toBe("STORE-001");
        expect(session.counter_label).toBe("Counter #1");
        expect(session.setup_complete).toBe(true);

        const state = useAuthStore.getState();
        expect(state.isAuthenticated).toBe(true);
        expect(state.token).not.toBeNull();
        expect(state.error).toBeNull();
      } finally {
        global.fetch = originalFetch;
      }
    });

    it("rejects invalid OTP code and sets error message in store", async () => {
      // Mock fetch failure for invalid OTP
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({
          error: {
            code: "INVALID_OTP",
            message: "Invalid or expired OTP code. Use demo OTP 1234.",
            degraded_mode: false,
          },
        }),
      });

      try {
        const store = useAuthStore.getState();
        await expect(store.verifyOtp("9829012345", "9999")).rejects.toThrow();

        const state = useAuthStore.getState();
        expect(state.isAuthenticated).toBe(false);
        expect(state.error).toContain("Invalid or expired OTP code");
      } finally {
        global.fetch = originalFetch;
      }
    });

    it("verifies offline PIN 1234 successfully and unlocks counter", async () => {
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockRejectedValue(new Error("offline"));
      try {
        const store = useAuthStore.getState();
        const session = await store.verifyPin("9829012345", "1234");

        expect(session.store_id).toBe("STORE-001");
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
      } finally {
        global.fetch = originalFetch;
      }
    });

    it("rejects invalid offline PIN and surfaces error in store", async () => {
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({
          error: {
            code: "INVALID_PIN",
            message: "Invalid 4-digit offline counter PIN.",
            degraded_mode: false,
          },
        }),
      });

      try {
        const store = useAuthStore.getState();
        await expect(store.verifyPin("9829012345", "0000")).rejects.toThrow();

        const state = useAuthStore.getState();
        expect(state.isAuthenticated).toBe(false);
        expect(state.error).toContain("Invalid 4-digit offline counter PIN");
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe("4. Store Setup and Compliance Persistence", () => {
    it("persists Store Profile updates across identity, modes, and Bluetooth flags", async () => {
      const store = useAuthStore.getState();

      const updated = await store.saveSetup({
        shop_name: "Shree Ganesh Retail and Medical (Updated)",
        city: "Jaipur Central",
        primary_mode: "medical",
        gstin: "08ABCDE1234F1Z9",
        fssai_no: "12214024000999",
        drug_license_no: "RAJ-JPR-2024-D999",
        bis_id: "CM/L-8200145999",
        bt_printer_enabled: true,
        bt_scale_enabled: false,
      });

      expect(updated.shop_name).toBe("Shree Ganesh Retail and Medical (Updated)");
      expect(updated.city).toBe("Jaipur Central");
      expect(updated.primary_mode).toBe("medical");
      expect(updated.gstin).toBe("08ABCDE1234F1Z9");
      expect(updated.drug_license_no).toBe("RAJ-JPR-2024-D999");
      expect(updated.bt_printer_enabled).toBe(true);
      expect(updated.bt_scale_enabled).toBe(false);

      const state = useAuthStore.getState();
      expect(state.shopName).toBe("Shree Ganesh Retail and Medical (Updated)");
      expect(state.city).toBe("Jaipur Central");
      expect(state.activeMode).toBe("medical");
    });
  });

  describe("5. Remembered Last Logged-in Shop Metadata Persistence", () => {
    it("persists and clears lastLoggedInShop in localStorage cleanly when hydrated into authStore", () => {
      const remembered = {
        store_id: "STORE-001",
        shop_name: "demo shop",
        city: "Jaipur",
        phone: "9829012345",
        counter_label: "Counter #1",
        device_key: "EDL-POS-JAIPUR-04",
        active_mode: "medical" as const,
      };
      localStorage.setItem("vyaparvoice_last_shop", JSON.stringify(remembered));
      useAuthStore.setState({
        token: null,
        isAuthenticated: false,
        storeId: "",
        shopName: "",
        city: "",
        phone: "",
        lastLoggedInShop: null,
      });

      useAuthStore.getState().initAuth();
      expect(useAuthStore.getState().lastLoggedInShop).toEqual(remembered);

      useAuthStore.getState().forgetLastShop();
      expect(useAuthStore.getState().lastLoggedInShop).toBeNull();
      expect(localStorage.getItem("vyaparvoice_last_shop")).toBeNull();
    });

    it("preserves lastLoggedInShop on logout while clearing auth state, and clears on forgetLastShop", () => {
      const remembered = {
        store_id: "STORE-ABC1234567",
        shop_name: "Singhal Meds",
        city: "Jaipur",
        phone: "9811112345",
        counter_label: "Counter #1",
        device_key: "EDL-POS-JAIPUR-04",
        active_mode: "medical" as const,
      };
      useAuthStore.setState({
        token: "jwt-token-xyz",
        isAuthenticated: true,
        storeId: remembered.store_id,
        shopName: remembered.shop_name,
        city: remembered.city,
        phone: remembered.phone,
        lastLoggedInShop: remembered,
      });

      useAuthStore.getState().logout();
      const afterLogout = useAuthStore.getState();
      expect(afterLogout.token).toBeNull();
      expect(afterLogout.isAuthenticated).toBe(false);
      expect(afterLogout.storeId).toBe("");
      expect(afterLogout.shopName).toBe("");
      expect(afterLogout.phone).toBe("");
      expect(afterLogout.lastLoggedInShop).toEqual(remembered);

      useAuthStore.getState().forgetLastShop();
      expect(useAuthStore.getState().lastLoggedInShop).toBeNull();
      expect(localStorage.getItem("vyaparvoice_last_shop")).toBeNull();
    });

    it("persists non-sensitive lastLoggedInShop metadata (no PIN or token) on verifyPin", async () => {
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({
          token: "secret-jwt-123",
          store_id: "STORE-NEW1234567",
          counter_label: "Counter #1",
          device_key: "EDL-POS-JAIPUR-04",
          active_mode: "medical",
          setup_complete: true,
        }),
      });

      try {
        await useAuthStore.getState().verifyPin("9822212345", "5678");
        const saved = useAuthStore.getState().lastLoggedInShop;
        expect(saved).not.toBeNull();
        expect(saved?.store_id).toBe("STORE-NEW1234567");
        expect(saved?.phone).toBe("9822212345");
        const rawStored = localStorage.getItem("vyaparvoice_last_shop") || "";
        expect(rawStored).toContain("STORE-NEW1234567");
        expect(rawStored).not.toContain("5678");
        expect(rawStored).not.toContain("secret-jwt-123");
      } finally {
        global.fetch = originalFetch;
      }
    });
  });
});
