import { create } from "zustand";
import { getPendingCount, type PaymentMode, type StoreMode } from "@/lib/dexieDb";
import { getInitialCartsByMode, type CartItem } from "@/lib/demoFixtures";

export type { CartItem, PaymentMode, StoreMode };
export type NavTab = "pos" | "stock" | "radar" | "bills" | "ledger";

export interface ToastItem {
  id: string;
  type: "checkout" | "ocr" | "return" | "offline" | "info" | "error";
  title?: string;
  message: string;
  duration?: number; // milliseconds
  timestamp: number;
}

export interface PosState {
  // Mode & Navigation
  activeMode: StoreMode;
  setActiveMode: (mode: StoreMode) => void;
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;

  // Per-Store-Mode Carts (Fix 20: preserves carts across mode switches)
  cartsByMode: Record<StoreMode, CartItem[]>;
  cartHistoryByMode: Record<StoreMode, CartItem[][]>;
  setCartForMode: (mode: StoreMode, items: CartItem[]) => void;
  pushCartHistory: (mode?: StoreMode) => void;
  undoCartMutation: (mode?: StoreMode) => boolean;
  addCartItem: (item: CartItem, mode?: StoreMode) => void;
  updateCartItemQty: (skuId: string, delta: number, mode?: StoreMode) => void;
  removeCartItem: (skuId: string, mode?: StoreMode) => void;
  clearCart: (mode?: StoreMode) => void;

  // Checkout Session State (Fix 20: clean initial defaults)
  paymentMode: PaymentMode;
  setPaymentMode: (mode: PaymentMode) => void;
  selectedCustomerId: string | undefined;
  setSelectedCustomerId: (customerId: string | undefined) => void;
  pendingClarification: unknown | null;
  setPendingClarification: (clarification: unknown | null) => void;
  pendingSubstitute: unknown | null;
  setPendingSubstitute: (substitute: unknown | null) => void;
  resetPosSession: (mode?: StoreMode) => void;

  // Voice Interaction
  isListening: boolean;
  setIsListening: (listening: boolean) => void;
  toggleListening: () => void;
  transcript: string;
  setTranscript: (transcript: string) => void;
  activeChip: string | null;
  setActiveChip: (chip: string | null) => void;

  // Offline Degradation & Sync Queue (Fix 18)
  offlineMode: boolean;
  setOfflineMode: (offline: boolean) => void;
  syncPendingCount: number;
  setSyncPendingCount: (count: number) => void;
  lastSyncError: string | null;
  setLastSyncError: (error: string | null) => void;
  refreshPendingCount: () => Promise<number>;

  // Companion TOASTS
  toasts: ToastItem[];
  addToast: (toast: Omit<ToastItem, "id" | "timestamp">) => string;
  removeToast: (id: string) => void;
  clearToasts: () => void;

  // Specialized Companion Toast Triggers
  toastCheckout: (params: { customerName?: string; totalPaise: number; paymentMode?: string }) => void;
  toastOcr: (params: { invoiceNo?: string; editNote?: string; totalPaise: number }) => void;
  toastReturn: (params: { skuName: string; batchNo?: string }) => void;
  toastOffline: (params?: { message?: string }) => void;
}

function getInitialOfflineMode(): boolean {
  if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
    return !navigator.onLine;
  }
  return false;
}

