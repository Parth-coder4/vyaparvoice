// @vitest-environment happy-dom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import ReactDOMServer from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  detectBrowserAudioCapabilities,
  getSupportedAudioMimeType,
  shouldPreferWebSpeech,
} from "@/lib/audioRecorder";
import { VoiceOrbDock } from "@/components/ui/VoiceOrbDock";
import { BlockScannerOverlay } from "@/components/stock/BlockScannerOverlay";
import { findWhitespaceValleys } from "@/lib/billImageOptimizer";
import { OcrBillReviewer, type OcrBillDraft } from "@/components/stock/OcrBillReviewer";
import { useVoiceOrb } from "@/hooks/useVoiceOrb";
import { apiClient, ApiError } from "@/lib/apiClient";
import { usePosStore } from "@/store/posStore";

describe("Mobile Voice Orb, Block Scanner & OcrBillReviewer v2", () => {
  let container: HTMLDivElement;
  let root: Root;

  const originalMediaRecorder = (globalThis as any).MediaRecorder;
  const originalIsSecureContext = window.isSecureContext;
  const originalMediaDevices = navigator.mediaDevices;
  const originalUserAgent = navigator.userAgent;
  const originalMaxTouchPoints = navigator.maxTouchPoints;
  const originalSpeechRecognition = (window as any).SpeechRecognition;
  const originalWebkitSpeechRecognition = (window as any).webkitSpeechRecognition;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    usePosStore.setState({
      activeMode: "kirana",
      isListening: false,
      transcript: "",
      activeChip: null,
      offlineMode: false,
      toasts: [],
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    (globalThis as any).MediaRecorder = originalMediaRecorder;
    Object.defineProperty(window, "isSecureContext", {
      value: originalIsSecureContext,
      configurable: true,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      value: originalMediaDevices,
      configurable: true,
    });
    Object.defineProperty(navigator, "userAgent", {
      value: originalUserAgent,
      configurable: true,
    });
    Object.defineProperty(navigator, "maxTouchPoints", {
      value: originalMaxTouchPoints,
      configurable: true,
    });
    Object.defineProperty(navigator as any, "brave", {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(navigator as any, "userAgentData", {
      value: undefined,
      configurable: true,
    });
    (window as any).SpeechRecognition = originalSpeechRecognition;
    (window as any).webkitSpeechRecognition = originalWebkitSpeechRecognition;
  });

  it("selects audio/mp4 on iOS Safari and audio/webm;codecs=opus on Android Chrome without throwing", () => {
    // iOS Safari: only audio/mp4 supported
    (globalThis as any).MediaRecorder = {
      isTypeSupported: vi.fn((mime: string) => mime === "audio/mp4"),
    };
    expect(getSupportedAudioMimeType()).toBe("audio/mp4");

    // Android Chrome: audio/webm;codecs=opus supported
    (globalThis as any).MediaRecorder = {
      isTypeSupported: vi.fn((mime: string) => mime === "audio/webm;codecs=opus"),
    };
    expect(getSupportedAudioMimeType()).toBe("audio/webm;codecs=opus");

    // Older engines throwing inside isTypeSupported must not crash
    (globalThis as any).MediaRecorder = {
      isTypeSupported: vi.fn(() => {
        throw new Error("unsupported query");
      }),
    };
    expect(() => getSupportedAudioMimeType()).not.toThrow();
    expect(getSupportedAudioMimeType()).toBe("");
  });

  it("detects insecure HTTP mobile context (isSecureContext=false) and renders https_required guidance", () => {
    Object.defineProperty(window, "isSecureContext", {
      value: false,
      configurable: true,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      value: undefined,
      configurable: true,
    });

    const caps = detectBrowserAudioCapabilities();
    expect(caps.status).toBe("https_required");
    expect(caps.isSecureContext).toBe(false);
    expect(caps.reason).toContain("HTTPS");

    const html = ReactDOMServer.renderToString(
      <VoiceOrbDock audioStatus="https_required" />
    );
    expect(html).toContain("HTTPS Required");
    expect(html).toContain("HTTPS");
  });

  it("BlockScannerOverlay defaults to 1-Tap Full-Bill Scan and toggles cleanly to 3-Block mode", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: undefined,
      configurable: true,
    });

    await act(async () => {
      root.render(
        <BlockScannerOverlay
          mode="medical"
          onScanFullBill={vi.fn()}
          onScanBlocks={vi.fn()}
          onLoadDemoBill={vi.fn()}
        />
      );
    });

    // Defaults to 1-Tap Full-Bill Scan
    expect(container.textContent).toContain("1-Tap Full-Bill Scan");
    expect(container.textContent).toContain("1-Tap Full Bill (Recommended)");
    expect(container.textContent).not.toContain("1. Header");

    // Toggle to 3-Block Mode
    const buttons = Array.from(container.querySelectorAll("button"));
    const threeBlockBtn = buttons.find((b) =>
      b.textContent?.includes("Long / Blurry Bill? (3-Block Mode)")
    );
    expect(threeBlockBtn).toBeDefined();

    await act(async () => {
      threeBlockBtn!.click();
    });

    expect(container.textContent).toContain("3-Block Bill Scan");
    expect(container.textContent).toContain("1. Header");
    expect(container.textContent).toContain("2. Items Table");
    expect(container.textContent).toContain("3. Totals");
  });

  it("OcrBillReviewer starts empty without hardcoded Mahalaxmi data, and renders mismatch highlight/buttons when given a draft", () => {
    const emptyHtml = ReactDOMServer.renderToString(<OcrBillReviewer />);
    expect(emptyHtml).toContain("No Bill Scanned Yet");
    expect(emptyHtml).not.toContain("Mahalaxmi Distributors");
    expect(emptyHtml).not.toContain("INV-8821");

    const html = ReactDOMServer.renderToString(
      <OcrBillReviewer
        initialDraft={{
          invoice_no: "INV-TEST-1",
          distributor_name: "Test Distributor",
          invoice_date: "2026-12-19",
          mode: "kirana",
          engine_mode: "gemini_vision",
          total_paise: 240000,
          delta_paise: 0,
          items: [
            {
              sku_id: "SKU-KIR-005",
              sku_name: "Parle-G 80g Biscuit",
              qty: 10,
              unit: "peti",
              pack_unit: "peti",
              rate_paise: 24000,
              line_total_paise: 240000,
              status: "needs_check",
              block_status: "needs_review",
              mismatch_reason: "Billed 10 Peti vs physical count 8 Peti (-Rs 480)",
              suggested_fix_paise: 192000,
            },
          ],
        }}
      />
    );

    // Amber mismatch styling (`border-electrical`) & reason banner
    expect(html).toContain("border-electrical");
    expect(html).toContain("Needs Review");
    expect(html).toContain("Billed 10 Peti vs physical count 8 Peti (-Rs 480)");

    // 1-tap Apply Suggested Fix button
    expect(html).toContain("Apply Suggested Fix");

    // >= 44px Fix by Voice button
    expect(html).toContain("Fix by Voice");
    expect(html).toMatch(/aria-label="Fix [^"]+ by Voice"[^>]*min-h-\[44px\]/);
    expect(html).toMatch(/aria-label="Fix [^"]+ by Voice"[^>]*min-w-\[44px\]/);
  });

  it("prefers Web Speech API on Desktop Chrome/Edge and routes Mobile UA, Brave, Firefox, and Safari to MobileVoiceRecorder", async () => {
    (window as any).webkitSpeechRecognition = vi.fn();

    // Desktop Chrome -> true
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      configurable: true,
    });
    Object.defineProperty(navigator, "maxTouchPoints", { value: 0, configurable: true });
    Object.defineProperty(navigator as any, "userAgentData", {
      value: { mobile: false },
      configurable: true,
    });
    Object.defineProperty(navigator as any, "brave", { value: undefined, configurable: true });
    expect(await shouldPreferWebSpeech()).toBe(true);

    // Desktop Edge -> true
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      configurable: true,
    });
    expect(await shouldPreferWebSpeech()).toBe(true);

    // Mobile UA (Android) -> false
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      configurable: true,
    });
    expect(await shouldPreferWebSpeech()).toBe(false);

    // userAgentData.mobile === true -> false
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      configurable: true,
    });
    Object.defineProperty(navigator as any, "userAgentData", {
      value: { mobile: true },
      configurable: true,
    });
    expect(await shouldPreferWebSpeech()).toBe(false);
    Object.defineProperty(navigator as any, "userAgentData", {
      value: { mobile: false },
      configurable: true,
    });

    // Brave desktop -> false
    Object.defineProperty(navigator as any, "brave", {
      value: { isBrave: async () => true },
      configurable: true,
    });
    expect(await shouldPreferWebSpeech()).toBe(false);
    Object.defineProperty(navigator as any, "brave", { value: undefined, configurable: true });

    // Firefox desktop -> false
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
      configurable: true,
    });
    expect(await shouldPreferWebSpeech()).toBe(false);

    // Safari desktop -> false
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15",
      configurable: true,
    });
    expect(await shouldPreferWebSpeech()).toBe(false);

    // Verify VoiceOrbDock pills for Web Speech vs Groq
    const webSpeechHtml = ReactDOMServer.renderToString(
      <VoiceOrbDock engineMode="web_speech" audioStatus="ready" />
    );
    expect(webSpeechHtml).toContain("Web Speech");

    const groqHtml = ReactDOMServer.renderToString(
      <VoiceOrbDock engineMode="groq_hinglish" audioStatus="ready" />
    );
    expect(groqHtml).toContain("Groq");
  });

  it("useVoiceOrb invokes SpeechRecognition on Desktop Chrome, sends audio_b64='', and falls back to MobileVoiceRecorder on network error", async () => {
    Object.defineProperty(navigator, "userAgent", {
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      configurable: true,
    });
    Object.defineProperty(navigator, "maxTouchPoints", { value: 0, configurable: true });
    Object.defineProperty(navigator as any, "userAgentData", {
      value: { mobile: false },
      configurable: true,
    });
    Object.defineProperty(navigator as any, "brave", { value: undefined, configurable: true });

    let latestRec: any = null;
    class MockSpeechRecognition {
      lang = "";
      interimResults = false;
      continuous = true;
      maxAlternatives = 0;
      onresult: ((e: any) => void) | null = null;
      onerror: ((e: any) => void) | null = null;
      onend: (() => void) | null = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      constructor() {
        latestRec = this;
      }
    }
    (window as any).SpeechRecognition = MockSpeechRecognition;

    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] }));
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia },
      configurable: true,
    });
    (globalThis as any).MediaRecorder = class {
      static isTypeSupported = () => true;
      state = "inactive";
      mimeType = "audio/webm";
      start = vi.fn(() => {
        this.state = "recording";
      });
      stop = vi.fn();
    };

    const postSpy = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      status: 200,
      degradedMode: false,
      data: {
        normalized_transcript: "paav chini",
        latency_ms: 12,
        engine_mode: "web_speech",
        deltas: [],
      },
    });

    let hook!: ReturnType<typeof useVoiceOrb>;
    function Harness() {
      hook = useVoiceOrb({ mode: "kirana" });
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(hook.engineMode).toBe("web_speech");

    // First tap: starts Web Speech API (does NOT call getUserMedia)
    await act(async () => {
      hook.toggleListening();
    });
    expect(latestRec).not.toBeNull();
    expect(latestRec.lang).toBe("en-IN");
    expect(latestRec.interimResults).toBe(true);
    expect(latestRec.continuous).toBe(false);
    expect(latestRec.start).toHaveBeenCalledTimes(1);
    expect(getUserMedia).not.toHaveBeenCalled();

    // Final transcript dispatches transcript-only request with audio_b64: ""
    await act(async () => {
      latestRec.onresult({
        results: [{ isFinal: true, 0: { transcript: "paav chini" } }],
      });
    });
    expect(postSpy).toHaveBeenCalledWith(
      "/api/v1/voice/parse",
      expect.objectContaining({
        mode: "kirana",
        transcript: "paav chini",
        audio_b64: "",
      })
    );

    // Second tap + fatal Web Speech "network" error triggers session fallback
    await act(async () => {
      hook.toggleListening();
    });
    await act(async () => {
      latestRec.onerror({ error: "network" });
    });
    expect(hook.engineMode).toBe("groq_hinglish");

    // Next tap switches cleanly to MobileVoiceRecorder (calls getUserMedia)
    await act(async () => {
      hook.toggleListening();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("OcrBillReviewer surfaces exact FastAPI error detail on HTTP 422 instead of faking an offline commit", async () => {
    vi.spyOn(apiClient, "post").mockRejectedValueOnce(
      new ApiError(
        "SKU_CREATION_FAILED",
        "Creating new SKU 'ITRACHEM 200 CAP' requires mrp_paise",
        false,
        422,
        false
      )
    );

    await act(async () => {
      root.render(
        <OcrBillReviewer
          initialDraft={{
            invoice_no: "C006564",
            distributor_name: "SINGHAL AGENCIES",
            invoice_date: "2026-12-19",
            mode: "medical",
            engine_mode: "gemini_vision",
            total_paise: 5800,
            delta_paise: 0,
            items: [
              {
                sku_id: null,
                sku_name: "ITRACHEM 200 CAP",
                qty: 1,
                unit: "strip",
                base_unit: "tab",
                pack_unit: "strip",
                pack: "10CAP",
                pack_size: 10,
                price_basis_qty: 10,
                strength: "200mg",
                mrp_paise: 23625,
                cost_paise: 5800,
                rate_paise: 5800,
                line_total_paise: 5800,
                block_status: "ok",
              },
            ],
          }}
        />
      );
    });

    const commitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Commit to Ledger")
    );
    expect(commitBtn).toBeDefined();

    await act(async () => {
      commitBtn!.click();
    });

    const errorBanner = container.querySelector('[data-testid="ocr-commit-error"]');
    expect(errorBanner).not.toBeNull();
    expect(errorBanner!.textContent).toContain("ITRACHEM 200 CAP");
    expect(container.textContent).not.toContain("Offline-Local");
  });

  it("OcrBillReviewer separates consumer MRP, strength, pack_size, and wholesale cost and sends them on commit", async () => {
    const postSpy = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      status: 200,
      degradedMode: false,
      data: {
        committed_count: 1,
        ledger_seq_id: 7,
        event_hash: "a".repeat(64),
        updated_sku_ids: ["SKU-OCR-TEST"],
        radar_refreshed: true,
      },
    });

    await act(async () => {
      root.render(
        <OcrBillReviewer
          initialDraft={{
            invoice_no: "C006564",
            distributor_name: "SINGHAL AGENCIES",
            buyer_name: "M/s OM MEDICAL AND GENERAL STORE.",
            gstin: "08AWJPG0868P1ZW",
            invoice_date: "2026-12-19",
            mode: "medical",
            engine_mode: "gemini_vision",
            tax_mode: "exclusive",
            round_off_paise: 11,
            total_paise: 63400,
            wholesale_cost_total_paise: 59895,
            total_mrp_value_paise: 23625,
            expected_profit_paise: 17825,
            delta_paise: 0,
            reconciliation_passed: true,
            items: [
              {
                sku_id: "SKU-OCR-1",
                sku_name: "ITRACHEM 200 CAP",
                qty: 1,
                unit: "strip",
                base_unit: "tab",
                pack_unit: "strip",
                pack: "10CAP",
                pack_size: 10,
                price_basis_qty: 10,
                strength: "200mg",
                dosage_form: "capsule",
                mrp_paise: 23625,
                cost_paise: 5800,
                profit_paise: 17825,
                margin_pct: 75.4,
                dis_pct: 0,
                rate_paise: 5800,
                line_total_paise: 5800,
                hsn_code: "3004",
                gst_rate_bps: 500,
                batch_no: "SPA260573",
                expiry_date: "2028-01-31",
                block_status: "ok",
              },
            ],
          }}
        />
      );
    });

    expect(container.textContent).toContain("SINGHAL AGENCIES");
    expect(container.textContent).toContain("Strength: 200mg");
    expect(container.textContent).toContain("10/strip • Stock +10 tab");
    expect(container.textContent).toContain("MRP ₹236.25");
    expect(container.textContent).toContain("Cost ₹58.00/strip");
    expect(container.textContent).toContain("Profit +₹178.25 (75.4%)");
    expect(container.textContent).toContain("Wholesale Payable");
    expect(container.textContent).toContain("Retail Value (MRP Checkout)");
    expect(container.textContent).toContain("Expected Consumer Profit");

    const commitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Commit to Ledger")
    );
    await act(async () => {
      commitBtn!.click();
    });

    expect(postSpy).toHaveBeenCalledWith(
      "/api/v1/stock/intake/commit",
      expect.objectContaining({
        source: "ocr",
        mode: "medical",
        distributor_name: "SINGHAL AGENCIES",
        items: [
          expect.objectContaining({
            sku_id: null,
            sku_name: "ITRACHEM 200 CAP",
            unit: "strip",
            base_unit: "tab",
            pack_unit: "strip",
            pack_size: 10,
            price_basis_qty: 10,
            strength: "200mg",
            mrp_paise: 23625,
            cost_paise: 5800,
            rate_paise: 5800,
            dis_pct: 0,
            hsn_code: "3004",
          }),
        ],
      })
    );
  });

  it("renders interactive Bill Store Mode selector in OcrBillReviewer and commits with the selected mode", async () => {
    const postSpy = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      status: 200,
      degradedMode: false,
      data: { ledger_seq_id: 42, event_hash: "deadbeef1234", updated_sku_ids: ["SKU-OCR-1"] },
    });

    const draft: OcrBillDraft = {
      invoice_no: "C006564",
      distributor_name: "SINGHAL AGENCIES",
      invoice_date: "2026-12-19",
      mode: "kirana",
      engine_mode: "gemini_vision",
      total_paise: 5800,
      delta_paise: 0,
      reconciliation_passed: true,
      items: [
        {
          sku_id: null,
          sku_name: "ITRACHEM 200 CAP",
          qty: 1,
          unit: "strip",
          base_unit: "tab",
          pack_unit: "strip",
          pack: "10CAP",
          pack_size: 10,
          price_basis_qty: 10,
          strength: "200mg",
          dosage_form: "capsule",
          mrp_paise: 23625,
          cost_paise: 5800,
          rate_paise: 5800,
          line_total_paise: 5800,
          hsn_code: "3004",
          gst_rate_bps: 500,
          batch_no: "SPA260573",
          expiry_date: "2028-01-31",
          block_status: "ok",
        },
      ],
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<OcrBillReviewer initialDraft={draft} />);
    });

    const modeGroup = container.querySelector('[aria-label="Bill Store Mode"]');
    expect(modeGroup).toBeTruthy();
    const medBtn = Array.from(modeGroup!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "medical"
    );
    expect(medBtn).toBeTruthy();
    await act(async () => {
      medBtn!.click();
    });
    expect(medBtn!.getAttribute("aria-pressed")).toBe("true");

    const commitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Commit to Ledger")
    );
    await act(async () => {
      commitBtn!.click();
    });

    expect(postSpy).toHaveBeenCalledWith(
      "/api/v1/stock/intake/commit",
      expect.objectContaining({ mode: "medical" })
    );

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("finds whitespace row valleys cleanly and supports 1-tap Apply Suggested Qty for misaligned rows", async () => {
    // Simulated 3-row ink projection with blank whitespace valleys centered around 12 and 23
    const profile = new Float32Array(36);
    for (let i = 4; i <= 8; i++) profile[i] = 0.6;
    for (let i = 15; i <= 19; i++) profile[i] = 0.65;
    for (let i = 27; i <= 31; i++) profile[i] = 0.55;
    const valleys = findWhitespaceValleys(profile, 0, profile.length, { minGap: 3 });
    expect(valleys).toEqual([12, 23, 34]);

    const draft: OcrBillDraft = {
      invoice_no: "INV-TAX-1",
      distributor_name: "SINGHAL AGENCIES",
      invoice_date: "2026-12-20",
      mode: "medical",
      engine_mode: "gemini_vision",
      total_paise: 105000,
      delta_paise: 0,
      reconciliation_passed: false,
      items: [
        {
          sku_id: null,
          sku_name: "TAXIM-A",
          row_band: "R5",
          qty: 3,
          unit: "strip",
          base_unit: "tab",
          pack_unit: "strip",
          pack: "10TAB",
          pack_size: 10,
          price_basis_qty: 10,
          mrp_paise: 15000,
          cost_paise: 10000,
          rate_paise: 10000,
          line_total_paise: 100000,
          hsn_code: "3004",
          gst_rate_bps: 500,
          batch_no: "TX2601",
          expiry_date: "2028-10-31",
          block_status: "needs_review",
          mismatch_reason: "Likely misaligned Qty in R5: read 3, but Amount Rs 1000.00 / Net Rate Rs 100.00 = Qty 10",
          suggested_fix_paise: 30000,
          suggested_qty: 10,
        },
      ],
    };

    const testContainer = document.createElement("div");
    document.body.appendChild(testContainer);
    const testRoot = createRoot(testContainer);
    await act(async () => {
      testRoot.render(<OcrBillReviewer initialDraft={draft} />);
    });

    expect(testContainer.textContent).toContain("R5");
    expect(testContainer.textContent).toContain("Apply Suggested Qty (10)");

    const qtyBtn = Array.from(testContainer.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Apply Suggested Qty (10)")
    );
    await act(async () => {
      qtyBtn!.click();
    });

    expect(testContainer.textContent).toContain("10 strip");
    expect(testContainer.textContent).not.toContain("Apply Suggested Qty (10)");

    await act(async () => {
      testRoot.unmount();
    });
    testContainer.remove();
  });

  it("lets shopkeeper set Tabs/strip inline for blank-Pack tablet rows like DICLORAN-A TAB", async () => {
    const postSpy = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      status: 200,
      degradedMode: false,
      data: { ledger_seq_id: 99, event_hash: "abc123", updated_sku_ids: ["SKU-DICLO"] },
    });

    const draft: OcrBillDraft = {
      invoice_no: "C006564",
      distributor_name: "SINGHAL AGENCIES",
      invoice_date: "2026-12-20",
      mode: "medical",
      engine_mode: "gemini_vision",
      total_paise: 8700,
      delta_paise: 0,
      reconciliation_passed: true,
      items: [
        {
          sku_id: null,
          sku_name: "DICLORAN-A TAB",
          qty: 10,
          unit: "strip",
          base_unit: "tab",
          pack_unit: "strip",
          pack: null,
          pack_size: 1,
          price_basis_qty: 1,
          dosage_form: "tablet",
          mrp_paise: 8390,
          cost_paise: 870,
          rate_paise: 870,
          line_total_paise: 8700,
          hsn_code: "3004",
          gst_rate_bps: 500,
          batch_no: "YTAD26008",
          expiry_date: "2029-06-30",
          block_status: "ok",
        },
      ],
    };

    const testContainer = document.createElement("div");
    document.body.appendChild(testContainer);
    const testRoot = createRoot(testContainer);
    await act(async () => {
      testRoot.render(<OcrBillReviewer initialDraft={draft} />);
    });

    const packInput = testContainer.querySelector(
      'input[aria-label="Units per strip for DICLORAN-A TAB"]'
    ) as HTMLInputElement;
    expect(packInput).toBeTruthy();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value"
      )!.set!;
      setter.call(packInput, "10");
      packInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(testContainer.textContent).toContain("10/strip • Stock +100 tab");

    const commitBtn = Array.from(testContainer.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Commit to Ledger")
    );
    await act(async () => {
      commitBtn!.click();
    });

    expect(postSpy).toHaveBeenCalledWith(
      "/api/v1/stock/intake/commit",
      expect.objectContaining({
        items: [
          expect.objectContaining({
            sku_name: "DICLORAN-A TAB",
            pack_size: 10,
            price_basis_qty: 10,
            base_unit: "tab",
            pack_unit: "strip",
            unit: "strip",
          }),
        ],
      })
    );

    await act(async () => {
      testRoot.unmount();
    });
    testContainer.remove();
  });
});
