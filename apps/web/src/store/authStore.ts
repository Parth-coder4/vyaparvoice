import { create } from "zustand";
import { apiClient, ApiError } from "@/lib/apiClient";
import {
  clearStoreSessionCaches,
  saveStoreProfile,
  getStoreProfile,
  type StoreMode,
  type StoreProfile,
} from "@/lib/dexieDb";
import { usePosStore } from "@/store/posStore";
import {
  DEMO_AUTH_DEFAULTS,
  DEMO_STORE_PROFILE,
  isDemoMode,
} from "@/lib/demoFixtures";
import { getSupabaseAccessToken, signOutWeb } from "@/lib/supabaseClient";

export type AuthMethod = "otp" | "pin";
export type AuthProviderType = "supabase" | "demo" | "legacy" | null;

/**
 * Authenticated shop profile returned by `GET /api/v1/auth/me` and
 * `POST /api/v1/auth/onboarding`.
 */
export interface ShopProfile {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  shop_name: string | null;
  shop_phone: string | null;
  store_mode: StoreMode;
  onboarding_completed: boolean;
  has_pin: boolean;
}

export interface OnboardingPayload {
  shop_name: string;
  store_mode: StoreMode;
  shop_phone?: string | null;
  shop_pin?: string | null;
  seed_sample_catalog?: boolean;
}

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

export interface StoreRegisterRequest {
  phone: string;
  shop_name: string;
  city: string;
  primary_mode: StoreMode;
  pin: string;
  device_key?: string;
}

export interface LastLoggedInShop {
  store_id: string;
  shop_name: string;
  city: string;
  phone: string;
  counter_label: string;
  device_key: string;
  active_mode: StoreMode;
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
  authProvider: AuthProviderType;
  isAuthLoading: boolean;
  profileLoaded: boolean;
  shopProfile: ShopProfile | null;
  storeProfile: StoreProfile | null;
  lastLoggedInShop: LastLoggedInShop | null;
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
  setShopProfile: (profile: ShopProfile | null) => void;
  setStoreProfile: (profile: StoreProfile) => void;
  forgetLastShop: () => void;
  clearError: () => void;
  logout: () => void;
  signOut: () => Promise<void>;
  initAuth: () => void;
  syncShopProfile: () => Promise<ShopProfile | null>;
  completeOnboarding: (payload: OnboardingPayload) => Promise<ShopProfile>;
  enterDemoMode: () => void;

  sendOtp: (phone: string, channel: "whatsapp" | "sms") => Promise<OtpSendResponse>;
  verifyOtp: (phone: string, code: string, deviceKey?: string) => Promise<AuthSessionResponse>;
  verifyPin: (phone: string, pin: string, deviceKey?: string) => Promise<AuthSessionResponse>;
  registerAccount: (req: StoreRegisterRequest) => Promise<AuthSessionResponse>;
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

const LAST_SHOP_STORAGE_KEY = "vyaparvoice_last_shop";
const AUTH_PROVIDER_STORAGE_KEY = "vyaparvoice_auth_provider";
const ACTIVE_SHOP_ID_STORAGE_KEY = "vyaparvoice_active_shop_id";
const DEMO_TOKEN = "offline-demo-bearer-token-1234";

function getStoredActiveShopId(): string | null {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      return localStorage.getItem(ACTIVE_SHOP_ID_STORAGE_KEY);
    } catch {
      return null;
    }
  }
  return null;
}

