import { describe, expect, it } from "vitest";
import { externalAddress, inAppPath, isPageOfOurs } from "../../mobile/web/links";

const android = { app: "https://localhost", site: "https://exhibittix.com" };
const iphone = { app: "capacitor://localhost", site: "https://exhibittix.com" };

describe("links in the app", () => {
  it("keeps our own pages in the app, from the app, the website or a QR code", () => {
    expect(inAppPath("https://localhost/event/1?a=2#hall-map", android)).toBe("/event/1?a=2#hall-map");
    expect(inAppPath("capacitor://localhost/my-tickets", iphone)).toBe("/my-tickets");
    expect(inAppPath("https://exhibittix.com/stamp/abc", iphone)).toBe("/stamp/abc");
    expect(inAppPath("https://www.exhibittix.com/", android)).toBe("/");
  });

  it("does not take look-alike addresses for ours", () => {
    for (const href of ["https://exhibittix.com.evil.example/x", "https://localhost.evil.example/x", "http://exhibittix.com/x", "https://evil.example/?https://exhibittix.com", "javascript:alert(1)", "not an address"]) expect(inAppPath(href, android)).toBeNull();
  });

  it("knows a page from a file or an answer of the server", () => {
    for (const path of ["/", "/event/1", "/my-tickets/event/2#x", "/events?q=www.b.com"]) expect(isPageOfOurs(path)).toBe(true);
    for (const path of ["/api/health", "/uploads/a.png", "/embed/1", "/og-image.jpg", "/robots.txt?x=1"]) expect(isPageOfOurs(path)).toBe(false);
  });

  it("opens the rest in the browser, never at the app's own address", () => {
    expect(externalAddress("https://wa.me/?text=hi", android.site)).toBe("https://wa.me/?text=hi");
    expect(externalAddress("https://localhost/og-image.jpg", android.site)).toBe("https://exhibittix.com/og-image.jpg");
    expect(externalAddress("tel:+911234", android.site)).toBeNull();
  });
});
