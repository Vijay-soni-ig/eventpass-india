import assert from "node:assert/strict";
import { test } from "node:test";
import { CITY_GUIDES, cityGuideFor } from "../src/lib/cityGuides";
import { landingCopy } from "../src/lib/landingPages";

const base = { total: 3, nextEvent: null, categories: [], cities: [] };

test("every guide has venues and original paragraphs, with nothing that goes stale", () => {
  assert.equal(Object.keys(CITY_GUIDES).length, 12);
  for (const [slug, guide] of Object.entries(CITY_GUIDES)) {
    assert.ok(guide.venues.length >= 1, slug);
    assert.ok(guide.paragraphs.length >= 2, slug);
    for (const text of guide.paragraphs) {
      assert.ok(text.length > 60 && text.length < 500, `${slug}: paragraph length`);
      assert.ok(!/\b(19|20)\d\d\b|\d[\d,]*\s*(sq|seats|visitors|exhibitors|halls)/i.test(text), `${slug}: no years or counts that go stale`);
    }
  }
});

test("a city page gets the guide and a venue FAQ; city+category and category pages do not", () => {
  const city = landingCopy({ ...base, cityName: "Pune", categoryName: null });
  assert.ok(city.intro.some((p) => p.includes("PIECC")));
  assert.ok(city.faqs.some((f) => f.question === "Where are events in Pune usually held?"));

  const cityCategory = landingCopy({ ...base, cityName: "Pune", categoryName: "Technology" });
  assert.ok(!cityCategory.intro.some((p) => p.includes("PIECC")));
  assert.ok(!cityCategory.faqs.some((f) => f.question.includes("usually held")));

  const category = landingCopy({ ...base, cityName: null, categoryName: "Technology" });
  assert.ok(!category.faqs.some((f) => f.question.includes("usually held")));
});

test("a city without a guide keeps the generated copy only", () => {
  assert.equal(cityGuideFor("Nowhereville"), null);
  const copy = landingCopy({ ...base, cityName: "Nowhereville", categoryName: null });
  assert.equal(copy.intro.length, 2);
});
