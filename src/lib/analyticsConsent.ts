export const ANALYTICS_CONSENT_KEY = "exhibittix-analytics-consent";
export type AnalyticsConsent = "granted" | "denied";

declare global {
  interface Window {
    exhibittixLoadAnalytics?: () => void;
    exhibittixAnalyticsBlockedPath?: (path: string) => boolean;
    /** Set by public/analytics.js once the tag is on the page. */
    __exhibittixTagLoaded?: boolean;
  }
}

/**
 * Pages where the tag must never run: signing in, password resets, the account, tickets and payments.
 * A tag manager can run any script its container is configured with. Same rule as public/analytics.js.
 */
export function isAnalyticsBlockedPath(path: string): boolean {
  return /^\/(auth|forgot-password|reset-password|account|my-tickets|feedback|together|stamp|expo-pass|badge-desk|stall|my-expo)(\/|$)/.test(path) || /\/(tickets|checkout|payments?|billing)(\/|$)/.test(path);
}

export function analyticsTagLoaded(): boolean {
  return typeof window !== "undefined" && window.__exhibittixTagLoaded === true;
}

export function readAnalyticsConsent(): AnalyticsConsent | null {
  try {
    const value = window.localStorage.getItem(ANALYTICS_CONSENT_KEY);
    return value === "granted" || value === "denied" ? value : null;
  } catch {
    return null;
  }
}

/** Fired by the footer's "Cookie settings" button; CookieNotice listens and asks again. */
export const COOKIE_SETTINGS_EVENT = "exhibittix:cookie-settings";

export function openCookieSettings(): void {
  window.dispatchEvent(new Event(COOKIE_SETTINGS_EVENT));
}

/**
 * Turning analytics off after the tag already ran on this page: remove the Google Analytics cookies it set.
 * The caller reloads the page so the running tag is gone too.
 */
export function clearAnalyticsCookies(): void {
  if (typeof document === "undefined") return;
  const host = window.location.hostname;
  const domains = ["", host, `.${host}`, `.${host.split(".").slice(-2).join(".")}`];
  for (const raw of document.cookie.split(";")) {
    const name = raw.split("=")[0]?.trim();
    if (!name || !/^(_ga|_gid|_gat|_gcl)/.test(name)) continue;
    for (const domain of domains) {
      document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`;
    }
  }
}

export function saveAnalyticsConsent(value: AnalyticsConsent | null): void {
  try {
    if (value === null) window.localStorage.removeItem(ANALYTICS_CONSENT_KEY);
    else window.localStorage.setItem(ANALYTICS_CONSENT_KEY, value);
  } catch {
    // Storage blocked: the choice just won't be remembered.
  }
  if (value === "granted") window.exhibittixLoadAnalytics?.();
}
