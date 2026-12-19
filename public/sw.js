const CACHE_NAME = "playpause-os-shell-v4";
const CORE_ASSETS = ["/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.signal?.aborted) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never intercept API calls, OAuth callbacks, Vite dev/module paths, or realtime/auth endpoints
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/api/") ||
      url.pathname.startsWith("/auth/") ||
      url.pathname.startsWith("/@") ||
      url.pathname.startsWith("/src/") ||
      url.pathname.startsWith("/node_modules/") ||
      url.pathname.startsWith("/__lovable") ||
      url.pathname.startsWith("/_sandbox") ||
      url.pathname === "/sw.js" ||
      url.searchParams.has("v") ||
      url.searchParams.has("t") ||
      url.searchParams.has("import"))
  ) {
    return;
  }

  // Navigation requests: network-first with cached shell fallback for offline launches
  if (request.mode === "navigate" && url.origin === self.location.origin) {
    event.respondWith(
      fetch(request, { cache: "no-store" })
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match("/"))),
    );
    return;
  }

  // Static same-origin assets: network-first so newly published builds always appear immediately,
  // with cache fallback when offline.
  const isStaticSameOrigin =
    url.origin === self.location.origin &&
    /\.(?:js|css|png|jpg|jpeg|webp|svg|ico|woff2?|webmanifest)$/i.test(url.pathname);

  if (isStaticSameOrigin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.match(request)),
    );
    return;
  }

  // Google Fonts: cache-first with background revalidation
  const isGoogleFont =
    url.origin === "https://fonts.googleapis.com" || url.origin === "https://fonts.gstatic.com";

  if (isGoogleFont) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && (response.ok || response.type === "opaque")) {
              const copy = response.clone();
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(request, copy))
                .catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkFetch;
      }),
    );
  }
});
