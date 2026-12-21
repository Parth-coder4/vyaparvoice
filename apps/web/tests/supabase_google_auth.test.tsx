// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import ReactDOMServer from "react-dom/server";

// Hoisted mock controls for @supabase/supabase-js so we exercise the REAL
// supabaseClient.ts, authFetch.ts, LoginPage, ShopOnboardingModal, and TopStatusBar.
const supabaseMocks = vi.hoisted(() => ({
  signInWithOAuth: vi.fn(),
  getSession: vi.fn(),
  refreshSession: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChange: vi.fn(() => ({
    data: { subscription: { unsubscribe: vi.fn() } },
  })),
  createClient: vi.fn(),
}));

supabaseMocks.createClient.mockImplementation(() => ({
  auth: {
    signInWithOAuth: supabaseMocks.signInWithOAuth,
    getSession: supabaseMocks.getSession,
    refreshSession: supabaseMocks.refreshSession,
    signOut: supabaseMocks.signOut,
    onAuthStateChange: supabaseMocks.onAuthStateChange,
  },
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: supabaseMocks.createClient,
}));

const mockPush = vi.fn();
const mockReplace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    prefetch: vi.fn(),
  }),
  usePathname: () => "/",
}));

import {
  isSupabaseConfigured,
  getSupabaseClient,
  getSupabaseAccessToken,
  signOutWeb,
} from "@/lib/supabaseClient";
import { authFetch } from "@/lib/authFetch";
import LoginPage from "@/app/login/page";
import { ShopOnboardingModal } from "@/components/auth/ShopOnboardingModal";
import { TopStatusBar } from "@/components/ui/TopStatusBar";
import { useAuthStore, type ShopProfile } from "@/store/authStore";
import { usePosStore } from "@/store/posStore";

const ORIGINAL_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ORIGINAL_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const ORIGINAL_DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE;
const ORIGINAL_API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL;
const ORIGINAL_API_URL = process.env.NEXT_PUBLIC_API_URL;
const ORIGINAL_FETCH = global.fetch;

async function flushPromises() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function resetStores() {
  useAuthStore.setState({
    token: null,
    storeId: "",
    shopName: "",
    city: "",
    counterLabel: "",
    deviceKey: "",
    activeMode: "kirana",
    setupComplete: false,
    isAuthenticated: false,
    authProvider: null,
    isAuthLoading: false,
    profileLoaded: false,
    shopProfile: null,
    storeProfile: null,
    lastLoggedInShop: null,
    phone: "",
    demoHint: null,
    otpCooldownSec: 0,
    isLoading: false,
    error: null,
  });
  usePosStore.setState({
    activeMode: "kirana",
    activeTab: "pos",
    toasts: [],
  });
}

