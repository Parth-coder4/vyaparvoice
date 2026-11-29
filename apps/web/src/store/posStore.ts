import { create } from "zustand";
import type { StoreMode } from "@/lib/dexieDb";

export type { StoreMode };
export type NavTab = "pos" | "stock" | "radar" | "ledger";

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

  // Voice Interaction
  isListening: boolean;
  setIsListening: (listening: boolean) => void;
  toggleListening: () => void;
  transcript: string;
  setTranscript: (transcript: string) => void;
  activeChip: string | null;
  setActiveChip: (chip: string | null) => void;

  // Offline Degradation
  offlineMode: boolean;
  setOfflineMode: (offline: boolean) => void;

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

export const usePosStore = create<PosState>((set, get) => ({
  activeMode: "kirana",
  setActiveMode: (mode: StoreMode) => set({ activeMode: mode }),

  activeTab: "pos",
  setActiveTab: (tab: NavTab) => set({ activeTab: tab }),

  isListening: false,
  setIsListening: (listening: boolean) => set({ isListening: listening }),
  toggleListening: () => set((state) => ({ isListening: !state.isListening })),

  transcript: "",
  setTranscript: (transcript: string) => set({ transcript }),

  activeChip: null,
  setActiveChip: (chip: string | null) => set({ activeChip: chip }),

  offlineMode: false,
  setOfflineMode: (offline: boolean) => set({ offlineMode: offline }),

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
