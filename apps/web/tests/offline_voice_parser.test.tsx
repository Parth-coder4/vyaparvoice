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
