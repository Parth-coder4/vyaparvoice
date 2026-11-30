"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface KhataCustomerItem {
  customer_id: string;
  name: string;
  phone?: string;
  balance_paise: number;
  last_tx_at?: string;
  last_tx_note?: string;
  bill_no?: string;
  prev_due_paise?: number;
  today_bill_paise?: number;
  whatsapp_reminder_text?: string;
}

export interface KhataListProps {
  customers?: KhataCustomerItem[];
  onSendReminder?: (customer: KhataCustomerItem) => void;
  onAddCustomer?: (newCust: { name: string; phone?: string; balance_paise?: number }) => void;
  onAddTransaction?: (customerId: string, amountPaise: number, txType: "udhaar" | "jama") => void;
  className?: string;
}

export const DEFAULT_KHATA_CUSTOMERS: KhataCustomerItem[] = [
  {
    customer_id: "KHATA-CUST-001",
    name: "Raju Sharma",
    phone: "+91 98290 12345",
    balance_paise: 34000, // ₹340.00
    prev_due_paise: 24600, // ₹246.00
    today_bill_paise: 9400, // ₹94.00
    last_tx_at: "23 Nov 2026 10:14 AM",
    last_tx_note: "Today (Kirana: Tel + Chini)",
    bill_no: "VV-2026-0892",
    whatsapp_reminder_text:
      "Namaste Raju Sharma ji, aapka VyaparVoice khata baaki Rs 340.00 hai (Prev Due Rs 246 + Today Rs 94 = Rs 340 Due). Kripya UPI ya cash se bhugtan karein. Dhanyawad!",
  },
  {
    customer_id: "KHATA-CUST-002",
    name: "Amit Verma",
    phone: "+91 94140 88219",
    balance_paise: 52000, // ₹520.00
    prev_due_paise: 52000,
    today_bill_paise: 0,
    last_tx_at: "21 Nov 2026 04:30 PM",
    last_tx_note: "Electrical (MCB + Wire)",
    bill_no: "VV-2026-0845",
    whatsapp_reminder_text:
      "Namaste Amit Verma ji, aapka VyaparVoice khata baaki Rs 520.00 hai. Kripya UPI ya cash se bhugtan karein. Dhanyawad!",
  },
  {
    customer_id: "KHATA-CUST-003",
    name: "Sunita Devi",
    phone: "+91 98281 55432",
    balance_paise: 18000, // ₹180.00
    prev_due_paise: 0,
    today_bill_paise: 18000,
    last_tx_at: "22 Nov 2026 06:15 PM",
    last_tx_note: "Medical (Calpol + Cough Syrup)",
    bill_no: "VV-2026-0870",
    whatsapp_reminder_text:
      "Namaste Sunita Devi ji, aapka VyaparVoice khata baaki Rs 180.00 hai. Kripya UPI ya cash se bhugtan karein. Dhanyawad!",
  },
];

