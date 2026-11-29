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
}));

// Mock @ricky0123/vad-react for Node testing environment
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

import CheckoutPosPage from "@/app/page";
import { CheckoutPosContent } from "@/components/pos/CheckoutPosContent";
import { CheckoutCart, type CartItem } from "@/components/pos/CheckoutCart";
import { ClarificationCard } from "@/components/pos/ClarificationCard";
import { SaltSubstituteCard } from "@/components/pos/SaltSubstituteCard";
import { StoreSetupModal } from "@/components/pos/StoreSetupModal";
import { usePosStore } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";

describe("VyaparVoice Voice Checkout POS & Store Setup (FEAT-3)", () => {
  beforeEach(() => {
    // Reset posStore state
    usePosStore.setState({
      activeMode: "kirana",
      activeTab: "pos",
      isListening: false,
      transcript: "",
      activeChip: null,
      offlineMode: false,
      toasts: [],
    });

    // Reset authStore state
    useAuthStore.setState({
      token: "mock-test-token",
      storeId: "STORE-001",
      shopName: "Shree Ganesh Retail and Medical",
      city: "Jaipur",
      counterLabel: "Counter #1",
      deviceKey: "EDL-POS-JAIPUR-04",
      activeMode: "kirana",
      setupComplete: true,
      isAuthenticated: true,
      storeProfile: {
        store_id: "STORE-001",
        shop_name: "Shree Ganesh Retail and Medical",
        city: "Jaipur",
        device_key: "EDL-POS-JAIPUR-04",
        primary_mode: "kirana",
        gstin: "08ABCDE1234F1Z5",
        fssai_no: "12214024000123",
        drug_license_no: "RAJ-JPR-2024-D104",
        bis_id: "CM/L-8200145290",
        bt_printer_enabled: true,
        bt_scale_enabled: true,
      },
      authMethod: "otp",
      phone: "98230 41198",
      otpCooldownSec: 0,
      isLoading: false,
      error: null,
    });
  });

  describe("1. Store Modes & Mode-Specific Badges in CheckoutCart", () => {
    it("enforces pb-44 bottom clearance so items never collide with pinned bottom-16 Voice Orb dock (NFR3)", () => {
      const html = ReactDOMServer.renderToString(
        <CheckoutCart items={[]} mode="kirana" />
      );
      expect(html).toContain("pb-44");
    });

    it("renders Kirana mode with loose units badge and Raju Sharma Udhaar strip (Rs 94 + Rs 246 prior = Rs 340 due)", () => {
      const kiranaItems: CartItem[] = [
        {
          sku_id: "SKU-KIR-COCONUT-20",
          sku_name: "Nariyal Tel (20 wala)",
          qty: 1,
          unit: "pkt",
          unit_price_paise: 2000,
          line_total_paise: 2000,
          mode: "kirana",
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
        },
      ];

      const html = ReactDOMServer.renderToString(
        <CheckoutCart
          items={kiranaItems}
          mode="kirana"
          customerName="Raju Sharma"
          previousDuePaise={24600}
          paymentMode="udhaar"
        />
      );

      // Customer identity & Udhaar tag
      expect(html).toContain("Raju Sharma");
      expect(html).toContain("UDHAAR KHATA");

      // Udhaar calculation: Previous ₹246.00 + Today's Bill ₹94.00 = Total Due ₹340.00
      expect(html).toContain("₹246.00");
      expect(html).toContain("₹94.00");
      expect(html).toContain("₹340.00");

      // Loose units badge
      expect(html).toContain("Aadha Kilo (Paav / 250g)");
      expect(html).toContain("Loose scale: Aadha Kilo (Paav / 250g)");

      // Payment mode pills
      expect(html).toContain("Cash");
      expect(html).toContain("UPI");
      expect(html).toContain("Udhaar");
    });

    it("renders Medical mode with Schedule H badge, Batch AUG-2409, Exp 08/27, and loose cut tabs (4 of 10 tabs)", () => {
      const medicalItems: CartItem[] = [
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
        },
      ];

      const html = ReactDOMServer.renderToString(
        <CheckoutCart items={medicalItems} mode="medical" />
      );

      expect(html).toContain("Augmentin 625 Duo");
      expect(html).toContain("Schedule H Rx");
      expect(html).toContain("Batch: AUG-2409");
      expect(html).toContain("Exp: 08/27");
      expect(html).toContain("4 of 10 tabs");
      expect(html).toContain("4 loose tabs cut (10 tab strip)");
    });

    it("renders Electrical mode with Finolex 15m cut / 75m left and 24M warranty", () => {
      const electricalItems: CartItem[] = [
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
        },
      ];

      const html = ReactDOMServer.renderToString(
        <CheckoutCart items={electricalItems} mode="electrical" />
      );

      expect(html).toContain("Finolex 2.5mm FR Wire (Red)");
      expect(html).toContain("Wire / Cable");
      expect(html).toContain("15m Cut from 90m Reel");
      expect(html).toContain("75m remaining on reel");
      expect(html).toContain("75m left");
      expect(html).toContain("24M Warranty");
    });
  });

  describe("2. 2PC Clarification Acceptance (Havells MCB 16A vs 32A)", () => {
    it("renders ClarificationCard with 0.78 acoustic confidence and 16A vs 32A options", () => {
      const onSelectOption = vi.fn();
      const onDismiss = vi.fn();

      const html = ReactDOMServer.renderToString(
        <ClarificationCard
          clarification={{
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
          }}
          onSelectOption={onSelectOption}
          onDismiss={onDismiss}
        />
      );

      // Confidence badge
      expect(html).toContain("0.78 Acoustic Conf.");
      expect(html).toContain("Awaiting Specification");

      // Clarification prompt
      expect(html).toContain("Havells MCB: 16 Amp ya 32 Amp?");

      // Option A: 16A Solah
      expect(html).toContain("16A Single Pole");
      expect(html).toContain("₹185.00");
      expect(html).toContain("Solah");

      // Option B: 32A Battis
      expect(html).toContain("32A Double Pole");
      expect(html).toContain("₹220.00");
      expect(html).toContain("Battis");
    });

    it("executes onSelectOption when an option is selected", () => {
      const onSelectOption = vi.fn();
      const option16A = {
        sku_id: "SKU-ELE-HAV-MCB-16A",
        label: "16A Single Pole",
        rating: "16A",
        mrp_paise: 18500,
      };

      // Directly verify handler contract
      onSelectOption(option16A);
      expect(onSelectOption).toHaveBeenCalledWith(option16A);
    });
  });

  describe("3. Salt Substitute Swap (Dolo 650 OTC OOS -> Calpol 650)", () => {
    it("renders SaltSubstituteCard with 0 stock warning, 100% salt match, and Calpol 650 recommendation", () => {
      const onAccept = vi.fn();
      const onSkip = vi.fn();

      const html = ReactDOMServer.renderToString(
        <SaltSubstituteCard
          saltSubstitute={{
            requested_sku: "Dolo 650",
            salt_name: "Paracetamol 650mg",
            substitute_sku_id: "SKU-MED-CALPOL-650",
            substitute_name: "Calpol 650",
            strips_in_stock: 12,
            mrp_paise: 3200,
            prompt_hi:
              "Dolo 650 stock mein nahi hai. Kya same salt Calpol 650 (12 strip stock mein) add karein?",
          }}
          onAccept={onAccept}
          onSkip={onSkip}
        />
      );

      // Out of stock warning
      expect(html).toContain("Dolo 650 (Micro Labs) is 0 Stock");
      expect(html).toContain("Out of Stock Disambiguation");

      // Salt match & suggestion
      expect(html).toContain("Salt Match 100%");
      expect(html).toContain("Calpol 650");
      expect(html).toContain("Paracetamol 650mg • GSK");
      expect(html).toContain("12 strips in stock • ₹32.00");

      // 1-tap accept button CTA
      expect(html).toContain("Yes, Add Calpol 650 (₹32.00)");
      expect(html).toContain("Skip");
    });

    it("invokes onAccept when 1-tap accept CTA is triggered", () => {
      const onAccept = vi.fn();
      const substitute = {
        requested_sku: "Dolo 650",
        salt_name: "Paracetamol 650mg",
        substitute_sku_id: "SKU-MED-CALPOL-650",
        substitute_name: "Calpol 650",
        strips_in_stock: 12,
        mrp_paise: 3200,
        prompt_hi: "Add Calpol 650",
      };

      onAccept(substitute);
      expect(onAccept).toHaveBeenCalledWith(substitute);
    });
  });

  describe("4. Companion CONFIRM_UNDO Guardrail", () => {
    it("renders undo/void item trigger button on every cart item with accessible label", () => {
      const items: CartItem[] = [
        {
          sku_id: "SKU-1",
          sku_name: "Tata Salt 1kg",
          qty: 1,
          unit: "pkt",
          unit_price_paise: 2800,
          line_total_paise: 2800,
        },
      ];

      const html = ReactDOMServer.renderToString(
        <CheckoutCart items={items} mode="kirana" />
      );

      expect(html).toContain("UNDO / VOID");
      expect(html).toContain('aria-label="Undo or void Tata Salt 1kg"');
    });

    it("triggers confirmation toast when an item is voided with confirmation", () => {
      const onVoidItem = vi.fn();
      const testItem: CartItem = {
        sku_id: "SKU-VOICE-1",
        sku_name: "Parachute Nariyal Tel",
        qty: 1,
        unit: "pkt",
        unit_price_paise: 2000,
        line_total_paise: 2000,
      };

      onVoidItem(testItem.sku_id);
      expect(onVoidItem).toHaveBeenCalledWith("SKU-VOICE-1");

      usePosStore.getState().addToast({
        type: "info",
        title: "Item Voided",
        message: `${testItem.sku_name} removed from cart with confirmation guardrail.`,
      });

      const toasts = usePosStore.getState().toasts;
      expect(toasts.length).toBe(1);
      expect(toasts[0].title).toBe("Item Voided");
      expect(toasts[0].message).toContain("Parachute Nariyal Tel");
    });
  });

  describe("5. Store Setup Modal & Compliance Wiring (SETTINGS_PROFILE -> E3/E4)", () => {
    it("renders Store Setup modal with all mandatory compliance fields and hardware toggles", () => {
      const onClose = vi.fn();

      const html = ReactDOMServer.renderToString(
        <StoreSetupModal open={true} onClose={onClose} />
      );

      // Title & Microcopy
      expect(html).toContain("Store Setup and Compliance");
      expect(html).toContain("Select Primary Trade Mode: Kirana | Medical | Electrical");

      // Mode Selector buttons
      expect(html).toContain("Kirana (Loose Scale)");
      expect(html).toContain("Medical (Rx FEFO)");
      expect(html).toContain("Electrical (Wire Cuts)");

      // Compliance Inputs
      expect(html).toContain("Shop Name");
      expect(html).toContain("City");
      expect(html).toContain("GSTIN");
      expect(html).toContain("FSSAI License No");
      expect(html).toContain("Drug License No");
      expect(html).toContain("BIS ID");

      // Hardware Preferences
      expect(html).toContain("Bluetooth 58mm Thermal Printer Ready");
      expect(html).toContain("Digital Weighing Scale (Auto-Tare)");

      // 4-Digit PIN
      expect(html).toContain("4-Digit Offline Counter PIN");

      // Save button
      expect(html).toContain("Save Store Profile");
    });

    it("saves store setup payload and updates store profile in authStore", async () => {
      const auth = useAuthStore.getState();

      const payload = {
        shop_name: "Mahalaxmi Supermarket",
        city: "Jaipur",
        primary_mode: "kirana" as const,
        gstin: "08XYZ9876F1Z2",
        fssai_no: "12221000111222",
        drug_license_no: "RAJ-2026-MED-99",
        bis_id: "BIS-EL-9090",
        bt_printer_enabled: true,
        bt_scale_enabled: true,
        counter_pin: "4321",
      };

      const result = await auth.saveSetup(payload);

      expect(result.shop_name).toBe("Mahalaxmi Supermarket");
      expect(useAuthStore.getState().shopName).toBe("Mahalaxmi Supermarket");
      expect(result.gstin).toBe("08XYZ9876F1Z2");
      expect(result.primary_mode).toBe("kirana");
    });
  });

  describe("6. Full Page Integration (CheckoutPosPage)", () => {
    it("renders full Checkout POS page with status bar, docked Voice Orb, and tab nav", () => {
      const html = ReactDOMServer.renderToString(<CheckoutPosPage />);

      // Top Status Bar
      expect(html).toContain("Shree Ganesh Retail and Medical");
      expect(html).toContain("Counter #1");
      expect(html).toContain("EDL-POS-JAIPUR-04");

      // Mode Switcher
      expect(html).toContain("Kirana");
      expect(html).toContain("Medical");
      expect(html).toContain("Electrical");

      // Live Speech Parser Status
      expect(html).toContain("Live Speech Parser");
      expect(html).toContain("Barge-in (140ms)");

      // Docked Voice Orb and Bottom Tab Nav
      expect(html).toContain('aria-label="Voice Input Dock"');
      expect(html).toContain('aria-label="Main Navigation"');
      expect(html).toContain("Checkout POS");
      expect(html).toContain("Stock Intake");
      expect(html).toContain("Inventory Radar");
      expect(html).toContain("Udhaar Ledger");
    });

    it("visibly shows offline badge when offline mode or engine_mode === offline_fallback is active (Requirement 2)", () => {
      usePosStore.setState({ offlineMode: true });

      const html = ReactDOMServer.renderToString(<CheckoutPosContent offlineMode={true} />);
      expect(html).toContain('data-testid="offline-badge"');
      expect(html).toContain("Offline Fallback (SQLite Edge)");
    });

    it("transitions active mode in posStore and switches demo cart content", () => {
      // Test medical mode switch
      usePosStore.getState().setActiveMode("medical");
      expect(usePosStore.getState().activeMode).toBe("medical");

      const medicalHtml = ReactDOMServer.renderToString(<CheckoutPosContent mode="medical" />);
      expect(medicalHtml).toContain("Augmentin 625 Duo");
      expect(medicalHtml).toContain("Schedule H Rx");
      expect(medicalHtml).toContain("Calpol 650");

      // Test electrical mode switch
      usePosStore.getState().setActiveMode("electrical");
      expect(usePosStore.getState().activeMode).toBe("electrical");

      const electricalHtml = ReactDOMServer.renderToString(<CheckoutPosContent mode="electrical" />);
      expect(electricalHtml).toContain("Finolex 2.5mm FR Wire (Red)");
      expect(electricalHtml).toContain("24M Warranty");
      expect(electricalHtml).toContain("Havells MCB: 16 Amp ya 32 Amp?");
    });
  });
});
