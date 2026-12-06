// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BillsContent,
  mergeAndDeduplicateBills,
  type ReceiptSummaryItem,
} from "@/components/bills/BillsContent";
import { CheckoutPosContent } from "@/components/pos/CheckoutPosContent";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { dexieDb, savePendingReceipt, type PendingReceipt } from "@/lib/dexieDb";
import { usePosStore } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("mergeAndDeduplicateBills helper", () => {
  it("deduplicates synced Dexie receipts by client_receipt_id while keeping unsynced pending receipts", () => {
    const serverReceipts: ReceiptSummaryItem[] = [
      {
        id: "REC-SRV-100",
        client_receipt_id: "cid-synced-1",
        created_at: "2026-11-23T10:00:00Z",
        customer_name: "Aarav Sharma (CUST-112233)",
        payment_mode: "cash",
        total_paise: 5000,
        mode: "kirana",
        track: "gst_pakka",
      },
    ];

    const dexieReceipts: PendingReceipt[] = [
      {
        receipt_id: "cid-synced-1",
        client_receipt_id: "cid-synced-1",
        status: "synced",
        synced: true,
        mode: "kirana",
        track: "gst_pakka",
        payment_mode: "cash",
        customer_name: "Aarav Sharma (CUST-112233)",
        items: [],
        total_paise: 5000,
        created_at: "2026-11-23T10:00:00Z",
        attempts: 0,
      },
      {
        receipt_id: "cid-pending-2",
        client_receipt_id: "cid-pending-2",
        status: "pending",
        synced: false,
        mode: "medical",
        track: "estimate",
        payment_mode: "upi",
        customer_name: "Priya Nair",
        items: [],
        total_paise: 12000,
        created_at: "2026-11-23T11:00:00Z",
        attempts: 0,
      },
    ];

    const merged = mergeAndDeduplicateBills(serverReceipts, dexieReceipts, {}, false);
    expect(merged).toHaveLength(2);
    expect(merged[0].id).toBe("cid-pending-2");
    expect(merged[0].isPendingSync).toBe(true);
    expect(merged[1].id).toBe("REC-SRV-100");
    expect(merged[1].isPendingSync).toBe(false);
  });

  it("filters by mode, paymentMode, date range, and search", () => {
    const serverReceipts: ReceiptSummaryItem[] = [
      {
        id: "REC-1",
        created_at: "2026-11-20T09:00:00Z",
        customer_name: "Raju Sharma",
        payment_mode: "udhaar",
        total_paise: 9400,
        mode: "kirana",
        track: "estimate",
      },
      {
        id: "REC-2",
        created_at: "2026-11-22T09:00:00Z",
        customer_name: "Deepa Menon",
        payment_mode: "upi",
        total_paise: 4500,
        mode: "medical",
        track: "gst_pakka",
      },
    ];

    expect(
      mergeAndDeduplicateBills(serverReceipts, [], { mode: "medical" }).map((b) => b.id)
    ).toEqual(["REC-2"]);
    expect(
      mergeAndDeduplicateBills(serverReceipts, [], { paymentMode: "udhaar" }).map((b) => b.id)
    ).toEqual(["REC-1"]);
    expect(
      mergeAndDeduplicateBills(serverReceipts, [], {
        dateFrom: "2026-11-21",
        dateTo: "2026-11-23",
      }).map((b) => b.id)
    ).toEqual(["REC-2"]);
    expect(
      mergeAndDeduplicateBills(serverReceipts, [], { search: "menon" }).map((b) => b.id)
    ).toEqual(["REC-2"]);
  });
});

