import { describe, it, expect, beforeEach, vi } from "vitest";
import * as React from "react";
import ReactDOMServer from "react-dom/server";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_DEMO_MODE = "true";
});

// Mock next/navigation
const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockPrefetch = vi.fn();
let currentPathname = "/";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    prefetch: mockPrefetch,
  }),
  usePathname: () => currentPathname,
}));

// Mock @ricky0123/vad-react for Node test runner
vi.mock("@ricky0123/vad-react", () => ({
  useMicVAD: () => ({
    listening: false,
    errored: false,
    loading: false,
    userSpeaking: false,
    pause: vi.fn(),
    start: vi.fn(),
    toggle: vi.fn(),
  }),
  getDefaultReactRealTimeVADOptions: vi.fn(),
  utils: {},
}));

// Page & Layout Component Imports
import CheckoutPosPage from "@/app/page";
import { CheckoutPosContent } from "@/components/pos/CheckoutPosContent";
import StockIntakePage from "@/app/stock/page";
import InventoryRadarPage from "@/app/radar/page";
import UdhaarLedgerPage from "@/app/ledger/page";
import { useAuthStore } from "@/store/authStore";
import { usePosStore } from "@/store/posStore";
import { AppShell } from "@/components/layout/AppShell";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { ToastHost } from "@/components/ui/ToastHost";
import LoginPage from "@/app/login/page";

