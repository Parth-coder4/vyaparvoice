"use client";

import * as React from "react";
import { TopStatusBar } from "@/components/ui/TopStatusBar";
import { BottomTabNav } from "@/components/ui/BottomTabNav";
import { VoiceOrbDock } from "@/components/ui/VoiceOrbDock";
import { ToastHost } from "@/components/ui/ToastHost";
import { Modal } from "@/components/ui/Modal";
import { CheckoutCart, type CartItem, type CustomerOption, type CustomerNameMode } from "@/components/pos/CheckoutCart";
import { pickRandomIndianName, type GeneratedIndianCustomer } from "@/data/indianNames";
import { ClarificationCard } from "@/components/pos/ClarificationCard";
import { SaltSubstituteCard } from "@/components/pos/SaltSubstituteCard";
import { StoreSetupModal } from "@/components/pos/StoreSetupModal";
import { ThermalReceiptCard } from "@/components/ledger/ThermalReceiptCard";
import {
  type VoiceClarification,
  type SaltSubstituteOption,
  type VoiceClarificationOption,
  type VoiceLineDelta,
  type VoiceParseResponse,
  type VoiceRepriceResponse,
} from "@/hooks/useVoiceOrb";
import { useHybridVoice } from "@/hooks/useHybridVoice";
import { usePosStore, type StoreMode } from "@/store/posStore";
import { useAuthStore } from "@/store/authStore";
import {
  apiClient,
  ApiError,
  type CheckoutCommitPayload,
  type CheckoutItem,
  type CheckoutReceiptResponse,
} from "@/lib/apiClient";
import {
  dexieDb,
  savePendingReceipt,
  decrementLocalStock,
  replaceCachedCustomers,
  getCachedCustomers,
  updateLocalCustomerBalance,
  type ReceiptTrack,
} from "@/lib/dexieDb";
import { DEMO_CUSTOMER, isDemoMode } from "@/lib/demoFixtures";
import { triggerAutoSync } from "@/lib/syncQueue";
import { cn } from "@/lib/utils";

export interface CheckoutPosContentProps {
  mode?: StoreMode;
  offlineMode?: boolean;
}

function generateClientReceiptId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function buildCartItemFromDelta(delta: VoiceLineDelta, mode: StoreMode): CartItem {
  return {
    sku_id: delta.sku_id,
    sku_name: delta.sku_name,
    qty: delta.qty_input,
    unit: delta.unit_input,
    unit_price_paise: delta.unit_price_paise,
    line_total_paise: delta.line_total_paise,
    mode,
    batch_no: delta.batch_no,
    expiry_date: delta.expiry_date,
    schedule_class: delta.schedule_class,
    warranty_months: delta.warranty_months,
    remaining_base_qty: delta.remaining_base_qty,
    confidence: delta.confidence,
  };
}

export interface ApplyVoiceParsedParams {
  response: VoiceParseResponse;
  activeMode: StoreMode;
  customers: CustomerOption[];
  isOffline?: boolean;
}

/**
 * Applies a VoiceParseResponse to posStore with strict cart semantics:
 * - Never mutates cart on clarification responses (confidence < 0.85) or low-confidence deltas
 * - Applies customer_name & payment_mode only when matching an existing Khata customer
 * - Handles remove (with not-in-cart toast), increment (server-repriced), set/update, and undo via history stack
 */
