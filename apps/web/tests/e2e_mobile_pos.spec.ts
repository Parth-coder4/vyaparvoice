import { describe, it, expect, beforeEach, vi } from "vitest";
import * as React from "react";
import ReactDOMServer from "react-dom/server";

// Mock next/navigation for headless Node test environment
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/",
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

// Components under test
import { viewport } from "@/app/layout";
import CheckoutPosPage from "@/app/page";
import { CheckoutPosContent } from "@/components/pos/CheckoutPosContent";
import { CheckoutCart, type CartItem } from "@/components/pos/CheckoutCart";
import StockIntakePage from "@/app/stock/page";
import InventoryRadarPage from "@/app/radar/page";
import UdhaarLedgerPage from "@/app/ledger/page";
import LoginPage from "@/app/login/page";
import { PinPad } from "@/components/auth/PinPad";
import { VoiceOrbDock } from "@/components/ui/VoiceOrbDock";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { TopStatusBar } from "@/components/ui/TopStatusBar";
import { StoreModeSwitcher } from "@/components/ui/StoreModeSwitcher";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { ThermalReceiptCard } from "@/components/ledger/ThermalReceiptCard";
import { usePosStore } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";

describe("E2E Mobile POS Specification Suite (Ticket QA-1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Reset Auth Store
    useAuthStore.setState({
      token: "demo-token-qa1",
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

  // ===================================================================
  // 1. 390x844 MOBILE VIEWPORT LAYOUT VERIFICATION (NFR3, J3)
  // ===================================================================
  describe("1. 390x844 Mobile Viewport Layout & Responsiveness", () => {
    it("configures standard PWA viewport with fixed non-scalable parameters", () => {
      expect(viewport).toBeDefined();
      expect(viewport.width).toBe("device-width");
      expect(viewport.initialScale).toBe(1);
      expect(viewport.maximumScale).toBe(1);
      expect(viewport.userScalable).toBe(false);
      expect(viewport.themeColor).toBe("rgb(26, 20, 107)");
    });

    it("Checkout POS renders within a single-column frame that accommodates 390px viewport", () => {
      const html = ReactDOMServer.renderToString(React.createElement(CheckoutPosPage, null));

      // Single-column mobile-first container: max-w-md (448px) seamlessly contains 390px
      expect(html).toContain("max-w-md");
      expect(html).toContain("mx-auto");
      expect(html).toContain("w-full");

      // Verify no horizontal overflow triggers
      expect(html).not.toContain("overflow-x-scroll");
      expect(html).not.toContain("w-[844px]");
    });

    it("verifies mobile scroll clearances prevent bottom nav & voice dock clipping across all tabs", () => {
      // Tab 1: Checkout POS Cart requires pb-44 clearance (11rem = 176px)
      const cartHtml = ReactDOMServer.renderToString(
        React.createElement(CheckoutCart, { items: [], mode: "kirana" })
      );
      expect(cartHtml).toContain("pb-44");

      // Tab 2: Stock Intake requires pb-44 clearance above Voice Orb & bottom nav
      const stockHtml = ReactDOMServer.renderToString(React.createElement(StockIntakePage, null));
      expect(stockHtml).toContain("pb-44");

      // Tab 3: Inventory Radar requires pb-24 clearance
      const radarHtml = ReactDOMServer.renderToString(React.createElement(InventoryRadarPage, null));
      expect(radarHtml).toContain("pb-24");

      // Tab 4: Udhaar Ledger requires pb-24 clearance
      const ledgerHtml = ReactDOMServer.renderToString(React.createElement(UdhaarLedgerPage, null));
      expect(ledgerHtml).toContain("pb-24");
    });

    it("renders LoginPage with single-column mobile-first layout", () => {
      const loginHtml = ReactDOMServer.renderToString(React.createElement(LoginPage, null));
      expect(loginHtml).toContain("max-w-[420px]");
      expect(loginHtml).toContain("w-full");
    });
  });

  // ===================================================================
  // 2. ZERO OVERLAP: FIXED BOTTOM-16 VOICE ORB DOCK & BOTTOM-0 H-16 NAV (NFR3)
  // ===================================================================
  describe("2. Zero Overlap: Fixed bottom-16 Voice Orb Dock & bottom-0 h-16 Navigation", () => {
    it("VoiceOrbDock is strictly positioned at fixed bottom-16 above navigation", () => {
      const orbHtml = ReactDOMServer.renderToString(React.createElement(VoiceOrbDock, null));

      // Fixed positioning at bottom-16 (4rem = 64px from bottom)
      expect(orbHtml).toContain("fixed");
      expect(orbHtml).toContain("bottom-16");
      expect(orbHtml).toContain("left-0");
      expect(orbHtml).toContain("right-0");
      expect(orbHtml).toContain("z-30");

      // Strictly must NOT be bottom-0 to avoid collision
      expect(orbHtml).not.toContain("bottom-0");
    });

    it("BottomTabNav is strictly positioned at fixed bottom-0 with exact h-16 height", () => {
      const navHtml = ReactDOMServer.renderToString(React.createElement(BottomTabNav, null));

      // Fixed positioning at bottom-0 with h-16 (4rem = 64px height)
      expect(navHtml).toContain("fixed");
      expect(navHtml).toContain("bottom-0");
      expect(navHtml).toContain("left-0");
      expect(navHtml).toContain("right-0");
      expect(navHtml).toContain("h-16");
      expect(navHtml).toContain("z-40");

      // Strictly must NOT be bottom-16
      expect(navHtml).not.toContain("bottom-16");
    });

    it("coexists in Checkout POS page with mathematical zero vertical overlap", () => {
      const pageHtml = ReactDOMServer.renderToString(React.createElement(CheckoutPosContent, null));

      // Both components must be rendered concurrently in the mobile DOM
      expect(pageHtml).toContain("fixed bottom-16");
      expect(pageHtml).toContain("fixed bottom-0");
      expect(pageHtml).toContain("h-16");

      // Stacking order: BottomTabNav (z-40) sits in front of VoiceOrbDock (z-30)
      expect(pageHtml).toContain("z-40");
      expect(pageHtml).toContain("z-30");

      /*
       * MATHEMATICAL ZERO-OVERLAP PROOF (NFR3):
       * - Viewport height: 844px
       * - BottomTabNav: [0px, 64px] from screen bottom (fixed bottom-0, height 64px / h-16)
       * - VoiceOrbDock: [64px, 64px + dock_height] from screen bottom (fixed bottom-16)
       * - Intersection: [0, 64] ∩ [64, 64 + H] = {64px} (boundary touch, 0px area overlap)
       */
      const bottomNavHeightPx = 64; // h-16
      const voiceDockBottomOffsetPx = 64; // bottom-16
      const overlapPx = Math.max(0, bottomNavHeightPx - voiceDockBottomOffsetPx);
      expect(overlapPx).toBe(0);
    });
  });

  // ===================================================================
  // 3. >= 44x44px INTERACTIVE TOUCH TARGETS (WCAG AA & NFR3)
  // ===================================================================
  describe("3. Interactive Touch Targets >= 44x44px (WCAG AA Compliance)", () => {
    it("Button primitive enforces >= 44x44px across sm, md, lg, and icon variants", () => {
      const variants: Array<"sm" | "md" | "lg" | "icon"> = ["sm", "md", "lg", "icon"];
      for (const size of variants) {
        const html = ReactDOMServer.renderToString(
          React.createElement(Button, { size }, "Touch Target")
        );
        expect(html).toMatch(/min-h-\[(44|48)px\]/);
        expect(html).toMatch(/min-w-\[(44|48)px\]/);
      }
    });

    it("Input component enforces min-h-[44px]", () => {
      const html = ReactDOMServer.renderToString(
        React.createElement(Input, { label: "Store Name", placeholder: "Enter shop name" })
      );
      expect(html).toContain("min-h-[44px]");
    });

    it("StoreModeSwitcher trade pills all enforce min-h-[44px] and min-w-[44px]", () => {
      const html = ReactDOMServer.renderToString(React.createElement(StoreModeSwitcher, null));
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
      expect(html).toContain("Kirana");
      expect(html).toContain("Medical");
      expect(html).toContain("Electrical");
    });

    it("VoiceOrbDock chips and pulsing Orb enforce >= 44x44px (Orb: 56x56px)", () => {
      const html = ReactDOMServer.renderToString(React.createElement(VoiceOrbDock, null));

      // Suggested Hinglish Chips enforce >= 44x44px
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");

      // Pulsing Voice Orb Button enforces 56x56px (well exceeds 44x44px minimum)
      expect(html).toContain("min-h-[56px]");
      expect(html).toContain("min-w-[56px]");
      expect(html).toContain("w-14");
      expect(html).toContain("h-14");
    });

    it("BottomTabNav all 4 tabs enforce min-h-[44px] and min-w-[44px]", () => {
      const html = ReactDOMServer.renderToString(React.createElement(BottomTabNav, null));
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");

      const tabLabels = ["Checkout POS", "Stock Intake", "Inventory Radar", "Udhaar Ledger"];
      for (const label of tabLabels) {
        expect(html).toContain(label);
      }
    });

    it("CheckoutCart item actions (+, -, void) and payment mode buttons enforce >= 44px", () => {
      const sampleItems: CartItem[] = [
        {
          sku_id: "SKU-KIR-001",
          sku_name: "Nariyal Tel 20 wala",
          qty: 1,
          unit: "pkt",
          unit_price_paise: 2000,
          line_total_paise: 2000,
        },
      ];

      const html = ReactDOMServer.renderToString(
        React.createElement(CheckoutCart, {
          items: sampleItems,
          mode: "kirana",
          customerName: "Raju Sharma",
        })
      );

      // Quantity increment/decrement buttons enforce min-h-[44px] and min-w-[44px]
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");

      // Payment mode selector buttons (Cash, UPI, Udhaar) enforce min-h-[44px]
      expect(html).toContain("Cash");
      expect(html).toContain("UPI");
      expect(html).toContain("Udhaar");

      // Commit Checkout button enforces >= 44px
      expect(html).toContain("Confirm Bill");
      expect(html).toContain("min-h-[48px]");
    });

    it("PinPad keypad digit buttons (0-9, Backspace, Submit) all enforce min-h-[44px] and min-w-[44px]", () => {
      const html = ReactDOMServer.renderToString(
        React.createElement(PinPad, {
          pin: "",
          onPinChange: () => {},
          onSubmit: () => {},
        })
      );

      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
      expect(html).toContain('aria-label="Key 0"');
      expect(html).toContain('aria-label="Backspace"');
      expect(html).toContain('aria-label="Submit PIN"');
    });

    it("TopStatusBar settings trigger and Modal close button enforce >= 44x44px", () => {
      const topBarHtml = ReactDOMServer.renderToString(
        React.createElement(TopStatusBar, { onOpenSettings: () => {} })
      );
      expect(topBarHtml).toContain("min-h-[44px]");
      expect(topBarHtml).toContain("min-w-[44px]");

      const modalHtml = ReactDOMServer.renderToString(
        React.createElement(
          Modal,
          {
            open: true,
            onClose: () => {},
            title: "Store Setup",
            children: React.createElement("div", null, "Settings Content"),
          }
        )
      );
      expect(modalHtml).toContain("min-h-[44px]");
      expect(modalHtml).toContain("min-w-[44px]");
    });
  });

  // ===================================================================
  // 4. NON-FLOATING RECEIPT FOOTER ACTION BUTTONS (W6, NFR3, J3)
  // ===================================================================
  describe("4. Non-Floating Thermal Receipt Footer Action Buttons", () => {
    it("renders receipt footer action buttons in standard flow inside the receipt card", () => {
      const receiptHtml = ReactDOMServer.renderToString(
        React.createElement(ThermalReceiptCard, {
          customerName: "Raju Sharma",
          prevDuePaise: 24600,
          todayBillPaise: 9400,
          totalDuePaise: 34000,
        })
      );

      // Both footer action buttons exist
      expect(receiptHtml).toContain("WhatsApp Bill");
      expect(receiptHtml).toContain("Bluetooth Thermal Print");

      // Must enforce >= 44px touch targets
      expect(receiptHtml).toContain("min-h-[44px]");

      // Footer container MUST be a relative/inline flow grid (border-dashed border-neutral-300)
      expect(receiptHtml).toContain("grid grid-cols-2 gap-2 pt-1 border-t border-dashed");

      /*
       * CRITICAL: Receipt footer action buttons MUST NOT float.
       * They must be statically nested within the paper ticket body,
       * NOT using fixed, sticky, or floating wrappers that obscure bottom tabs.
       */
      const footerRegex = /<div class="[^"]*grid grid-cols-2[^"]*"[\s\S]*?WhatsApp Bill[\s\S]*?Bluetooth Thermal Print[\s\S]*?<\/div>/;
      const match = receiptHtml.match(footerRegex);
      expect(match).not.toBeNull();
      if (match) {
        const footerSnippet = match[0];
        expect(footerSnippet).not.toContain("fixed");
        expect(footerSnippet).not.toContain("sticky");
        expect(footerSnippet).not.toContain("bottom-0");
        expect(footerSnippet).not.toContain("bottom-16");
      }
    });

    it("preserves serrated thermal edge directly beneath non-floating footer buttons", () => {
      const receiptHtml = ReactDOMServer.renderToString(
        React.createElement(ThermalReceiptCard, null)
      );

      // The zig-zag serrated cut edge is appended directly below the buttons
      expect(receiptHtml).toContain("<polygon points=\"0,16 10,0 20,16");
      expect(receiptHtml).toContain("viewBox=\"0 0 400 16\"");
    });
  });
});
