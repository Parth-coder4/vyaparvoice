"use client";

import * as React from "react";
import { TopStatusBar } from "@/components/ui/TopStatusBar";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { ToastHost } from "@/components/ui/ToastHost";
import { RadarAlertCard, type RadarAlertItem } from "@/components/radar/RadarAlertCard";
import { usePosStore } from "@/store/posStore";
import { apiClient } from "@/lib/apiClient";
import { dexieDb, replaceCachedSkus, type SkuItem } from "@/lib/dexieDb";
import { MASTER_SEED_SKUS } from "@/lib/fuzzyCatalog";
import { isDemoMode } from "@/lib/demoFixtures";
import { cn } from "@/lib/utils";

export type FilterMode = "all" | "kirana" | "medical" | "electrical";
export type StockViewFilter = "complete" | "in_stock" | "low_or_oos" | "alerts";

const DEFAULT_EXPIRY_ALERTS: RadarAlertItem[] = [
  {
    sku_id: "SKU-MED-AZI-500",
    sku_name: "Azithral 500",
    generic_name: "Azithromycin 500mg",
    mode: "medical",
    alert_type: "expiry",
    batch_no: "AZ-42",
    expiry_date: "11 Dec 2026",
    days_left: 18,
    stock_base_qty: 12,
    reorder_level: 5,
    velocity_score: 82,
    margin_pct: 22.4,
    distributor_name: "Rajasthan Pharma Distributors",
    quick_restock_qty: 12,
    quick_restock_unit: "strip",
  },
  {
    sku_id: "SKU-MED-AMX-250",
    sku_name: "Amoxicillin 250 DT",
    generic_name: "Amoxicillin Dispersible 250mg",
    mode: "medical",
    alert_type: "expiry",
    batch_no: "AMX-11",
    expiry_date: "19 Dec 2026",
    days_left: 26,
    stock_base_qty: 16,
    reorder_level: 6,
    velocity_score: 75,
    margin_pct: 20.1,
    distributor_name: "Rajasthan Pharma Distributors",
    quick_restock_qty: 16,
    quick_restock_unit: "strip",
  },
];

const DEFAULT_LOW_STOCK_ALERTS: RadarAlertItem[] = [
  {
    sku_id: "SKU-KIR-ATTA-5KG",
    sku_name: "Aashirvaad Atta 5kg",
    mode: "kirana",
    alert_type: "low_stock",
    stock_base_qty: 2,
    reorder_level: 20,
    velocity_score: 90,
    margin_pct: 12.2,
    distributor_name: "Mahalaxmi Distributors",
    quick_restock_qty: 20,
    quick_restock_unit: "pkt",
  },
  {
    sku_id: "SKU-MED-CALPOL-650",
    sku_name: "Calpol 650",
    generic_name: "Paracetamol 650mg",
    mode: "medical",
    alert_type: "low_stock",
    stock_base_qty: 4,
    reorder_level: 30,
    velocity_score: 94,
    margin_pct: 25.0,
    distributor_name: "Rajasthan Pharma Distributors",
    quick_restock_qty: 30,
    quick_restock_unit: "strip",
  },
  {
    sku_id: "SKU-ELE-HAV-MCB-16A",
    sku_name: "Havells 16A MCB",
    mode: "electrical",
    alert_type: "low_stock",
    stock_base_qty: 1,
    reorder_level: 10,
    velocity_score: 85,
    margin_pct: 20.5,
    distributor_name: "Jaipur Electrical Agency",
    quick_restock_qty: 10,
    quick_restock_unit: "pcs",
  },
];

