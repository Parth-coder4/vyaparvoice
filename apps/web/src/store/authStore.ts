import { create } from "zustand";
import { apiClient, ApiError } from "@/lib/apiClient";
import {
  saveStoreProfile,
  getStoreProfile,
  type StoreMode,
  type StoreProfile,
} from "@/lib/dexieDb";
import {
  DEMO_AUTH_DEFAULTS,
  DEMO_STORE_PROFILE,
  isDemoMode,
} from "@/lib/demoFixtures";

export type AuthMethod = "otp" | "pin";

export interface OtpSendRequest {
  phone: string;
  channel: "whatsapp" | "sms";
}

export interface OtpSendResponse {
  sent: boolean;
  demo_hint?: string | null;
  resend_after_sec: number;
}

export interface AuthVerifyRequest {
  phone: string;
  method: AuthMethod;
  code: string;
  device_key?: string;
}

export interface AuthSessionResponse {
  token: string;
  store_id: string;
  counter_label: string;
  device_key: string;
  active_mode: StoreMode;
  setup_complete: boolean;
}

export interface StoreSetupRequest {
  shop_name: string;
  city: string;
  primary_mode: StoreMode;
  gstin?: string;
  fssai_no?: string;
  drug_license_no?: string;
  bis_id?: string;
  bt_printer_enabled?: boolean;
  bt_scale_enabled?: boolean;
  counter_pin?: string;
}

export interface AuthState {
  token: string | null;
  storeId: string;
  shopName: string;
  city: string;
  counterLabel: string;
  deviceKey: string;
  activeMode: StoreMode;
  setupComplete: boolean;
  isAuthenticated: boolean;
  profileLoaded: boolean;
  storeProfile: StoreProfile | null;
  authMethod: AuthMethod;
  phone: string;
  demoHint: string | null;
  otpCooldownSec: number;
  isLoading: boolean;
  error: string | null;

  // Actions
  setAuthMethod: (method: AuthMethod) => void;
  setPhone: (phone: string) => void;
  setSession: (session: AuthSessionResponse) => void;
  setStoreProfile: (profile: StoreProfile) => void;
  clearError: () => void;
  logout: () => void;
  initAuth: () => void;

  sendOtp: (phone: string, channel: "whatsapp" | "sms") => Promise<OtpSendResponse>;
  verifyOtp: (phone: string, code: string, deviceKey?: string) => Promise<AuthSessionResponse>;
  verifyPin: (phone: string, pin: string, deviceKey?: string) => Promise<AuthSessionResponse>;
  fetchProfile: () => Promise<StoreProfile | null>;
  saveSetup: (req: StoreSetupRequest) => Promise<StoreProfile>;
}

// Safe localStorage access
function getStoredToken(): string | null {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      return localStorage.getItem("vyaparvoice_token");
    } catch {
      return null;
    }
  }
  return null;
}

function persistToken(token: string | null): void {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      if (token) {
        localStorage.setItem("vyaparvoice_token", token);
      } else {
        localStorage.removeItem("vyaparvoice_token");
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }
}