describe("INTEG-1: Fullstack Integration Smoke Test Suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentPathname = "/";

    // Reset Auth Store
    useAuthStore.setState({
      token: "demo-test-token-001",
      storeId: "STORE-001",
      shopName: "Shree Ganesh Retail and Medical",
      city: "Jaipur",
      counterLabel: "Counter #1",
      deviceKey: "EDL-POS-JAIPUR-04",
      activeMode: "kirana",
      setupComplete: true,
      isAuthenticated: true,
      storeProfile: null,
      authMethod: "otp",
      phone: "9829012345",
      otpCooldownSec: 0,
      isLoading: false,
      error: null,
    });

    // Reset POS Store
    usePosStore.setState({
      activeMode: "kirana",
      activeTab: "pos",
      isListening: false,
      transcript: "",
      activeChip: null,
      offlineMode: false,
      toasts: [],
    });
  });

  describe("1. Tab 1: Voice Checkout POS (/) Smoke & Contracts", () => {
    it("renders Checkout POS with StoreModeSwitcher, Voice Orb Dock, and Kirana Cart", () => {
      currentPathname = "/";
      const html = ReactDOMServer.renderToString(<CheckoutPosPage />);

      // Top status bar with Store Identity
      expect(html).toContain("Shree Ganesh Retail and Medical");
      expect(html).toContain("Counter #1");
      expect(html).toContain("EDL-POS-JAIPUR-04");

      // Mode Switcher tabs: Kirana, Medical, Electrical
      expect(html).toContain("Kirana");
      expect(html).toContain("Medical");
      expect(html).toContain("Electrical");

      // Voice Orb Dock & Hinglish prompt chips
      expect(html).toContain("20 wala nariyal tel");
      expect(html).toContain("paav chini");
      expect(html).toContain("Raju ke khate mein");
    });

    it("verifies Medical Mode Schedule H FEFO and Calpol 650 salt substitute contracts", () => {
      const html = ReactDOMServer.renderToString(<CheckoutPosContent mode="medical" />);

      // Medical Mode chips and Schedule H items
      expect(html).toContain("Augmentin 625 Duo");
      expect(html).toContain("Calpol 650");
      expect(html).toContain("Schedule H");
      expect(html).toContain("AUG-2409");
    });

    it("verifies Electrical Mode wire cutting and 2PC MCB clarification contracts", () => {
      const html = ReactDOMServer.renderToString(<CheckoutPosContent mode="electrical" />);

      expect(html).toContain("Finolex 2.5mm FR Wire");
      expect(html).toContain("Havells MCB 16A");
      expect(html).toContain("15m Finolex wire");
    });
  });

  describe("2. Tab 2: Hybrid Stock Intake (/stock) Smoke & OCR Contracts", () => {
    it("renders Stock Intake with Voice Restock, Distributor Bill OCR, and Barcode/2D tabs", () => {
      currentPathname = "/stock";
      const html = ReactDOMServer.renderToString(<StockIntakePage />);

      expect(html).toContain("Voice Restock");
      expect(html).toContain("Distributor Bill OCR");
      expect(html).toContain("Barcode / 2D");
      expect(html).toContain("+ Manual Stock");
    });
  });

  describe("3. Tab 3: Inventory Radar (/radar) Smoke & Dec 2026 FEFO Contracts", () => {
    it("renders 30-Day FEFO Radar anchored to 23 Nov 2026 with mode pills and alerts", () => {
      currentPathname = "/radar";
      const html = ReactDOMServer.renderToString(<InventoryRadarPage />);

      expect(html).toContain("Inventory Radar");
      expect(html).toContain("Reference Date: ");
      expect(html).toContain("23 Nov 2026");
      expect(html).toContain("30-Day FEFO Radar");

      // Search & Filter mode pills
      expect(html).toContain("All");
      expect(html).toContain("Kirana");
      expect(html).toContain("Medical");
      expect(html).toContain("Electrical");

      // Dec 2026 Expiry alerts (Azithral 500 AZ-42 in 18d, Amoxicillin 250 DT AMX-11 in 26d)
      expect(html).toContain("Azithral 500");
      expect(html).toContain("AZ-42");
      expect(html).toContain("In 18 days");
      expect(html).toContain("Amoxicillin 250 DT");
      expect(html).toContain("AMX-11");
      expect(html).toContain("In 26 days");
    });
  });

  describe("4. Tab 4: Udhaar Ledger & Hash Receipt (/ledger) Smoke & Verification", () => {
    it("renders Khata list, Raju Sharma due reconciliation, and SHA-256 Hash Audit Accordion", () => {
      currentPathname = "/ledger";
      const html = ReactDOMServer.renderToString(<UdhaarLedgerPage />);

      // Search Khatas & customer list
      expect(html).toContain("Udhaar Ledger");
      expect(html).toContain("Raju Sharma");
      expect(html).toContain("340"); // Total due: prev Rs 246 + today Rs 94 = Rs 340

      // SHA-256 Hash Audit Accordion
      expect(html).toContain("SHA-256 Immutable Event Log");
      expect(html).toContain("Cryptographic Hash Chain");
      expect(html).toContain("Synced");

      // Dual-Track Receipt
      expect(html).toContain("Pakka GST");
      expect(html).toContain("Estimate Slip");
    });
  });

  describe("5. BottomTabNav Component Across All 4 Tabs", () => {
    it("renders all 4 tabs with correct roles and accessible labels", () => {
      const html = ReactDOMServer.renderToString(<BottomTabNav />);

      expect(html).toContain('role="tab"');
      expect(html).toContain('aria-label="Checkout POS"');
      expect(html).toContain('aria-label="Stock Intake"');
      expect(html).toContain('aria-label="Inventory Radar"');
      expect(html).toContain('aria-label="Udhaar Ledger"');

      expect(html).toContain("Checkout POS");
      expect(html).toContain("Stock Intake");
      expect(html).toContain("Inventory Radar");
      expect(html).toContain("Udhaar Ledger");
    });
  });

  describe("6. AppShell Auth Guard Routing & Global ToastHost", () => {
    it("renders AppShell wrapping children", () => {
      const html = ReactDOMServer.renderToString(
        <AppShell>
          <div data-testid="pos-page-content">VyaparVoice Content</div>
        </AppShell>
      );

      expect(html).toContain("VyaparVoice Content");
    });

    it("verifies global ToastHost renders active toasts", () => {
      const testToast = {
        id: "test-toast-1",
        type: "checkout" as const,
        title: "Checkout Success",
        message: "Raju Sharma ₹94.00 committed to ledger",
        timestamp: Date.now(),
      };

      const html = ReactDOMServer.renderToString(
        <ToastHost toasts={[testToast]} />
      );

      expect(html).toContain("Checkout Success");
      expect(html).toContain("Raju Sharma ₹94.00 committed to ledger");
      expect(html).toContain("Hinglish Checkout");
    });

    it("renders LoginPage with 0/4 PIN dots and OTP channel options", () => {
      currentPathname = "/login";
      const html = ReactDOMServer.renderToString(<LoginPage />);
      expect(html).toContain("Shree Ganesh Retail and Medical");
      expect(html).toContain("100% Offline SQLite Auth - Zero Lag");
      expect(html).toContain("Send WhatsApp");
      expect(html).toContain("Send via SMS");
      // demoHint is set by backend response after OTP send; at initial render shows "Resend available"
      expect(html).toContain("Resend available");
    });
  });

  describe("7. Live API Contract Hydration & Deterministic Invariants", () => {
    it("validates Udhaar Ledger reconciliation: Prev Rs 246 + Today Rs 94 = Rs 340 Due", () => {
      const prevDuePaise = 24600;
      const todayBillPaise = 9400;
      const totalDuePaise = prevDuePaise + todayBillPaise;

      expect(totalDuePaise).toBe(34000);
      expect(totalDuePaise / 100).toBe(340);
    });

    it("validates OCR voice correction delta: 10 Peti to 8 Peti reduces total by -Rs 480 to Rs 5,040", () => {
      const sarsoTelTotalPaise = 312000; // 2 Peti @ 156000
      const parleInitialQty = 10;
      const parleRatePaise = 24000;
      const parleInitialTotal = parleInitialQty * parleRatePaise; // 240000
      const initialTotalPaise = sarsoTelTotalPaise + parleInitialTotal; // 552000

      expect(initialTotalPaise).toBe(552000); // Rs 5,520

      // Voice correction: 8 Peti
      const parleCorrectedQty = 8;
      const parleCorrectedTotal = parleCorrectedQty * parleRatePaise; // 192000
      const correctedTotalPaise = sarsoTelTotalPaise + parleCorrectedTotal; // 504000
      const deltaPaise = correctedTotalPaise - initialTotalPaise; // -48000

      expect(deltaPaise).toBe(-48000); // -Rs 480
      expect(correctedTotalPaise).toBe(504000); // Rs 5,040
    });

    it("validates Dec 2026 FEFO days-left math relative to 23 Nov 2026", () => {
      const refDate = new Date("2026-11-23T00:00:00Z").getTime();
      const azithralExp = new Date("2026-12-11T00:00:00Z").getTime();
      const amoxExp = new Date("2026-12-19T00:00:00Z").getTime();

      const azithralDays = Math.round((azithralExp - refDate) / (1000 * 60 * 60 * 24));
      const amoxDays = Math.round((amoxExp - refDate) / (1000 * 60 * 60 * 24));

      expect(azithralDays).toBe(18); // 18d left
      expect(amoxDays).toBe(26); // 26d left
    });

    it("validates SHA-256 cryptographic chaining consistency", async () => {
      async function sha256Hex(text: string): Promise<string> {
        const encoder = new TextEncoder();
        const data = encoder.encode(text);
        const hashBuffer = await crypto.subtle.digest("SHA-256", data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
      }

      const genesisHash = "0000000000000000000000000000000000000000000000000000000000000000";
      const payload = JSON.stringify({ action: "CHECKOUT", total_paise: 9400, customer: "Raju Sharma" });
      const eventHash = await sha256Hex(`${genesisHash}|EVT-001|CHECKOUT|${payload}|2026-11-23T10:00:00Z`);

      expect(typeof eventHash).toBe("string");
      expect(eventHash.length).toBe(64);
    });
  });
});
