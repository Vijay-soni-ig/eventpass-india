export const ANALYTICS_CONSENT_KEY = "exhibittix-analytics-consent";
export type AnalyticsConsent = "granted" | "denied";

declare global {
  interface Window {
    exhibittixLoadAnalytics?: () => void;
  }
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