export function KhataList({
  customers = DEFAULT_KHATA_CUSTOMERS,
  onSendReminder,
  onAddCustomer,
  onAddTransaction,
  className,
}: KhataListProps) {
  const [searchQuery, setSearchQuery] = React.useState<string>("");
  const [showAddForm, setShowAddForm] = React.useState<boolean>(false);
  const [newName, setNewName] = React.useState<string>("");
  const [newPhone, setNewPhone] = React.useState<string>("");
  const [newBalance, setNewBalance] = React.useState<string>("");
  const [activeTxCustId, setActiveTxCustId] = React.useState<string | null>(null);
  const [txAmount, setTxAmount] = React.useState<string>("");
  const [txType, setTxType] = React.useState<"udhaar" | "jama">("udhaar");

  // Customer search filtering (SEARCH_FILTER)
  const filteredCustomers = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone && c.phone.toLowerCase().includes(q)) ||
        (c.bill_no && c.bill_no.toLowerCase().includes(q))
    );
  }, [customers, searchQuery]);

  const totalReceivablePaise = React.useMemo(() => {
    return filteredCustomers.reduce((acc, c) => acc + Math.max(0, c.balance_paise), 0);
  }, [filteredCustomers]);

  const handleReminder = (cust: KhataCustomerItem) => {
    onSendReminder?.(cust);
    const msg =
      cust.whatsapp_reminder_text ||
      `Namaste ${cust.name} ji, aapka VyaparVoice khata baaki ₹${(cust.balance_paise / 100).toFixed(2)} hai. Kripya bhugtan karein. Dhanyawad!`;
    const waUrl = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    if (typeof window !== "undefined") {
      window.open(waUrl, "_blank", "noopener,noreferrer");
    }
  };

  const handleCreateCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const balPaise = Math.round(parseFloat(newBalance || "0") * 100);
    onAddCustomer?.({
      name: newName.trim(),
      phone: newPhone.trim() || undefined,
      balance_paise: Number.isFinite(balPaise) ? balPaise : 0,
    });
    setNewName("");
    setNewPhone("");
    setNewBalance("");
    setShowAddForm(false);
  };

  const handleRecordTx = (customerId: string) => {
    const amtPaise = Math.round(parseFloat(txAmount || "0") * 100);
    if (!Number.isFinite(amtPaise) || amtPaise <= 0) return;
    onAddTransaction?.(customerId, amtPaise, txType);
    setActiveTxCustId(null);
    setTxAmount("");
  };

  return (
    <div className={cn("space-y-3", className)} data-testid="khata-list-container">
      {/* Header and Total Outstanding Banner */}
      <div className="flex items-center justify-between px-0.5">
        <div>
          <h2 className="text-sm font-bold text-primary uppercase tracking-wider flex items-center gap-1.5">
            <svg
              className="w-4 h-4 text-primary"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"
              />
            </svg>
            <span>Customer Udhaar Khatas</span>
          </h2>
          <span className="text-xs text-text/60">
            {filteredCustomers.length} Active Accounts
          </span>
        </div>

        <div className="text-right">
          <span className="text-[11px] text-text/60 font-medium block">
            Total Receivable
          </span>
          <span className="font-mono text-base font-bold text-error">
            {`₹${(totalReceivablePaise / 100).toFixed(2)}`}
          </span>
        </div>
      </div>

      {/* Customer Search Bar (SEARCH_FILTER companion) and Add Customer Button */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search customer by name or phone..."
            aria-label="Search customer Khatas"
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
              aria-label="Clear customer search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-text/50 hover:text-text p-1"
            >
              Clear
            </button>
          )}
        </div>

        <button
          type="button"
          data-testid="btn-add-customer-toggle"
          onClick={() => setShowAddForm(!showAddForm)}
          className="min-h-[44px] px-3 py-2 rounded-xl bg-primary text-white text-xs font-bold shrink-0 flex items-center gap-1 shadow-sm hover:opacity-95 cursor-pointer"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          <span>{showAddForm ? "Cancel" : "Add User"}</span>
        </button>
      </div>

      {/* Add Customer Form (Hybrid model: updates both offline and online databases) */}
      {showAddForm && (
        <form
          onSubmit={handleCreateCustomer}
          className="p-3.5 rounded-xl bg-surface border border-primary/20 shadow-md space-y-3"
          data-testid="add-customer-form"
        >
          <h4 className="text-xs font-bold text-primary uppercase tracking-wide">
            Add New Khata Customer (Hybrid Sync)
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Customer Full Name *"
              className="w-full px-3 py-2 text-xs rounded-lg border border-text/20 bg-background focus:ring-1 focus:ring-primary"
            />
            <input
              type="tel"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="Phone (e.g. +91 98290 12345)"
              className="w-full px-3 py-2 text-xs rounded-lg border border-text/20 bg-background focus:ring-1 focus:ring-primary"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              step="any"
              value={newBalance}
              onChange={(e) => setNewBalance(e.target.value)}
              placeholder="Initial Due (₹) - optional"
              className="w-full px-3 py-2 text-xs rounded-lg border border-text/20 bg-background focus:ring-1 focus:ring-primary"
            />
            <button
              type="submit"
              data-testid="btn-submit-customer"
              className="px-4 py-2 rounded-lg bg-primary text-white text-xs font-bold shrink-0 shadow-sm hover:opacity-90"
            >
              Save Customer
            </button>
          </div>
        </form>
      )}

      {/* Customer Cards List */}
      <div className="space-y-3" role="feed" aria-label="Khata accounts list">
        {filteredCustomers.map((cust) => {
          const balanceRs = (cust.balance_paise / 100).toFixed(2);
          const prevDueRs =
            typeof cust.prev_due_paise === "number" ? (cust.prev_due_paise / 100).toFixed(2) : null;
          const todayBillRs =
            typeof cust.today_bill_paise === "number" ? (cust.today_bill_paise / 100).toFixed(2) : null;
          const initials = cust.name
            .split(" ")
            .map((n) => n[0])
            .join("")
            .substring(0, 2)
            .toUpperCase();

          return (
            <article
              key={cust.customer_id}
              className="bg-surface rounded-xl border border-text/10 p-3.5 shadow-sm transition-all hover:shadow-md"
              data-testid={`khata-card-${cust.customer_id}`}
            >
              {/* Top row: Avatar, Name, Phone & Total Balance */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-sm shrink-0 border border-primary/20"
                    aria-hidden="true"
                  >
                    {initials}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-text truncate">
                      {cust.name}
                    </h3>
                    <p className="text-xs text-text/60 truncate">
                      {cust.phone || "No Phone"} {cust.last_tx_note && `• ${cust.last_tx_note}`}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="font-mono text-base font-bold text-error block">
                    {`₹${balanceRs}`}
                  </span>
                  {cust.bill_no && (
                    <span className="font-mono text-[10px] text-text/50 block">
                      {`Bill #${cust.bill_no}`}
                    </span>
                  )}
                </div>
              </div>

              {/* Reconciled Balance Breakdown (Raju Sharma: Prev Due Rs 246 + Today Rs 94 = Rs 340 Due) */}
              {prevDueRs !== null && todayBillRs !== null && (
                <div
                  className="mt-2.5 p-2 rounded-lg bg-text/5 border border-text/10 font-mono text-xs text-text/80 flex flex-wrap items-center justify-between gap-1"
                  aria-label={`Udhaar balance breakdown: Prev Due Rs ${prevDueRs} plus Today Rs ${todayBillRs} equals Rs ${balanceRs} Due`}
                >
                  <span>
                    {`Prev Due: `}<strong className="text-text font-bold">{`Rs ${prevDueRs}`}</strong>
                  </span>
                  <span>
                    {`+ Today: `}<strong className="text-primary font-bold">{`Rs ${todayBillRs}`}</strong>
                  </span>
                  <span>
                    {`= `}<strong className="text-error font-bold">{`Rs ${balanceRs} Due`}</strong>
                  </span>
                </div>
              )}

              {/* Bottom row: Last Tx timestamp and action buttons */}
              <div className="mt-3 pt-2.5 border-t border-text/10 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 text-[11px] text-text/60 font-mono truncate">
                  <svg
                    className="w-3.5 h-3.5 text-text/50 shrink-0"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                  <span className="truncate">{cust.last_tx_at || "Recent"}</span>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      if (activeTxCustId === cust.customer_id && txType === "udhaar") {
                        setActiveTxCustId(null);
                      } else {
                        setActiveTxCustId(cust.customer_id);
                        setTxType("udhaar");
                      }
                    }}
                    className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-error/10 text-error border border-error/30 text-xs font-bold hover:bg-error/20 cursor-pointer"
                  >
                    + Udhaar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeTxCustId === cust.customer_id && txType === "jama") {
                        setActiveTxCustId(null);
                      } else {
                        setActiveTxCustId(cust.customer_id);
                        setTxType("jama");
                      }
                    }}
                    className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-primary/10 text-primary border border-primary/30 text-xs font-bold hover:bg-primary/20 cursor-pointer"
                  >
                    ✓ Jama
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReminder(cust)}
                    aria-label={`Send WhatsApp payment reminder to ${cust.name} for ₹${balanceRs}`}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-secondary/15 text-secondary border border-secondary/30 hover:bg-secondary hover:text-white font-semibold text-xs flex items-center gap-1.5 active:scale-95 transition-all shadow-sm cursor-pointer"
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
                        d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
                      />
                    </svg>
                    <span>{`Remind (₹${balanceRs})`}</span>
                  </button>
                </div>
              </div>

              {/* Quick Transaction Input (Hybrid Sync) */}
              {activeTxCustId === cust.customer_id && (
                <div className="mt-2.5 p-2 rounded-lg bg-text/5 border border-primary/30 flex items-center gap-2">
                  <span className="text-xs font-bold text-text">
                    {txType === "udhaar" ? "Add Udhaar (₹):" : "Record Jama (₹):"}
                  </span>
                  <input
                    type="number"
                    step="any"
                    autoFocus
                    placeholder="Amount ₹"
                    value={txAmount}
                    onChange={(e) => setTxAmount(e.target.value)}
                    className="flex-1 px-2.5 py-1 text-xs rounded border border-text/20 bg-background"
                  />
                  <button
                    type="button"
                    onClick={() => handleRecordTx(cust.customer_id)}
                    className="px-3 py-1 text-xs font-bold rounded bg-primary text-white shadow-sm"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTxCustId(null)}
                    className="px-1.5 py-1 text-xs text-text/50 hover:text-text"
                  >
                    ✕
                  </button>
                </div>
              )}
            </article>
          );
        })}

        {filteredCustomers.length === 0 && (
          <div className="p-4 rounded-xl bg-surface border border-dashed border-text/20 text-center text-xs text-text/60">
            No customer accounts found matching &quot;{searchQuery}&quot;.
          </div>
        )}
      </div>
    </div>
  );
}
