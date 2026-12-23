"use client";

import * as React from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { EmptyState } from "@/components/ui/EmptyState";
import { usePosStore, type StoreMode } from "@/store/posStore";
import type { CartItem } from "@/lib/demoFixtures";
import type { PaymentMode, ReceiptTrack } from "@/lib/dexieDb";
import { pickRandomIndianName, type GeneratedIndianCustomer } from "@/data/indianNames";
import { cn } from "@/lib/utils";

export type { CartItem };
export type CustomerNameMode = "manual" | "random";

export interface CustomerOption {
  customer_id: string;
  name: string;
  phone?: string;
  balance_paise: number;
}

export interface CheckoutCartProps {
  items: CartItem[];
  mode: StoreMode;
  customers?: CustomerOption[];
  selectedCustomerId?: string;
  onSelectCustomerId?: (customerId: string | undefined) => void;
  customerName?: string;
  customerNameMode?: CustomerNameMode;
  onChangeCustomerNameMode?: (mode: CustomerNameMode) => void;
  walkInCustomerName?: string;
  onChangeWalkInCustomerName?: (name: string) => void;
  randomCustomer?: GeneratedIndianCustomer | null;
  previousDuePaise?: number;
  paymentMode?: PaymentMode;
  track?: ReceiptTrack;
  onSelectTrack?: (track: ReceiptTrack) => void;
  isSubmitting?: boolean;
  onUpdateQty?: (skuId: string, delta: number) => void;
  onVoidItem?: (skuId: string) => void;
  onClearCart?: () => void;
  onSelectPaymentMode?: (mode: PaymentMode) => void;
  onCheckout?: () => void;
  className?: string;
}

