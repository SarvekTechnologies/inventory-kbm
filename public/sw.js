/*
 * KBM Inventory service worker — read-only offline support.
 *
 *  - Static build assets (/_next/static/*): cache-first (they are immutable).
 *  - Inventory pages (HTML and their RSC payloads): network-first, falling
 *    back to the last copy when offline, so the inventory can be reopened
 *    without a connection. Data itself comes from the app's in-memory query
 *    cache in the page.
 *  - Everything else — including every /api/* call — goes straight to the
 *    network. Nothing that changes data is ever cached or queued here.
 *  - The page asks us to wipe cached pages on sign-out.
 */
const VERSION = "kbm-v3";
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;
const OFFLINE_PAGES = ["/staff/inventory", "/admin/inventory"];

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (!key.startsWith(VERSION)) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "clear-pages") event.waitUntil(caches.delete(PAGE_CACHE));
});

function pageKey(request, url) {
  const rsc = request.headers.get("RSC") === "1" || url.searchParams.has("_rsc");
  return new Request(`${url.origin}${url.pathname}${rsc ? "?__rsc=1" : ""}`);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const hit = await cache.match(request);
        if (hit) return hit;
        const res = await fetch(request);
        if (res.ok) cache.put(request, res.clone());
        return res;
      })(),
    );
    return;
  }

  if (OFFLINE_PAGES.includes(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(PAGE_CACHE);
        const key = pageKey(request, url);
        try {
          const res = await fetch(request);
          // Only keep real, successful pages (not redirects to /login).
          if (res.ok && !res.redirected) {
            await cache.put(key, res.clone());
            // Users usually reach these pages by client-side navigation (RSC),
            // which never loads the HTML. Fetch it once too, so the page can be
            // reopened after a reload while offline.
            const htmlKey = new Request(`${url.origin}${url.pathname}`);
            if (key.url !== htmlKey.url && !(await cache.match(htmlKey))) {
              event.waitUntil(
                fetch(htmlKey.url, { credentials: "same-origin" })
                  .then((html) => (html.ok && !html.redirected ? cache.put(htmlKey, html) : undefined))
                  .catch(() => undefined),
              );
            }
          }
          return res;
        } catch (error) {
          const hit = await cache.match(key);
          if (hit) return hit;
          throw error;
        }
      })(),
    );
  }
});
