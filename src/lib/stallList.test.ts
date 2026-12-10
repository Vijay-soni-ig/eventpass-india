import { describe, expect, it } from "vitest";
import { defaultStallsExhibitionId, formatStallSize, formatStallType, matchesStallFilters, pageOf } from "./stallList";

const now = new Date("2026-12-10T00:00:00Z");

describe("defaultStallsExhibitionId", () => {
  const exhibitions = [
    { id: "old-live", status: "live" as const, startDate: "2025-01-01" },
    { id: "draft", status: "draft" as const, startDate: "2027-01-10" },
    { id: "late-live", status: "live" as const, startDate: "2027-03-01" },
    { id: "soon-live", status: "live" as const, startDate: "2027-01-05" },
  ];

  it("uses the exhibition the link asked for when it exists", () => {
    expect(defaultStallsExhibitionId(exhibitions, "draft", now)).toBe("draft");
    expect(defaultStallsExhibitionId(exhibitions, "missing", now)).toBe("soon-live");
  });

  it("prefers the next live exhibition, then a draft, then the first", () => {
    expect(defaultStallsExhibitionId(exhibitions, null, now)).toBe("soon-live");
    expect(defaultStallsExhibitionId([exhibitions[0], exhibitions[1]], null, now)).toBe("draft");
    expect(defaultStallsExhibitionId([exhibitions[0]], null, now)).toBe("old-live");
    expect(defaultStallsExhibitionId([], null, now)).toBeUndefined();
  });
});

describe("matchesStallFilters", () => {
  const held = { id: "1", code: "A-01", buyerName: null, status: "available" as const, holdActive: true };
  const sold = { id: "2", code: "B-02", buyerName: "GreenLeaf Organics", status: "sold" as const, holdActive: false };

  it("searches the stall code and the buyer", () => {
    expect(matchesStallFilters(sold, "greenleaf", "all")).toBe(true);
    expect(matchesStallFilters(sold, "b-0", "all")).toBe(true);
    expect(matchesStallFilters(held, "greenleaf", "all")).toBe(false);
  });

  it("keeps held stalls out of Available and in Held", () => {
    expect(matchesStallFilters(held, "", "available")).toBe(false);
    expect(matchesStallFilters(held, "", "held")).toBe(true);
    expect(matchesStallFilters(sold, "", "sold")).toBe(true);
    expect(matchesStallFilters(sold, "", "reserved")).toBe(false);
  });
});

describe("formatting", () => {
  it("writes sizes one way", () => {
    expect(formatStallSize("3x3")).toBe("3×3 m");
    expect(formatStallSize("4×4m")).toBe("4×4 m");
    expect(formatStallSize("2.5 X 3 m")).toBe("2.5×3 m");
    expect(formatStallSize("Corner")).toBe("Corner");
    expect(formatStallSize(null)).toBe("—");
  });

  it("capitalises the stall type", () => {
    expect(formatStallType("premium")).toBe("Premium");
    expect(formatStallType(null)).toBe("—");
  });
});

describe("pageOf", () => {
  it("slices pages and keeps the page in range", () => {
    const items = Array.from({ length: 30 }, (_, i) => i);
    expect(pageOf(items, 2, 25)).toMatchObject({ page: 2, totalPages: 2, from: 26, to: 30 });
    expect(pageOf(items, 9, 25).page).toBe(2);
    expect(pageOf([], 1, 25)).toMatchObject({ page: 1, totalPages: 1, from: 0, to: 0 });
  });
});
