import { describe, expect, it } from "vitest";
import { planToScene } from "@/components/floorplan/three/planToScene";
import { buildWalkGrid, canStand, moveWithin } from "./walkGrid";
import { walkTo } from "./walkTo";

// A 40 m x 30 m hall with one long stall (20 m x 4 m) across its middle.
const scene = planToScene({
  canvasWidth: 400,
  canvasHeight: 300,
  scaleMetresPerUnit: 0.1,
  objects: [{ id: "o", stallId: "s", x: 100, y: 130, width: 200, height: 40, rotation: 0, stall: { stallType: "standard", size: null } }],
  elements: [],
});
const grid = buildWalkGrid(scene);

describe("walkTo", () => {
  it("walks around a stall, never through it, starting where the walker stands", () => {
    const from = { x: 0, z: 8 };
    const points = walkTo(grid, from, { x: 0, z: -8 });
    expect(points[0]).toEqual(from);
    const end = points[points.length - 1];
    expect(Math.hypot(end.x, end.z + 8)).toBeLessThan(1);
    for (let i = 1; i < points.length; i++) {
      for (let t = 0; t <= 1; t += 0.05) {
        const x = points[i - 1].x + (points[i].x - points[i - 1].x) * t;
        const z = points[i - 1].z + (points[i].z - points[i - 1].z) * t;
        expect(canStand(grid, x, z, 0)).toBe(true);
      }
    }
  });

  it("stops in front of a stall that was pressed", () => {
    const points = walkTo(grid, { x: 0, z: 8 }, { x: 0, z: 1.5 });
    const end = points[points.length - 1];
    expect(canStand(grid, end.x, end.z, 0)).toBe(true);
    expect(end.z).toBeGreaterThan(1.9);
  });

  it("never leaves the walker stuck beside a stall: they can walk on along the wall", () => {
    for (const to of [{ x: 10.1, z: 0 }, { x: -10.1, z: 0 }, { x: 0, z: 2.1 }, { x: 0, z: -2.1 }]) {
      const points = walkTo(grid, { x: 0, z: 10 }, to);
      const end = points[points.length - 1];
      const along = Math.abs(to.x) > 5 ? { dx: 0, dz: 0.1 } : { dx: 0.1, dz: 0 };
      const next = moveWithin(grid, end.x, end.z, along.dx, along.dz);
      expect(Math.hypot(next.x - end.x, next.z - end.z)).toBeGreaterThan(0.05);
      expect(canStand(grid, next.x, next.z, 0)).toBe(true);
    }
  });

  it("has nowhere to go for the spot being stood on or one far outside the hall", () => {
    expect(walkTo(grid, { x: 0, z: 8 }, { x: 0, z: 8 })).toEqual([]);
    expect(walkTo(grid, { x: 0, z: 8 }, { x: 200, z: 200 })).toEqual([]);
  });
});