describe("Feature 1 & 2 UI: /bills History and Checkout Customer Name Mode", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    await dexieDb.pendingReceipts.clear();
    await dexieDb.skus.clear();

    usePosStore.setState({
      activeMode: "kirana",
      activeTab: "pos",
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
      storeId: "STORE-001",
      shopName: "Shree Ganesh Retail",
      deviceKey: "EDL-POS-01",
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

  it("BottomTabNav includes the Bills tab linking to /bills", async () => {
    await act(async () => {
      root.render(React.createElement(BottomTabNav, { activeTab: "bills" }));
    });
    const billsLink = container.querySelector('a[href="/bills"]');
    expect(billsLink).not.toBeNull();
    expect(billsLink?.textContent).toContain("Bills");
    expect(billsLink?.getAttribute("aria-selected")).toBe("true");
  });

  it("renders loading, empty, and error states on BillsContent", async () => {
    let resolveReq!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveReq = resolve;
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(React.createElement(BillsContent, { offlineMode: false }));
    });
    expect(container.querySelector('[data-testid="bills-loading"]')).not.toBeNull();

    await act(async () => {
      resolveReq(jsonResponse({ receipts: [], next_cursor: null, has_more: false }));
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="bills-empty"]')).not.toBeNull();
    });

    // Error state on 500
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { error: { code: "SERVER_ERROR", message: "Database busy", degraded_mode: false } },
          500
        )
      )
    );
    await act(async () => {
      root.render(React.createElement(BillsContent, { offlineMode: false }));
    });
    // Trigger search or re-mount via fresh container to verify error banner
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(BillsContent, { offlineMode: false }));
    });
    await vi.waitFor(() => {
      const errBox = container.querySelector('[data-testid="bills-error"]');
      expect(errBox).not.toBeNull();
      expect(errBox?.textContent).toContain("Database busy");
    });
  });

  it("shows unsynced Dexie receipts with pending sync badge, deduplicates synced, and opens ThermalReceiptCard with track toggle", async () => {
    await savePendingReceipt({
      receipt_id: "cid-pending-99",
      client_receipt_id: "cid-pending-99",
      mode: "kirana",
      track: "gst_pakka",
      payment_mode: "cash",
      customer_name: "Kavita Joshi (CUST-9911AA)",
      items: [{ sku_id: "SKU-KIR-001", sku_name: "Nariyal Tel", qty: 1, unit: "pkt", line_total_paise: 2000 }],
      subtotal_paise: 2000,
      total_paise: 2000,
      created_at: "2026-11-23T12:00:00Z",
    });

    await savePendingReceipt({
      receipt_id: "cid-synced-55",
      client_receipt_id: "cid-synced-55",
      status: "synced",
      synced: true,
      mode: "kirana",
      track: "estimate",
      payment_mode: "upi",
      customer_name: "Rohan Das",
      items: [],
      total_paise: 3000,
      created_at: "2026-11-23T10:00:00Z",
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/v1/receipts/REC-SRV-55")) {
        return jsonResponse({
          receipt_id: "REC-SRV-55",
          store_name: "Shree Ganesh Retail",
          device_key: "EDL-POS-01",
          mode: "kirana",
          track: "estimate",
          payment_mode: "upi",
          customer_name: "Rohan Das",
          items: [
            {
              sku_id: "SKU-KIR-005",
              sku_name: "Parle-G 80g",
              qty: 3,
              unit: "pkt",
              line_total_paise: 3000,
            },
          ],
          subtotal_paise: 3000,
          gst_paise: 0,
          total_paise: 3000,
          prev_due_paise: 0,
          new_due_paise: 0,
          ledger_seq_id: 4,
          event_hash: "abcdef1234567890",
          prev_hash: "0000",
          created_at: "2026-11-23T10:00:00Z",
          short_hash: "abcdef12",
        });
      }
      if (url.includes("/api/v1/receipts")) {
        return jsonResponse({
          receipts: [
            {
              id: "REC-SRV-55",
              client_receipt_id: "cid-synced-55",
              created_at: "2026-11-23T10:00:00Z",
              customer_name: "Rohan Das",
              payment_mode: "upi",
              total_paise: 3000,
              mode: "kirana",
              track: "estimate",
            },
          ],
          next_cursor: null,
          has_more: false,
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(React.createElement(BillsContent, { offlineMode: false }));
    });

    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="bill-card-cid-pending-99"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="bill-card-REC-SRV-55"]')).not.toBeNull();
      // cid-synced-55 must be deduplicated against REC-SRV-55
      expect(container.querySelector('[data-testid="bill-card-cid-synced-55"]')).toBeNull();
    });

    // Unsynced receipt has "pending sync" badge
    const pendingCard = container.querySelector('[data-testid="bill-card-cid-pending-99"]')!;
    expect(pendingCard.textContent).toContain("pending sync");
    expect(pendingCard.textContent).toContain("Kavita Joshi (CUST-9911AA)");

    // Tap synced server bill card -> opens ThermalReceiptCard modal with track toggle
    const srvCard = container.querySelector('[data-testid="bill-card-REC-SRV-55"]') as HTMLButtonElement;
    await act(async () => {
      srvCard.click();
    });

    await vi.waitFor(() => {
      const receiptCard = container.querySelector('[data-testid="thermal-receipt-card"]');
      expect(receiptCard).not.toBeNull();
      expect(receiptCard?.textContent).toContain("Rohan Das");
      expect(receiptCard?.textContent).toContain("ESTIMATE SLIP");
    });

    // Toggle to Pakka GST Invoice inside ThermalReceiptCard
    const pakkaTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((el) =>
      el.textContent?.includes("Pakka GST Invoice")
    ) as HTMLButtonElement;
    expect(pakkaTab).toBeDefined();
    await act(async () => {
      pakkaTab.click();
    });
    expect(container.querySelector('[data-testid="thermal-receipt-card"]')?.textContent).toContain(
      "TAX INVOICE"
    );
  });

  it("works offline directly from Dexie pendingReceipts", async () => {
    await savePendingReceipt({
      receipt_id: "cid-offline-only",
      client_receipt_id: "cid-offline-only",
      mode: "medical",
      track: "gst_pakka",
      payment_mode: "cash",
      customer_name: "Suresh Iyer (CUST-778899)",
      items: [{ sku_id: "SKU-MED-002", sku_name: "Calpol 650", qty: 1, unit: "strip", line_total_paise: 3200 }],
      subtotal_paise: 3200,
      total_paise: 3200,
      created_at: "2026-11-23T14:00:00Z",
    });

    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Offline");
    }));

    await act(async () => {
      root.render(React.createElement(BillsContent, { offlineMode: true }));
    });

    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="bills-offline-badge"]')).not.toBeNull();
      const card = container.querySelector('[data-testid="bill-card-cid-offline-only"]');
      expect(card).not.toBeNull();
      expect(card?.textContent).toContain("Suresh Iyer (CUST-778899)");
      expect(card?.textContent).toContain("pending sync");
    });
  });

  it("CheckoutPosContent defaults to Random Indian name without refresh button, falls back to random when optional manual name is empty, and auto-refreshes after commit", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/v1/khata/customers")) {
        return jsonResponse({
          customers: [{ customer_id: "CUST-JPR-001", name: "Raju Sharma", balance_paise: 24600 }],
        });
      }
      if (url.includes("/api/v1/checkout/commit")) {
        return jsonResponse({
          receipt_id: "REC-NEW-1",
          store_name: "Shree Ganesh Retail",
          device_key: "EDL-POS-01",
          mode: "kirana",
          track: "gst_pakka",
          payment_mode: "cash",
          customer_name: "Auto Pick (CUST-ABCDEF)",
          items: [],
          subtotal_paise: 2000,
          gst_paise: 100,
          total_paise: 2000,
          prev_due_paise: 0,
          new_due_paise: 0,
          ledger_seq_id: 1,
          event_hash: "1122334455667788",
          prev_hash: "0000",
          created_at: "2026-11-23T15:00:00Z",
          short_hash: "11223344",
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const addOneItem = () => {
      usePosStore.getState().addCartItem(
        {
          sku_id: "SKU-KIR-001",
          sku_name: "Nariyal Tel",
          qty: 1,
          unit: "pkt",
          unit_price_paise: 2000,
          line_total_paise: 2000,
          mode: "kirana",
        },
        "kirana"
      );
    };

    addOneItem();

    await act(async () => {
      root.render(
        React.createElement(
          CheckoutPosContent as React.ComponentType<{ mode?: "kirana" | "medical" | "electrical"; offlineMode?: boolean }>,
          { mode: "kirana", offlineMode: false }
        )
      );
    });

    // 1. Random Indian name is selected by default; no manual input or shuffle button shown
    const randomBtn = container.querySelector('[data-testid="btn-customer-mode-random"]') as HTMLButtonElement;
    const manualBtn = container.querySelector('[data-testid="btn-customer-mode-manual"]') as HTMLButtonElement;
    expect(randomBtn?.getAttribute("aria-checked")).toBe("true");
    expect(manualBtn?.getAttribute("aria-checked")).toBe("false");
    expect(container.querySelector('[data-testid="input-walkin-customer-name"]')).toBeNull();
    expect(container.querySelector('[data-testid="btn-shuffle-customer-name"]')).toBeNull();

    const firstName = container.querySelector('[data-testid="random-customer-name"]')?.textContent?.trim();
    const firstId = container.querySelector('[data-testid="random-customer-id"]')?.textContent?.trim();
    expect(firstName?.length).toBeGreaterThan(2);
    expect(firstId).toMatch(/^CUST-[A-Z0-9]{6}$/);

    // 2. Commit in default random mode -> sends random name + ID and auto-refreshes to a new one
    await act(async () => {
      (container.querySelector('[data-testid="btn-commit-checkout"]') as HTMLButtonElement).click();
    });

    const commitCalls1 = fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/v1/checkout/commit"));
    expect(commitCalls1).toHaveLength(1);
    const body1 = JSON.parse(String((commitCalls1[0] as [RequestInfo | URL, RequestInit?])[1]?.body));
    expect(body1.customer_id).toBeUndefined();
    expect(body1.customer_name).toBe(`${firstName} (${firstId})`);

    const refreshedName = container.querySelector('[data-testid="random-customer-name"]')?.textContent?.trim();
    const refreshedId = container.querySelector('[data-testid="random-customer-id"]')?.textContent?.trim();
    expect(refreshedId).toMatch(/^CUST-[A-Z0-9]{6}$/);
    expect(`${refreshedName} (${refreshedId})`).not.toBe(`${firstName} (${firstId})`);

    // 3. Toggle Manual name on, leave empty -> chooses the current random Indian name & auto-refreshes
    addOneItem();
    await act(async () => {
      (container.querySelector('[data-testid="btn-customer-mode-manual"]') as HTMLButtonElement).click();
    });
    const manualInput = container.querySelector('[data-testid="input-walkin-customer-name"]') as HTMLInputElement;
    expect(manualInput).not.toBeNull();
    expect(manualInput.value).toBe("");

    await act(async () => {
      (container.querySelector('[data-testid="btn-commit-checkout"]') as HTMLButtonElement).click();
    });

    const commitCalls2 = fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/v1/checkout/commit"));
    expect(commitCalls2).toHaveLength(2);
    const body2 = JSON.parse(String((commitCalls2[1] as [RequestInfo | URL, RequestInit?])[1]?.body));
    expect(body2.customer_id).toBeUndefined();
    expect(body2.customer_name).toBe(`${refreshedName} (${refreshedId})`);

    // 4. Switch to Udhaar -> walk-in toggle hidden and Confirm Bill disabled without Khata customer
    addOneItem();
    const udhaarBtn = container.querySelector('[data-testid="btn-payment-udhaar"]') as HTMLButtonElement;
    await act(async () => {
      udhaarBtn.click();
    });
    expect(container.querySelector('[data-testid="walkin-customer-section"]')).toBeNull();
    expect((container.querySelector('[data-testid="btn-commit-checkout"]') as HTMLButtonElement).disabled).toBe(true);
  });
});