export async function applyVoiceParsedResponse({
  response,
  activeMode,
  customers,
  isOffline = false,
}: ApplyVoiceParsedParams): Promise<void> {
  const store = usePosStore.getState();

  // 5. Never mutate the cart from a clarification response (confidence below 0.85)
  if (response.clarification) {
    store.setPendingClarification(response.clarification);
    if (response.clarification.confidence < 0.85) {
      return;
    }
  }

  if (response.salt_substitute) {
    store.setPendingSubstitute(response.salt_substitute);
  }

  // 4. Apply customer_name and payment_mode only if they match an existing khata customer
  if (response.customer_name) {
    const normalizedTarget = response.customer_name.trim().toLowerCase();
    const match = customers.find(
      (c) => c.name.trim().toLowerCase() === normalizedTarget
    );
    if (match) {
      store.setSelectedCustomerId(match.customer_id);
      if (response.payment_mode) {
        store.setPaymentMode(response.payment_mode);
      }
    } else {
      store.setPendingClarification({
        prompt_hi: `Customer "${response.customer_name}" khata mein nahi mila. Kripya sahi customer chunein.`,
        confidence: 0.75,
        options: customers.map((c) => ({
          sku_id: `CUSTOMER:${c.customer_id}`,
          label: c.name,
          rating: "Khata",
          mrp_paise: c.balance_paise ?? 0,
          in_stock: true,
          customer_id: c.customer_id,
        })),
      });
      store.addToast({
        type: "info",
        title: "Customer Clarification Needed",
        message: `"${response.customer_name}" did not match any existing Khata customer.`,
      });
    }
  } else if (response.payment_mode) {
    if (response.payment_mode === "udhaar" && !store.selectedCustomerId) {
      store.setPendingClarification({
        prompt_hi: "Udhaar ke liye kripya khata customer chunein.",
        confidence: 0.75,
        options: customers.map((c) => ({
          sku_id: `CUSTOMER:${c.customer_id}`,
          label: c.name,
          rating: "Khata",
          mrp_paise: c.balance_paise ?? 0,
          in_stock: true,
          customer_id: c.customer_id,
        })),
      });
    } else {
      store.setPaymentMode(response.payment_mode);
    }
  }

  const validDeltas = (response.deltas || []).filter((d) => d.confidence >= 0.85);
  if (validDeltas.length === 0) {
    return;
  }

  let historyPushed = false;
  const ensureHistorySnapshot = () => {
    if (!historyPushed) {
      usePosStore.getState().pushCartHistory(activeMode);
      historyPushed = true;
    }
  };

  for (const delta of validDeltas) {
    if (delta.action === "undo") {
      const reverted = usePosStore.getState().undoCartMutation(activeMode);
      if (!reverted) {
        usePosStore.getState().addToast({
          type: "info",
          title: "Nothing to Undo",
          message: "No previous cart change to revert.",
        });
      }
      continue;
    }

    const currentCart = usePosStore.getState().cartsByMode[activeMode] || [];

    // 1. Handle 'remove': delete the line for delta.sku_id, or show a toast if not in cart
    if (delta.action === "remove") {
      const exists = delta.sku_id
        ? currentCart.some((it) => it.sku_id === delta.sku_id)
        : false;
      if (!exists) {
        usePosStore.getState().addToast({
          type: "info",
          title: "Item Not in Cart",
          message: `${delta.sku_name || delta.sku_id || "Item"} is not in the cart.`,
        });
        continue;
      }
      ensureHistorySnapshot();
      usePosStore.getState().removeCartItem(delta.sku_id, activeMode);
      continue;
    }

    // 2. Explicit delta mode: 'set' vs 'increment'
    const effectiveMode: "set" | "increment" =
      delta.mode ?? (delta.action === "update" ? "set" : "increment");

    const existingIdx = currentCart.findIndex(
      (it) =>
        it.sku_id === delta.sku_id &&
        (!delta.batch_no || !it.batch_no || it.batch_no === delta.batch_no)
    );

    if (effectiveMode === "set" || delta.action === "update") {
      ensureHistorySnapshot();
      if (delta.qty_input <= 0) {
        if (existingIdx >= 0) {
          usePosStore.getState().removeCartItem(delta.sku_id, activeMode);
        }
        continue;
      }
      const nextItem = buildCartItemFromDelta(delta, activeMode);
      if (existingIdx >= 0) {
        const updated = [...currentCart];
        updated[existingIdx] = {
          ...updated[existingIdx],
          ...nextItem,
        };
        usePosStore.getState().setCartForMode(activeMode, updated);
      } else {
        usePosStore.getState().setCartForMode(activeMode, [...currentCart, nextItem]);
      }
      continue;
    }

    // effectiveMode === "increment" (action === "add")
    ensureHistorySnapshot();
    if (existingIdx >= 0) {
      const existing = currentCart[existingIdx];
      const mergedQty = Math.round((existing.qty + delta.qty_input) * 1000) / 1000;
      const mergedUnit = existing.unit || delta.unit_input;

      let repricedUnitPrice = delta.unit_price_paise;
      let repricedLineTotal =
        existing.unit === delta.unit_input
          ? existing.line_total_paise + delta.line_total_paise
          : delta.line_total_paise;

      if (!isOffline) {
        try {
          const repriceRes = await apiClient.post<VoiceRepriceResponse>(
            "/api/v1/voice/reprice",
            {
              mode: activeMode,
              sku_id: delta.sku_id,
              qty: mergedQty,
              unit: mergedUnit,
            }
          );
          if (repriceRes.data) {
            repricedUnitPrice = repriceRes.data.unit_price_paise;
            repricedLineTotal = repriceRes.data.line_total_paise;
          }
        } catch {
          // Offline/network fallback already avoids multiplying stale existing.unit_price_paise
        }
      }

      const updated = [...currentCart];
      updated[existingIdx] = {
        ...existing,
        qty: mergedQty,
        unit: mergedUnit,
        unit_price_paise: repricedUnitPrice,
        line_total_paise: repricedLineTotal,
        confidence: delta.confidence,
      };
      usePosStore.getState().setCartForMode(activeMode, updated);
    } else {
      const newItem = buildCartItemFromDelta(delta, activeMode);
      usePosStore.getState().setCartForMode(activeMode, [...currentCart, newItem]);
    }
  }
}

