import { describe, expect, it } from "vitest";
import { parseStallSize, planScaleFromImport, sizeLabels } from "./candidates";
import type { RectCandidate } from "./types";

const stall = (id: string, width: number, height: number): RectCandidate => ({ id, layer: "L", cx: 0, cy: 0, width, height, rotation: 0, exact: true });

describe("planScaleFromImport", () => {
  it("combines the file's units with how much the drawing was scaled", () => {
    // Millimetres drawn at a tenth of a canvas unit each: one canvas unit is 10 mm.
    expect(planScaleFromImport(0.001, 0.1)).toBe(0.01);
  });

  it("is undefined when the file states no units or the result is unusable", () => {
    expect(planScaleFromImport(undefined, 1)).toBeUndefined();
    expect(planScaleFromImport(0.001, 0)).toBeUndefined();
    expect(planScaleFromImport(0.001, 1000)).toBeUndefined();
    expect(planScaleFromImport(5000, 1)).toBeUndefined();
  });
});

describe("parseStallSize", () => {
  it("takes a bare number as the typical shorter side in metres", () => {
    expect(parseStallSize("3")).toEqual({ kind: "side", metres: 3 });
    expect(parseStallSize(" 2.5 m ")).toEqual({ kind: "side", metres: 2.5 });
  });

  it("takes anything else as one label for every stall", () => {
    expect(parseStallSize("3x3 m")).toEqual({ kind: "label", label: "3x3 m" });
    expect(parseStallSize(" 9 sq m ")).toEqual({ kind: "label", label: "9 sq m" });
    expect(parseStallSize("-2")).toEqual({ kind: "label", label: "-2" });
  });

  it("is empty for blank input", () => {
    expect(parseStallSize("  ")).toBeNull();
  });
});

describe("sizeLabels", () => {
  it("scales every stall from the typical shorter side", () => {
    // Drawing units: most stalls are 100 x 100 (3 m), one is 100 x 150, one is 200 x 100.
    const labels = sizeLabels([stall("a", 100, 100), stall("b", 100, 100), stall("c", 100, 150), stall("d", 200, 100)], 3);
    expect(labels.get("a")).toBe("3 x 3 m");
    expect(labels.get("c")).toBe("3 x 4.5 m");
    expect(labels.get("d")).toBe("3 x 6 m");
  });

  it("writes the shorter side first whichever way the stall is drawn", () => {
    const labels = sizeLabels([stall("a", 60, 100), stall("b", 100, 60), stall("c", 60, 100)], 3);
    expect(labels.get("a")).toBe("3 x 5 m");
    expect(labels.get("b")).toBe("3 x 5 m");
  });

  it("rounds to the nearest half metre", () => {
    const labels = sizeLabels([stall("a", 100, 100), stall("b", 100, 100), stall("c", 100, 124)], 3);
    expect(labels.get("c")).toBe("3 x 3.5 m");
  });

  it("returns nothing for blank, zero, negative or non-numeric input and for no stalls", () => {
    const one = [stall("a", 100, 60)];
    expect(sizeLabels(one, Number(""))).toEqual(new Map());
    expect(sizeLabels(one, 0)).toEqual(new Map());
    expect(sizeLabels(one, -2)).toEqual(new Map());
    expect(sizeLabels(one, Number.NaN)).toEqual(new Map());
    expect(sizeLabels(one, Infinity)).toEqual(new Map());
    expect(sizeLabels([], 3)).toEqual(new Map());
  });

  it("keeps labels within the stall size-label limit of 40 characters", () => {
    const labels = sizeLabels([stall("a", 1, 1), stall("b", 1, 1), stall("c", 1, 100000)], 100000);
    for (const label of labels.values()) expect(label.length).toBeLessThanOrEqual(40);
  });
});