export function CheckoutCart({
  items,
  mode,
  customers = [],
  selectedCustomerId,
  onSelectCustomerId,
  customerName,
  customerNameMode: propCustomerNameMode,
  onChangeCustomerNameMode,
  walkInCustomerName: propWalkInCustomerName,
  onChangeWalkInCustomerName,
  randomCustomer: propRandomCustomer,
  previousDuePaise = 0,
  paymentMode = "cash",
  track = "gst_pakka",
  onSelectTrack,
  isSubmitting = false,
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

  // Customer name mode ("random" by default, "manual" when toggled on) for non-Udhaar walk-in bills
  const [internalNameMode, setInternalNameMode] = React.useState<CustomerNameMode>("random");
  const [manualDraft, setManualDraft] = React.useState<string>("");
  const [internalRandomCustomer, setInternalRandomCustomer] =
    React.useState<GeneratedIndianCustomer | null>(null);

  React.useEffect(() => {
    if (propRandomCustomer === undefined && internalRandomCustomer === null) {
      setInternalRandomCustomer(pickRandomIndianName());
    }
  }, [propRandomCustomer, internalRandomCustomer]);

  const effectiveNameMode = propCustomerNameMode ?? internalNameMode;
  const effectiveManualValue =
    propWalkInCustomerName !== undefined ? propWalkInCustomerName : manualDraft;

  const activeRandomDisplay = propRandomCustomer ?? internalRandomCustomer;

  const handleSelectNameMode = (nextMode: CustomerNameMode) => {
    setInternalNameMode(nextMode);
    onChangeCustomerNameMode?.(nextMode);
  };

  const selectedCustomer = customers.find((c) => c.customer_id === selectedCustomerId);
  const displayCustomerName = selectedCustomer?.name ?? customerName ?? "";
  const effectivePrevDue = selectedCustomer?.balance_paise ?? previousDuePaise;

  // Estimate totals for display before server commit (server returns authoritative totals)
  const totalPaise = items.reduce((acc, it) => acc + it.line_total_paise, 0);
  const netDuePaise = effectivePrevDue + totalPaise;

  const isCommitDisabled =
    isSubmitting ||
    items.length === 0 ||
    (paymentMode === "udhaar" && !selectedCustomerId);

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
      {/* 1. Payment Mode, Track Toggle & Udhaar Customer Picker */}
      <Card
        mode={mode}
        aria-label="Payment Mode and Receipt Track"
        className="bg-surface text-text rounded-md shadow-sm border border-text/10 p-3 sm:p-4 flex flex-col gap-3"
      >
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
                data-testid={`btn-payment-${pmode}`}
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

        {/* Receipt Track Toggle (Pakka GST vs Kaccha Ledger) */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-text/10">
          <span className="font-mono text-xs font-semibold text-text/70 uppercase">
            Bill Track
          </span>
          <div className="inline-flex rounded-md bg-background p-0.5 border border-text/10">
            <button
              type="button"
              onClick={() => onSelectTrack?.("gst_pakka")}
              aria-pressed={track === "gst_pakka"}
              data-testid="btn-track-pakka"
              className={cn(
                "px-2.5 py-1 rounded text-xs font-mono font-bold transition-colors cursor-pointer",
                track === "gst_pakka"
                  ? "bg-primary text-surface"
                  : "text-text/70 hover:text-text"
              )}
            >
              Pakka GST
            </button>
            <button
              type="button"
              onClick={() => onSelectTrack?.("estimate")}
              aria-pressed={track === "estimate"}
              data-testid="btn-track-kaccha"
              className={cn(
                "px-2.5 py-1 rounded text-xs font-mono font-bold transition-colors cursor-pointer",
                track === "estimate"
                  ? "bg-secondary text-surface"
                  : "text-text/70 hover:text-text"
              )}
            >
              Kaccha Ledger
            </button>
          </div>
        </div>

        {/* Udhaar Customer Picker (Only shown when udhaar is selected) */}
        {paymentMode === "udhaar" && (
          <div className="flex flex-col gap-2 pt-2 border-t border-text/10">
            <label
              htmlFor="udhaar-customer-select"
              className="font-mono text-xs font-bold uppercase text-text/80"
            >
              Select Khata Customer (Required for Udhaar)
            </label>
            <select
              id="udhaar-customer-select"
              data-testid="select-udhaar-customer"
              value={selectedCustomerId || ""}
              onChange={(e) => onSelectCustomerId?.(e.target.value || undefined)}
              className="w-full min-h-[44px] px-3 py-2 rounded-md bg-background border border-text/20 font-mono text-xs sm:text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="">-- Choose Khata Customer --</option>
              {customers.map((c) => (
                <option key={c.customer_id} value={c.customer_id}>
                  {`${c.name}${c.phone ? ` (${c.phone})` : ""} — Due ₹${(c.balance_paise / 100).toFixed(2)}`}
                </option>
              ))}
            </select>

            {selectedCustomerId && displayCustomerName && (
              <div className="bg-background rounded-md p-2.5 border border-text/10 font-mono text-xs sm:text-sm">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-[11px] text-text/60 block uppercase">
                      Previous Udhaar
                    </span>
                    <span className="font-bold text-error">
                      {`₹${(effectivePrevDue / 100).toFixed(2)}`}
                    </span>
                  </div>
                  <span className="text-text/40 font-bold">+</span>
                  <div>
                    <span className="text-[11px] text-text/60 block uppercase">
                      Today&apos;s Bill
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
            )}
          </div>
        )}
      </Card>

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
          description='Boliye: "20 wala nariyal tel, paav chini" ya voice orb tap karein.'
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
              key={`${item.sku_id}-${item.batch_no || ""}`}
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

                    {mode === "kirana" && item.loose_breakdown && (
                      <span className="px-1.5 py-0.5 rounded bg-secondary/15 text-secondary font-mono text-[10px] font-bold">
                        {item.loose_breakdown}
                      </span>
                    )}

                    {mode === "medical" && item.schedule_class === "H" && (
                      <span className="px-1.5 py-0.5 rounded bg-error/15 text-error font-mono text-[10px] font-bold border border-error/30">
                        Schedule H Rx
                      </span>
                    )}

                    {mode === "electrical" && (
                      <span className="px-1.5 py-0.5 rounded bg-electrical/15 text-electrical font-mono text-[10px] font-bold">
                        Wire / Cable
                      </span>
                    )}
                  </div>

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

              {mode === "kirana" && item.loose_breakdown && (
                <div className="p-2 rounded bg-background border border-text/10 flex items-center justify-between text-xs font-mono">
                  <span className="text-secondary font-semibold">
                    {`Loose scale: ${item.loose_breakdown}`}
                  </span>
                </div>
              )}

              {mode === "medical" && (item.batch_no || item.expiry_date) && (
                <div className="flex items-center gap-2 text-xs font-mono flex-wrap">
                  {item.batch_no && (
                    <span className="px-2 py-0.5 rounded bg-medical/15 text-medical font-bold border border-medical/30">
                      {`Batch: ${item.batch_no}`}
                    </span>
                  )}
                  {item.expiry_date && (
                    <span className="px-2 py-0.5 rounded bg-medical/15 text-medical font-bold border border-medical/30">
                      {`Exp: ${item.expiry_date}`}
                    </span>
                  )}
                </div>
              )}

              {mode === "electrical" && item.warranty_months && (
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-mono text-xs font-bold">
                    {`${item.warranty_months}M Warranty`}
                  </span>
                </div>
              )}

              {/* Item Actions & Stepper */}
              <div className="flex items-center justify-between pt-1 border-t border-text/10 mt-1">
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

                <button
                  type="button"
                  onClick={() => setItemToUndo(item)}
                  aria-label={`Undo or void ${item.sku_name}`}
                  className="min-h-[44px] px-3 rounded-full bg-background hover:bg-text/5 text-text/70 hover:text-error font-mono text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer border border-text/10"
                >
                  <span>UNDO / VOID</span>
                </button>
              </div>
            </Card>
          );
        })}
      </div>

      {/* 5. Cart Summary & Checkout Action */}
      <Card className="bg-surface text-text rounded-md shadow-md border border-text/10 p-4 mt-2">
        <div className="flex flex-col gap-2 font-mono text-sm">
          <div className="flex items-center justify-between text-text/70">
            <span>{`Estimated Subtotal (${items.length} items)`}</span>
            <span>{`₹${(totalPaise / 100).toFixed(2)}`}</span>
          </div>
          <div className="flex items-center justify-between text-xs text-text/60">
            <span>Final GST &amp; Total</span>
            <span>Calculated by server on commit</span>
          </div>
        </div>

        {/* Customer Name Mode Toggle at Confirm Bill (Cash / UPI walk-in only; Udhaar uses Khata customer) */}
        {paymentMode !== "udhaar" && (
          <div
            data-testid="walkin-customer-section"
            className="mt-3 pt-3 border-t border-text/10 flex flex-col gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-text/70 uppercase">
                Customer Name
              </span>
              <div
                role="radiogroup"
                aria-label="Customer name mode"
                className="inline-flex rounded-md bg-background p-0.5 border border-text/10"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={effectiveNameMode === "random"}
                  data-testid="btn-customer-mode-random"
                  onClick={() => handleSelectNameMode("random")}
                  className={cn(
                    "min-h-[44px] px-2.5 py-1 rounded text-xs font-mono font-bold transition-colors cursor-pointer",
                    effectiveNameMode === "random"
                      ? "bg-secondary text-surface"
                      : "text-text/70 hover:text-text"
                  )}
                >
                  Random Indian name
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={effectiveNameMode === "manual"}
                  data-testid="btn-customer-mode-manual"
                  onClick={() => handleSelectNameMode("manual")}
                  className={cn(
                    "min-h-[44px] px-2.5 py-1 rounded text-xs font-mono font-bold transition-colors cursor-pointer",
                    effectiveNameMode === "manual"
                      ? "bg-primary text-surface"
                      : "text-text/70 hover:text-text"
                  )}
                >
                  Manual name
                </button>
              </div>
            </div>

            {effectiveNameMode === "manual" ? (
              <div className="flex flex-col gap-1">
                <input
                  type="text"
                  value={effectiveManualValue}
                  onChange={(e) => {
                    const val = e.target.value;
                    setManualDraft(val);
                    onChangeWalkInCustomerName?.(val);
                  }}
                  placeholder="Optional customer name (blank uses random)"
                  aria-label="Manual customer name"
                  data-testid="input-walkin-customer-name"
                  maxLength={120}
                  className="w-full min-h-[44px] px-3 py-2 rounded-md bg-background border border-text/20 font-mono text-xs sm:text-sm text-text placeholder:text-text/40 focus:outline-none focus:ring-2 focus:ring-primary"
                />
                {!effectiveManualValue.trim() && activeRandomDisplay && (
                  <span className="font-mono text-[11px] text-text/60">
                    {`If left empty, uses ${activeRandomDisplay.fullName} (${activeRandomDisplay.customerId})`}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-background border border-text/15">
                <div className="min-w-0 flex-1">
                  <span
                    data-testid="random-customer-name"
                    className="block text-sm font-bold text-text truncate"
                  >
                    {activeRandomDisplay?.fullName || "Generating..."}
                  </span>
                  <span
                    data-testid="random-customer-id"
                    className="inline-block font-mono text-[11px] font-bold text-secondary"
                  >
                    {activeRandomDisplay?.customerId || "CUST------"}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-text/60 shrink-0">
                  Auto-refreshes
                </span>
              </div>
            )}
          </div>
        )}

        <div className="pt-4">
          <Button
            type="button"
            variant={mode === "medical" ? "medical" : mode === "electrical" ? "electrical" : "secondary"}
            size="lg"
            disabled={isCommitDisabled}
            onClick={onCheckout}
            data-testid="btn-commit-checkout"
            aria-label={`Confirm Bill for ₹${(totalPaise / 100).toFixed(2)}`}
            className="w-full font-bold shadow-md disabled:opacity-50"
          >
            {isSubmitting ? (
              <span>Committing Bill...</span>
            ) : (
              <>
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
              </>
            )}
          </Button>
          {paymentMode === "udhaar" && !selectedCustomerId && items.length > 0 && (
            <p className="text-xs text-error font-mono mt-2 text-center">
              Select a Khata customer above to commit an Udhaar bill.
            </p>
          )}
        </div>
      </Card>

      {/* Void Single Item Confirmation Guardrail */}
      <Modal
        open={!!itemToUndo}
        onClose={() => setItemToUndo(null)}
        title="Confirm Void Item"
        description="Are you sure you want to void this item from the basket?"
      >
        <div className="flex flex-col gap-4 text-left">
          {itemToUndo && (
            <div className="p-3 bg-background rounded-md border border-text/10 font-mono text-sm">
              <span className="font-bold text-text block">{itemToUndo.sku_name}</span>
              <span className="text-text/70 text-xs">
                {`${itemToUndo.qty} ${itemToUndo.unit} • ₹${(itemToUndo.line_total_paise / 100).toFixed(2)}`}
              </span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button type="button" variant="ghost" onClick={() => setItemToUndo(null)}>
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

      {/* Clear All Items Confirmation Guardrail */}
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
            <Button type="button" variant="ghost" onClick={() => setShowClearConfirm(false)}>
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
