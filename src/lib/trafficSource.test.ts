import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SOURCE_TTL_MS, cleanSourceTag, recallSource, rememberSource, sourceFromSearch, sourceLabel, tagLink } from "./trafficSource";

function fakeStorage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}

describe("cleanSourceTag", () => {
  it("keeps a safe short tag and drops the rest", () => {
    expect(cleanSourceTag(" WhatsApp Group!! ")).toBe("whatsapp-group");
    expect(cleanSourceTag("<script>alert(1)</script>")).toMatch(/^[a-z0-9_-]+$/);
    expect(cleanSourceTag("")).toBeNull();
    expect(cleanSourceTag("!!!")).toBeNull();
    expect(cleanSourceTag(42)).toBeNull();
    expect(cleanSourceTag("a".repeat(90))).toHaveLength(40);
  });
});

describe("tagLink", () => {
  it("adds source and campaign and keeps existing parameters", () => {
    expect(tagLink("https://x.test/event/1", "whatsapp", "Launch Week")).toBe("https://x.test/event/1?utm_source=whatsapp&utm_campaign=launch-week");
    expect(tagLink("https://x.test/event/1?a=1", "email")).toBe("https://x.test/event/1?a=1&utm_source=email");
    expect(tagLink("https://x.test/event/1", null)).toBe("https://x.test/event/1");
    expect(tagLink("https://x.test/event/1?utm_campaign=old", "email")).toBe("https://x.test/event/1?utm_source=email");
  });
});

describe("remembering a source", () => {
  const original = globalThis.localStorage;
  beforeEach(() => { Object.defineProperty(globalThis, "localStorage", { value: fakeStorage(), configurable: true }); });
  afterEach(() => { Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true }); });

  it("reads the tag from the landing URL", () => {
    expect(sourceFromSearch("?utm_source=Instagram&utm_campaign=Diwali", 5)).toEqual({ source: "instagram", campaign: "diwali", at: 5 });
    expect(sourceFromSearch("?q=1")).toBeNull();
  });
  it("recalls the latest tag for a week, then forgets it", () => {
    rememberSource("?utm_source=instagram", 1000);
    expect(recallSource(1000 + 1000)).toEqual({ source: "instagram", campaign: null });
    rememberSource("?utm_source=email&utm_campaign=spring", 2000);
    expect(recallSource(3000)).toEqual({ source: "email", campaign: "spring" });
    expect(recallSource(2000 + SOURCE_TTL_MS + 1)).toBeNull();
  });
  it("ignores untagged visits so an earlier tag is kept", () => {
    rememberSource("?utm_source=whatsapp", 1000);
    rememberSource("?page=2", 2000);
    expect(recallSource(3000)?.source).toBe("whatsapp");
  });
});

describe("sourceLabel", () => {
  it("names untagged and known sources", () => {
    expect(sourceLabel(null)).toBe("Direct or untagged");
    expect(sourceLabel("whatsapp")).toBe("WhatsApp");
    expect(sourceLabel("hall-sign")).toBe("Sign in the hall");
    expect(sourceLabel("postcard")).toBe("Stall postcard");
    expect(sourceLabel("my-blog")).toBe("my-blog");
  });
});
