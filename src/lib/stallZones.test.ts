import { describe, expect, it } from "vitest";
import { describeSkipped, summarizeZones } from "./stallZones";

describe("summarizeZones", () => {
  it("groups by zone with price spans and ignores stalls without one", () => {
    const zones = summarizeZones([
      { id: "1", zone: "Entrance", price: 20000 },
      { id: "2", zone: "entrance ", price: "15000" },
      { id: "3", zone: "Hall A", price: 9000 },
      { id: "4", zone: null, price: 5000 },
      { id: "5", price: 5000 },
    ]);
    expect(zones).toEqual([
      { zone: "Entrance", stallIds: ["1", "2"], min: 15000, max: 20000 },
      { zone: "Hall A", stallIds: ["3"], min: 9000, max: 9000 },
    ]);
  });
});

describe("describeSkipped", () => {
  it("is empty when nothing was skipped", () => {
    expect(describeSkipped([])).toBe("");
  });
  it("names the first few stalls and the reason", () => {
    const skipped = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, code: `A-${i}`, reason: "Booked or reserved stalls keep their price, type and size." }));
    const text = describeSkipped(skipped);
    expect(text).toContain("7 left unchanged");
    expect(text).toContain("A-0, A-1, A-2, A-3, A-4 and 2 more");
    expect(text).toContain("keep their price");
  });
});
