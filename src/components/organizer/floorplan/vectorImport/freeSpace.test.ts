import { describe, expect, it } from "vitest";
import { boundsOf, fitIntoFreeSpace, MIN_FIT_SCALE, placeBox } from "./freeSpace";
import { countOverlapping } from "./candidates";
import { visualBounds } from "../floorPlanGeometry";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe("fitIntoFreeSpace", () => {
  it("fits a group beside the existing stalls without overlapping them", () => {
    const existing = [box(0, 0, 400, 1000)]; // the left 40% of a 1000x1000 plan is taken
    const group = { x: 0, y: 0, width: 1000, height: 600 };
    const placement = fitIntoFreeSpace(1000, 1000, existing, group)!;
    expect(placement).not.toBeNull();
    expect(placement.scale).toBeLessThan(0.65);
    expect(placement.scale).toBeGreaterThan(0.5);
    const placed = [placeBox(box(0, 0, 1000, 600), placement), placeBox(box(500, 300, 500, 300), placement)];
    expect(countOverlapping(placed, existing)).toBe(0);
    for (const p of placed) {
      expect(p.x).toBeGreaterThanOrEqual(399);
      expect(p.x + p.width).toBeLessThanOrEqual(1001);
      expect(p.y + p.height).toBeLessThanOrEqual(1001);
    }
  });

  it("keeps clear of a turned aisle when given the area it really covers", () => {
    // A 1000 x 40 aisle turned a quarter: it runs top to bottom through the middle, not left to right.
    const aisle = visualBounds({ id: "aisle", ...box(0, 480, 1000, 40), rotation: 90 });
    const placement = fitIntoFreeSpace(1000, 1000, [aisle], { x: 0, y: 0, width: 1000, height: 1000 })!;
    const placed = placeBox(box(0, 0, 1000, 1000), placement);
    expect(countOverlapping([placed], [aisle])).toBe(0);
    expect(placement.scale).toBeGreaterThan(0.4);
  });

  it("does not enlarge a group that already fits", () => {
    const placement = fitIntoFreeSpace(1000, 1000, [box(0, 0, 100, 100)], { x: 600, y: 600, width: 200, height: 200 })!;
    expect(placement.scale).toBe(1);
  });

  it("uses the gap between stalls, not only the edges", () => {
    // Two columns of stalls with a wide empty band between them.
    const existing = [box(0, 0, 300, 1000), box(700, 0, 300, 1000)];
    const placement = fitIntoFreeSpace(1000, 1000, existing, { x: 0, y: 0, width: 300, height: 500 })!;
    expect(placement.scale).toBeGreaterThan(0.9);
    const p = placeBox(box(0, 0, 300, 500), placement);
    expect(p.x).toBeGreaterThanOrEqual(300);
    expect(p.x + p.width).toBeLessThanOrEqual(700);
  });

  it("returns null when the plan is full or only a sliver is free", () => {
    expect(fitIntoFreeSpace(1000, 1000, [box(0, 0, 1000, 1000)], { x: 0, y: 0, width: 500, height: 500 })).toBeNull();
    expect(fitIntoFreeSpace(1000, 1000, [box(0, 0, 980, 1000)], { x: 0, y: 0, width: 1000, height: 1000 })!).toBeNull();
    expect(MIN_FIT_SCALE).toBeGreaterThan(0);
  });

  it("rejects unusable sizes", () => {
    expect(fitIntoFreeSpace(0, 1000, [], { x: 0, y: 0, width: 10, height: 10 })).toBeNull();
    expect(fitIntoFreeSpace(1000, 1000, [], { x: 0, y: 0, width: 0, height: 10 })).toBeNull();
  });
});

describe("boundsOf and placeBox", () => {
  it("bounds the boxes and moves and shrinks one", () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([box(10, 20, 30, 40), box(100, 5, 10, 10)])).toEqual({ x: 10, y: 5, width: 100, height: 55 });
    expect(placeBox({ ...box(10, 20, 30, 40), rotation: 15 }, { scale: 0.5, dx: 100, dy: 200 })).toEqual({ x: 105, y: 210, width: 15, height: 20, rotation: 15 });
  });
});
