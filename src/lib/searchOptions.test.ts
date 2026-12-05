import { describe, expect, it } from "vitest";
import { filterOptions, normalizeSearch, type SearchableOption } from "./searchOptions";

const opt = (label: string, extra: Partial<SearchableOption> = {}): SearchableOption => ({ value: label, label, ...extra });

describe("normalizeSearch", () => {
  it("ignores case, accents and punctuation", () => {
    expect(normalizeSearch("  Zürich - Old  Town ")).toBe("zurich old town");
    expect(normalizeSearch("São Paulo")).toBe("sao paulo");
    expect(normalizeSearch("Côte d'Ivoire")).toBe("cote d ivoire");
  });
});

describe("filterOptions", () => {
  const cities = ["Mumbai", "Navi Mumbai", "Pune", "Mumbra", "Bengaluru", "New Delhi", "Delhi"].map((c) => opt(c));

  it("returns the first options when nothing is typed, and says how many were left out", () => {
    const r = filterOptions(cities, "", 3);
    expect(r.options.map((o) => o.label)).toEqual(["Mumbai", "Navi Mumbai", "Pune"]);
    expect(r.hidden).toBe(4);
  });

  it("puts names that start with the text first, then word starts, then the rest", () => {
    const r = filterOptions(cities, "mum");
    expect(r.options.map((o) => o.label)).toEqual(["Mumbai", "Mumbra", "Navi Mumbai"]);
  });

  it("matches the start of any word", () => {
    expect(filterOptions(cities, "delhi").options.map((o) => o.label)).toEqual(["Delhi", "New Delhi"]);
  });

  it("matches keywords such as codes and old spellings", () => {
    const list = [opt("Bengaluru", { keywords: ["Bangalore", "BLR"] }), opt("Chennai", { keywords: ["Madras"] })];
    expect(filterOptions(list, "bangalore").options.map((o) => o.label)).toEqual(["Bengaluru"]);
    expect(filterOptions(list, "madras").options.map((o) => o.label)).toEqual(["Chennai"]);
  });

  it("finds nothing for text that matches nothing", () => {
    expect(filterOptions(cities, "zzz")).toEqual({ options: [], hidden: 0 });
  });

  it("caps the result and counts what did not fit", () => {
    const many = Array.from({ length: 500 }, (_, i) => opt(`Town ${i}`));
    const r = filterOptions(many, "town", 50);
    expect(r.options).toHaveLength(50);
    expect(r.hidden).toBe(450);
  });

  it("is accent-insensitive in both directions", () => {
    const list = [opt("Zürich"), opt("Malmö")];
    expect(filterOptions(list, "zurich").options).toHaveLength(1);
    expect(filterOptions(list, "malmo").options).toHaveLength(1);
    expect(filterOptions([opt("Zurich")], "zürich").options).toHaveLength(1);
  });
});
