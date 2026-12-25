import { describe, expect, it } from "vitest";
import { planToScene, type PlanInput } from "@/components/floorplan/three/planToScene";
import { orderStops, planRoute } from "./route";

const stall = (id: string, x: number, y: number, w = 30, h = 30) => ({
  id: `o-${id}`,
  stallId: id,
  x,
  y,
  width: w,
  height: h,
  rotation: 0,
  stall: { stallType: "standard", size: null },
});

// A 40 m x 30 m hall (0.1 m per unit) with the entrance in the middle of the bottom edge (z = +14 m).
const hall = (objects: PlanInput["objects"]): PlanInput => ({
  canvasWidth: 400,
  canvasHeight: 300,
  scaleMetresPerUnit: 0.1,
  objects,
  elements: [{ id: "gate", type: "entrance", label: "Main gate", x: 170, y: 285, width: 60, height: 15, rotation: 0 }],
});

describe("orderStops", () => {
  it("keeps the start first and untangles a crossing (2-opt)", () => {
    // Points on a line: start at 0, stops at 1, 3, 2 along it. Nearest neighbour already finds 0-1-2-3.
    const at = [0, 1, 3, 2];
    const d = at.map((a) => at.map((b) => Math.abs(a - b)));
    const order = orderStops(d);
    expect(order[0]).toBe(0);
    expect(order.map((i) => at[i])).toEqual([0, 1, 2, 3]);
  });

  it("finds the shortest open path when nearest-neighbour would double back", () => {
    // From 0 the nearest stop is -1, but then the walk crosses back over the start to reach 2 and 3 and back again
    // to -4. The best open path goes right first: 0 → 2 → 3 → -1 → -4 = 2 + 1 + 4 + 3 = 10.
    const at = [0, -1, 2, 3, -4];
    const d = at.map((a) => at.map((b) => Math.abs(a - b)));
    const order = orderStops(d);
    const length = order.slice(1).reduce((sum, node, i) => sum + d[order[i]][node], 0);
    expect(length).toBeLessThanOrEqual(10);
  });
});

describe("planRoute", () => {
  it("visits the stall near the entrance before the one at the back, along the aisles", () => {
    const scene = planToScene(hall([stall("back", 185, 20), stall("front", 185, 200)]));
    const route = planRoute(scene, [0, 1]);
    expect(route.order).toEqual([1, 0]);
    expect(route.unreachable).toEqual([]);
    expect(route.points.length).toBeGreaterThan(1);
    // Starts at the gate.
    expect(route.points[0].z).toBeGreaterThan(12);
    expect(route.legs).toHaveLength(2);
    expect(route.legs[0]).toBeLessThan(route.legs[1]);
    expect(route.metres).toBe(route.legs[1]);
  });

  it("leaves out a stall no aisle leads to", () => {
    // A closed ring of stalls with open floor inside it and one stall in the middle: walkable, but cut off.
    const scene = planToScene(
      hall([
        stall("inner", 165, 105, 20, 20),
        stall("n", 100, 40, 150, 20),
        stall("s", 100, 170, 150, 20),
        stall("w", 100, 60, 20, 110),
        stall("e", 230, 60, 20, 110),
        stall("free", 300, 200),
      ])
    );
    const route = planRoute(scene, [0, 5]);
    expect(route.unreachable).toEqual([0]);
    expect(route.order).toEqual([5]);
  });

  it("returns an empty route for no stops", () => {
    const scene = planToScene(hall([stall("a", 100, 100)]));
    expect(planRoute(scene, [])).toMatchObject({ order: [], points: [], metres: 0 });
  });
});
