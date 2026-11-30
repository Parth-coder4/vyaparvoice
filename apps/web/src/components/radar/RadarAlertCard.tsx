"use client";

import * as React from "react";
import { usePosStore } from "@/store/posStore";
import { cn } from "@/lib/utils";

export interface RadarAlertItem {
  sku_id: string;
  sku_name: string;
  generic_name?: string;
  mode: "kirana" | "medical" | "electrical";
  alert_type: "expiry" | "low_stock";
  batch_no?: string;
  expiry_date?: string;
  days_left?: number;
  stock_base_qty: number;
  reorder_level: number;
  velocity_score: number;
  margin_pct: number;
  distributor_name?: string;
  quick_restock_qty: number;
  quick_restock_unit: string;
  is_returned?: boolean;
  is_restocked?: boolean;
}

export interface RadarAlertCardProps {
  item: RadarAlertItem;
  onMarkReturn?: (item: RadarAlertItem) => void;
  onWhatsAppAlert?: (item: RadarAlertItem) => void;
  onQuickRestock?: (item: RadarAlertItem, qty: number) => void;
  className?: string;
}

export function RadarAlertCard({
  item,
  onMarkReturn,
  onWhatsAppAlert,
  onQuickRestock,
  className,
}: RadarAlertCardProps) {
  const offlineMode = usePosStore((state) => state.offlineMode);
  const [isRestockOpen, setIsRestockOpen] = React.useState(false);
  const [restockQty, setRestockQty] = React.useState<number>(item.quick_restock_qty || 10);
  const [isReturned, setIsReturned] = React.useState(item.is_returned || false);
  const [isRestocked, setIsRestocked] = React.useState(item.is_restocked || false);

  const isExpiry = item.alert_type === "expiry";

  // Urgency classification for expiry relative to 23 Nov 2026 reference date
  const isCritical = typeof item.days_left === "number" && item.days_left <= 20; // 18d = critical
  const isUrgent = typeof item.days_left === "number" && item.days_left > 20 && item.days_left <= 30; // 26d = warning

  const handleReturnClick = () => {
    setIsReturned(true);
    onMarkReturn?.(item);
  };

  const handleWhatsAppClick = () => {
    onWhatsAppAlert?.(item);
  };

  const handleCommitRestock = () => {
    setIsRestocked(true);
    setIsRestockOpen(false);
    onQuickRestock?.(item, restockQty);
  };

  return (
    <article
      className={cn(
        "rounded-xl bg-surface border border-text/10 p-4 shadow-sm transition-all duration-base",
        isCritical && "border-error/40 bg-red-50/20",
        isUrgent && "border-amber-400/50 bg-amber-50/20",
        className
      )}
      data-testid={`radar-card-${item.sku_id}`}
    >
      {/* Top Header: Title, Generic Name, Mode & Urgency Badges */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-base font-bold text-text truncate">
              {item.sku_name}
            </h3>
            {item.generic_name && (
              <span className="text-xs text-text/60 font-medium truncate">
                {`(${item.generic_name})`}
              </span>
            )}
            <span
              className={cn(
                "px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider",
                item.mode === "kirana" && "bg-secondary/10 text-secondary border border-secondary/20",
                item.mode === "medical" && "bg-medical/10 text-medical border border-medical/20",
                item.mode === "electrical" && "bg-electrical/10 text-electrical border border-electrical/20"
              )}
            >
              {item.mode}
            </span>
          </div>

          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
            {item.batch_no && (
              <span className="font-mono text-xs px-2 py-0.5 rounded bg-text/5 text-primary font-semibold border border-text/10">
                {item.batch_no}
              </span>
            )}
            {item.expiry_date && (
              <span className="text-xs text-text/70">
                Expires: <strong className="font-mono text-text">{item.expiry_date}</strong>
              </span>
            )}
            <span className="text-xs text-text/60">
              Stock: <strong className="text-text font-medium">{item.stock_base_qty} {item.quick_restock_unit}</strong>
            </span>
            {item.reorder_level > 0 && (
              <span className="text-xs text-text/60">
                Reorder: <strong className="text-text font-medium">{item.reorder_level} {item.quick_restock_unit}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Urgency Badge (WCAG AA: color + text) */}
        {isExpiry && typeof item.days_left === "number" && (
          <div className="text-right shrink-0">
            {isCritical ? (
              <span
                role="status"
                aria-label={`Critical urgency: Expires in ${item.days_left} days`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-error text-white shadow-sm"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" aria-hidden="true" />
                <span>{`In ${item.days_left} days`}</span>
              </span>
            ) : (
              <span
                role="status"
                aria-label={`Warning urgency: Expires in ${item.days_left} days`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500 text-white shadow-sm"
              >
                <span>{`In ${item.days_left} days`}</span>
              </span>
            )}
            <span className="block text-[10px] text-text/50 font-medium mt-0.5">
              FEFO Priority
            </span>
          </div>
        )}

        {!isExpiry && (
          <div className="text-right shrink-0">
            <span
              role="status"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300"
            >
              Low Stock
            </span>
            <span className="block text-[10px] text-text/60 font-medium mt-0.5">
              2-Tap Quick Restock Ready
            </span>
          </div>
        )}
      </div>

      {/* Velocity and Margin Bars */}
      <div className="mt-3 grid grid-cols-2 gap-3 pt-2.5 border-t border-text/10">
        <div>
          <div className="flex justify-between items-center text-xs mb-1">
            <span className="text-text/70 font-medium">Sales Velocity</span>
            <span className="font-mono font-bold text-text">
              {`${item.velocity_score}/100`}
            </span>
          </div>
          <div className="w-full bg-text/10 h-2 rounded-full overflow-hidden">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-300",
                item.velocity_score >= 80 ? "bg-accent" : "bg-primary"
              )}
              style={{ width: `${Math.min(100, Math.max(5, item.velocity_score))}%` }}
              aria-label={`Velocity ${item.velocity_score}%`}
              role="progressbar"
              aria-valuenow={item.velocity_score}
              aria-valuemin={0}
              aria-valuemax={100}
            />
          </div>
        </div>

        <div>
          <div className="flex justify-between items-center text-xs mb-1">
            <span className="text-text/70 font-medium">Gross Margin</span>
            <span className="font-mono font-bold text-secondary">
              {`${item.margin_pct.toFixed(1)}%`}
            </span>
          </div>
          <div className="w-full bg-text/10 h-2 rounded-full overflow-hidden">
            <div
              className="h-full bg-secondary rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(5, item.margin_pct * 2.5))}%` }}
              aria-label={`Margin ${item.margin_pct}%`}
              role="progressbar"
              aria-valuenow={item.margin_pct}
              aria-valuemin={0}
              aria-valuemax={100}
            />
          </div>
        </div>
      </div>

      {/* Distributor Info */}
      {item.distributor_name && (
        <div className="mt-2 text-xs text-text/60 flex items-center justify-between">
          <span>Distributor: <strong className="text-text/80">{item.distributor_name}</strong></span>
          {isReturned && (
            <span className="px-2 py-0.5 rounded text-xs font-bold bg-secondary/15 text-secondary border border-secondary/30">
              Return Marked (E12)
            </span>
          )}
          {isRestocked && (
            <span className="px-2 py-0.5 rounded text-xs font-bold bg-secondary/15 text-secondary border border-secondary/30">
              Restock Committed
            </span>
          )}
        </div>
      )}

      {/* Expiry Action Buttons */}
      {isExpiry && (
        <div className="mt-3.5 pt-2.5 border-t border-text/10 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isReturned || offlineMode}
            title={offlineMode ? "Disabled while offline" : undefined}
            onClick={handleReturnClick}
            aria-label={`Mark Return for ${item.sku_name}`}
            className={cn(
              "min-h-[44px] px-3.5 py-2 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-all disabled:opacity-50",
              isReturned || offlineMode
                ? "bg-text/5 text-text/40 cursor-not-allowed border border-text/10"
                : "bg-error text-white hover:bg-error/90 active:scale-95 shadow-sm"
            )}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
            </svg>
            <span>{isReturned ? "Return Marked" : "Mark Return"}</span>
          </button>

          <button
            type="button"
            onClick={handleWhatsAppClick}
            aria-label={`WhatsApp Alert for ${item.sku_name} to ${item.distributor_name || "distributor"}`}
            className="min-h-[44px] px-3.5 py-2 rounded-lg font-bold text-xs bg-secondary text-white hover:bg-secondary/90 active:scale-95 flex items-center gap-1.5 shadow-sm transition-all"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
            </svg>
            <span>WhatsApp Alert</span>
          </button>
        </div>
      )}

      {/* Low-Stock 2-Tap Inline Restock Action */}
      {!isExpiry && (
        <div className="mt-3.5 pt-2.5 border-t border-text/10">
          {!isRestockOpen ? (
            <div className="flex items-center justify-between">
              <span className="text-xs text-text/60 font-medium">
                Fast restock from {item.distributor_name || "distributor"}
              </span>
              <button
                type="button"
                disabled={offlineMode}
                title={offlineMode ? "Disabled while offline" : undefined}
                onClick={() => setIsRestockOpen(true)}
                aria-expanded={isRestockOpen}
                aria-label={`Quick Restock ${item.sku_name}`}
                className={cn(
                  "min-h-[44px] px-4 py-2 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-all disabled:opacity-50",
                  isRestocked
                    ? "bg-secondary text-white hover:bg-secondary/90"
                    : "bg-primary text-white hover:bg-primary/90 active:scale-95 shadow-sm"
                )}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                </svg>
                <span>{isRestocked ? "Restock Again" : "Quick Restock"}</span>
              </button>
            </div>
          ) : (
            <div
              className="p-3 rounded-lg bg-surface-container-low bg-text/5 border border-text/15 space-y-3 transition-all"
              data-testid={`quick-restock-drawer-${item.sku_id}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-text">
                  2-Tap Quick Restock: {item.sku_name}
                </span>
                <button
                  type="button"
                  onClick={() => setIsRestockOpen(false)}
                  className="text-xs text-text/60 hover:text-text px-2 py-1"
                  aria-label="Cancel restock"
                >
                  Cancel
                </button>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <label
                    htmlFor={`restock-input-${item.sku_id}`}
                    className="block text-[11px] font-semibold text-text/70 mb-1"
                  >
                    Order Qty ({item.quick_restock_unit})
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setRestockQty((prev) => Math.max(1, prev - 5))}
                      className="min-h-[44px] min-w-[44px] rounded-lg bg-text/10 text-text font-bold text-sm flex items-center justify-center hover:bg-text/15"
                      aria-label="Decrease quantity"
                    >
                      -
                    </button>
                    <input
                      id={`restock-input-${item.sku_id}`}
                      type="number"
                      min={1}
                      value={restockQty}
                      onChange={(e) => setRestockQty(Number(e.target.value) || 1)}
                      className="w-full min-h-[44px] text-center font-mono font-bold text-base px-2 py-1 rounded-lg border border-text/20 bg-surface focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                    <button
                      type="button"
                      onClick={() => setRestockQty((prev) => prev + 5)}
                      className="min-h-[44px] min-w-[44px] rounded-lg bg-text/10 text-text font-bold text-sm flex items-center justify-center hover:bg-text/15"
                      aria-label="Increase quantity"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="flex flex-col justify-end pt-5">
                  <button
                    type="button"
                    disabled={offlineMode}
                    title={offlineMode ? "Disabled while offline" : undefined}
                    onClick={handleCommitRestock}
                    aria-label={`Commit Restock ${restockQty} ${item.quick_restock_unit}`}
                    className="min-h-[44px] px-4 py-2 rounded-lg font-bold text-xs bg-secondary text-white hover:bg-secondary/90 active:scale-95 shadow-sm flex items-center gap-1.5 transition-all disabled:opacity-50"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                    <span>Commit</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
