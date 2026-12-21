import { describe, it, expect, vi } from "vitest";
import React from "react";
import ReactDOMServer from "react-dom/server";
import { parseOfflineTranscript, parseRestockTranscript } from "@/lib/offlineVoiceParser";
import { VoiceOrbDock } from "@/components/ui/VoiceOrbDock";

vi.mock("@ricky0123/vad-react", () => ({
  useMicVAD: () => ({
    listening: false,
    errored: false,
    start: vi.fn(),
    pause: vi.fn(),
  }),
}));

describe("Frontend Offline Hinglish & Devanagari Voice Parser", () => {
  it("parses arbitrary kirana items accurately offline (no hardcoded stub)", () => {
    const res = parseOfflineTranscript("2 parle g aur 1 tata namak", "kirana");
    expect(res.engine_mode).toBe("offline_fallback");
    expect(res.deltas.length).toBe(2);
    expect(res.deltas[0].sku_id).toBe("SKU-KIR-005");
    expect(res.deltas[0].qty_input).toBe(2);
    expect(res.deltas[1].sku_id).toBe("SKU-KIR-006");
    expect(res.deltas[1].qty_input).toBe(1);
  });

  it("parses Devanagari Hindi speech-to-text output offline", () => {
    const res = parseOfflineTranscript("20 वाला नारियल तेल, पाव चीनी, राजू के खाते में", "kirana");
    expect(res.deltas.length).toBe(2);
    expect(res.deltas[0].sku_id).toBe("SKU-KIR-001");
    expect(res.deltas[1].sku_id).toBe("SKU-KIR-002");
    expect(res.deltas[1].qty_input).toBe(0.25);
    expect(res.deltas[1].qty_base).toBe(250);
    expect(res.customer_name).toBe("Raju Sharma");
    expect(res.payment_mode).toBe("udhaar");
  });

  it("does not invent Raju Sharma on unnamed udhaar", () => {
    const res = parseOfflineTranscript("1kg chini udhaar", "kirana");
    expect(res.payment_mode).toBe("udhaar");
    expect(res.customer_name).toBeNull();
  });

  it("triggers 2PC clarification for ambiguous Havells MCB", () => {
    const res = parseOfflineTranscript("Havells MCB", "electrical");
    expect(res.deltas.length).toBe(0);
    expect(res.clarification).toBeTruthy();
    expect(res.clarification?.confidence).toBeLessThan(0.85);
    expect(res.clarification?.options.length).toBe(2);
  });

  it("triggers salt substitute for out-of-stock Dolo 650", () => {
    const res = parseOfflineTranscript("Dolo 650 ek strip", "medical");
    expect(res.salt_substitute).toBeTruthy();
    expect(res.salt_substitute?.substitute_sku_id).toBe("SKU-MED-002");
  });

  it("parses voice restock commands accurately including out-of-stock SKUs", () => {
    const restock = parseRestockTranscript("Parle-G 10 pkt restock karo", "kirana");
    expect(restock.matched).toBe(true);
    expect(restock.sku_id).toBe("SKU-KIR-005");
    expect(restock.qty).toBe(10);

    const oosRestock = parseRestockTranscript("Dolo 650 10 strip restock karo", "medical");
    expect(oosRestock.matched).toBe(true);
    expect(oosRestock.sku_id).toBe("SKU-MED-001");
    expect(oosRestock.qty).toBe(10);
    expect(oosRestock.expiry_date).toBeTruthy();
  });

  it("handles English number words and cross-mode fallback (e.g. add two calpol 625 in kirana mode)", () => {
    const res = parseOfflineTranscript("add two calpol 625", "kirana");
    expect(res.deltas.length).toBe(1);
    expect(res.deltas[0].sku_id).toBe("SKU-MED-002");
    expect(res.deltas[0].qty_input).toBe(2);
  });

  it("rejects out-of-stock non-substitute items from inventory", () => {
    const oosCatalog = [
      {
        sku_id: "SKU-KIR-002",
        mode: "kirana" as const,
        name: "Chini (Loose)",
        hinglish_aliases: ["chini", "sugar"],
        salt_name: "",
        schedule_class: "NONE" as const,
        base_unit: "g" as const,
        pack_unit: "kg" as const,
        pack_size: 1000,
        mrp_paise: 44,
        cost_paise: 38,
        gst_rate_bps: 0,
        warranty_months: 0,
        barcode: "123",
        reorder_level: 100,
        velocity_score: 90,
        stock_base_qty: 0,
        batches: [],
      },
    ];
    const res = parseOfflineTranscript("do kilo chini jodo", "kirana", { catalog: oosCatalog });
    expect(res.deltas.length).toBe(0);
    expect(res.tts_reply_hi).toContain("Out of Stock");
  });

  it("matches Devanagari Itrachem capsule/tablet as loose single units with price_basis_qty math", () => {
    const medCatalog = [
      {
        sku_id: "SKU-OCR-ITRACHEM",
        mode: "medical" as const,
        name: "ITRACHEM 200 CAP",
        hinglish_aliases: ["itrachem 200 cap"],
        salt_name: "",
        schedule_class: "H" as const,
        base_unit: "tab" as const,
        pack_unit: "strip" as const,
        pack_size: 10,
        mrp_paise: 23625,
        price_basis_qty: 10,
        cost_paise: 5800,
        gst_rate_bps: 500,
        warranty_months: 0,
        barcode: "",
        reorder_level: 10,
        velocity_score: 80,
        stock_base_qty: 10,
        batches: [],
      },
      {
        sku_id: "SKU-OCR-ITRACIP",
        mode: "medical" as const,
        name: "ITRACIP 200TAB 10*",
        hinglish_aliases: ["itracip 200tab 10*"],
        salt_name: "",
        schedule_class: "H" as const,
        base_unit: "tab" as const,
        pack_unit: "strip" as const,
        pack_size: 10,
        mrp_paise: 23625,
        price_basis_qty: 10,
        cost_paise: 9700,
        gst_rate_bps: 500,
        warranty_months: 0,
        barcode: "",
        reorder_level: 10,
        velocity_score: 75,
        stock_base_qty: 10,
        batches: [],
      },
    ];

    const twoCaps = parseOfflineTranscript("दो इट्रैकैम कैप्सूल जोड़ो", "medical", { catalog: medCatalog });
    expect(twoCaps.deltas).toHaveLength(1);
    expect(twoCaps.deltas[0].sku_id).toBe("SKU-OCR-ITRACHEM");
    expect(twoCaps.deltas[0].qty_input).toBe(2);
    expect(twoCaps.deltas[0].unit_input).toBe("tab");
    expect(twoCaps.deltas[0].qty_base).toBe(2);
    expect(twoCaps.deltas[0].unit_price_paise).toBe(2363);
    expect(twoCaps.deltas[0].line_total_paise).toBe(4725);

    const oneTab = parseOfflineTranscript("इट्रैकैम टैबलेट", "medical", { catalog: medCatalog });
    expect(oneTab.deltas).toHaveLength(1);
    expect(oneTab.deltas[0].sku_id).toBe("SKU-OCR-ITRACHEM");
    expect(oneTab.deltas[0].qty_input).toBe(1);
    expect(oneTab.deltas[0].unit_input).toBe("tab");
    expect(oneTab.deltas[0].line_total_paise).toBe(2363);

    const oneCapWithStrength = parseOfflineTranscript("itrachem 200 capsule", "medical", { catalog: medCatalog });
    expect(oneCapWithStrength.deltas).toHaveLength(1);
    expect(oneCapWithStrength.deltas[0].sku_id).toBe("SKU-OCR-ITRACHEM");
    expect(oneCapWithStrength.deltas[0].qty_input).toBe(1);
    expect(oneCapWithStrength.deltas[0].line_total_paise).toBe(2363);

    const gluedTwoCaps = parseOfflineTranscript("do itrachem200 cap", "medical", { catalog: medCatalog });
    expect(gluedTwoCaps.deltas).toHaveLength(1);
    expect(gluedTwoCaps.deltas[0].sku_id).toBe("SKU-OCR-ITRACHEM");
    expect(gluedTwoCaps.deltas[0].qty_input).toBe(2);
    expect(gluedTwoCaps.deltas[0].unit_input).toBe("tab");
    expect(gluedTwoCaps.deltas[0].line_total_paise).toBe(4725);

    const gluedFuzzy = parseOfflineTranscript("do itracam200 cap", "medical", { catalog: medCatalog });
    expect(gluedFuzzy.deltas).toHaveLength(1);
    expect(gluedFuzzy.deltas[0].sku_id).toBe("SKU-OCR-ITRACHEM");
    expect(gluedFuzzy.deltas[0].qty_input).toBe(2);
    expect(gluedFuzzy.deltas[0].line_total_paise).toBe(4725);

    const kiranaSavedMed = [{ ...medCatalog[0], mode: "kirana" as const }];
    const crossModeMatch = parseOfflineTranscript("do itrachem200 cap", "kirana", { catalog: kiranaSavedMed });
    expect(crossModeMatch.deltas).toHaveLength(1);
    expect(crossModeMatch.deltas[0].sku_id).toBe("SKU-OCR-ITRACHEM");

    const twoStrips = parseOfflineTranscript("दो पत्ता इट्रैकैम", "medical", { catalog: medCatalog });
    expect(twoStrips.deltas).toHaveLength(1);
    expect(twoStrips.deltas[0].sku_id).toBe("SKU-OCR-ITRACHEM");
    expect(twoStrips.deltas[0].qty_input).toBe(2);
    expect(twoStrips.deltas[0].unit_input).toBe("strip");
    expect(twoStrips.deltas[0].qty_base).toBe(20);
    expect(twoStrips.deltas[0].unit_price_paise).toBe(23625);
    expect(twoStrips.deltas[0].line_total_paise).toBe(47250);
  });
});

describe("VoiceOrbDock Typing Input UI", () => {
  it("renders a typeable command input and submit button inside Voice Input Dock", () => {
    const html = ReactDOMServer.renderToString(
      React.createElement(VoiceOrbDock, {
        mode: "kirana",
        transcript: "2 parle g",
      })
    );
    expect(html).toContain('aria-label="Voice Input Dock"');
    expect(html).toContain('aria-label="Type voice command or item"');
    expect(html).toContain('aria-label="Submit typed command"');
    expect(html).toContain('value="2 parle g"');
  });
});
