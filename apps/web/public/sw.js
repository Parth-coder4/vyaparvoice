/* VyaparVoice Static-Assets-Only Service Worker (Web PWA only)
 *
 * Caching policy:
 * - Pre-caches minimal offline shell assets on install.
 * - Uses cache-first for static Next.js build assets (`/_next/static/*`, `/icons/*`, `/favicon.ico`).
 * - Uses network-first with cache fallback ONLY for same-origin HTML navigation requests.
 * - STRICTLY BYPASSES all Supabase (`*.supabase.co`), Render API (`*.onrender.com`),
 *   `/api/*`, `/health*`, auth routes, cross-origin requests, and non-GET requests.
 */

const CACHE_NAME = "vyaparvoice-static-v1";
const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/favicon.ico",
];

function shouldBypass(request, url) {
  // Only cache GET requests
  if (request.method !== "GET") {
    return true;
  }

  // Only handle http(s)
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return true;
  }

  // Strictly bypass cross-origin (Supabase, Render, Google Fonts/OAuth, etc.)
  if (url.origin !== self.location.origin) {
    return true;
  }

  const host = url.hostname.toLowerCase();
  if (host.endsWith(".supabase.co") || host.endsWith(".onrender.com")) {
    return true;
  }

  const path = url.pathname;
  if (
    path.startsWith("/api/") ||
    path === "/api" ||
    path.startsWith("/health") ||
    path.startsWith("/auth/") ||
    path === "/auth"
  ) {
    return true;
  }

  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((assetUrl) =>
            cache.add(new Request(assetUrl, { cache: "reload" }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypass(request, url)) {
    return;
  }

  const isStaticAsset =
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/favicon.ico" ||
    url.pathname === "/manifest.webmanifest" ||
    /\.(?:js|css|png|jpg|jpeg|svg|webp|ico|woff2?)$/i.test(url.pathname);

  if (isStaticAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) {
          return cached;
        }
        return fetch(request).then((response) => {
          if (response && response.ok && response.type === "basic") {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        });
      })
    );
    return;
  }

  // Same-origin navigations: network-first, falling back to cached shell when offline
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match("/"))
        )
    );
  }
});
