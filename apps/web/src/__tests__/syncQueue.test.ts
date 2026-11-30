// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dexieDb,
  getPendingReceipts,
  retryFailedReceipt,
  savePendingReceipt,
} from "@/lib/dexieDb";
import { flushPending, initSyncListeners } from "@/lib/syncQueue";
import { usePosStore } from "@/store/posStore";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Fix 18: Offline Dexie queue & syncQueue", () => {
  beforeEach(async () => {
    await dexieDb.pendingReceipts.clear();
    await dexieDb.skus.clear();
    usePosStore.setState({
      offlineMode: false,
      syncPendingCount: 0,
      lastSyncError: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("window 'online' event triggers flushPending() and marks pending receipts synced", async () => {
    await savePendingReceipt({
      client_receipt_id: "cid-online-1",
      mode: "kirana",
      track: "gst_pakka",
      payment_mode: "cash",
      items: [{ sku_id: "SKU-1", qty: 1, unit: "pkt" }],
      created_at: "2026-11-29T09:00:00.000Z",
    });

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ receipt_id: "R-1", total_paise: 2000 })
    );
    vi.stubGlobal("fetch", fetchMock);

    // Start with offlineMode=true; initSyncListeners also runs startup check so
    // we stub navigator.onLine=false initially, then flip to true for 'online' event.
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    const cleanup = initSyncListeners({ intervalMs: 60_000 });

    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    window.dispatchEvent(new Event("online"));

    await vi.waitFor(async () => {
      const row = await dexieDb.pendingReceipts.get("cid-online-1");
      expect(row?.status).toBe("synced");
      expect(row?.synced).toBe(true);
    });

    cleanup();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sentBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(sentBody.client_receipt_id).toBe("cid-online-1");
  });

  it("replay is idempotent: reuses client_receipt_id and treats both 2xx and 409 as synced", async () => {
    await savePendingReceipt({
      client_receipt_id: "cid-200",
      mode: "kirana",
      track: "gst_pakka",
      payment_mode: "cash",
      items: [{ sku_id: "SKU-1", qty: 1, unit: "pkt" }],
      created_at: "2026-11-29T09:00:00.000Z",
    });
    await savePendingReceipt({
      client_receipt_id: "cid-409",
      mode: "kirana",
      track: "estimate",
      payment_mode: "udhaar",
      customer_id: "CUST-1",
      items: [{ sku_id: "SKU-2", qty: 2, unit: "kg" }],
      created_at: "2026-11-29T09:01:00.000Z",
    });

    const sentIds: string[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      sentIds.push(body.client_receipt_id);
      if (body.client_receipt_id === "cid-409") {
        return jsonResponse(
          { error: { code: "CONFLICT", message: "Already committed", degraded_mode: false } },
          409
        );
      }
      return jsonResponse({ receipt_id: "R-200" }, 200);
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await flushPending();
    expect(res.syncedCount).toBe(2);
    expect(res.failedCount).toBe(0);
    expect(res.remainingPendingCount).toBe(0);
    expect(sentIds).toEqual(["cid-200", "cid-409"]);

    const r200 = await dexieDb.pendingReceipts.get("cid-200");
    const r409 = await dexieDb.pendingReceipts.get("cid-409");
    expect(r200?.status).toBe("synced");
    expect(r409?.status).toBe("synced");
  });

  it("marks receipt failed after 3 non-network 4xx errors and supports retryFailedReceipt", async () => {
    await savePendingReceipt({
      client_receipt_id: "cid-bad-400",
      mode: "kirana",
      track: "gst_pakka",
      payment_mode: "cash",
      items: [{ sku_id: "SKU-BAD", qty: 1, unit: "pkt" }],
      created_at: "2026-11-29T09:00:00.000Z",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { error: { code: "VALIDATION_ERROR", message: "Invalid SKU", degraded_mode: false } },
          400
        )
      )
    );

    await flushPending();
    expect((await dexieDb.pendingReceipts.get("cid-bad-400"))?.status).toBe("pending");
    await flushPending();
    expect((await dexieDb.pendingReceipts.get("cid-bad-400"))?.status).toBe("pending");
    const third = await flushPending();
    expect(third.failedCount).toBe(1);

    const failedRow = await dexieDb.pendingReceipts.get("cid-bad-400");
    expect(failedRow?.status).toBe("failed");
    expect(failedRow?.attempts).toBe(3);
    expect(failedRow?.last_error).toContain("Invalid SKU");

    await retryFailedReceipt("cid-bad-400");
    const retried = await getPendingReceipts("pending");
    expect(retried).toHaveLength(1);
    expect(retried[0].attempts).toBe(0);
  });

  it("stops flushing on network failure and sets offlineMode=true", async () => {
    await savePendingReceipt({
      client_receipt_id: "cid-net-1",
      mode: "kirana",
      track: "gst_pakka",
      payment_mode: "cash",
      items: [{ sku_id: "SKU-1", qty: 1, unit: "pkt" }],
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("NetworkError");
      })
    );

    const res = await flushPending();
    expect(res.stoppedOnNetworkError).toBe(true);
    expect(res.syncedCount).toBe(0);
    expect(res.remainingPendingCount).toBe(1);
    expect(usePosStore.getState().offlineMode).toBe(true);
  });
});
