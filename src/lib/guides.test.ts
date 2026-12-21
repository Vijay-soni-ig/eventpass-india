import { describe, expect, it } from "vitest";
import { GUIDES, type Guide } from "../content/guides";
import { buildGuideJsonLd, findGuide, guideReadingMinutes, publishedGuides } from "./guides";

const sample = (over: Partial<Guide>): Guide => ({
  slug: "s", title: "T", description: "D", category: "C", status: "draft", updatedOn: "2026-01-01", blocks: [{ type: "p", text: "one two three" }], ...over,
});

describe("guides", () => {
  it("lists only published guides", () => {
    const list = [sample({ slug: "a", status: "published", publishedOn: "2026-01-02" }), sample({ slug: "b" })];
    expect(publishedGuides(list).map((g) => g.slug)).toEqual(["a"]);
  });

  it("finds a guide by slug and returns undefined for unknown or missing slugs", () => {
    expect(findGuide(GUIDES[0].slug)?.slug).toBe(GUIDES[0].slug);
    expect(findGuide("nope")).toBeUndefined();
    expect(findGuide(undefined)).toBeUndefined();
  });

  it("has unique slugs, a title and description, and a publish date on every published guide", () => {
    expect(new Set(GUIDES.map((g) => g.slug)).size).toBe(GUIDES.length);
    for (const g of GUIDES) {
      expect(g.slug).toMatch(/^[a-z0-9-]+$/);
      expect(g.title.length).toBeGreaterThan(10);
      expect(g.description.length).toBeGreaterThan(30);
      expect(g.description.length).toBeLessThanOrEqual(200);
      if (g.status === "published") expect(g.publishedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("estimates reading time of at least one minute", () => {
    expect(guideReadingMinutes(sample({}))).toBe(1);
    expect(guideReadingMinutes(sample({ blocks: [{ type: "p", text: Array(650).fill("w").join(" ") }] }))).toBe(3);
  });

  it("builds Article markup that matches the page", () => {
    const ld = buildGuideJsonLd(sample({ slug: "x", title: "Hello" }));
    expect(ld["@type"]).toBe("Article");
    expect(ld.headline).toBe("Hello");
    expect(ld.mainEntityOfPage).toBe("https://exhibittix.com/guides/x");
  });
});
