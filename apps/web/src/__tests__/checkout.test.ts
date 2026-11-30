// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CheckoutPosContent } from "@/components/pos/CheckoutPosContent";
import { dexieDb } from "@/lib/dexieDb";
import { usePosStore } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeServerReceipt(overrides: Record<string, unknown> = {}) {
  return {
    receipt_id: "RCPT-SRV-001",
    store_name: "Test Kirana",
    device_key: "DEV-1",
    mode: "kirana",
    track: "gst_pakka",
    payment_mode: "cash",
    customer_name: null,
    items: [],
    subtotal_paise: 10000,
    gst_paise: 500,
    total_paise: 10500,
    prev_due_paise: 0,
    new_due_paise: 0,
    ledger_seq_id: 1,
    event_hash: "abcdef1234567890",
    prev_hash: "000000",
    created_at: "2026-11-29T10:00:00Z",
    short_hash: "abcdef12",
    ...overrides,
  };
}

describe("Fix 17 & Fix 18: CheckoutPosContent checkout flow", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    await dexieDb.pendingReceipts.clear();
    await dexieDb.skus.clear();

    usePosStore.setState({
      activeMode: "kirana",
      cartsByMode: { kirana: [], medical: [], electrical: [] },
      paymentMode: "cash",
      selectedCustomerId: undefined,
      pendingClarification: null,
      pendingSubstitute: null,
      offlineMode: false,
      syncPendingCount: 0,
      lastSyncError: null,
      toasts: [],
    });

    useAuthStore.setState({
      storeId: "STORE-TEST-1",
      shopName: "Test Kirana",
      deviceKey: "DEV-TEST-1",
      counterLabel: "Counter #1",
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
  });

  async function renderCheckout() {
    await act(async () => {
      root.render(
        React.createElement(CheckoutPosContent as React.ComponentType<{ mode?: "kirana" | "medical" | "electrical"; offlineMode?: boolean }>, {
          mode: "kirana",
          offlineMode: false,
        })
      );
    });
  }

  function addSampleCartItem(withBatch = true) {
    usePosStore.getState().addCartItem(
      {
        sku_id: "SKU-1",
        sku_name: "Atta 5kg",
        qty: 2,
        unit: "pkt",
        unit_price_paise: 5000,
        line_total_paise: 10000,
        mode: "kirana",
        ...(withBatch ? { batch_no: "B-101" } : {}),
      },
      "kirana"
    );
  }

  it("sends CheckoutItem shape, track from toggle, client_receipt_id, and customer_id only for udhaar", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/v1/khata/customers")) {
        return jsonResponse({
          customers: [{ customer_id: "CUST-1", name: "Ramesh", balance_paise: 5000 }],
        });
      }
      if (url.includes("/api/v1/checkout/commit")) {
        return jsonResponse(makeServerReceipt());
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    addSampleCartItem(true);
    await renderCheckout();

    // Switch track to Kaccha Ledger ("estimate")
    const kacchaBtn = container.querySelector('[data-testid="btn-track-kaccha"]') as HTMLButtonElement;
    expect(kacchaBtn).not.toBeNull();
    await act(async () => {
      kacchaBtn.click();
    });

    // 1) Cash checkout: customer_id must NOT be sent even if selectedCustomerId was set
    usePosStore.getState().setSelectedCustomerId("CUST-1");
    await act(async () => {});

    const commitBtn = container.querySelector('[data-testid="btn-commit-checkout"]') as HTMLButtonElement;
    await act(async () => {
      commitBtn.click();
    });

    const commitCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/v1/checkout/commit"));
    expect(commitCalls).toHaveLength(1);
    const cashBody = JSON.parse(String(commitCalls[0][1]?.body));
    expect(cashBody.track).toBe("estimate");
    expect(cashBody.payment_mode).toBe("cash");
    expect(cashBody.customer_id).toBeUndefined();
    expect(typeof cashBody.client_receipt_id).toBe("string");
    expect(cashBody.client_receipt_id.length).toBeGreaterThan(0);
    expect(cashBody.items).toEqual([
      { sku_id: "SKU-1", qty: 2, unit: "pkt", batch_no: "B-101" },
    ]);

    // 2) Udhaar checkout: customer_id MUST be included
    addSampleCartItem(false);
    usePosStore.getState().setPaymentMode("udhaar");
    usePosStore.getState().setSelectedCustomerId("CUST-1");
    await act(async () => {});

    const commitBtn2 = container.querySelector('[data-testid="btn-commit-checkout"]') as HTMLButtonElement;
    await act(async () => {
      commitBtn2.click();
    });

    const commitCalls2 = fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/v1/checkout/commit"));
    expect(commitCalls2).toHaveLength(2);
    const udhaarBody = JSON.parse(String(commitCalls2[1][1]?.body));
    expect(udhaarBody.payment_mode).toBe("udhaar");
    expect(udhaarBody.customer_id).toBe("CUST-1");
    expect(udhaarBody.client_receipt_id).not.toBe(cashBody.client_receipt_id);
  });

  it("prevents double-click / concurrent submit so checkout/commit is sent only once", async () => {
    let resolveCommit!: (res: Response) => void;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/v1/khata/customers")) {
        return Promise.resolve(jsonResponse({ customers: [] }));
      }
      if (url.includes("/api/v1/checkout/commit")) {
        return new Promise<Response>((resolve) => {
          resolveCommit = resolve;
        });
      }
      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    addSampleCartItem(false);
    await renderCheckout();

    const commitBtn = container.querySelector('[data-testid="btn-commit-checkout"]') as HTMLButtonElement;
    await act(async () => {
      commitBtn.click();
      commitBtn.click();
      commitBtn.click();
    });

    const commitCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/v1/checkout/commit"));
    expect(commitCalls).toHaveLength(1);

    await act(async () => {
      resolveCommit(jsonResponse(makeServerReceipt()));
    });
  });

  it("reuses the exact same client_receipt_id on retry after 400 error, does not enqueue to Dexie, and preserves cart", async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/v1/khata/customers")) {
        return jsonResponse({ customers: [] });
      }
      if (url.includes("/api/v1/checkout/commit")) {
        attempt += 1;
        if (attempt === 1) {
          return jsonResponse(
            { error: { code: "INSUFFICIENT_STOCK", message: "Not enough stock", degraded_mode: false } },
            400
          );
        }
        return jsonResponse(makeServerReceipt());
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    addSampleCartItem(false);
    await renderCheckout();

    const commitBtn = container.querySelector('[data-testid="btn-commit-checkout"]') as HTMLButtonElement;

    // First attempt -> 400 error
    await act(async () => {
      commitBtn.click();
    });

    expect(usePosStore.getState().cartsByMode.kirana).toHaveLength(1);
    const pendingAfter400 = await dexieDb.pendingReceipts.toArray();
    expect(pendingAfter400).toHaveLength(0);

    // Second attempt -> 200 OK
    await act(async () => {
      commitBtn.click();
    });

    const commitCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/v1/checkout/commit"));
    expect(commitCalls).toHaveLength(2);
    const body1 = JSON.parse(String(commitCalls[0][1]?.body));
    const body2 = JSON.parse(String(commitCalls[1][1]?.body));
    expect(body2.client_receipt_id).toBe(body1.client_receipt_id);
    expect(usePosStore.getState().cartsByMode.kirana).toHaveLength(0);
  });

  it("on network failure persists receipt to Dexie pendingReceipts, decrements local stock, and clears cart", async () => {
    await dexieDb.skus.put({
      sku_id: "SKU-1",
      mode: "kirana",
      name: "Atta 5kg",
      hinglish_aliases: [],
      salt_name: "",
      schedule_class: "NONE",
      base_unit: "pkt",
      pack_unit: "pkt",
      pack_size: 1,
      mrp_paise: 5000,
      cost_paise: 4000,
      gst_rate_bps: 0,
      warranty_months: 0,
      barcode: "",
      reorder_level: 5,
      velocity_score: 1,
      stock_base_qty: 10,
      batches: [],
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/v1/khata/customers")) {
        return jsonResponse({ customers: [] });
      }
      if (url.includes("/api/v1/checkout/commit")) {
        throw new TypeError("Failed to fetch");
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    addSampleCartItem(false);
    await renderCheckout();

    const commitBtn = container.querySelector('[data-testid="btn-commit-checkout"]') as HTMLButtonElement;
    await act(async () => {
      commitBtn.click();
    });

    await vi.waitFor(async () => {
      const pending = await dexieDb.pendingReceipts.toArray();
      expect(pending).toHaveLength(1);
      expect(pending[0].status).toBe("pending");
      expect(pending[0].client_receipt_id).toBeTruthy();
      expect(pending[0].synced).toBe(false);

      const updatedSku = await dexieDb.skus.get("SKU-1");
      expect(updatedSku?.stock_base_qty).toBe(8);

      expect(usePosStore.getState().cartsByMode.kirana).toHaveLength(0);
      const toasts = usePosStore.getState().toasts;
      expect(toasts.some((t) => t.message.includes("Saved offline, will sync"))).toBe(true);
    });
  });
});
