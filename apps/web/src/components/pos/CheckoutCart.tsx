"use client";

import * as React from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { EmptyState } from "@/components/ui/EmptyState";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { cn } from "@/lib/utils";

export interface CartItem {
  sku_id: string;
  sku_name: string;
  qty: number;
  unit: string;
  unit_price_paise: number;
  line_total_paise: number;
  mode?: StoreMode;
  batch_no?: string;
  expiry_date?: string;
  schedule_class?: "NONE" | "OTC" | "H" | "H1";
  warranty_months?: number;
  remaining_base_qty?: number;
  confidence?: number;
  loose_breakdown?: string;
  reel_total_m?: number;
}

export interface CheckoutCartProps {
  items: CartItem[];
  mode: StoreMode;
  customerName?: string;
  previousDuePaise?: number;
  paymentMode?: "cash" | "upi" | "udhaar";
  onUpdateQty?: (skuId: string, delta: number) => void;
  onVoidItem?: (skuId: string) => void;
  onClearCart?: () => void;
  onSelectPaymentMode?: (mode: "cash" | "upi" | "udhaar") => void;
  onCheckout?: () => void;
  className?: string;
}

export function CheckoutCart({
  items,
  mode,
  customerName = "Raju Sharma",
  previousDuePaise = 24600, // ₹246.00
  paymentMode = "udhaar",
  onUpdateQty,
  onVoidItem,
  onClearCart,
  onSelectPaymentMode,
  onCheckout,
  className,
}: CheckoutCartProps) {
  const addToast = usePosStore((state) => state.addToast);

  // Companion CONFIRM_UNDO state
  const [itemToUndo, setItemToUndo] = React.useState<CartItem | null>(null);
  const [showClearConfirm, setShowClearConfirm] = React.useState<boolean>(false);

  // Totals calculations
  const totalPaise = items.reduce((acc, it) => acc + it.line_total_paise, 0);
  const gstPaise = Math.round(totalPaise * 0.05); // Standard estimate
  const netDuePaise = previousDuePaise + totalPaise;

  const handleConfirmVoid = () => {
    if (!itemToUndo) return;
    onVoidItem?.(itemToUndo.sku_id);
    addToast({
      type: "info",
      title: "Item Voided",
      message: `${itemToUndo.sku_name} removed from cart with confirmation guardrail.`,
    });
    setItemToUndo(null);
  };

  const handleConfirmClear = () => {
    onClearCart?.();
    addToast({
      type: "info",
      title: "Cart Cleared",
      message: "All items have been voided from the voice basket.",
    });
    setShowClearConfirm(false);
  };

  return (
    // CRITICAL: pb-44 clearance so items never collide with the pinned bottom-16 Voice Orb dock (NFR3)
    <section
      aria-label="Checkout Cart & Summary"
      className={cn("w-full flex flex-col gap-3 pb-44", className)}
    >
      {/* 1. Customer Ledger / Udhaar Strip (Kirana & Udhaar Khata) */}
      {mode === "kirana" && (
        <Card
          mode="kirana"
          aria-label="Customer Udhaar Ledger Strip"
          className="bg-surface text-text rounded-md shadow-sm border border-text/10 p-3 sm:p-4"
        >
          <div className="flex items-start justify-between mb-2.5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-primary/10 text-primary font-base font-bold flex items-center justify-center shrink-0 text-sm">
                RS
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="font-base font-bold text-sm sm:text-base text-text">
                    {customerName}
                  </span>
                  <span className="px-1.5 py-0.5 rounded-full bg-error/15 text-error font-mono text-[9px] font-bold uppercase tracking-wider">
                    UDHAAR KHATA
                  </span>
                </div>
                <span className="font-mono text-xs text-text/60 block mt-0.5">
                  Ph: +91 98290-XXXXX • Daily Regular
                </span>
              </div>
            </div>

            <span className="text-xs font-mono font-semibold text-primary uppercase">
              Khata Synced
            </span>
          </div>

          {/* Previous Udhaar + Today's Bill = Total Due Math Strip */}
          <div className="bg-background rounded-md p-2.5 mb-3 border border-text/10 font-mono text-xs sm:text-sm">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[11px] text-text/60 block uppercase">
                  Previous Udhaar
                </span>
                <span className="font-bold text-error">
                  {`₹${(previousDuePaise / 100).toFixed(2)}`}
                </span>
              </div>
              <span className="text-text/40 font-bold">+</span>
              <div>
                <span className="text-[11px] text-text/60 block uppercase">
                  Today's Bill
                </span>
                <span className="font-bold text-primary">
                  {`₹${(totalPaise / 100).toFixed(2)}`}
                </span>
              </div>
              <span className="text-text/40 font-bold">=</span>
              <div className="text-right">
                <span className="text-[11px] text-text/60 block uppercase font-bold">
                  Total Due
                </span>
                <span className="text-base font-bold text-error">
                  {`₹${(netDuePaise / 100).toFixed(2)}`}
                </span>
              </div>
            </div>
          </div>

          {/* Payment Mode Selector Buttons */}
          <div className="grid grid-cols-3 gap-2">
            {(["cash", "upi", "udhaar"] as const).map((pmode) => {
              const isSelected = paymentMode === pmode;
              const labels = {
                cash: "Cash",
                upi: "UPI",
                udhaar: "Udhaar",
              };

              return (
                <button
                  key={pmode}
                  type="button"
                  onClick={() => onSelectPaymentMode?.(pmode)}
                  aria-pressed={isSelected}
                  // Minimum 44x44px touch target (NFR3)
                  className={cn(
                    "min-h-[44px] py-2 px-1 rounded-md font-mono text-xs font-bold uppercase",
                    "flex items-center justify-center gap-1.5 transition-all duration-base cursor-pointer",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    isSelected
                      ? pmode === "udhaar"
                        ? "bg-primary text-surface shadow-sm"
                        : "bg-secondary text-surface shadow-sm"
                      : "bg-background text-text/70 border border-text/10 hover:text-text hover:bg-text/5"
                  )}
                >
                  {labels[pmode]}
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {/* 2. Basket Header & Clear Action */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <h2 className="font-base text-base sm:text-lg font-bold text-text">
            Voice Basket
          </h2>
          <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-mono text-xs font-bold">
            {`${items.length} ${items.length === 1 ? "item" : "items"}`}
          </span>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            onClick={() => setShowClearConfirm(true)}
            aria-label="Clear all items from basket"
            // Minimum 44x44px hit target
            className="min-h-[44px] px-2 text-error text-xs font-mono font-bold uppercase flex items-center gap-1 hover:underline cursor-pointer"
          >
            <svg
              className="w-4 h-4"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
              />
            </svg>
            CLEAR CART
          </button>
        )}
      </div>

      {/* 3. Empty Basket State */}
      {items.length === 0 && (
        <EmptyState
          title="Voice Basket is Empty"
          description='Boliye: "20 wala nariyal tel, paav chini, Raju ke khate mein" ya demo chip tap karein.'
          icon={
            <svg
              className="w-8 h-8 text-text/40"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z"
              />
            </svg>
          }
        />
      )}

      {/* 4. Cart Items List with Mode-Specific Badges */}
      <div className="flex flex-col gap-2.5">
        {items.map((item) => {
          const formattedLineTotal = (item.line_total_paise / 100).toFixed(2);
          const formattedUnitPrice = (item.unit_price_paise / 100).toFixed(2);

          return (
            <Card
              key={item.sku_id}
              mode={mode}
              className="bg-surface text-text rounded-md shadow-sm border border-text/10 p-3 sm:p-4 flex flex-col gap-2 relative"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className="w-2 h-2 rounded-full bg-secondary shrink-0"
                      title={`${item.confidence ? Math.round(item.confidence * 100) : 98}% Confidence`}
                    />
                    <h3 className="font-base text-sm sm:text-base font-bold text-text truncate">
                      {item.sku_name}
                    </h3>

                    {/* Mode Specific Badges */}
                    {/* Kirana loose units badge */}
                    {mode === "kirana" && item.loose_breakdown && (
                      <span className="px-1.5 py-0.5 rounded bg-secondary/15 text-secondary font-mono text-[10px] font-bold">
                        {item.loose_breakdown}
                      </span>
                    )}

                    {/* Medical Schedule H badge */}
                    {mode === "medical" && item.schedule_class === "H" && (
                      <span className="px-1.5 py-0.5 rounded bg-error/15 text-error font-mono text-[10px] font-bold border border-error/30">
                        Schedule H Rx
                      </span>
                    )}

                    {/* Electrical Wire / Cable Tag */}
                    {mode === "electrical" && (
                      <span className="px-1.5 py-0.5 rounded bg-electrical/15 text-electrical font-mono text-[10px] font-bold">
                        Wire / Cable
                      </span>
                    )}
                  </div>

                  {/* Subtitle / Unit rate */}
                  <p className="text-xs text-text/70 mt-0.5 font-mono">
                    {`Rate: ₹${formattedUnitPrice}/${item.unit}`}
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <span className="font-mono text-base font-bold text-text block leading-tight">
                    {`₹${formattedLineTotal}`}
                  </span>
                  <span className="text-[11px] font-mono text-text/60">
                    {`${item.qty} ${item.unit} × ₹${formattedUnitPrice}`}
                  </span>
                </div>
              </div>

              {/* Mode-Specific Information Strips */}

              {/* Kirana: Loose unit breakdown */}
              {mode === "kirana" && item.loose_breakdown && (
                <div className="p-2 rounded bg-background border border-text/10 flex items-center justify-between text-xs font-mono">
                  <span className="text-secondary font-semibold">
                    {`Loose scale: ${item.loose_breakdown}`}
                  </span>
                  <span className="text-text/70">
                    Loose: ₹48/kg base
                  </span>
                </div>
              )}

              {/* Medical: Batch AUG-2409, Exp 08/27, loose tabs cut (4 of 10 tabs) */}
              {mode === "medical" && (
                <div className="flex flex-col gap-1.5 pt-1">
                  {/* Loose Strip Fractional Math Breakdown */}
                  <div className="p-2 rounded bg-background border border-text/10 flex items-center justify-between text-xs font-mono">
                    <span className="text-medical font-medium">
                      4 loose tabs cut (10 tab strip)
                    </span>
                    <span className="text-text/70">
                      {`₹204/strip → ₹20.40 × 4 = `}
                      <span className="text-secondary font-bold">₹81.60</span>
                    </span>
                  </div>

                  {/* Batch & Expiry Tag */}
                  <div className="flex items-center gap-2 text-xs font-mono flex-wrap">
                    <span className="px-2 py-0.5 rounded bg-medical/15 text-medical font-bold border border-medical/30">
                      {`Batch: ${item.batch_no || "AUG-2409"}`}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-medical/15 text-medical font-bold border border-medical/30">
                      {`Exp: ${item.expiry_date || "08/27"}`}
                    </span>
                    <span className="text-text/60 font-medium">
                      (4 of 10 tabs)
                    </span>
                  </div>
                </div>
              )}

              {/* Electrical: Finolex 15m cut / 75m left / 24M warranty */}
              {mode === "electrical" && (
                <div className="flex flex-col gap-1.5 pt-1">
                  <div className="p-2 rounded bg-background border border-text/10 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-primary font-bold">
                        15m Cut from 90m Reel
                      </span>
                      <span className="text-secondary font-bold">
                        75m remaining on reel
                      </span>
                    </div>

                    {/* Progress Bar (15m cut out of 90m coil) */}
                    <div className="w-full bg-text/10 h-2 rounded-full overflow-hidden flex">
                      <div className="bg-electrical h-full w-[16.6%]" />
                      <div className="bg-secondary h-full w-[83.4%]" />
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono text-text/70">
                      <span>15m Billed Cut</span>
                      <span className="text-secondary font-bold">75m left</span>
                    </div>
                  </div>

                  {/* Warranty Tag */}
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-mono text-xs font-bold">
                      {`${item.warranty_months || 24}M Warranty`}
                    </span>
                    <span className="text-xs text-text/60 font-mono">
                      ISI Marked 694 • Flame Retardant
                    </span>
                  </div>
                </div>
              )}

              {/* Item Actions & Stepper */}
              <div className="flex items-center justify-between pt-1 border-t border-text/10 mt-1">
                {/* Quantity Stepper (min 44x44px targets) */}
                <div className="inline-flex items-center bg-background rounded-md p-0.5 border border-text/15">
                  <button
                    type="button"
                    onClick={() => {
                      if (item.qty <= 1) {
                        setItemToUndo(item);
                      } else {
                        onUpdateQty?.(item.sku_id, -1);
                      }
                    }}
                    aria-label={`Decrease quantity of ${item.sku_name}`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded bg-surface text-text font-bold shadow-sm active:scale-95 cursor-pointer"
                  >
                    -
                  </button>
                  <span className="px-3 font-mono text-sm font-bold text-text">
                    {`${item.qty} ${item.unit}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateQty?.(item.sku_id, 1)}
                    aria-label={`Increase quantity of ${item.sku_name}`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded bg-surface text-text font-bold shadow-sm active:scale-95 cursor-pointer"
                  >
                    +
                  </button>
                </div>

                {/* Touch/Voice UNDO Guardrail Trigger (CONFIRM_UNDO) */}
                <button
                  type="button"
                  onClick={() => setItemToUndo(item)}
                  aria-label={`Undo or void ${item.sku_name}`}
                  className="min-h-[44px] px-3 rounded-full bg-background hover:bg-text/5 text-text/70 hover:text-error font-mono text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer border border-text/10"
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"
                    />
                  </svg>
                  <span>UNDO / VOID</span>
                </button>
              </div>
            </Card>
          );
        })}
      </div>

      {/* 5. Cart Summary & Checkout Action */}
      {items.length > 0 && (
        <Card className="bg-surface text-text rounded-md shadow-md border border-text/10 p-4 mt-2">
          <div className="flex flex-col gap-2 font-mono text-sm">
            <div className="flex items-center justify-between text-text/70">
              <span>{`Subtotal (${items.length} items)`}</span>
              <span>{`₹${(totalPaise / 100).toFixed(2)}`}</span>
            </div>
            <div className="flex items-center justify-between text-text/70">
              <span>GST Split (Est. 5%)</span>
              <span>{`₹${(gstPaise / 100).toFixed(2)}`}</span>
            </div>
            <div className="border-t border-text/10 pt-2 flex items-center justify-between text-base font-bold text-text">
              <span>Net Payable</span>
              <span className="text-xl text-primary">
                {`₹${(totalPaise / 100).toFixed(2)}`}
              </span>
            </div>
          </div>

          <div className="pt-4">
            <Button
              type="button"
              variant={mode === "medical" ? "medical" : mode === "electrical" ? "electrical" : "secondary"}
              size="lg"
              onClick={onCheckout}
              aria-label={`Confirm Bill for ₹${(totalPaise / 100).toFixed(2)}`}
              className="w-full font-bold shadow-md"
            >
              <span>{`Confirm Bill (₹${(totalPaise / 100).toFixed(2)})`}</span>
              <svg
                className="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M14 5l7 7m0 0l-7 7m7-7H3"
                />
              </svg>
            </Button>
          </div>
        </Card>
      )}

      {/* COMPANION CONFIRM_UNDO: Void Single Item Confirmation Guardrail */}
      <Modal
        open={!!itemToUndo}
        onClose={() => setItemToUndo(null)}
        title="Confirm Void Item"
        description="Are you sure you want to void this item from the basket?"
      >
        <div className="flex flex-col gap-4 text-left">
          {itemToUndo && (
            <div className="p-3 bg-background rounded-md border border-text/10 font-mono text-sm">
              <span className="font-bold text-text block">
                {itemToUndo.sku_name}
              </span>
              <span className="text-text/70 text-xs">
                {`${itemToUndo.qty} ${itemToUndo.unit} • ₹${(itemToUndo.line_total_paise / 100).toFixed(2)}`}
              </span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setItemToUndo(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="error"
              onClick={handleConfirmVoid}
              aria-label="Confirm Void Item"
            >
              Confirm Void
            </Button>
          </div>
        </div>
      </Modal>

      {/* COMPANION CONFIRM_UNDO: Clear All Items Confirmation Guardrail */}
      <Modal
        open={showClearConfirm}
        onClose={() => setShowClearConfirm(false)}
        title="Clear Entire Cart?"
        description="Are you sure you want to void all items in the current transaction?"
      >
        <div className="flex flex-col gap-4 text-left">
          <p className="text-sm text-text/80">
            {`This action cannot be undone. All ${items.length} items totaling ₹${(totalPaise / 100).toFixed(2)} will be removed.`}
          </p>

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setShowClearConfirm(false)}
            >
              Keep Items
            </Button>
            <Button
              type="button"
              variant="error"
              onClick={handleConfirmClear}
              aria-label="Confirm Clear Cart"
            >
              Yes, Clear Cart
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  );
}