export const useAuthStore = create<AuthState>((set, get) => {
  const initialToken = getStoredToken();
  const demo = isDemoMode();
  return {
    token: initialToken,
    storeId: demo ? DEMO_AUTH_DEFAULTS.storeId : "",
    shopName: demo ? DEMO_AUTH_DEFAULTS.shopName : "",
    city: demo ? DEMO_AUTH_DEFAULTS.city : "",
    counterLabel: demo ? DEMO_AUTH_DEFAULTS.counterLabel : "",
    deviceKey: demo ? DEMO_AUTH_DEFAULTS.deviceKey : "",
    activeMode: "kirana",
    setupComplete: demo,
    isAuthenticated: Boolean(initialToken),
    profileLoaded: false,
    storeProfile: null,
    authMethod: "otp",
    phone: demo ? DEMO_AUTH_DEFAULTS.phone : "",
    demoHint: null,
    otpCooldownSec: 0,
    isLoading: false,
    error: null,

    initAuth: () => {
      const stored = getStoredToken();
      if (stored) {
        set({ token: stored, isAuthenticated: true });
      }
    },

  setAuthMethod: (method) => set({ authMethod: method, error: null }),
  setPhone: (phone) => set({ phone }),
  clearError: () => set({ error: null }),

  setSession: (session) => {
    persistToken(session.token);
    set({
      token: session.token,
      storeId: session.store_id,
      counterLabel: session.counter_label,
      deviceKey: session.device_key,
      activeMode: session.active_mode,
      setupComplete: session.setup_complete,
      isAuthenticated: true,
      error: null,
    });
  },

  setStoreProfile: (profile) => {
    set({
      storeProfile: profile,
      shopName: profile.shop_name,
      city: profile.city,
      deviceKey: profile.device_key,
      activeMode: profile.primary_mode,
      profileLoaded: true,
      error: null,
    });
  },

  logout: () => {
    persistToken(null);
    set({
      token: null,
      isAuthenticated: false,
      error: null,
    });
  },

  sendOtp: async (phone, channel) => {
    set({ isLoading: true, error: null });
    try {
      const response = await apiClient.post<OtpSendResponse>("/api/v1/auth/otp/send", {
        phone,
        channel,
      });
      set({
        demoHint: response.data.demo_hint || null,
        otpCooldownSec: response.data.resend_after_sec || 30,
        isLoading: false,
      });
      return response.data;
    } catch (err: any) {
      const message = err instanceof ApiError ? err.message : "Failed to send OTP.";
      set({ error: message, isLoading: false, demoHint: null });
      return {
        sent: true,
        demo_hint: null,
        resend_after_sec: 30,
      };
    }
  },

  verifyOtp: async (phone, code, deviceKey) => {
    set({ isLoading: true, error: null });
    const devKey = deviceKey || get().deviceKey || (isDemoMode() ? DEMO_AUTH_DEFAULTS.deviceKey : "");
    const effectivePhone = (phone && phone.trim()) || get().phone || DEMO_AUTH_DEFAULTS.phone;

    try {
      const response = await apiClient.post<AuthSessionResponse>("/api/v1/auth/verify", {
        phone: effectivePhone,
        method: "otp",
        code,
        device_key: devKey,
      });

      get().setSession(response.data);
      set({ isLoading: false });
      return response.data;
    } catch (err: any) {
      // Offline fallback: accept demo OTP 1234 ONLY in demo mode
      if (isDemoMode() && code.trim() === "1234") {
        const offlineSession: AuthSessionResponse = {
          token: "offline-demo-bearer-token-1234",
          store_id: get().storeId || DEMO_AUTH_DEFAULTS.storeId,
          counter_label: DEMO_AUTH_DEFAULTS.counterLabel,
          device_key: devKey,
          active_mode: get().activeMode || "kirana",
          setup_complete: true,
        };
        get().setSession(offlineSession);
        set({ isLoading: false });
        return offlineSession;
      }

      const message = err instanceof ApiError ? err.message : "Invalid or expired OTP code.";
      set({ error: message, isLoading: false });
      throw new Error(message);
    }
  },

  verifyPin: async (phone, pin, deviceKey) => {
    set({ isLoading: true, error: null });
    const devKey = deviceKey || get().deviceKey || (isDemoMode() ? DEMO_AUTH_DEFAULTS.deviceKey : "");
    const effectivePhone = (phone && phone.trim()) || get().phone || DEMO_AUTH_DEFAULTS.phone;

    try {
      const response = await apiClient.post<AuthSessionResponse>("/api/v1/auth/verify", {
        phone: effectivePhone,
        method: "pin",
        code: pin,
        device_key: devKey,
      });

      get().setSession(response.data);
      set({ isLoading: false });
      return response.data;
    } catch (err: any) {
      // Offline fallback: accept PIN 1234 ONLY in demo mode on network error
      if (isDemoMode() && pin.trim() === "1234" && (!err.status || err.status >= 500)) {
        const offlineSession: AuthSessionResponse = {
          token: "offline-demo-bearer-token-pin",
          store_id: get().storeId || DEMO_AUTH_DEFAULTS.storeId,
          counter_label: DEMO_AUTH_DEFAULTS.counterLabel,
          device_key: devKey,
          active_mode: get().activeMode || "kirana",
          setup_complete: true,
        };
        get().setSession(offlineSession);
        set({ isLoading: false });
        return offlineSession;
      }

      const message = err instanceof ApiError ? err.message : "Invalid 4-digit offline counter PIN.";
      set({ error: message, isLoading: false });
      throw new Error(message);
    }
  },

  fetchProfile: async () => {
    const token = get().token;
    try {
      const response = await apiClient.get<StoreProfile>("/api/v1/store/profile", {
        token: token || undefined,
      });
      get().setStoreProfile(response.data);
      try {
        await saveStoreProfile(response.data);
      } catch {
        // Dexie may be unavailable in some test runners
      }
      return response.data;
    } catch {
      // Try local Dexie fallback
      try {
        const cached = await getStoreProfile();
        if (cached) {
          get().setStoreProfile(cached);
          return cached;
        }
      } catch {
        // Ignore dexie read errors
      }

      if (isDemoMode()) {
        get().setStoreProfile(DEMO_STORE_PROFILE);
        return DEMO_STORE_PROFILE;
      }

      set({
        storeProfile: null,
        profileLoaded: false,
        error: "profile not loaded",
      });
      return null;
    }
  },

  saveSetup: async (req) => {
    set({ isLoading: true, error: null });
    const token = get().token;

    try {
      const response = await apiClient.post<StoreProfile>(
        "/api/v1/store/setup",
        req,
        { token: token || undefined }
      );

      get().setStoreProfile(response.data);
      try {
        await saveStoreProfile(response.data);
      } catch {
        // Dexie may be unavailable in test runners
      }
      set({ isLoading: false });
      return response.data;
    } catch (err: any) {
      // Local fallback on network failure
      const localProfile: StoreProfile = {
        store_id: get().storeId,
        shop_name: req.shop_name,
        city: req.city,
        device_key: get().deviceKey,
        primary_mode: req.primary_mode,
        gstin: req.gstin || "",
        fssai_no: req.fssai_no || "",
        drug_license_no: req.drug_license_no || "",
        bis_id: req.bis_id || "",
        bt_printer_enabled: !!req.bt_printer_enabled,
        bt_scale_enabled: !!req.bt_scale_enabled,
      };
      get().setStoreProfile(localProfile);
      try {
        await saveStoreProfile(localProfile);
      } catch {
        // Ignore
      }
      set({ isLoading: false });
      return localProfile;
    }
  },
};
});
