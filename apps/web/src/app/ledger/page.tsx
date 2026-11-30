"use client";

import * as React from "react";
import { TopStatusBar } from "@/components/ui/TopStatusBar";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { ToastHost } from "@/components/ui/ToastHost";
import { KhataList, type KhataCustomerItem, DEFAULT_KHATA_CUSTOMERS } from "@/components/ledger/KhataList";
import { HashAuditAccordion, type LedgerEventItem, type OutboxStatus, DEFAULT_LEDGER_EVENTS } from "@/components/ledger/HashAuditAccordion";
import { ThermalReceiptCard } from "@/components/ledger/ThermalReceiptCard";
import { ExportPrintControls } from "@/components/ledger/ExportPrintControls";
import { usePosStore } from "@/store/posStore";
import { apiClient } from "@/lib/apiClient";
import { triggerAutoSync } from "@/lib/syncQueue";
import {
  cacheCustomers,
  getCachedCustomers,
  saveLocalCustomer,
  updateLocalCustomerBalance,
  savePendingMutation,
} from "@/lib/dexieDb";

export default function UdhaarLedgerPage() {
  const [customers, setCustomers] = React.useState<KhataCustomerItem[]>(DEFAULT_KHATA_CUSTOMERS);
  const [events, setEvents] = React.useState<LedgerEventItem[]>(DEFAULT_LEDGER_EVENTS);
  const [outboxStatus, setOutboxStatus] = React.useState<OutboxStatus>({
    pending_count: 0,
    synced_count: 3,
    failed_count: 0,
    last_run_at: "23 Nov 2026 11:45 AM",
  });

  const addToast = usePosStore((state) => state.addToast);

  // Fetch initial data from APIs E13, E14, E16 if available
  React.useEffect(() => {
    let isMounted = true;

    async function loadData() {
      // 1. Load cached customers from local Dexie first for instant offline readiness
      try {
        const cached = await getCachedCustomers();
        if (isMounted && cached && cached.length > 0) {
          setCustomers(cached as unknown as KhataCustomerItem[]);
        } else {
          // Initialize local Dexie with default seed customers so offline is never empty
          await cacheCustomers(DEFAULT_KHATA_CUSTOMERS as any);
        }
      } catch {
        // Dexie initialization fallback
      }

      // 2. E13: Fetch customer khatas from online database (authoritative)
      try {
        const custRes = await apiClient.get<{
          customers: KhataCustomerItem[];
          total_receivable_paise: number;
        }>("/api/v1/khata/customers");
        if (isMounted && custRes.data && custRes.data.customers && custRes.data.customers.length > 0) {
          setCustomers(custRes.data.customers);
          await cacheCustomers(custRes.data.customers as any);
        }
      } catch {
        // Offline fallback maintains cached customers
      }

      // 3. E14: Fetch ledger events
      try {
        const evtRes = await apiClient.get<{
          events: LedgerEventItem[];
          chain_valid: boolean;
        }>("/api/v1/ledger/events?limit=50&verify_chain=true");
        if (isMounted && evtRes.data && evtRes.data.events && evtRes.data.events.length > 0) {
          setEvents(evtRes.data.events);
        }
      } catch {
        // Offline fallback
      }

      // 4. E16: Fetch outbox status
      try {
        const outRes = await apiClient.get<OutboxStatus>("/api/v1/sync/outbox/status");
        if (isMounted && outRes.data) {
          setOutboxStatus(outRes.data);
        }
      } catch {
        // Offline fallback
      }
    }

    loadData();
    return () => {
      isMounted = false;
    };
  }, []);

  const handleAddCustomer = async (newCust: { name: string; phone?: string; balance_paise?: number }) => {
    const custId = `KHATA-CUST-${Date.now().toString().slice(-6)}`;
    const custItem: KhataCustomerItem = {
      customer_id: custId,
      name: newCust.name,
      phone: newCust.phone,
      balance_paise: newCust.balance_paise || 0,
      prev_due_paise: 0,
      today_bill_paise: newCust.balance_paise || 0,
      last_tx_at: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
      last_tx_note: "Account Created",
      whatsapp_reminder_text: `Namaste ${newCust.name} ji, aapka VyaparVoice khata baaki Rs ${((newCust.balance_paise || 0) / 100).toFixed(2)} hai. Dhanyawad!`,
    };

    // 1. Immediately update offline Dexie & UI state
    await saveLocalCustomer(custItem as any);
    setCustomers((prev) => [custItem, ...prev.filter((c) => c.customer_id !== custId)]);

    // 2. Hybrid sync: update online database as well
    try {
      const res = await apiClient.post<KhataCustomerItem>("/api/v1/khata/customers", {
        name: newCust.name,
        phone: newCust.phone,
        balance_paise: newCust.balance_paise || 0,
      });
      if (res.data) {
        const serverCust = res.data;
        await saveLocalCustomer(serverCust as any);
        setCustomers((prev) => [
          serverCust,
          ...prev.filter((c) => c.customer_id !== custId && c.customer_id !== serverCust.customer_id),
        ]);
      }
      addToast({
        type: "checkout",
        title: "Customer Added",
        message: `${newCust.name} added to online and offline database`,
        duration: 3500,
      });
    } catch {
      // Offline fallback: queue mutation for automated sync
      await savePendingMutation({
        type: "create_customer",
        endpoint: "/api/v1/khata/customers",
        payload: {
          name: newCust.name,
          phone: newCust.phone,
          balance_paise: newCust.balance_paise || 0,
        },
      });
      triggerAutoSync(300);
      addToast({
        type: "offline",
        title: "Saved Offline",
        message: `${newCust.name} saved offline. Will sync with server when online.`,
        duration: 4000,
      });
    }
  };

  const handleAddTransaction = async (customerId: string, amountPaise: number, txType: "udhaar" | "jama") => {
    const cust = customers.find((c) => c.customer_id === customerId);
    if (!cust) return;

    const absAmt = Math.abs(amountPaise);
    const newBal = txType === "jama" ? Math.max(0, cust.balance_paise - absAmt) : cust.balance_paise + absAmt;
    const nowNote = txType === "jama" ? `Payment Received: ₹${(absAmt / 100).toFixed(2)}` : `Udhaar Added: ₹${(absAmt / 100).toFixed(2)}`;
    const nowStr = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

    // 1. Immediately update offline Dexie & UI state
    await updateLocalCustomerBalance(customerId, newBal, nowNote);
    setCustomers((prev) =>
      prev.map((c) => (c.customer_id === customerId ? { ...c, balance_paise: newBal, last_tx_note: nowNote, last_tx_at: nowStr } : c))
    );

    // 2. Hybrid sync: update online database as well
    try {
      await apiClient.post<any>(`/api/v1/khata/customers/${customerId}/transaction`, {
        amount_paise: absAmt,
        tx_type: txType,
        note: nowNote,
      });
      addToast({
        type: "checkout",
        title: txType === "jama" ? "Payment Recorded" : "Udhaar Recorded",
        message: `${nowNote} for ${cust.name} synced to ledger`,
        duration: 3500,
      });
    } catch {
      // Offline fallback: queue mutation for automated sync
      await savePendingMutation({
        type: "customer_transaction",
        endpoint: `/api/v1/khata/customers/${customerId}/transaction`,
        payload: {
          customer_id: customerId,
          amount_paise: absAmt,
          tx_type: txType,
          note: nowNote,
        },
      });
      triggerAutoSync(300);
      addToast({
        type: "offline",
        title: "Transaction Saved Offline",
        message: `${nowNote} saved offline. Will auto-sync when online.`,
        duration: 4000,
      });
    }
  };

  const handleReminderSent = (cust: KhataCustomerItem) => {
    const balRs = (cust.balance_paise / 100).toFixed(2);
    addToast({
      type: "info",
      title: "WhatsApp Reminder Prepared",
      message: `Khata reminder for ${cust.name} (₹${balRs}) dispatched`,
      duration: 3500,
    });
  };

  const handleWhatsAppBill = () => {
    addToast({
      type: "checkout",
      title: "WhatsApp Bill Ready",
      message: "Raju Sharma receipt sent via WhatsApp with tamper-proof SHA-256 signature",
      duration: 4000,
    });
  };

  const handleBluetoothPrint = () => {
    addToast({
      type: "ocr",
      title: "Bluetooth Print Spooled",
      message: "ESC/POS receipt sent to 58mm thermal printer (140ms SQLite WAL)",
      duration: 4000,
    });
  };

  const handleVerifyChainComplete = () => {
    addToast({
      type: "ocr",
      title: "Cryptographic Audit Verified",
      message: "100% Intact SHA-256 chain across all local SQLite events",
      duration: 4000,
    });
  };

  return (
    <div className="min-h-screen bg-background text-text flex flex-col">
      <TopStatusBar />
      <ToastHost />

      <main className="flex-1 w-full max-w-md mx-auto px-4 pt-3 pb-24 space-y-5">
        {/* Page Title */}
        <div className="space-y-0.5">
          <h1 className="text-xl font-bold tracking-tight text-primary">
            Udhaar Ledger &amp; Hash Receipt
          </h1>
          <p className="text-xs text-text/60">
            Local SQLite immutable ledger • Cryptographic verification • Dual-Track receipt
          </p>
        </div>

        {/* Section 1: Customer Udhaar Khata List (SEARCH_FILTER, E13, Hybrid Sync) */}
        <section aria-label="Customer Udhaar Khatas">
          <KhataList
            customers={customers}
            onSendReminder={handleReminderSent}
            onAddCustomer={handleAddCustomer}
            onAddTransaction={handleAddTransaction}
          />
        </section>

        {/* Section 2: Collapsible SHA-256 Immutable Event Log Accordion (E14, E16) */}
        <section aria-label="Cryptographic Audit Ledger">
          <HashAuditAccordion
            events={events}
            outboxStatus={outboxStatus}
            onVerify={handleVerifyChainComplete}
          />
        </section>

        {/* Section 3: Serrated Thermal Receipt Card (E15, Dual-Track, Reconciled Raju Sharma) */}
        <section aria-label="Printable Thermal Receipt">
          <ThermalReceiptCard
            customerName="Raju Sharma"
            onWhatsAppBill={handleWhatsAppBill}
            onBluetoothPrint={handleBluetoothPrint}
          />
        </section>

        {/* Section 4: Drop-in Non-Floating Export & Print Controls (FEAT-6, EXPORT_IMPORT) */}
        <section aria-label="Export and Print Controls">
          <ExportPrintControls
            customers={customers}
            events={events}
            onPrintSuccess={handleBluetoothPrint}
          />
        </section>
      </main>

      {/* Pinned Bottom Navigation Contract (NFR3) */}
      <BottomTabNav activeTab="ledger" />
    </div>
  );
}
