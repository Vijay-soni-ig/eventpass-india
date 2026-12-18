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
  return /^\/(auth|forgot-password|reset-password|account|my-tickets)(\/|$)/.test(path) || /\/(tickets|checkout|payments?|billing)(\/|$)/.test(path);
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

export function saveAnalyticsConsent(value: AnalyticsConsent | null): void {
  try {
    if (value === null) window.localStorage.removeItem(ANALYTICS_CONSENT_KEY);
    else window.localStorage.setItem(ANALYTICS_CONSENT_KEY, value);
  } catch {
    // Storage blocked: the choice just won't be remembered.
  }
  if (value === "granted") window.exhibittixLoadAnalytics?.();
}
