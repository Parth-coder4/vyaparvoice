import { describe, it, expect, beforeEach } from "vitest";
import * as React from "react";
import ReactDOMServer from "react-dom/server";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";
import { ToastHost } from "@/components/ui/ToastHost";
import { EmptyState } from "@/components/ui/EmptyState";
import { VyaparEmblem } from "@/components/ui/VyaparEmblem";
import { StoreModeSwitcher } from "@/components/ui/StoreModeSwitcher";
import { VoiceOrbDock } from "@/components/ui/VoiceOrbDock";
import { TopStatusBar } from "@/components/ui/TopStatusBar";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { usePosStore } from "@/store/posStore";
import { dexieDb } from "@/lib/dexieDb";

describe("VyaparVoice UI Primitives & Layout Contracts (SKEL-1)", () => {
  beforeEach(() => {
    // Reset store state between tests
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

  describe("Store Mode Switcher & POS Store Sync", () => {
    it("initializes with kirana mode and transitions through medical and electrical in store", () => {
      const store = usePosStore.getState();
      expect(store.activeMode).toBe("kirana");

      store.setActiveMode("medical");
      expect(usePosStore.getState().activeMode).toBe("medical");

      store.setActiveMode("electrical");
      expect(usePosStore.getState().activeMode).toBe("electrical");
    });

    it("renders 3 pills with correct mode tokens and accessible roles", () => {
      // Default kirana rendering
      const defaultHtml = ReactDOMServer.renderToString(<StoreModeSwitcher />);

      // Contains all 3 mode labels
      expect(defaultHtml).toContain("Kirana");
      expect(defaultHtml).toContain("Medical");
      expect(defaultHtml).toContain("Electrical");

      // ARIA radiogroup roles
      expect(defaultHtml).toContain('role="radiogroup"');
      expect(defaultHtml).toContain('role="radio"');
      expect(defaultHtml).toContain('aria-checked="true"');

      // Kirana active uses semantic token bg-secondary
      expect(defaultHtml).toContain("bg-secondary");

      // Switch to medical via prop
      const medicalHtml = ReactDOMServer.renderToString(<StoreModeSwitcher mode="medical" />);
      expect(medicalHtml).toContain("bg-medical");

      // Switch to electrical via prop
      const electricalHtml = ReactDOMServer.renderToString(<StoreModeSwitcher mode="electrical" />);
      expect(electricalHtml).toContain("bg-electrical");
    });
  });

  describe("Companion TOASTS Triggers & ToastHost", () => {
    it("triggers Hinglish checkout toast", () => {
      const store = usePosStore.getState();
      store.toastCheckout({
        customerName: "Raju Sharma",
        totalPaise: 9400,
        paymentMode: "Udhaar",
      });

      const toasts = usePosStore.getState().toasts;
      expect(toasts.length).toBe(1);
      expect(toasts[0].type).toBe("checkout");
      expect(toasts[0].message).toContain("Raju Sharma");
      expect(toasts[0].message).toContain("₹94");
      expect(toasts[0].message).toContain("Udhaar");
    });

    it("triggers OCR restock confirmation toast", () => {
      const store = usePosStore.getState();
      store.toastOcr({
        invoiceNo: "INV-8821",
        editNote: "Voice Edit Applied: Parle-G 80g 8 Peti (-Rs 480 -> Rs 5,040)",
        totalPaise: 504000,
      });

      const toasts = usePosStore.getState().toasts;
      expect(toasts.length).toBe(1);
      expect(toasts[0].type).toBe("ocr");
      expect(toasts[0].title).toBe("OCR Restock Verified");
      expect(toasts[0].message).toContain("INV-8821");
      expect(toasts[0].message).toContain("-Rs 480");
    });

    it("triggers return marked toast", () => {
      const store = usePosStore.getState();
      store.toastReturn({
        skuName: "Azithral 500",
        batchNo: "AZ-42",
      });

      const toasts = usePosStore.getState().toasts;
      expect(toasts.length).toBe(1);
      expect(toasts[0].type).toBe("return");
      expect(toasts[0].title).toBe("Return Marked");
      expect(toasts[0].message).toContain("Azithral 500");
      expect(toasts[0].message).toContain("AZ-42");
    });

    it("triggers offline fallback degraded notification toast", () => {
      const store = usePosStore.getState();
      store.toastOffline();

      const toasts = usePosStore.getState().toasts;
      expect(toasts.length).toBe(1);
      expect(toasts[0].type).toBe("offline");
      expect(toasts[0].message).toContain("100% Offline SQLite Auth - Zero Lag");
    });

    it("renders ToastHost with accessible role status, badge styling, and dismiss button", () => {
      const store = usePosStore.getState();
      store.toastCheckout({ totalPaise: 15000 });
      store.toastOffline();

      const toasts = usePosStore.getState().toasts;
      const html = ReactDOMServer.renderToString(<ToastHost toasts={toasts} />);
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-live="polite"');
      expect(html).toContain("Hinglish Checkout");
      expect(html).toContain("Offline Mode");

      // Dismiss button meets 44x44px
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
    });
  });

  describe("WCAG AA 44x44px Interactive Touch Targets", () => {
    it("Button enforces >= 44x44px hit targets across sm, md, lg, and icon sizes", () => {
      const sizes: Array<"sm" | "md" | "lg" | "icon"> = ["sm", "md", "lg", "icon"];
      for (const size of sizes) {
        const html = ReactDOMServer.renderToString(
          <Button size={size}>Touch Target</Button>
        );
        expect(html).toMatch(/min-h-\[(44|48)px\]/);
        expect(html).toMatch(/min-w-\[(44|48)px\]/);
      }
    });

    it("Input component enforces min-h-[44px] touch target", () => {
      const html = ReactDOMServer.renderToString(
        <Input label="Shop Name" placeholder="Enter name" />
      );
      expect(html).toContain("min-h-[44px]");
    });

    it("StoreModeSwitcher pills enforce min-h-[44px] and min-w-[44px]", () => {
      const html = ReactDOMServer.renderToString(<StoreModeSwitcher />);
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
    });

    it("BottomTabNav all 4 tabs enforce min-h-[44px] and min-w-[44px]", () => {
      const html = ReactDOMServer.renderToString(<BottomTabNav />);
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
      expect(html).toContain("Checkout POS");
      expect(html).toContain("Stock Intake");
      expect(html).toContain("Inventory Radar");
      expect(html).toContain("Udhaar Ledger");
    });

    it("VoiceOrbDock chips enforce min-h-[44px] and voice orb enforces min-h-[56px]", () => {
      const html = ReactDOMServer.renderToString(<VoiceOrbDock />);
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
      expect(html).toContain("min-h-[56px]");
      expect(html).toContain("min-w-[56px]");
    });

    it("Modal close button enforces min-h-[44px] and min-w-[44px]", () => {
      const html = ReactDOMServer.renderToString(
        <Modal open={true} onClose={() => {}} title="Test Modal">
          <p>Modal body</p>
        </Modal>
      );
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
    });

    it("TopStatusBar setup button enforces min-h-[44px] and min-w-[44px]", () => {
      const html = ReactDOMServer.renderToString(
        <TopStatusBar onOpenSettings={() => {}} />
      );
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
    });
  });

  describe("CRITICAL Layout Contract (NFR3): Non-overlapping Fixed Positioning", () => {
    it("BottomTabNav is fixed bottom-0 h-16", () => {
      const html = ReactDOMServer.renderToString(<BottomTabNav />);
      expect(html).toContain("fixed");
      expect(html).toContain("bottom-0");
      expect(html).toContain("h-16");
    });

    it("VoiceOrbDock is fixed bottom-16 directly above bottom nav with zero overlap", () => {
      const html = ReactDOMServer.renderToString(<VoiceOrbDock />);
      expect(html).toContain("fixed");
      expect(html).toContain("bottom-16");
      // Must not be bottom-0 so they never collide
      expect(html).not.toContain("bottom-0");
    });

    it("VoiceOrbDock includes aria-live='polite' transcript container", () => {
      const html = ReactDOMServer.renderToString(
        <VoiceOrbDock transcript="20 wala nariyal tel, paav chini" />
      );
      expect(html).toContain('aria-live="polite"');
      expect(html).toContain("20 wala nariyal tel, paav chini");
    });

    it("VoiceOrbDock displays live listening pulse when active", () => {
      const html = ReactDOMServer.renderToString(<VoiceOrbDock isListening={true} />);
      expect(html).toContain("animate-pulse");
      expect(html).toContain("bg-accent");
    });
  });

  describe("Visible Keyboard Focus Rings (WCAG AA)", () => {
    it("enforces focus-visible rings on interactive buttons and inputs", () => {
      const btnHtml = ReactDOMServer.renderToString(<Button>Focus Ring</Button>);
      expect(btnHtml).toContain("focus-visible:ring-2");
      expect(btnHtml).toContain("focus-visible:outline-none");

      const inpHtml = ReactDOMServer.renderToString(<Input label="Focus Input" />);
      expect(inpHtml).toContain("focus-visible:ring-2");
      expect(inpHtml).toContain("focus-visible:outline-none");

      const orbHtml = ReactDOMServer.renderToString(<VoiceOrbDock />);
      expect(orbHtml).toContain("focus-visible:ring-4");
      expect(orbHtml).toContain("focus-visible:outline-none");
    });
  });

  describe("VyaparEmblem Crisp Inline SVG", () => {
    it("renders crisp inline SVG without any external image URLs", () => {
      const html = ReactDOMServer.renderToString(<VyaparEmblem size={48} />);
      expect(html).toContain("<svg");
      expect(html).toContain('role="img"');
      expect(html).toContain("VyaparVoice Emblem");

      // Strictly zero external images
      expect(html).not.toContain("<img");
      expect(html).not.toContain("<image");
      expect(html).not.toMatch(/src\s*=/);
      expect(html).not.toMatch(/href\s*=\s*["']https?:\/\//);

      // Uses semantic theme classes
      expect(html).toContain("fill-primary");
      expect(html).toContain("fill-surface");
    });
  });

  describe("Card & EmptyState Primitives", () => {
    it("Card renders with semantic tokens and mode border accents", () => {
      const kiranaCard = ReactDOMServer.renderToString(
        <Card mode="kirana">
          <CardHeader>
            <CardTitle>Kirana Cart</CardTitle>
          </CardHeader>
          <CardContent>Content</CardContent>
        </Card>
      );
      expect(kiranaCard).toContain("bg-surface");
      expect(kiranaCard).toContain("text-text");
      expect(kiranaCard).toContain("border-l-secondary");

      const medicalCard = ReactDOMServer.renderToString(
        <Card mode="medical">Medical Card</Card>
      );
      expect(medicalCard).toContain("border-l-medical");

      const electricalCard = ReactDOMServer.renderToString(
        <Card mode="electrical">Electrical Card</Card>
      );
      expect(electricalCard).toContain("border-l-electrical");
    });

    it("EmptyState renders accessible illustration and text", () => {
      const html = ReactDOMServer.renderToString(
        <EmptyState
          title="No Items in Cart"
          description="Speak or tap chips below to add items."
          action={<Button>Start Order</Button>}
        />
      );
      expect(html).toContain("No Items in Cart");
      expect(html).toContain("Speak or tap chips below to add items.");
      expect(html).toContain("Start Order");
    });
  });

  describe("Dexie IndexedDB Offline Cache Schema", () => {
    it("dexieDb contains skus, storeProfile, and pendingReceipts tables", () => {
      expect(dexieDb.skus).toBeDefined();
      expect(dexieDb.storeProfile).toBeDefined();
      expect(dexieDb.pendingReceipts).toBeDefined();

      expect(dexieDb.skus.name).toBe("skus");
      expect(dexieDb.storeProfile.name).toBe("storeProfile");
      expect(dexieDb.pendingReceipts.name).toBe("pendingReceipts");
    });

    it("dexieDb tables have correct primary keys", () => {
      expect(dexieDb.skus.schema.primKey.name).toBe("sku_id");
      expect(dexieDb.storeProfile.schema.primKey.name).toBe("store_id");
      expect(dexieDb.pendingReceipts.schema.primKey.name).toBe("receipt_id");
    });
  });
});
