import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ANALYTICS_CONSENT_KEY, COOKIE_SETTINGS_EVENT, isAnalyticsBlockedPath, openCookieSettings, readAnalyticsConsent, saveAnalyticsConsent } from "./analyticsConsent";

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

  it("Cookie settings asks the notice to open again", () => {
    const fired: string[] = [];
    const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
    w.dispatchEvent = (event: Event) => { fired.push(event.type); return true; };
    openCookieSettings();
    expect(fired).toEqual([COOKIE_SETTINGS_EVENT]);
  });
});

describe("pages where the analytics tag never runs", () => {
  const blocked = ["/feedback/abc.def", "/auth", "/forgot-password", "/reset-password", "/account/settings", "/my-tickets", "/my-tickets/orders/o1/invoice", "/event/e1/tickets", "/organizer/payments", "/platform/payments", "/exhibitor-dashboard/participations/p1/payments", "/organizer/events/e1/tickets", "/checkout", "/together/abc123", "/stamp/abc123", "/expo-pass/e1", "/badge-desk", "/stall/abc123", "/my-expo/e1"];
  const allowed = ["/", "/events", "/event/e1", "/exhibition/x1", "/organizer", "/organizer/events", "/my-ticketsx", "/pricing", "/invite", "/accounts"];

  it("covers sign-in, account, ticket and payment pages only", () => {
    for (const path of blocked) expect(isAnalyticsBlockedPath(path), path).toBe(true);
    for (const path of allowed) expect(isAnalyticsBlockedPath(path), path).toBe(false);
  });

  it("public/analytics.js applies the same rule", () => {
    const source = readFileSync(resolve(__dirname, "../../public/analytics.js"), "utf8");
    const fakeWindow: { location: { pathname: string }; localStorage: { getItem: () => null }; exhibittixAnalyticsBlockedPath?: (path: string) => boolean } = { location: { pathname: "/" }, localStorage: { getItem: () => null } };
    new Function("window", source)(fakeWindow);
    const scriptRule = fakeWindow.exhibittixAnalyticsBlockedPath!;
    for (const path of [...blocked, ...allowed]) expect(scriptRule(path), path).toBe(isAnalyticsBlockedPath(path));
  });
});
