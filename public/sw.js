const CACHE_VERSION = "v4";
const STATIC_CACHE = `edmond-ai-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `edmond-ai-runtime-${CACHE_VERSION}`;

const PRECACHE_URLS = [
  "/",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
];

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/manifest.json" ||
    url.pathname === "/icon-192.png" ||
    url.pathname === "/icon-512.png" ||
    /\.(png|jpg|jpeg|webp|svg|ico|woff2?|css|js)\$/i.test(url.pathname)
  );
}

async function putInCache(cacheName, requestOrUrl, response) {
  if (!response || !response.ok || response.type === "opaque") return;
  try {
    const cache = await caches.open(cacheName);
    await cache.put(requestOrUrl, response.clone());
  } catch {
    // Ignore cache write errors
  }
}

async function cacheHomeAssetsFromHtml(htmlText) {
  if (!htmlText) return;
  const matches = new Set();
  const regex = /(?:src|href)=["'](\/_next\/static\/[^"']+)["']/g;
  let match = regex.exec(htmlText);
  while (match) {
    matches.add(match[1]);
    match = regex.exec(htmlText);
  }
  if (matches.size === 0) return;

  const cache = await caches.open(RUNTIME_CACHE);
  await Promise.all(
    Array.from(matches).map(async (assetPath) => {
      try {
        const existing = await cache.match(assetPath);
        if (existing) return;
        const res = await fetch(assetPath, { cache: "no-store" });
        if (res && res.ok) {
          await cache.put(assetPath, res.clone());
        }
      } catch {
        // Ignore single asset failure
      }
    })
  );
}

async function findCachedNavigation(request) {
  const exact = await caches.match(request, { ignoreSearch: false });
  if (exact) return exact;

  const withoutSearch = await caches.match(request, { ignoreSearch: true });
  if (withoutSearch) return withoutSearch;

  const root = await caches.match("/", { ignoreSearch: true });
  if (root) return root;

  const keys = await caches.keys();
  for (const key of keys) {
    const cache = await caches.open(key);
    const hit =
      (await cache.match("/", { ignoreSearch: true })) ||
      (await cache.match(request, { ignoreSearch: true }));
    if (hit) return hit;
  }

  return null;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          try {
            const response = await fetch(url, { cache: "no-store" });
            if (response && response.ok) {
              await cache.put(url, response.clone());
              if (url === "/") {
                const html = await response.clone().text();
                await cacheHomeAssetsFromHtml(html);
              }
            }
          } catch {
            // Ignore missing optional precache asset
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== STATIC_CACHE && key !== RUNTIME_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (!request || request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Ntugafate /api/* cyangwa /auth/* mu cache ya Service Worker
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) {
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request, { ignoreSearch: true });

        const networkPromise = fetch(request)
          .then(async (response) => {
            if (response && response.ok) {
              await putInCache(RUNTIME_CACHE, request, response);
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }

        const fresh = await networkPromise;
        if (fresh) return fresh;

        return new Response("Offline asset unavailable", {
          status: 503,
          statusText: "Service Unavailable",
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      })()
    );
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response && response.ok) {
            await putInCache(STATIC_CACHE, "/", response);
            await putInCache(RUNTIME_CACHE, request, response);
            const html = await response.clone().text();
            event.waitUntil(cacheHomeAssetsFromHtml(html));
          }
          return response;
        } catch {
          const cachedPage = await findCachedNavigation(request);
          if (cachedPage) return cachedPage;

          return new Response(
            "<!doctype html><html lang='fr'><head><meta charset='utf-8'/><meta name='viewport' content='width=device-width,initial-scale=1'/><title>Edmond AI — Hors ligne</title></head><body style='font-family:sans-serif;background:#0f1115;color:#f4f4f5;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:24px;'><div><h2>Edmond AI — Hors ligne</h2><p>Ouvrez l'application une fois avec internet pour charger le cache, puis relisez vos discussions enregistrées.</p></div></body></html>",
            {
              status: 503,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            }
          );
        }
      })()
    );
  }
});