export function CheckoutPosContent({
  mode: propMode,
  offlineMode: propOffline,
}: CheckoutPosContentProps = {}) {
  const storeMode = usePosStore((state) => state.activeMode);
  const activeMode = propMode ?? storeMode;
  const setActiveMode = usePosStore((state) => state.setActiveMode);

  const cartsByMode = usePosStore((state) => state.cartsByMode);
  const cartItems = cartsByMode[activeMode] || [];
  const addCartItem = usePosStore((state) => state.addCartItem);
  const updateCartItemQty = usePosStore((state) => state.updateCartItemQty);
  const removeCartItem = usePosStore((state) => state.removeCartItem);
  const clearCart = usePosStore((state) => state.clearCart);
  const setCartForMode = usePosStore((state) => state.setCartForMode);

  const paymentMode = usePosStore((state) => state.paymentMode);
  const setPaymentMode = usePosStore((state) => state.setPaymentMode);
  const selectedCustomerId = usePosStore((state) => state.selectedCustomerId);
  const setSelectedCustomerId = usePosStore((state) => state.setSelectedCustomerId);

  const pendingClarification = usePosStore((state) => state.pendingClarification) as VoiceClarification | null;
  const setPendingClarification = usePosStore((state) => state.setPendingClarification);
  const pendingSubstitute = usePosStore((state) => state.pendingSubstitute) as SaltSubstituteOption | null;
  const setPendingSubstitute = usePosStore((state) => state.setPendingSubstitute);

  const toastCheckout = usePosStore((state) => state.toastCheckout);
  const addToast = usePosStore((state) => state.addToast);
  const refreshPendingCount = usePosStore((state) => state.refreshPendingCount);

  const storeOfflineMode = usePosStore((state) => state.offlineMode);
  const isOffline = propOffline ?? storeOfflineMode;

  const shopName = useAuthStore((state) => state.shopName);
  const counterLabel = useAuthStore((state) => state.counterLabel);
  const deviceKey = useAuthStore((state) => state.deviceKey);
  const storeProfile = useAuthStore((state) => state.storeProfile);
  const storeId = useAuthStore((state) => state.storeId);

  const [track, setTrack] = React.useState<ReceiptTrack>("gst_pakka");
  const [customerNameMode, setCustomerNameMode] = React.useState<CustomerNameMode>("random");
  const [walkInCustomerName, setWalkInCustomerName] = React.useState<string>("");
  const [randomCustomer, setRandomCustomer] = React.useState<GeneratedIndianCustomer | null>(null);

  const rollNextRandomCustomer = React.useCallback(() => {
    setRandomCustomer((prev) => {
      let next = pickRandomIndianName();
      if (prev && (next.fullName === prev.fullName || next.customerId === prev.customerId)) {
        next = pickRandomIndianName();
      }
      return next;
    });
  }, []);

  React.useEffect(() => {
    setRandomCustomer((prev) => prev ?? pickRandomIndianName());
  }, []);
  const [customers, setCustomers] = React.useState<CustomerOption[]>(() =>
    isDemoMode()
      ? [
          {
            customer_id: DEMO_CUSTOMER.customer_id,
            name: DEMO_CUSTOMER.name,
            phone: DEMO_CUSTOMER.phone,
            balance_paise: DEMO_CUSTOMER.due_paise,
          },
        ]
      : []
  );
  const [showSetup, setShowSetup] = React.useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = React.useState<boolean>(false);
  const [lastReceipt, setLastReceipt] = React.useState<CheckoutReceiptResponse | null>(null);

  const isSubmittingRef = React.useRef<boolean>(false);
  const clientReceiptIdRef = React.useRef<string | null>(null);

  // Fetch Khata customers for Udhaar selection (Hybrid: cached Dexie first, then online authoritative)
  React.useEffect(() => {
    let mounted = true;
    async function loadCustomers() {
      try {
        const cached = await getCachedCustomers();
        if (mounted && cached && cached.length > 0) {
          setCustomers(cached as unknown as CustomerOption[]);
        }
      } catch {
        // Dexie load fallback
      }

      try {
        const res = await apiClient.get<{ customers: CustomerOption[] }>("/api/v1/khata/customers");
        if (mounted && Array.isArray(res.data?.customers)) {
          setCustomers(res.data.customers);
          await replaceCachedCustomers(res.data.customers as any);
        }
      } catch {
        // Keep existing cached list
      }
    }
    loadCustomers();
    return () => {
      mounted = false;
    };
  }, []);

  // Handle Voice Parse Response
  const handleVoiceParsed = React.useCallback(
    async (response: VoiceParseResponse) => {
      await applyVoiceParsedResponse({
        response,
        activeMode,
        customers,
        isOffline,
      });

      if (
        (response.deltas || []).length === 0 &&
        !response.clarification &&
        !response.salt_substitute &&
        response.tts_reply_hi
      ) {
        usePosStore.getState().addToast({
          type: "error",
          title: "Product Not in Inventory",
          message: response.tts_reply_hi,
        });
      }
    },
    [activeMode, customers, isOffline]
  );

  const {
    isListening,
    isProcessing,
    transcript,
    toggleListening,
    parseTranscript,
    handleChipClick,
    engineMode,
    isOfflineFallback,
    latencyMs,
    rmsLevel,
    audioStatus,
    error: voiceError,
    isAiDeepListening,
    startAiDeepListen,
    stopAiDeepListen,
    lastAudioUrl,
    replayLastAudio,
    lastParsed,
    confidenceTier,
    retailIntent,
    needsAiConfirmation,
    confirmRetryWithAi,
    updateParsedQty,
    removeParsedDelta,
    changeParsedIntent,
    clearParsedCustomer,
    parseLocalFirst,
  } = useHybridVoice({
    mode: activeMode,
    onParsed: handleVoiceParsed,
    contextualStrings: customers.map((c) => c.name).slice(0, 20),
  });

  const showOfflineBadge = isOfflineFallback || isOffline;

  const handleSelectClarification = (option: VoiceClarificationOption) => {
    if (option.customer_id || option.sku_id.startsWith("CUSTOMER:")) {
      const custId = option.customer_id || option.sku_id.replace(/^CUSTOMER:/, "");
      setSelectedCustomerId(custId);
      setPaymentMode("udhaar");
      setPendingClarification(null);
      addToast({
        type: "info",
        title: "Customer Selected",
        message: `Selected ${option.label} for Udhaar.`,
      });
      return;
    }

    const newItem: CartItem = {
      sku_id: option.sku_id,
      sku_name: `Havells MCB (${option.label || option.rating})`,
      qty: 1,
      unit: "pcs",
      unit_price_paise: option.mrp_paise || 18500,
      line_total_paise: option.mrp_paise || 18500,
      mode: "electrical",
      warranty_months: 24,
      confidence: 0.99,
    };

    usePosStore.getState().pushCartHistory(activeMode);
    addCartItem(newItem, activeMode);
    setPendingClarification(null);

    addToast({
      type: "info",
      title: "Specification Clarified",
      message: `Added ${newItem.sku_name} to basket.`,
    });
  };

  const handleAcceptSubstitute = (sub: SaltSubstituteOption) => {
    const newItem: CartItem = {
      sku_id: sub.substitute_sku_id,
      sku_name: sub.substitute_name,
      qty: 1,
      unit: "strip",
      unit_price_paise: sub.mrp_paise,
      line_total_paise: sub.mrp_paise,
      mode: "medical",
      schedule_class: "OTC",
      confidence: 1.0,
    };

    addCartItem(newItem, activeMode);
    setPendingSubstitute(null);

    addToast({
      type: "info",
      title: "Substitute Accepted",
      message: `Added ${sub.substitute_name} (1 strip) - Bio-equivalent paracetamol.`,
    });
  };

  const handleUpdateQty = (skuId: string, delta: number) => {
    updateCartItemQty(skuId, delta, activeMode);
  };

  const handleVoidItem = (skuId: string) => {
    removeCartItem(skuId, activeMode);
  };

  const handleClearCart = () => {
    clearCart(activeMode);
    clientReceiptIdRef.current = null;
    setWalkInCustomerName("");
    rollNextRandomCustomer();
  };

  const enqueueOfflineCheckout = async (clientReceiptId: string, payload: CheckoutCommitPayload) => {
    const selectedCust = customers.find((c) => c.customer_id === selectedCustomerId);
    const estSubtotal = cartItems.reduce((acc, it) => acc + it.line_total_paise, 0);
    const resolvedCustomerName =
      paymentMode === "udhaar"
        ? selectedCust?.name
        : payload.customer_name || undefined;

    await savePendingReceipt({
      receipt_id: clientReceiptId,
      client_receipt_id: clientReceiptId,
      store_id: storeId || undefined,
      store_name: shopName || undefined,
      device_key: deviceKey || undefined,
      mode: activeMode,
      track,
      payment_mode: paymentMode,
      customer_id: payload.customer_id,
      customer_name: resolvedCustomerName,
      items: payload.items,
      subtotal_paise: estSubtotal,
      gst_paise: 0,
      total_paise: estSubtotal,
      prev_due_paise: selectedCust?.balance_paise ?? 0,
      new_due_paise: (selectedCust?.balance_paise ?? 0) + (paymentMode === "udhaar" ? estSubtotal : 0),
    });

    await decrementLocalStock(
      cartItems.map((it) => ({ sku_id: it.sku_id, qty: it.qty }))
    );

    // Hybrid update: keep local Dexie customer balance in sync during offline checkout
    if (payload.customer_id && paymentMode === "udhaar") {
      const nextBal = (selectedCust?.balance_paise ?? 0) + estSubtotal;
      try {
        await updateLocalCustomerBalance(
          payload.customer_id,
          nextBal,
          `Udhaar Checkout: ₹${(estSubtotal / 100).toFixed(2)} (offline)`
        );
      } catch {
        // Ignore offline balance update error
      }
    }

    await refreshPendingCount();
    clearCart(activeMode);
    clientReceiptIdRef.current = null;
    setWalkInCustomerName("");
    rollNextRandomCustomer();

    const localReceipt: CheckoutReceiptResponse = {
      receipt_id: clientReceiptId,
      store_name: shopName || "VyaparVoice POS",
      device_key: deviceKey || "EDL-POS-JAIPUR-04",
      mode: activeMode,
      track: (track as string) === "kaccha_ledger" ? "estimate" : track,
      payment_mode: paymentMode,
      customer_name: resolvedCustomerName || (paymentMode === "udhaar" ? "Khata Customer" : null),
      items: cartItems.map((it) => ({
        sku_id: it.sku_id,
        sku_name: it.sku_name,
        qty: it.qty,
        unit: it.unit,
        unit_price_paise: it.unit_price_paise,
        line_total_paise: it.line_total_paise,
        batch_no: it.batch_no,
      })),
      subtotal_paise: estSubtotal,
      gst_paise: 0,
      total_paise: estSubtotal,
      prev_due_paise: selectedCust?.balance_paise ?? 0,
      new_due_paise: (selectedCust?.balance_paise ?? 0) + (paymentMode === "udhaar" ? estSubtotal : 0),
      ledger_seq_id: 0,
      event_hash: "offline-pending",
      prev_hash: "offline",
      created_at: new Date().toISOString(),
      short_hash: clientReceiptId.slice(-8),
    };

    setLastReceipt(localReceipt);
    triggerAutoSync(500);

    addToast({
      type: "offline",
      title: "Saved offline, will sync",
      message: "Saved offline, will sync",
    });
  };

  // Checkout transaction commit (E8, Fixes 17 & 18)
  const handleCommitCheckout = async () => {
    if (isSubmittingRef.current) return;
    if (cartItems.length === 0) return;
    if (paymentMode === "udhaar" && !selectedCustomerId) {
      addToast({
        type: "error",
        title: "Customer Required",
        message: "Please select a Khata customer for Udhaar checkout.",
      });
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    // Verify cart items exist and are in stock in local synced inventory (when cached)
    try {
      const cachedSkus = await dexieDb.skus.toArray();
      if (cachedSkus && cachedSkus.length > 0) {
        for (const item of cartItems) {
          const sku = cachedSkus.find((s) => s.sku_id === item.sku_id);
          if (!sku || sku.stock_base_qty <= 0) {
            addToast({
              type: "error",
              title: "Product Not in Inventory",
              message: `${item.sku_name || item.sku_id} is not available in store inventory. Bill cannot be generated.`,
            });
            isSubmittingRef.current = false;
            setIsSubmitting(false);
            return;
          }
        }
      }
    } catch {
      // Dexie unavailable in SSR/tests
    }

    if (!clientReceiptIdRef.current) {
      clientReceiptIdRef.current = generateClientReceiptId();
    }
    const clientReceiptId = clientReceiptIdRef.current;

    const mappedItems: CheckoutItem[] = cartItems.map((it) => ({
      sku_id: it.sku_id,
      qty: it.qty,
      unit: it.unit,
      ...(it.batch_no ? { batch_no: it.batch_no } : {}),
    }));

    const activeRandom = randomCustomer ?? pickRandomIndianName();
    const trimmedWalkIn = walkInCustomerName.trim();
    const resolvedNonUdhaarName =
      customerNameMode === "manual" && trimmedWalkIn.length > 0
        ? trimmedWalkIn
        : activeRandom.formattedNameWithId;

    const payload: CheckoutCommitPayload = {
      mode: activeMode,
      payment_mode: paymentMode,
      track,
      client_receipt_id: clientReceiptId,
      ...(paymentMode === "udhaar" && selectedCustomerId
        ? { customer_id: selectedCustomerId }
        : { customer_name: resolvedNonUdhaarName }),
      items: mappedItems,
    };

    try {
      if (isOffline) {
        await enqueueOfflineCheckout(clientReceiptId, payload);
        return;
      }

      const response = await apiClient.post<CheckoutReceiptResponse>(
        "/api/v1/checkout/commit",
        payload
      );
      const receipt = response.data;

      toastCheckout({
        customerName: receipt.customer_name ?? undefined,
        totalPaise: receipt.total_paise,
        paymentMode: `${receipt.payment_mode.toUpperCase()}${receipt.short_hash ? ` • #${receipt.short_hash}` : ""}`,
      });

      setLastReceipt(receipt);
      clearCart(activeMode);
      clientReceiptIdRef.current = null;
      setWalkInCustomerName("");
      rollNextRandomCustomer();

      // Hybrid model: asynchronously update local Dexie stock & customer balance to match server
      void (async () => {
        try {
          await decrementLocalStock(
            mappedItems.map((it) => ({ sku_id: it.sku_id, qty: it.qty }))
          );
          if (payload.customer_id && typeof receipt.new_due_paise === "number") {
            await updateLocalCustomerBalance(
              payload.customer_id,
              receipt.new_due_paise,
              `Bill #${receipt.short_hash || receipt.receipt_id}`,
              receipt.created_at
            );
          }
        } catch {
          // Dexie caching non-blocking
        }
      })();
    } catch (err) {
      const isAuthError = err instanceof ApiError && err.status === 401;
      const isNetworkFailure =
        isAuthError ||
        (err instanceof ApiError && err.isNetworkError) ||
        err instanceof TypeError ||
        (err instanceof Error && /network|fetch|offline/i.test(err.message));

      if (isAuthError) {
        if (typeof window !== "undefined" && window.localStorage) {
          localStorage.removeItem("vyaparvoice_token");
        }
      }

      if (isNetworkFailure) {
        try {
          await enqueueOfflineCheckout(clientReceiptId, payload);
          if (isAuthError) {
            addToast({
              type: "info",
              title: "Session Reset (Offline Fallback)",
              message: "Session token was stale. Bill saved locally to Dexie and will sync automatically.",
            });
          }
        } catch (queueErr) {
          addToast({
            type: "error",
            title: "Offline Save Failed",
            message: queueErr instanceof Error ? queueErr.message : "Could not queue receipt locally.",
          });
        }
      } else {
        // 4xx / application error: preserve cart & client_receipt_id, show server error
        const message =
          err instanceof Error ? err.message : "Checkout failed. Please review your cart.";
        addToast({
          type: "error",
          title: "Checkout Error",
          message,
        });
      }
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full min-h-dvh flex flex-col bg-background text-text relative select-none">
      {/* Toast Notification Container */}
      <ToastHost />

      {/* Global Top Status Bar */}
      <TopStatusBar
        shopName={shopName || undefined}
        counterLabel={counterLabel || undefined}
        deviceKey={deviceKey || undefined}
        onOpenSettings={() => setShowSetup(true)}
      />

      {/* Main Single-Column Mobile-First Frame */}
      <main className="w-full max-w-md mx-auto px-3 sm:px-4 flex flex-col gap-3 pt-3 flex-1">
        {/* Live Speech Parser Status & Offline Badge Strip */}
        <section
          aria-label="Live Speech Parser State"
          className="w-full bg-surface text-text rounded-md shadow-sm border border-text/10 p-3 flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span
                  className={cn(
                    "animate-ping absolute inline-flex h-full w-full rounded-full opacity-75",
                    isListening ? "bg-accent" : isProcessing ? "bg-primary" : "bg-secondary"
                  )}
                />
                <span
                  className={cn(
                    "relative inline-flex rounded-full h-2 w-2",
                    isListening ? "bg-accent" : isProcessing ? "bg-primary" : "bg-secondary"
                  )}
                />
              </span>
              <span className="font-mono text-xs uppercase font-bold text-secondary tracking-wider">
                Live Speech Parser
              </span>
              {isProcessing && (
                <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-mono text-[10px] font-semibold">
                  Analyzing voice...
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {showOfflineBadge && (
                <span
                  data-testid="offline-badge"
                  className="px-2 py-0.5 rounded-full bg-error/15 text-error font-mono text-[10px] font-bold border border-error/30"
                >
                  Offline Fallback (Local Queue)
                </span>
              )}

              <span className="px-2 py-0.5 rounded-full bg-text/5 text-text/70 font-mono text-[10px]">
                {`Barge-in (${latencyMs}ms)`}
              </span>
            </div>
          </div>

          {/* Transcript Display */}
          <div className="flex items-center gap-2 pt-0.5">
            <div className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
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
                  d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 100-6 3 3 0 000 6z"
                />
              </svg>
            </div>
            <p className="font-base text-sm text-text leading-snug truncate">
              {isProcessing ? (
                <span className="text-primary font-medium">Analyzing voice...</span>
              ) : transcript ? (
                <span>{`"${transcript}"`}</span>
              ) : (
                <span className="text-text/60 italic">
                  Tap the mic orb or speak to add items...
                </span>
              )}
            </p>
          </div>
        </section>

        {/* 2PC Clarification Card */}
        {pendingClarification && (
          <ClarificationCard
            clarification={pendingClarification}
            onSelectOption={handleSelectClarification}
            onDismiss={() => setPendingClarification(null)}
          />
        )}

        {/* Salt Substitute Card */}
        {pendingSubstitute && (
          <SaltSubstituteCard
            saltSubstitute={pendingSubstitute}
            onAccept={handleAcceptSubstitute}
            onSkip={() => setPendingSubstitute(null)}
          />
        )}

        {/* Checkout Cart */}
        <CheckoutCart
          items={cartItems}
          mode={activeMode}
          customers={customers}
          selectedCustomerId={selectedCustomerId}
          onSelectCustomerId={setSelectedCustomerId}
          customerNameMode={customerNameMode}
          onChangeCustomerNameMode={setCustomerNameMode}
          walkInCustomerName={walkInCustomerName}
          onChangeWalkInCustomerName={setWalkInCustomerName}
          randomCustomer={randomCustomer}
          paymentMode={paymentMode}
          track={track}
          onSelectTrack={setTrack}
          isSubmitting={isSubmitting}
          onUpdateQty={handleUpdateQty}
          onVoidItem={handleVoidItem}
          onClearCart={handleClearCart}
          onSelectPaymentMode={setPaymentMode}
          onCheckout={handleCommitCheckout}
        />
      </main>

      {/* Voice Orb Dock */}
      <VoiceOrbDock
        isListening={isListening}
        isProcessing={isProcessing}
        transcript={transcript}
        mode={activeMode}
        error={voiceError}
        rmsLevel={rmsLevel}
        audioStatus={audioStatus}
        engineMode={engineMode}
        isAiDeepListening={isAiDeepListening}
        onAiDeepListen={() => {
          if (isAiDeepListening) {
            void stopAiDeepListen();
          } else {
            void startAiDeepListen();
          }
        }}
        lastAudioUrl={lastAudioUrl}
        onReplayLastAudio={replayLastAudio}
        parsedChips={
          lastParsed || needsAiConfirmation
            ? {
                deltas: lastParsed?.deltas || [],
                customerName: lastParsed?.customer_name,
                retailIntent,
                confidenceTier,
                onUpdateQty: updateParsedQty,
                onRemoveDelta: removeParsedDelta,
                onChangeIntent: changeParsedIntent,
                onClearCustomer: clearParsedCustomer,
                onRetryWithAi: needsAiConfirmation
                  ? () => void confirmRetryWithAi()
                  : undefined,
              }
            : null
        }
        onChipClick={(chip) => handleChipClick(chip, cartItems)}
        onSubmitTranscript={(text) => void parseLocalFirst(text)}
        onToggleListening={toggleListening}
      />

      {/* Bottom Tab Navigation */}
      <BottomTabNav activeTab="pos" />

      {/* Store Setup Modal */}
      <StoreSetupModal
        open={showSetup}
        onClose={() => setShowSetup(false)}
        onSaved={() => {
          const updatedProfile = useAuthStore.getState().storeProfile;
          if (updatedProfile) {
            setActiveMode(updatedProfile.primary_mode);
          }
        }}
      />

      {/* Server Receipt Modal (Fix 17: uses authoritative server receipt) */}
      <Modal
        open={!!lastReceipt}
        onClose={() => setLastReceipt(null)}
        title="Receipt Confirmed"
        description={
          lastReceipt?.short_hash
            ? `Ledger Hash #${lastReceipt.short_hash}`
            : undefined
        }
      >
        {lastReceipt && (
          <ThermalReceiptCard
            autoPrint={true}
            receiptId={lastReceipt.receipt_id}
            storeName={lastReceipt.store_name}
            deviceKey={lastReceipt.device_key}
            gstin={storeProfile?.gstin}
            fssaiNo={storeProfile?.fssai_no}
            drugLicenseNo={storeProfile?.drug_license_no}
            bisId={storeProfile?.bis_id}
            customerName={lastReceipt.customer_name || "Walk-in Customer"}
            paymentMode={lastReceipt.payment_mode}
            gstPaise={lastReceipt.gst_paise}
            items={(lastReceipt.items || []).map((it: any) => ({
              name: it.sku_name || it.name || it.sku_id,
              hsn: it.hsn,
              batch: it.batch_no || it.batch,
              qty_display: it.qty_display || `${it.qty} ${it.unit || ""}`.trim(),
              amount_paise: it.line_total_paise ?? it.amount_paise ?? 0,
            }))}
            subtotalPaise={lastReceipt.subtotal_paise}
            prevDuePaise={lastReceipt.prev_due_paise}
            todayBillPaise={lastReceipt.total_paise}
            totalDuePaise={lastReceipt.new_due_paise}
            ledgerSeqId={lastReceipt.ledger_seq_id}
            eventHash={lastReceipt.event_hash}
            createdAt={lastReceipt.created_at}
            initialTrack={lastReceipt.track === "estimate" ? "estimate" : "gst_pakka"}
          />
        )}
      </Modal>
    </div>
  );
}

export default CheckoutPosContent;