function persistActiveShopId(shopId: string | null): void {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      if (shopId) {
        localStorage.setItem(ACTIVE_SHOP_ID_STORAGE_KEY, shopId);
      } else {
        localStorage.removeItem(ACTIVE_SHOP_ID_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }
}

function normalizeStoreMode(mode: unknown): StoreMode {
  return mode === "medical" || mode === "electrical" ? mode : "kirana";
}

function getStoredAuthProvider(): AuthProviderType {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      const value = localStorage.getItem(AUTH_PROVIDER_STORAGE_KEY);
      if (value === "supabase" || value === "demo" || value === "legacy") {
        return value;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function persistAuthProvider(provider: AuthProviderType): void {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      if (provider) {
        localStorage.setItem(AUTH_PROVIDER_STORAGE_KEY, provider);
      } else {
        localStorage.removeItem(AUTH_PROVIDER_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }
}

function resetPosCartState(activeMode: StoreMode = "kirana"): void {
  usePosStore.setState({
    cartsByMode: { kirana: [], medical: [], electrical: [] },
    cartHistoryByMode: { kirana: [], medical: [], electrical: [] },
    selectedCustomerId: undefined,
    pendingClarification: null,
    pendingSubstitute: null,
    paymentMode: "cash",
    activeMode,
  });
}

function buildDemoShopProfile(): ShopProfile {
  return {
    id: DEMO_AUTH_DEFAULTS.storeId,
    email: "demo@vyaparvoice.local",
    full_name: "Demo Shopkeeper",
    avatar_url: null,
    shop_name: DEMO_AUTH_DEFAULTS.shopName,
    shop_phone: DEMO_AUTH_DEFAULTS.phone,
    store_mode: "kirana",
    onboarding_completed: true,
    has_pin: true,
  };
}

function getStoredLastShop(): LastLoggedInShop | null {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      const raw = localStorage.getItem(LAST_SHOP_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<LastLoggedInShop>;
      if (
        !parsed ||
        typeof parsed.store_id !== "string" ||
        !parsed.store_id.trim() ||
        typeof parsed.phone !== "string" ||
        !parsed.phone.trim()
      ) {
        return null;
      }
      return {
        store_id: parsed.store_id,
        shop_name: typeof parsed.shop_name === "string" ? parsed.shop_name : parsed.store_id,
        city: typeof parsed.city === "string" ? parsed.city : "",
        phone: parsed.phone,
        counter_label: typeof parsed.counter_label === "string" ? parsed.counter_label : "Counter #1",
        device_key: typeof parsed.device_key === "string" ? parsed.device_key : "",
        active_mode:
          parsed.active_mode === "medical" || parsed.active_mode === "electrical"
            ? parsed.active_mode
            : "kirana",
      };
    } catch {
      return null;
    }
  }
  return null;
}

function persistLastShop(shop: LastLoggedInShop | null): void {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      if (shop) {
        // Non-sensitive display metadata only (never store PIN or JWT)
        localStorage.setItem(LAST_SHOP_STORAGE_KEY, JSON.stringify(shop));
      } else {
        localStorage.removeItem(LAST_SHOP_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }
}

export const useAuthStore = create<AuthState>((set, get) => {
  const initialToken = getStoredToken();
  const storedProvider = getStoredAuthProvider();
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
    authProvider: storedProvider || (initialToken ? "legacy" : null),
    isAuthLoading: false,
    profileLoaded: false,
    shopProfile: null,
    storeProfile: null,
    lastLoggedInShop: null,
    authMethod: "pin",
    phone: demo ? DEMO_AUTH_DEFAULTS.phone : "",
    demoHint: null,
    otpCooldownSec: 0,
    isLoading: false,
    error: null,

    initAuth: () => {
      const stored = getStoredToken();
      const storedShop = getStoredLastShop();
      const provider = getStoredAuthProvider();
      set({
        ...(stored
          ? {
              token: stored,
              isAuthenticated: true,
              authProvider: provider || "legacy",
            }
          : {}),
        lastLoggedInShop: storedShop,
      });
    },

  setAuthMethod: (method) => set({ authMethod: method, error: null }),
  setPhone: (phone) => set({ phone }),
  clearError: () => set({ error: null }),
  forgetLastShop: () => {
    persistLastShop(null);
    set({ lastLoggedInShop: null, error: null });
  },

  setShopProfile: (profile) => {
    if (!profile) {
      set({ shopProfile: null });
      return;
    }
    const mode = normalizeStoreMode(profile.store_mode);
    const normalized: ShopProfile = {
      ...profile,
      store_mode: mode,
    };
    const prevStoreId = get().storeId;
    if (prevStoreId && prevStoreId !== normalized.id) {
      void clearStoreSessionCaches().catch(() => {});
      resetPosCartState(mode);
    } else {
      usePosStore.setState({ activeMode: mode });
    }
    set({
      shopProfile: normalized,
      storeId: normalized.id,
      shopName: normalized.shop_name || "",
      phone: normalized.shop_phone || get().phone,
      activeMode: mode,
      setupComplete: normalized.onboarding_completed,
      profileLoaded: true,
      error: null,
    });
  },

  syncShopProfile: async () => {
    set({ isAuthLoading: true, error: null });
    try {
      const supabaseToken = await getSupabaseAccessToken();
      if (!supabaseToken) {
        const storedToken = getStoredToken();
        const provider = getStoredAuthProvider() || get().authProvider;
        if (storedToken && (provider === "demo" || provider === "legacy")) {
          set({
            token: storedToken,
            isAuthenticated: true,
            authProvider: provider,
            isAuthLoading: false,
          });
          return get().shopProfile;
        }
        if (provider === "supabase") {
          set({
            token: null,
            shopProfile: null,
            authProvider: null,
            isAuthenticated: false,
            profileLoaded: false,
            isAuthLoading: false,
          });
          return null;
        }
        set({ isAuthLoading: false });
        return null;
      }

      const response = await apiClient.get<ShopProfile>("/api/v1/auth/me");
      const mode = normalizeStoreMode(response.data.store_mode);
      const profile: ShopProfile = {
        ...response.data,
        store_mode: mode,
      };
      const prevStoreId = get().storeId || getStoredActiveShopId();
      if (prevStoreId !== profile.id) {
        try {
          await clearStoreSessionCaches();
        } catch {
          // Ignore Dexie errors in SSR/test contexts
        }
        resetPosCartState(mode);
      } else {
        usePosStore.setState({ activeMode: mode });
      }
      persistActiveShopId(profile.id);
      persistAuthProvider("supabase");
      set({
        token: supabaseToken,
        storeId: profile.id,
        shopName: profile.shop_name || "",
        phone: profile.shop_phone || "",
        activeMode: mode,
        setupComplete: profile.onboarding_completed,
        isAuthenticated: true,
        authProvider: "supabase",
        shopProfile: profile,
        profileLoaded: true,
        isAuthLoading: false,
        error: null,
      });
      return profile;
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401) {
        persistToken(null);
        persistAuthProvider(null);
        set({
          token: null,
          shopProfile: null,
          authProvider: null,
          isAuthenticated: false,
          profileLoaded: false,
          setupComplete: false,
          isAuthLoading: false,
          error: "Your session has expired. Please sign in again.",
        });
        return null;
      }

      const message =
        err instanceof Error ? err.message : "Failed to load shop profile.";
      set({
        isAuthLoading: false,
        error: message,
      });
      return null;
    }
  },

  completeOnboarding: async (payload) => {
    set({ isLoading: true, error: null });
    try {
      const requestBody: OnboardingPayload = {
        shop_name: payload.shop_name.trim(),
        store_mode: normalizeStoreMode(payload.store_mode),
        ...(payload.shop_phone !== undefined ? { shop_phone: payload.shop_phone } : {}),
        ...(payload.shop_pin !== undefined && payload.shop_pin !== ""
          ? { shop_pin: payload.shop_pin }
          : {}),
        seed_sample_catalog: Boolean(payload.seed_sample_catalog),
      };
      const response = await apiClient.post<ShopProfile>(
        "/api/v1/auth/onboarding",
        requestBody
      );
      const mode = normalizeStoreMode(response.data.store_mode);
      const profile: ShopProfile = {
        ...response.data,
        store_mode: mode,
      };
      usePosStore.setState({ activeMode: mode });
      set({
        shopProfile: profile,
        storeId: profile.id,
        shopName: profile.shop_name || "",
        phone: profile.shop_phone || get().phone,
        activeMode: mode,
        setupComplete: true,
        profileLoaded: true,
        isAuthenticated: true,
        isLoading: false,
        error: null,
      });
      return profile;
    } catch (err: unknown) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to complete shop onboarding.";
      set({ error: message, isLoading: false });
      throw new Error(message);
    }
  },

  enterDemoMode: () => {
    const demoProfile = buildDemoShopProfile();
    persistToken(DEMO_TOKEN);
    persistAuthProvider("demo");
    persistActiveShopId(DEMO_AUTH_DEFAULTS.storeId);
    usePosStore.setState({ activeMode: "kirana" });
    set({
      token: DEMO_TOKEN,
      storeId: DEMO_AUTH_DEFAULTS.storeId,
      shopName: DEMO_AUTH_DEFAULTS.shopName,
      city: DEMO_AUTH_DEFAULTS.city,
      counterLabel: DEMO_AUTH_DEFAULTS.counterLabel,
      deviceKey: DEMO_AUTH_DEFAULTS.deviceKey,
      phone: DEMO_AUTH_DEFAULTS.phone,
      activeMode: "kirana",
      setupComplete: true,
      isAuthenticated: true,
      authProvider: "demo",
      isAuthLoading: false,
      profileLoaded: true,
      storeProfile: DEMO_STORE_PROFILE,
      shopProfile: demoProfile,
      error: null,
    });
  },

  setSession: (session) => {
    const prevStoreId = get().storeId;
    if (prevStoreId && prevStoreId !== session.store_id) {
      // Switching to a different store account: isolate local cache & POS cart immediately
      void clearStoreSessionCaches().catch(() => {});
      usePosStore.setState({
        cartsByMode: { kirana: [], medical: [], electrical: [] },
        cartHistoryByMode: { kirana: [], medical: [], electrical: [] },
        selectedCustomerId: undefined,
        pendingClarification: null,
        pendingSubstitute: null,
        paymentMode: "cash",
        activeMode: session.active_mode,
      });
    } else {
      usePosStore.setState({ activeMode: session.active_mode });
    }
    persistToken(session.token);
    persistAuthProvider(
      session.token.startsWith("offline-demo-bearer-token") ? "demo" : "legacy"
    );
    set({
      token: session.token,
      storeId: session.store_id,
      counterLabel: session.counter_label,
      deviceKey: session.device_key,
      activeMode: session.active_mode,
      setupComplete: session.setup_complete,
      isAuthenticated: true,
      authProvider: session.token.startsWith("offline-demo-bearer-token")
        ? "demo"
        : "legacy",
      storeProfile: prevStoreId !== session.store_id ? null : get().storeProfile,
      shopProfile: prevStoreId !== session.store_id ? null : get().shopProfile,
      profileLoaded: prevStoreId !== session.store_id ? false : get().profileLoaded,
      error: null,
    });
  },

  setStoreProfile: (profile) => {
    const prevLast = get().lastLoggedInShop || getStoredLastShop();
    const resolvedPhone =
      (get().storeId === profile.store_id && get().phone) ||
      (prevLast && prevLast.store_id === profile.store_id ? prevLast.phone : "");
    let updatedLast = get().lastLoggedInShop;
    if (resolvedPhone && (get().isAuthenticated || (prevLast && prevLast.store_id === profile.store_id))) {
      updatedLast = {
        store_id: profile.store_id,
        shop_name: profile.shop_name,
        city: profile.city,
        phone: resolvedPhone,
        counter_label: get().counterLabel || prevLast?.counter_label || "Counter #1",
        device_key: profile.device_key || prevLast?.device_key || "",
        active_mode: profile.primary_mode,
      };
      persistLastShop(updatedLast);
    }
    set({
      storeProfile: profile,
      shopName: profile.shop_name,
      city: profile.city,
      deviceKey: profile.device_key,
      activeMode: profile.primary_mode,
      profileLoaded: true,
      lastLoggedInShop: updatedLast,
      error: null,
    });
  },

  logout: () => {
    const activeToken = get().token;
    const provider = get().authProvider;
    void signOutWeb().catch(() => {});
    if (activeToken && provider === "legacy") {
      void apiClient
        .post("/api/v1/auth/logout", {}, { token: activeToken })
        .catch(() => {});
    }
    persistToken(null);
    persistAuthProvider(null);
    persistActiveShopId(null);
    void clearStoreSessionCaches().catch(() => {});
    resetPosCartState("kirana");
    set({
      token: null,
      storeId: "",
      shopName: "",
      city: "",
      shopProfile: null,
      storeProfile: null,
      profileLoaded: false,
      phone: "",
      demoHint: null,
      setupComplete: false,
      isAuthenticated: false,
      authProvider: null,
      isAuthLoading: false,
      error: null,
    });
  },

  signOut: async () => {
    const activeToken = get().token;
    const provider = get().authProvider;
    persistActiveShopId(null);
    await signOutWeb();
    if (activeToken && provider === "legacy") {
      void apiClient
        .post("/api/v1/auth/logout", {}, { token: activeToken })
        .catch(() => {});
    }
    persistToken(null);
    persistAuthProvider(null);
    persistActiveShopId(null);
    void clearStoreSessionCaches().catch(() => {});
    resetPosCartState("kirana");
    set({
      token: null,
      storeId: "",
      shopName: "",
      city: "",
      counterLabel: "",
      deviceKey: "",
      activeMode: "kirana",
      shopProfile: null,
      storeProfile: null,
      profileLoaded: false,
      phone: "",
      demoHint: null,
      setupComplete: false,
      isAuthenticated: false,
      authProvider: null,
      isAuthLoading: false,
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
    const devKey = deviceKey || get().deviceKey || DEMO_AUTH_DEFAULTS.deviceKey;
    const effectivePhone =
      (phone && phone.trim()) || get().phone || (isDemoMode() ? DEMO_AUTH_DEFAULTS.phone : "");
    if (!effectivePhone) {
      const msg = "Please enter your 10-digit mobile number.";
      set({ error: msg, isLoading: false });
      throw new Error(msg);
    }

    try {
      const response = await apiClient.post<AuthSessionResponse>("/api/v1/auth/verify", {
        phone: effectivePhone,
        method: "otp",
        code,
        device_key: devKey,
      });

      const prevLast = get().lastLoggedInShop || getStoredLastShop();
      const sameStore = prevLast && prevLast.store_id === response.data.store_id;
      const remembered: LastLoggedInShop = {
        store_id: response.data.store_id,
        shop_name:
          (sameStore ? prevLast.shop_name : "") ||
          (get().storeId === response.data.store_id ? get().shopName : "") ||
          response.data.store_id,
        city:
          (sameStore ? prevLast.city : "") ||
          (get().storeId === response.data.store_id ? get().city : ""),
        phone: effectivePhone,
        counter_label: response.data.counter_label,
        device_key: response.data.device_key,
        active_mode: response.data.active_mode,
      };
      persistLastShop(remembered);
      get().setSession(response.data);
      set({
        phone: effectivePhone,
        lastLoggedInShop: remembered,
        isLoading: false,
      });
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
    const devKey = deviceKey || get().deviceKey || DEMO_AUTH_DEFAULTS.deviceKey;
    const effectivePhone =
      (phone && phone.trim()) || get().phone || (isDemoMode() ? DEMO_AUTH_DEFAULTS.phone : "");
    if (!effectivePhone) {
      const msg = "Please enter your 10-digit mobile number.";
      set({ error: msg, isLoading: false });
      throw new Error(msg);
    }

    try {
      const response = await apiClient.post<AuthSessionResponse>("/api/v1/auth/verify", {
        phone: effectivePhone,
        method: "pin",
        code: pin,
        device_key: devKey,
      });

      const prevLast = get().lastLoggedInShop || getStoredLastShop();
      const sameStore = prevLast && prevLast.store_id === response.data.store_id;
      const remembered: LastLoggedInShop = {
        store_id: response.data.store_id,
        shop_name:
          (sameStore ? prevLast.shop_name : "") ||
          (get().storeId === response.data.store_id ? get().shopName : "") ||
          response.data.store_id,
        city:
          (sameStore ? prevLast.city : "") ||
          (get().storeId === response.data.store_id ? get().city : ""),
        phone: effectivePhone,
        counter_label: response.data.counter_label,
        device_key: response.data.device_key,
        active_mode: response.data.active_mode,
      };
      persistLastShop(remembered);
      get().setSession(response.data);
      set({
        phone: effectivePhone,
        lastLoggedInShop: remembered,
        isLoading: false,
      });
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

  registerAccount: async (req) => {
    set({ isLoading: true, error: null });
    const devKey = req.device_key || get().deviceKey || DEMO_AUTH_DEFAULTS.deviceKey;
    try {
      const response = await apiClient.post<AuthSessionResponse>("/api/v1/auth/register", {
        phone: req.phone.trim(),
        shop_name: req.shop_name.trim(),
        city: req.city.trim(),
        primary_mode: req.primary_mode,
        pin: req.pin.trim(),
        device_key: devKey,
      });
      const remembered: LastLoggedInShop = {
        store_id: response.data.store_id,
        shop_name: req.shop_name.trim(),
        city: req.city.trim(),
        phone: req.phone.trim(),
        counter_label: response.data.counter_label,
        device_key: response.data.device_key,
        active_mode: response.data.active_mode,
      };
      persistLastShop(remembered);
      get().setSession(response.data);
      set({
        phone: req.phone.trim(),
        shopName: req.shop_name.trim(),
        city: req.city.trim(),
        lastLoggedInShop: remembered,
        isLoading: false,
      });
      return response.data;
    } catch (err: any) {
      const message = err instanceof ApiError ? err.message : "Failed to create store account.";
      set({ error: message, isLoading: false });
      throw new Error(message);
    }
  },

  fetchProfile: async () => {
    const explicitToken =
      get().authProvider === "supabase" ? undefined : get().token || undefined;
    try {
      const response = await apiClient.get<StoreProfile>("/api/v1/store/profile", {
        token: explicitToken,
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
    const explicitToken =
      get().authProvider === "supabase" ? undefined : get().token || undefined;

    try {
      const response = await apiClient.post<StoreProfile>(
        "/api/v1/store/setup",
        req,
        { token: explicitToken }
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
