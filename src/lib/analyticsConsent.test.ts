import { beforeEach, describe, expect, it } from "vitest";
import { ANALYTICS_CONSENT_KEY, readAnalyticsConsent, saveAnalyticsConsent } from "./analyticsConsent";

function installStorage() {
  const data = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    },
  };
  return data;
}

describe("analytics consent", () => {
  let data: Map<string, string>;
  beforeEach(() => {
    data = installStorage();
  });

  it("has no choice until the visitor makes one", () => {
    expect(readAnalyticsConsent()).toBeNull();
  });

  it("remembers accept and decline, and ignores junk", () => {
    saveAnalyticsConsent("denied");
    expect(readAnalyticsConsent()).toBe("denied");
    saveAnalyticsConsent("granted");
    expect(readAnalyticsConsent()).toBe("granted");
    data.set(ANALYTICS_CONSENT_KEY, "maybe");
    expect(readAnalyticsConsent()).toBeNull();
  });

  it("loads the tag only on accept", () => {
    let loads = 0;
    (globalThis as unknown as { window: { exhibittixLoadAnalytics?: () => void } }).window.exhibittixLoadAnalytics = () => { loads += 1; };
    saveAnalyticsConsent("denied");
    expect(loads).toBe(0);
    saveAnalyticsConsent("granted");
    expect(loads).toBe(1);
    saveAnalyticsConsent(null);
    expect(readAnalyticsConsent()).toBeNull();
  });
});
