// The last hall map a visitor opened also opens with weak or no internet. The page saves it (src/lib/offlineMap.ts,
// same cache name); this only hands it out. Nothing else is cached, and every other request goes out as usual.
const MAP_CACHE = "hall-map-v1";
const EVENT_PAGE = /^\/event\/[0-9a-f-]{36}\/?$/i;
// With a saved copy to show, a page slower than this is not waited for.
const SLOW_MS = 4000;

const savedCopy = (key) => caches.match(key, { cacheName: MAP_CACHE, ignoreVary: true }).catch(() => undefined);

async function liveOrSaved(request, key) {
  const live = fetch(request);
  live.catch(() => undefined);
  const saved = await savedCopy(key);
  if (!saved) return live;
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), SLOW_MS);
  });
  try {
    const response = await Promise.race([live, slow]);
    return response && response.status < 500 ? response : saved;
  } catch {
    return saved;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const ours = url.origin === self.location.origin;
  if (request.mode === "navigate") {
    if (ours && EVENT_PAGE.test(url.pathname)) event.respondWith(liveOrSaved(request, url.pathname.replace(/\/$/, "")));
  } else if (ours && url.pathname.startsWith("/assets/")) {
    // These names change with their content, so a saved one is never out of date.
    event.respondWith(savedCopy(url.pathname).then((saved) => saved ?? fetch(request)));
  } else if (ours && url.pathname === "/analytics.js") {
    event.respondWith(liveOrSaved(request, url.pathname));
  } else if (request.destination === "image") {
    // The plan's background picture.
    event.respondWith(fetch(request).catch(async (error) => {
      const saved = await savedCopy(request.url);
      if (saved) return saved;
      throw error;
    }));
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data?.text() ?? "" };
  }

  const title = typeof data.title === "string" && data.title ? data.title : "ExhibitTix";
  const body = typeof data.body === "string" ? data.body : "";
  const url = typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/notifications";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      badge: "/favicon-32.png",
      data: { url },
      tag: typeof data.tag === "string" ? data.tag : undefined,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url;
  if (typeof targetUrl !== "string") return;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => "focus" in client && new URL(client.url).origin === self.location.origin);
      if (existing) {
        return existing.focus().then(() => existing.navigate(targetUrl));
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
