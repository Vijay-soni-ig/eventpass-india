const API_URL = import.meta.env.VITE_API_URL || "";

/**
 * Count a click on a homepage banner without holding up the navigation: a
 * beacon survives the page change, and failures are ignored (the click still
 * opens the event). The server counts each visitor once per half hour.
 */
export function trackBannerClick(bannerId: string) {
  const url = `${API_URL}/api/public/home/banners/${encodeURIComponent(bannerId)}/click`;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function" && navigator.sendBeacon(url)) return;
    void fetch(url, { method: "POST", keepalive: true }).catch(() => undefined);
  } catch {
    // Counting is best effort; never block the visitor.
  }
}
