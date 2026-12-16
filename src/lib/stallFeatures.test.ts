import { describe, expect, it } from "vitest";
import { stallFeatureLabels } from "./stallFeatures";

describe("stallFeatureLabels", () => {
  it("returns readable labels in a fixed order and ignores unknown tags", () => {
    expect(stallFeatureLabels(["water", "mystery", "two_sides_open"])).toEqual(["Open on two sides", "Water connection"]);
  });
  it("handles missing lists", () => {
    expect(stallFeatureLabels(undefined)).toEqual([]);
    expect(stallFeatureLabels(null)).toEqual([]);
  });
});