export const usePosStore = create<PosState>((set, get) => ({
  activeMode: "kirana",
  setActiveMode: (mode: StoreMode) => set({ activeMode: mode }),

  activeTab: "pos",
  setActiveTab: (tab: NavTab) => set({ activeTab: tab }),

  cartsByMode: getInitialCartsByMode(),
  cartHistoryByMode: { kirana: [], medical: [], electrical: [] },
  setCartForMode: (mode, items) =>
    set((state) => ({
      cartsByMode: {
        ...state.cartsByMode,
        [mode]: items,
      },
    })),

  pushCartHistory: (mode) => {
    const targetMode = mode ?? get().activeMode;
    set((state) => {
      const snapshot = (state.cartsByMode[targetMode] || []).map((it) => ({ ...it }));
      const prevHistory = state.cartHistoryByMode[targetMode] || [];
      return {
        cartHistoryByMode: {
          ...state.cartHistoryByMode,
          [targetMode]: [...prevHistory, snapshot],
        },
      };
    });
  },

  undoCartMutation: (mode) => {
    const targetMode = mode ?? get().activeMode;
    const history = get().cartHistoryByMode[targetMode] || [];
    if (history.length === 0) {
      return false;
    }
    const previousCart = history[history.length - 1];
    set((state) => ({
      cartsByMode: {
        ...state.cartsByMode,
        [targetMode]: previousCart,
      },
      cartHistoryByMode: {
        ...state.cartHistoryByMode,
        [targetMode]: (state.cartHistoryByMode[targetMode] || []).slice(0, -1),
      },
    }));
    return true;
  },

  addCartItem: (item, mode) => {
    const targetMode = mode ?? get().activeMode;
    set((state) => {
      const existingList = state.cartsByMode[targetMode] || [];
      const existingIdx = existingList.findIndex(
        (it) => it.sku_id === item.sku_id && (it.batch_no || "") === (item.batch_no || "")
      );
      if (existingIdx >= 0) {
        const updated = [...existingList];
        const prev = updated[existingIdx];
        const nextQty = prev.qty + item.qty;
        updated[existingIdx] = {
          ...prev,
          qty: nextQty,
          line_total_paise: Math.round(nextQty * prev.unit_price_paise),
        };
        return { cartsByMode: { ...state.cartsByMode, [targetMode]: updated } };
      }
      return {
        cartsByMode: {
          ...state.cartsByMode,
          [targetMode]: [...existingList, { ...item, mode: targetMode }],
        },
      };
    });
  },

  updateCartItemQty: (skuId, delta, mode) => {
    const targetMode = mode ?? get().activeMode;
    set((state) => {
      const existingList = state.cartsByMode[targetMode] || [];
      const updated = existingList
        .map((it) => {
          if (it.sku_id !== skuId) return it;
          const nextQty = Math.round((it.qty + delta) * 1000) / 1000;
          if (nextQty <= 0) return null;
          return {
            ...it,
            qty: nextQty,
            line_total_paise: Math.round(nextQty * it.unit_price_paise),
          };
        })
        .filter((it): it is CartItem => it !== null);
      return { cartsByMode: { ...state.cartsByMode, [targetMode]: updated } };
    });
  },

  removeCartItem: (skuId, mode) => {
    const targetMode = mode ?? get().activeMode;
    set((state) => ({
      cartsByMode: {
        ...state.cartsByMode,
        [targetMode]: (state.cartsByMode[targetMode] || []).filter((it) => it.sku_id !== skuId),
      },
    }));
  },

  clearCart: (mode) => {
    const targetMode = mode ?? get().activeMode;
    set((state) => ({
      cartsByMode: {
        ...state.cartsByMode,
        [targetMode]: [],
      },
    }));
  },

  paymentMode: "cash",
  setPaymentMode: (paymentMode) => set({ paymentMode }),
  selectedCustomerId: undefined,
  setSelectedCustomerId: (selectedCustomerId) => set({ selectedCustomerId }),
  pendingClarification: null,
  setPendingClarification: (pendingClarification) => set({ pendingClarification }),
  pendingSubstitute: null,
  setPendingSubstitute: (pendingSubstitute) => set({ pendingSubstitute }),
  resetPosSession: (mode) => {
    const targetMode = mode ?? get().activeMode;
    set((state) => ({
      cartsByMode: {
        ...state.cartsByMode,
        [targetMode]: [],
      },
      cartHistoryByMode: {
        ...state.cartHistoryByMode,
        [targetMode]: [],
      },
      paymentMode: "cash",
      selectedCustomerId: undefined,
      pendingClarification: null,
      pendingSubstitute: null,
    }));
  },

  isListening: false,
  setIsListening: (listening: boolean) => set({ isListening: listening }),
  toggleListening: () => set((state) => ({ isListening: !state.isListening })),

  transcript: "",
  setTranscript: (transcript: string) => set({ transcript }),

  activeChip: null,
  setActiveChip: (chip: string | null) => set({ activeChip: chip }),

  offlineMode: getInitialOfflineMode(),
  setOfflineMode: (offline: boolean) => set({ offlineMode: offline }),
  syncPendingCount: 0,
  setSyncPendingCount: (syncPendingCount: number) => set({ syncPendingCount }),
  lastSyncError: null,
  setLastSyncError: (lastSyncError: string | null) => set({ lastSyncError }),
  refreshPendingCount: async () => {
    try {
      const count = await getPendingCount();
      set({ syncPendingCount: count });
      return count;
    } catch {
      return get().syncPendingCount;
    }
  },

  toasts: [],
  addToast: (toast) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const newToast: ToastItem = {
      ...toast,
      id,
      duration: toast.duration ?? 4000,
      timestamp: Date.now(),
    };
    set((state) => ({ toasts: [...state.toasts, newToast] }));
    return id;
  },
  removeToast: (id: string) => {
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },
  clearToasts: () => set({ toasts: [] }),

  // Companion TOAST implementations
  toastCheckout: ({ customerName, totalPaise, paymentMode = "Cash" }) => {
    const formattedAmount = (totalPaise / 100).toLocaleString("en-IN", {
      maximumFractionDigits: 2,
    });
    const customerPrefix = customerName ? `${customerName} - ` : "";
    get().addToast({
      type: "checkout",
      title: "Hinglish Checkout Confirmed",
      message: `Bill generated: ${customerPrefix}₹${formattedAmount} (${paymentMode})`,
      duration: 4000,
    });
  },

  toastOcr: ({ invoiceNo, editNote, totalPaise }) => {
    const note =
      editNote ||
      `Voice Edit Applied: Parle-G 80g 8 Peti (-Rs 480 -> Rs ${(totalPaise / 100).toLocaleString("en-IN")})`;
    const prefix = invoiceNo ? `${invoiceNo}: ` : "";
    get().addToast({
      type: "ocr",
      title: "OCR Restock Verified",
      message: `${prefix}${note}`,
      duration: 4500,
    });
  },

  toastReturn: ({ skuName, batchNo }) => {
    const batchSuffix = batchNo ? ` (Batch ${batchNo})` : "";
    get().addToast({
      type: "return",
      title: "Return Marked",
      message: `Return marked: ${skuName}${batchSuffix} - Expiry alert cleared`,
      duration: 4000,
    });
  },

  toastOffline: (params) => {
    const message = params?.message || "100% Offline SQLite Auth - Zero Lag (Edge Mode Active)";
    get().addToast({
      type: "offline",
      title: "Offline Degradation Active",
      message,
      duration: 5000,
    });
  },
}));