export default function InventoryRadarPage() {
  const [selectedFilter, setSelectedFilter] = React.useState<FilterMode>("all");
  const [stockViewFilter, setStockViewFilter] = React.useState<StockViewFilter>("complete");
  const [searchQuery, setSearchQuery] = React.useState<string>("");
  const [catalogSkus, setCatalogSkus] = React.useState<SkuItem[]>(() =>
    isDemoMode() ? MASTER_SEED_SKUS : []
  );
  const [expiryAlerts, setExpiryAlerts] = React.useState<RadarAlertItem[]>(() =>
    isDemoMode() ? DEFAULT_EXPIRY_ALERTS : []
  );
  const [lowStockAlerts, setLowStockAlerts] = React.useState<RadarAlertItem[]>(() =>
    isDemoMode() ? DEFAULT_LOW_STOCK_ALERTS : []
  );
  const [referenceDate, setReferenceDate] = React.useState<string>("");

  const toastReturn = usePosStore((state) => state.toastReturn);
  const addToast = usePosStore((state) => state.addToast);
  const offlineMode = usePosStore((state) => state.offlineMode);

  // Sync with E11 API if available
  React.useEffect(() => {
    let isMounted = true;
    async function fetchAlerts() {
      try {
        const res = await apiClient.get<{
          reference_date: string;
          mode: string;
          expiry_alerts: RadarAlertItem[];
          low_stock_alerts: RadarAlertItem[];
        }>(`/api/v1/radar/alerts?mode=${selectedFilter}&window_days=30`);

        if (isMounted && res.data) {
          if (res.data.reference_date) {
            setReferenceDate(res.data.reference_date);
          }
          if (Array.isArray(res.data.expiry_alerts)) {
            setExpiryAlerts(res.data.expiry_alerts);
          }
          if (Array.isArray(res.data.low_stock_alerts)) {
            setLowStockAlerts(res.data.low_stock_alerts);
          }
        }
      } catch {
        // Graceful offline fallback maintains initial demo data
      }
    }

    fetchAlerts();
    return () => {
      isMounted = false;
    };
  }, [selectedFilter]);

  // Fetch complete store inventory (online /api/v1/catalog/skus -> Dexie cache fallback)
  React.useEffect(() => {
    let isMounted = true;
    async function fetchCatalogInventory() {
      try {
        const res = await apiClient.get<{ items: SkuItem[] }>("/api/v1/catalog/skus");
        if (isMounted && Array.isArray(res.data?.items)) {
          setCatalogSkus(res.data.items);
          try {
            await replaceCachedSkus(res.data.items);
          } catch {}
          return;
        }
      } catch {
        // Offline fallback: read last synced Dexie catalog for this shop
      }

      try {
        const cached = await dexieDb.skus.toArray();
        if (isMounted && Array.isArray(cached) && cached.length > 0) {
          setCatalogSkus(cached);
        }
      } catch {
        // Dexie unavailable in SSR/tests
      }
    }

    fetchCatalogInventory();
    return () => {
      isMounted = false;
    };
  }, []);

  // Handler for Mark Return (E12)
  const handleMarkReturn = async (item: RadarAlertItem) => {
    try {
      await apiClient.post("/api/v1/radar/action", {
        action: "mark_return",
        sku_id: item.sku_id,
        batch_no: item.batch_no,
        qty: item.stock_base_qty,
        unit: item.quick_restock_unit,
      });

      setExpiryAlerts((prev) =>
        prev.map((alert) =>
          alert.sku_id === item.sku_id && alert.batch_no === item.batch_no
            ? { ...alert, is_returned: true }
            : alert
        )
      );

      toastReturn({
        skuName: item.sku_name,
        batchNo: item.batch_no,
      });
    } catch (err) {
      addToast({
        type: "error",
        title: "Return Action Failed",
        message: err instanceof Error ? err.message : "Could not mark return. Please try again when online.",
        duration: 4000,
      });
    }
  };

  // Handler for WhatsApp Alert (E12)
  const handleWhatsAppAlert = (item: RadarAlertItem) => {
    const text = encodeURIComponent(
      `Namaste! Expiry Alert from Shree Ganesh Retail:\nSKU: ${item.sku_name}\nBatch: ${item.batch_no || "N/A"}\nExpiry: ${item.expiry_date || "N/A"} (${item.days_left} days left)\nQty to Return: ${item.stock_base_qty} ${item.quick_restock_unit}.\nKripya pickup arrange karein.`
    );
    const waUrl = `https://wa.me/?text=${text}`;

    addToast({
      type: "info",
      title: "WhatsApp Alert Prepared",
      message: `Distributor notice for ${item.sku_name} (${item.batch_no}) ready`,
      duration: 3500,
    });

    if (typeof window !== "undefined") {
      window.open(waUrl, "_blank", "noopener,noreferrer");
    }
  };

  // Handler for 2-Tap Inline Quick Restock (E12)
  const handleQuickRestock = async (item: RadarAlertItem, qty: number) => {
    try {
      await apiClient.post("/api/v1/radar/action", {
        action: "quick_restock",
        sku_id: item.sku_id,
        qty,
        unit: item.quick_restock_unit,
      });

      setLowStockAlerts((prev) =>
        prev.map((alert) =>
          alert.sku_id === item.sku_id
            ? {
                ...alert,
                stock_base_qty: alert.stock_base_qty + qty,
                is_restocked: true,
              }
            : alert
        )
      );

      addToast({
        type: "ocr",
        title: "Quick Restock Committed",
        message: `Restocked ${item.sku_name}: +${qty} ${item.quick_restock_unit} from ${item.distributor_name || "distributor"}`,
        duration: 4000,
      });
    } catch (err) {
      addToast({
        type: "error",
        title: "Quick Restock Failed",
        message: err instanceof Error ? err.message : "Could not commit quick restock. Please try again when online.",
        duration: 4000,
      });
    }
  };

  // Filtering by Mode & Search Term (SEARCH_FILTER)
  const filterByModeAndSearch = (items: RadarAlertItem[]) => {
    return items.filter((item) => {
      const matchesMode =
        selectedFilter === "all" || item.mode.toLowerCase() === selectedFilter.toLowerCase();
      const query = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !query ||
        item.sku_name.toLowerCase().includes(query) ||
        (item.generic_name && item.generic_name.toLowerCase().includes(query)) ||
        (item.batch_no && item.batch_no.toLowerCase().includes(query)) ||
        (item.distributor_name && item.distributor_name.toLowerCase().includes(query));
      return matchesMode && matchesSearch;
    });
  };

  const filteredExpiry = filterByModeAndSearch(expiryAlerts);
  const filteredLowStock = filterByModeAndSearch(lowStockAlerts);

  const filteredInventory = React.useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return catalogSkus.filter((sku) => {
      const matchesMode =
        selectedFilter === "all" || sku.mode.toLowerCase() === selectedFilter.toLowerCase();
      const matchesSearch =
        !query ||
        sku.name.toLowerCase().includes(query) ||
        sku.sku_id.toLowerCase().includes(query) ||
        (sku.salt_name && sku.salt_name.toLowerCase().includes(query)) ||
        (sku.hinglish_aliases || []).some((a) => a.toLowerCase().includes(query));
      const matchesStock =
        stockViewFilter === "in_stock"
          ? sku.stock_base_qty > 0
          : stockViewFilter === "low_or_oos"
          ? sku.stock_base_qty <= sku.reorder_level
          : true;
      return matchesMode && matchesSearch && matchesStock;
    });
  }, [catalogSkus, searchQuery, selectedFilter, stockViewFilter]);

  const inStockCount = catalogSkus.filter((s) => s.stock_base_qty > 0).length;
  const outOfStockCount = catalogSkus.filter((s) => s.stock_base_qty <= 0).length;

  const filterOptions: { id: FilterMode; label: string }[] = [
    { id: "all", label: "All" },
    { id: "kirana", label: "Kirana" },
    { id: "medical", label: "Medical" },
    { id: "electrical", label: "Electrical" },
  ];

  const stockViewOptions: { id: StockViewFilter; label: string }[] = [
    { id: "complete", label: "Complete Stock" },
    { id: "in_stock", label: "In Stock" },
    { id: "low_or_oos", label: "Low / OOS" },
    { id: "alerts", label: "Alerts Only" },
  ];

  return (
    <div className="min-h-screen bg-background text-text flex flex-col">
      <TopStatusBar />
      <ToastHost />

      <main className="flex-1 w-full max-w-md mx-auto px-4 pt-3 pb-24 space-y-4">
        {offlineMode && (
          <div
            role="status"
            data-testid="radar-offline-banner"
            className="p-2.5 rounded-xl bg-error/10 border border-error/30 text-error font-mono text-xs font-bold text-center"
          >
            Offline mode active — Radar actions are disabled until back online.
          </div>
        )}
        {/* Header Title & Reference Date Banner */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-bold tracking-tight text-primary">
              Inventory Radar
            </h1>
            <span className="font-mono text-[11px] px-2.5 py-1 rounded-full bg-primary/10 text-primary font-bold border border-primary/20">
              FEFO Window: 30d
            </span>
          </div>

          <div
            className="flex items-center gap-1.5 p-2 rounded-lg bg-surface border border-text/10 text-xs text-text/80 shadow-sm"
            role="note"
            aria-label="Radar reference date banner"
          >
            <svg
              className="w-4 h-4 text-primary shrink-0"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
              />
            </svg>
            <span className="font-medium">
              Reference Date: <strong className="font-bold text-text">23 Nov 2026</strong> | 30-Day FEFO Radar
            </span>
          </div>
        </div>

        {/* SEARCH_FILTER Companion: Search Input & Mode Filter Pills */}
        <section aria-label="Search and Filter" className="space-y-2">
          {/* Customer / SKU Search Bar */}
          <div className="relative">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search SKU, batch, or distributor..."
              aria-label="Search Radar SKUs"
              className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl bg-surface border border-text/15 text-sm placeholder:text-text/40 focus:outline-none focus:ring-2 focus:ring-primary shadow-sm"
            />
            <svg
              className="w-4 h-4 text-text/40 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-text/50 hover:text-text p-1"
              >
                Clear
              </button>
            )}
          </div>

          {/* Mode Filter Pills (All | Kirana | Medical | Electrical) with aria-pressed */}
          <div
            role="toolbar"
            aria-label="Mode filters"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1"
          >
            {filterOptions.map((opt) => {
              const isSelected = selectedFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedFilter(opt.id)}
                  className={cn(
                    "min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all duration-base cursor-pointer",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    isSelected
                      ? "bg-primary text-white shadow-sm"
                      : "bg-surface text-text/70 border border-text/15 hover:bg-text/5 hover:text-text"
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Stock Status Filter Pills */}
          <div
            role="toolbar"
            aria-label="Stock status filters"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1"
          >
            {stockViewOptions.map((opt) => {
              const isSelected = stockViewFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setStockViewFilter(opt.id)}
                  className={cn(
                    "min-h-[38px] px-3 py-1.5 rounded-lg text-[11px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary",
                    isSelected
                      ? "bg-secondary text-white shadow-sm"
                      : "bg-surface text-text/70 border border-text/15 hover:bg-text/5 hover:text-text"
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Complete Store Inventory Section (shown unless Alerts Only is selected) */}
        {stockViewFilter !== "alerts" && (
          <section aria-labelledby="complete-inventory-heading" className="space-y-3">
            <div className="flex items-center justify-between px-0.5">
              <h2
                id="complete-inventory-heading"
                className="text-xs uppercase font-bold tracking-wider text-primary"
              >
                Complete Store Stock
              </h2>
              <span className="font-mono text-[11px] text-text/70 font-semibold">
                {filteredInventory.length} SKUs • {inStockCount} In Stock • {outOfStockCount} OOS
              </span>
            </div>

            {filteredInventory.length > 0 ? (
              <div className="space-y-2">
                {filteredInventory.map((sku) => {
                  const isOos = sku.stock_base_qty <= 0;
                  const isLow = !isOos && sku.stock_base_qty <= sku.reorder_level;
                  const packDisplay =
                    sku.base_unit === "g" && sku.pack_unit === "kg"
                      ? `${(sku.stock_base_qty / 1000).toFixed(2).replace(/\.00$/, "")} kg (${sku.stock_base_qty} g)`
                      : sku.pack_size > 1 && sku.pack_unit
                      ? `${sku.stock_base_qty} ${sku.base_unit} (${Math.floor(sku.stock_base_qty / sku.pack_size)} ${sku.pack_unit})`
                      : `${sku.stock_base_qty} ${sku.base_unit}`;

                  return (
                    <div
                      key={sku.sku_id}
                      data-testid={`inventory-row-${sku.sku_id}`}
                      className="p-3 rounded-xl bg-surface border border-text/10 shadow-sm flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-text truncate">
                            {sku.name}
                          </span>
                          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-text/5 text-text/70 shrink-0">
                            {sku.mode}
                          </span>
                        </div>
                        <div className="text-xs font-mono text-text/70 mt-0.5">
                          Available: <strong className="text-text">{packDisplay}</strong>
                          {sku.batches && sku.batches.length > 0 && (
                            <span className="ml-2 text-text/50">
                              • Batch {sku.batches[0].batch_no}
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={cn(
                          "text-[10px] font-mono font-bold px-2 py-1 rounded-full shrink-0 uppercase",
                          isOos
                            ? "bg-error/15 text-error"
                            : isLow
                            ? "bg-amber-500/15 text-amber-700"
                            : "bg-secondary/15 text-secondary"
                        )}
                      >
                        {isOos ? "Out of Stock" : isLow ? "Low Stock" : "In Stock"}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-surface border border-dashed border-text/20 text-center text-xs text-text/60">
                No inventory SKUs match current search and filters.
              </div>
            )}
          </section>
        )}

        {/* Section 1: Urgent FEFO Expiry Alerts */}
        <section aria-labelledby="fefo-heading" className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <div className="flex items-center gap-1.5">
              <svg
                className="w-4 h-4 text-error"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              </svg>
              <h2
                id="fefo-heading"
                className="text-xs uppercase font-bold tracking-wider text-error"
              >
                Urgent Return Actions (FEFO)
              </h2>
            </div>
            <span className="font-mono text-xs text-text/60 font-semibold">
              {filteredExpiry.length} Items Pending
            </span>
          </div>

          {filteredExpiry.length > 0 ? (
            <div className="space-y-3">
              {filteredExpiry.map((item) => (
                <RadarAlertCard
                  key={`${item.sku_id}-${item.batch_no || "item"}`}
                  item={item}
                  onMarkReturn={handleMarkReturn}
                  onWhatsAppAlert={handleWhatsAppAlert}
                />
              ))}
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-surface border border-dashed border-text/20 text-center text-xs text-text/60">
              No FEFO expiry alerts found for current filter.
            </div>
          )}
        </section>

        {/* Section 2: Low-Stock Reorder (2-Tap) */}
        <section aria-labelledby="lowstock-heading" className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <div className="flex items-center gap-1.5">
              <svg
                className="w-4 h-4 text-secondary"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"
                />
              </svg>
              <h2
                id="lowstock-heading"
                className="text-xs uppercase font-bold tracking-wider text-secondary"
              >
                Low Stock Reorder (2-Tap)
              </h2>
            </div>
            <span className="font-mono text-xs text-text/60 font-semibold">
              {filteredLowStock.length} SKUs Alerted
            </span>
          </div>

          {filteredLowStock.length > 0 ? (
            <div className="space-y-3">
              {filteredLowStock.map((item) => (
                <RadarAlertCard
                  key={item.sku_id}
                  item={item}
                  onQuickRestock={handleQuickRestock}
                />
              ))}
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-surface border border-dashed border-text/20 text-center text-xs text-text/60">
              No low-stock SKUs matching current search and mode.
            </div>
          )}
        </section>
      </main>

      {/* Pinned Bottom Navigation Contract (NFR3) */}
      <BottomTabNav activeTab="radar" />
    </div>
  );
}