function setInputValue(el: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  )?.set;
  nativeSetter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("VyaparVoice v2.0 Supabase Google Auth & Onboarding Suite", () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    vi.clearAllMocks();
    resetStores();

    // Default Supabase configured for tests unless overridden
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://demo-project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
    delete process.env.NEXT_PUBLIC_DEMO_MODE;
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    delete process.env.NEXT_PUBLIC_API_URL;

    supabaseMocks.signInWithOAuth.mockResolvedValue({ data: {}, error: null });
    supabaseMocks.getSession.mockResolvedValue({
      data: { session: { access_token: "sb-access-token-initial" } },
      error: null,
    });
    supabaseMocks.refreshSession.mockResolvedValue({
      data: { session: { access_token: "sb-access-token-refreshed" } },
      error: null,
    });
    supabaseMocks.signOut.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    global.fetch = ORIGINAL_FETCH;
    if (ORIGINAL_SUPABASE_URL === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = ORIGINAL_SUPABASE_URL;
    }
    if (ORIGINAL_SUPABASE_ANON_KEY === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ORIGINAL_SUPABASE_ANON_KEY;
    }
    if (ORIGINAL_DEMO_MODE === undefined) {
      delete process.env.NEXT_PUBLIC_DEMO_MODE;
    } else {
      process.env.NEXT_PUBLIC_DEMO_MODE = ORIGINAL_DEMO_MODE;
    }
    if (ORIGINAL_API_BASE === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = ORIGINAL_API_BASE;
    }
    if (ORIGINAL_API_URL === undefined) {
      delete process.env.NEXT_PUBLIC_API_URL;
    } else {
      process.env.NEXT_PUBLIC_API_URL = ORIGINAL_API_URL;
    }
  });

  describe("1. supabaseClient graceful unconfigured env behavior", () => {
    it("does not crash when NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are unset", async () => {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

      expect(isSupabaseConfigured()).toBe(false);
      expect(getSupabaseClient()).toBeNull();
      await expect(getSupabaseAccessToken()).resolves.toBeNull();
      await expect(signOutWeb()).resolves.toBeUndefined();
    });

    it("initializes singleton client with session persistence options when configured", () => {
      expect(isSupabaseConfigured()).toBe(true);
      const client = getSupabaseClient();
      expect(client).not.toBeNull();
      expect(supabaseMocks.createClient).toHaveBeenCalledWith(
        "https://demo-project.supabase.co",
        "test-anon-key",
        expect.objectContaining({
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
          },
        })
      );
    });
  });

  describe("2. Login Page: Continue with Google & Demo Mode gate", () => {
    it("renders 'Continue with Google' primary button with >= 48px target and invokes signInWithGoogleWeb on click", async () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(<LoginPage />);
        });

        const googleBtn = container.querySelector(
          '[data-testid="btn-google-signin"]'
        ) as HTMLButtonElement | null;
        expect(googleBtn).not.toBeNull();
        expect(googleBtn?.textContent).toContain("Continue with Google");
        expect(googleBtn?.className).toContain("min-h-[48px]");

        // Demo Mode button hidden when Supabase is configured and NEXT_PUBLIC_DEMO_MODE is unset
        expect(container.querySelector('[data-testid="btn-try-demo"]')).toBeNull();

        await act(async () => {
          googleBtn?.click();
          await flushPromises();
        });

        expect(supabaseMocks.signInWithOAuth).toHaveBeenCalledTimes(1);
        expect(supabaseMocks.signInWithOAuth).toHaveBeenCalledWith({
          provider: "google",
          options: {
            redirectTo: `${window.location.origin}/auth/callback`,
          },
        });
      } finally {
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });

    it("shows subtle 'Try Demo Mode' button when Supabase is unconfigured", () => {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

      const html = ReactDOMServer.renderToString(<LoginPage />);
      expect(html).toContain("Continue with Google");
      expect(html).toContain("min-h-[48px]");
      expect(html).toContain('data-testid="btn-try-demo"');
      expect(html).toContain("Try Demo Mode");
    });

    it("shows subtle 'Try Demo Mode' button when NEXT_PUBLIC_DEMO_MODE is 'true' even if Supabase is configured", () => {
      process.env.NEXT_PUBLIC_DEMO_MODE = "true";

      const html = ReactDOMServer.renderToString(<LoginPage />);
      expect(html).toContain('data-testid="btn-try-demo"');
      expect(html).toContain("Try Demo Mode");
    });
  });

  describe("3. authFetch Bearer injection & single 401 refresh retry", () => {
    it("attaches Supabase Bearer token without overwriting caller Content-Type or custom headers", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
      global.fetch = fetchMock;

      const res = await authFetch("/api/v1/catalog/skus", {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          "X-Custom-Header": "vyapar-check",
        },
        body: "payload",
      });

      expect(res.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = fetchMock.mock.calls[0];
      expect(calledUrl).toBe("/api/v1/catalog/skus");
      const sentHeaders = new Headers(calledInit.headers);
      expect(sentHeaders.get("Authorization")).toBe("Bearer sb-access-token-initial");
      expect(sentHeaders.get("Content-Type")).toBe("text/plain");
      expect(sentHeaders.get("X-Custom-Header")).toBe("vyapar-check");
      expect(supabaseMocks.refreshSession).not.toHaveBeenCalled();
    });

    it("retries ONCE on HTTP 401 after calling supabase.auth.refreshSession()", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Expired" } }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ id: "shop-abc" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      global.fetch = fetchMock;

      const res = await authFetch("/api/v1/auth/me", {
        method: "GET",
        headers: { "X-Trace-Id": "trace-401" },
      });

      expect(res.status).toBe(200);
      expect(supabaseMocks.refreshSession).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      const firstHeaders = new Headers(fetchMock.mock.calls[0][1].headers);
      const secondHeaders = new Headers(fetchMock.mock.calls[1][1].headers);
      expect(firstHeaders.get("Authorization")).toBe("Bearer sb-access-token-initial");
      expect(secondHeaders.get("Authorization")).toBe("Bearer sb-access-token-refreshed");
      expect(secondHeaders.get("X-Trace-Id")).toBe("trace-401");
    });

    it("stops after a single retry even if the retried request also returns 401", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response("unauthorized", { status: 401 })
      );
      global.fetch = fetchMock;

      const res = await authFetch("/api/v1/auth/me");
      expect(res.status).toBe(401);
      expect(supabaseMocks.refreshSession).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("4. ShopOnboardingModal validation & POST /api/v1/auth/onboarding submission", () => {
    const newShopProfile: ShopProfile = {
      id: "shop-new-101",
      email: "owner@example.com",
      full_name: "Om Prakash",
      avatar_url: null,
      shop_name: null,
      shop_phone: null,
      store_mode: "kirana",
      onboarding_completed: false,
      has_pin: false,
    };

    it("auto-opens when onboarding_completed is false, requires Shop Name, keeps starter-items unchecked, and submits to POST /api/v1/auth/onboarding", async () => {
      const completedProfile: ShopProfile = {
        ...newShopProfile,
        shop_name: "Om Medical & General Store",
        shop_phone: "9876543210",
        store_mode: "medical",
        onboarding_completed: true,
        has_pin: true,
      };

      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(completedProfile), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
      global.fetch = fetchMock;

      useAuthStore.setState({
        isAuthenticated: true,
        authProvider: "supabase",
        shopProfile: newShopProfile,
      });

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(<ShopOnboardingModal />);
        });

        const modal = container.querySelector('[data-testid="shop-onboarding-modal"]');
        expect(modal).not.toBeNull();

        // Starter items checkbox MUST be unchecked by default
        const seedCheckbox = container.querySelector(
          "#onboarding-seed-sample"
        ) as HTMLInputElement | null;
        expect(seedCheckbox).not.toBeNull();
        expect(seedCheckbox?.checked).toBe(false);

        // Submitting with empty Shop Name shows validation error and does NOT call API
        const submitBtn = container.querySelector(
          '[data-testid="onboarding-submit"]'
        ) as HTMLButtonElement | null;
        expect(submitBtn).not.toBeNull();

        await act(async () => {
          submitBtn?.click();
          await flushPromises();
        });

        expect(container.textContent).toContain("Shop name is required.");
        expect(fetchMock).not.toHaveBeenCalled();

        // Fill valid shop name, select Medical mode, enter phone & 4-digit PIN
        const nameInput = container.querySelector(
          "#onboarding-shop-name"
        ) as HTMLInputElement;
        const phoneInput = container.querySelector(
          "#onboarding-shop-phone"
        ) as HTMLInputElement;
        const pinInput = container.querySelector(
          "#onboarding-shop-pin"
        ) as HTMLInputElement;
        const medicalPill = container.querySelector(
          '[data-testid="onboarding-mode-medical"]'
        ) as HTMLButtonElement;

        await act(async () => {
          setInputValue(nameInput, "Om Medical & General Store");
          medicalPill.click();
          setInputValue(phoneInput, "9876543210");
          setInputValue(pinInput, "4321");
        });

        await act(async () => {
          submitBtn?.click();
          await flushPromises();
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [calledUrl, calledInit] = fetchMock.mock.calls[0];
        expect(calledUrl).toBe("/api/v1/auth/onboarding");
        expect(calledInit.method).toBe("POST");
        const sentHeaders = new Headers(calledInit.headers);
        expect(sentHeaders.get("Authorization")).toBe("Bearer sb-access-token-initial");

        const sentBody = JSON.parse(calledInit.body as string);
        expect(sentBody).toEqual({
          shop_name: "Om Medical & General Store",
          store_mode: "medical",
          shop_phone: "9876543210",
          shop_pin: "4321",
          seed_sample_catalog: false,
        });

        // authStore & posStore updated cleanly, modal closed
        expect(useAuthStore.getState().shopProfile?.onboarding_completed).toBe(true);
        expect(useAuthStore.getState().shopName).toBe("Om Medical & General Store");
        expect(usePosStore.getState().activeMode).toBe("medical");
        expect(container.querySelector('[data-testid="shop-onboarding-modal"]')).toBeNull();
      } finally {
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });
  });

  describe("5. Sign Out invokes signOutWeb() and clears authStore cleanly", () => {
    it("clears authStore state and calls signOutWeb() from authStore.signOut()", async () => {
      localStorage.setItem("vyaparvoice_token", "legacy-token");
      localStorage.setItem("vyaparvoice_auth_provider", "supabase");
      useAuthStore.setState({
        token: "legacy-token",
        storeId: "shop-xyz",
        shopName: "Shree Ganesh Kirana",
        isAuthenticated: true,
        authProvider: "supabase",
        activeMode: "medical",
        shopProfile: {
          id: "shop-xyz",
          email: "shop@example.com",
          full_name: "Ganesh",
          avatar_url: null,
          shop_name: "Shree Ganesh Kirana",
          shop_phone: null,
          store_mode: "medical",
          onboarding_completed: true,
          has_pin: false,
        },
      });
      usePosStore.setState({ activeMode: "medical" });

      await useAuthStore.getState().signOut();

      expect(supabaseMocks.signOut).toHaveBeenCalledTimes(1);
      const state = useAuthStore.getState();
      expect(state.isAuthenticated).toBe(false);
      expect(state.token).toBeNull();
      expect(state.shopProfile).toBeNull();
      expect(state.authProvider).toBeNull();
      expect(state.shopName).toBe("");
      expect(state.storeId).toBe("");
      expect(localStorage.getItem("vyaparvoice_token")).toBeNull();
      expect(localStorage.getItem("vyaparvoice_auth_provider")).toBeNull();
      expect(usePosStore.getState().activeMode).toBe("kirana");
    });

    it("TopStatusBar account menu 'Sign Out' button calls signOutWeb() and clears session state", async () => {
      useAuthStore.setState({
        isAuthenticated: true,
        authProvider: "supabase",
        storeId: "shop-topbar-1",
        shopName: "Patel Electricals",
        activeMode: "electrical",
        shopProfile: {
          id: "shop-topbar-1",
          email: "patel@example.com",
          full_name: "Patel",
          avatar_url: null,
          shop_name: "Patel Electricals",
          shop_phone: null,
          store_mode: "electrical",
          onboarding_completed: true,
          has_pin: false,
        },
      });

      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(<TopStatusBar />);
        });

        const trigger = container.querySelector(
          '[data-testid="account-menu-trigger"]'
        ) as HTMLButtonElement | null;
        expect(trigger).not.toBeNull();
        expect(trigger?.className).toContain("min-h-[44px]");

        await act(async () => {
          trigger?.click();
        });

        const signOutBtn = container.querySelector(
          '[data-testid="btn-sign-out"]'
        ) as HTMLButtonElement | null;
        expect(signOutBtn).not.toBeNull();
        expect(signOutBtn?.textContent).toContain("Sign Out");

        await act(async () => {
          signOutBtn?.click();
          await flushPromises();
        });

        expect(supabaseMocks.signOut).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
        expect(useAuthStore.getState().shopProfile).toBeNull();
      } finally {
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    });
  });
});
