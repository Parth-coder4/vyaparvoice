import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatReceiptPreview } from "@/lib/escposFormatter";
import { ThermalReceiptCard } from "@/components/ledger/ThermalReceiptCard";

describe("Fix 20: Demo Cleanup & Mode-Safe Cart", () => {
  const originalDemoEnv = process.env.NEXT_PUBLIC_DEMO_MODE;

  afterEach(() => {
    if (originalDemoEnv === undefined) {
      delete process.env.NEXT_PUBLIC_DEMO_MODE;
    } else {
      process.env.NEXT_PUBLIC_DEMO_MODE = originalDemoEnv;
    }
    vi.resetModules();
  });

  it("initializes POS and Auth stores empty without hardcoded demo fixtures when NEXT_PUBLIC_DEMO_MODE is not 'true'", async () => {
    delete process.env.NEXT_PUBLIC_DEMO_MODE;
    vi.resetModules();

    const { usePosStore } = await import("@/store/posStore");
    const { useAuthStore } = await import("@/store/authStore");

    const pos = usePosStore.getState();
    expect(pos.cartsByMode.kirana).toEqual([]);
    expect(pos.cartsByMode.medical).toEqual([]);
    expect(pos.cartsByMode.electrical).toEqual([]);
    expect(pos.paymentMode).toBe("cash");
    expect(pos.selectedCustomerId).toBeUndefined();
    expect(pos.pendingClarification).toBeNull();
    expect(pos.pendingSubstitute).toBeNull();

    const auth = useAuthStore.getState();
    expect(auth.storeId).toBe("");
    expect(auth.shopName).toBe("");
    expect(auth.city).toBe("");
    expect(auth.phone).toBe("");
    expect(auth.deviceKey).toBe("");
    expect(auth.setupComplete).toBe(false);
    expect(auth.storeProfile).toBeNull();
  });

  it("loads demo defaults only when NEXT_PUBLIC_DEMO_MODE === 'true'", async () => {
    process.env.NEXT_PUBLIC_DEMO_MODE = "true";
    vi.resetModules();

    const { usePosStore } = await import("@/store/posStore");
    const { useAuthStore } = await import("@/store/authStore");
    const { DEMO_AUTH_DEFAULTS, DEMO_CARTS } = await import("@/lib/demoFixtures");

    const pos = usePosStore.getState();
    expect(pos.cartsByMode.kirana.length).toBe(DEMO_CARTS.kirana.length);
    expect(pos.cartsByMode.medical.length).toBe(DEMO_CARTS.medical.length);
    expect(pos.cartsByMode.electrical.length).toBe(DEMO_CARTS.electrical.length);

    const auth = useAuthStore.getState();
    expect(auth.storeId).toBe(DEMO_AUTH_DEFAULTS.storeId);
    expect(auth.shopName).toBe(DEMO_AUTH_DEFAULTS.shopName);
    expect(auth.phone).toBe(DEMO_AUTH_DEFAULTS.phone);
    expect(auth.deviceKey).toBe(DEMO_AUTH_DEFAULTS.deviceKey);
  });

  it("preserves carts per store mode when switching activeMode", async () => {
    delete process.env.NEXT_PUBLIC_DEMO_MODE;
    vi.resetModules();

    const { usePosStore } = await import("@/store/posStore");
    const store = usePosStore.getState();

    store.setActiveMode("kirana");
    store.addCartItem({
      sku_id: "KIR-1",
      sku_name: "Sugar",
      qty: 1,
      unit: "kg",
      unit_price_paise: 4500,
      line_total_paise: 4500,
    });

    store.setActiveMode("medical");
    store.addCartItem({
      sku_id: "MED-1",
      sku_name: "Paracetamol",
      qty: 2,
      unit: "strip",
      unit_price_paise: 3000,
      line_total_paise: 6000,
    });

    store.setActiveMode("kirana");
    const afterSwitch = usePosStore.getState();
    expect(afterSwitch.cartsByMode.kirana.map((i) => i.sku_id)).toEqual(["KIR-1"]);
    expect(afterSwitch.cartsByMode.medical.map((i) => i.sku_id)).toEqual(["MED-1"]);
    expect(afterSwitch.cartsByMode.electrical).toEqual([]);
  });

  it("ThermalReceiptCard and escposFormatter omit missing compliance IDs instead of printing placeholders", () => {
    delete process.env.NEXT_PUBLIC_DEMO_MODE;

    const preview = formatReceiptPreview({
      receiptId: "RCPT-100",
      storeName: "Apna Store",
      customerName: "Walk-in",
      track: "gst_pakka",
      items: [{ name: "Soap", qty_display: "1 pkt", amount_paise: 3000 }],
      subtotalPaise: 3000,
      gstPaise: 150,
      prevDuePaise: 0,
      todayBillPaise: 3150,
      totalDuePaise: 3150,
      eventHash: "1234567890abcdef",
    });

    expect(preview).not.toContain("GSTIN:");
    expect(preview).not.toContain("FSSAI:");
    expect(preview).not.toContain("DL:");
    expect(preview).not.toContain("BIS ID:");
    expect(preview).not.toContain("Ph:");
    expect(preview).not.toContain("08ABCDE1234F1Z5");

    const html = renderToStaticMarkup(
      React.createElement(ThermalReceiptCard, {
        receiptId: "RCPT-100",
        storeName: "Apna Store",
        customerName: "Walk-in",
        initialTrack: "gst_pakka",
        items: [{ name: "Soap", qty_display: "1 pkt", amount_paise: 3000 }],
        subtotalPaise: 3000,
        prevDuePaise: 0,
        todayBillPaise: 3150,
        totalDuePaise: 3150,
        eventHash: "1234567890abcdef",
      })
    );

    expect(html).not.toContain("GSTIN:");
    expect(html).not.toContain("FSSAI:");
    expect(html).not.toContain("DL:");
    expect(html).not.toContain("BIS:");
    expect(html).not.toContain("Ph:");
    expect(html).not.toContain("08ABCDE1234F1Z5");
  });
});
