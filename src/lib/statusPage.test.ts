import { describe, expect, it } from "vitest";
import { parseStatusPageUrl } from "./statusPage";
import { CHANGELOG } from "../content/changelog";

describe("status page link", () => {
  it("accepts only https addresses", () => {
    expect(parseStatusPageUrl("https://status.exhibittix.com")).toBe("https://status.exhibittix.com/");
    expect(parseStatusPageUrl("http://status.exhibittix.com")).toBeNull();
    expect(parseStatusPageUrl("javascript:alert(1)")).toBeNull();
    expect(parseStatusPageUrl("not a url")).toBeNull();
    expect(parseStatusPageUrl("")).toBeNull();
    expect(parseStatusPageUrl(undefined)).toBeNull();
  });
});

describe("changelog", () => {
  it("is newest first with real dates and at least one item per entry", () => {
    const dates = CHANGELOG.map((e) => e.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    for (const entry of CHANGELOG) {
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.items.length).toBeGreaterThan(0);
    }
  });
});
