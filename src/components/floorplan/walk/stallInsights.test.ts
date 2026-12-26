import { describe, expect, it } from "vitest";
import { planToScene, type PlanInput } from "@/components/floorplan/three/planToScene";
import { buildWalkGrid, canStand, cellOf, distanceField, moveWithin, nearestWalkable, walkBack } from "./walkGrid";
import { computeHallInsights, viewpointFor, walkFromEntrance, walkStart } from "./stallInsights";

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

// A 40 m x 30 m hall (0.1 m per unit) with the entrance in the middle of the bottom edge.
const hall = (objects: PlanInput["objects"], elements: PlanInput["elements"] = []): PlanInput => ({
  canvasWidth: 400,
  canvasHeight: 300,
  scaleMetresPerUnit: 0.1,
  objects,
  elements: [{ id: "gate", type: "entrance", label: "Main gate", x: 170, y: 285, width: 60, height: 15, rotation: 0 }, ...elements],
});

describe("walk grid", () => {
  it("routes around a stall instead of through it", () => {
    // A wide stall straight between the gate and a point behind it.
    const scene = planToScene(hall([stall("wall", 100, 140, 200, 30)]));
    const grid = buildWalkGrid(scene);
    const from = nearestWalkable(grid, 0, 14);
    const to = nearestWalkable(grid, 0, -6);
    const path = walkBack(distanceField(grid, [from]), to);
    expect(path.length).toBeGreaterThan(0);
    expect(path.every((cell) => !grid.blocked[cell])).toBe(true);
    // Straight through would be 20 m; going round the 20 m wide stall is longer.
    expect(distanceField(grid, [from]).dist[to]).toBeGreaterThan(24);
  });

  it("treats pillars as obstacles", () => {
    // Pillar centred on canvas (200, 150), the middle of the hall.
    const scene = planToScene(hall([], [{ id: "p", type: "pillar", label: null, x: 195, y: 145, width: 10, height: 10, rotation: 0 }]));
    const grid = buildWalkGrid(scene);
    const [c, r] = cellOf(grid, 0, 0);
    expect(grid.blocked[r * grid.cols + c]).toBe(1);
    expect(nearestWalkable(grid, 0, 0)).not.toBe(r * grid.cols + c);
  });
});

describe("stall insights", () => {
  it("ranks a stall by the entrance above one in a back corner", () => {
    const scene = planToScene(
      hall(
        [stall("front", 230, 220), stall("corner", 0, 0), stall("mid-a", 100, 120), stall("mid-b", 260, 120)],
        [{ id: "food", type: "food", label: null, x: 350, y: 120, width: 40, height: 40, rotation: 0 }]
      )
    );
    const insights = computeHallInsights(scene);
    const [front, corner] = insights.stalls;
    expect(insights.assumedEntrance).toBe(false);
    expect(front.percentile).toBeGreaterThan(corner.percentile);
    expect(front.toEntrance).not.toBeNull();
    expect(front.toEntrance!).toBeLessThan(corner.toEntrance!);
    expect(front.toFood).not.toBeNull();
    expect(front.toStage).toBeNull();
  });

  it("finds neighbours and assumes a front entrance when the plan has none", () => {
    const scene = planToScene({ canvasWidth: 400, canvasHeight: 300, scaleMetresPerUnit: 0.1, objects: [stall("a", 100, 100), stall("b", 130, 100), stall("far", 300, 100)] });
    const insights = computeHallInsights(scene);
    expect(insights.assumedEntrance).toBe(true);
    expect(insights.stalls[0].neighbours).toEqual([1]);
    expect(insights.stalls[2].neighbours).toEqual([]);
  });

  it("draws the walk from the entrance to the stall front", () => {
    const scene = planToScene(hall([stall("a", 100, 100)]));
    const insights = computeHallInsights(scene);
    const walk = walkFromEntrance(scene, insights, 0);
    expect(walk.length).toBeGreaterThanOrEqual(2);
    // Starts at the gate (bottom middle), ends near the stall.
    expect(walk[0].z).toBeGreaterThan(12);
    expect(Math.hypot(walk[walk.length - 1].x - scene.booths[0].x, walk[walk.length - 1].z - scene.booths[0].z)).toBeLessThan(4);
  });
});

describe("walking the aisles", () => {
  it("starts at the entrance facing into the hall", () => {
    const scene = planToScene(hall([stall("a", 100, 100)]));
    const start = walkStart(scene, buildWalkGrid(scene));
    // The gate is in the middle of the bottom edge (z = +14 m); the hall lies towards -z.
    expect(start.x).toBeCloseTo(0, 0);
    expect(start.z).toBeGreaterThan(12);
    expect(Math.abs(start.yaw)).toBeCloseTo(Math.PI, 1);
  });

  it("starts facing along an aisle when a stall stands straight ahead", () => {
    // A 6 m wide stall 5 m in front of the gate, with open floor on both sides of it.
    const scene = planToScene(hall([stall("a", 170, 205, 60, 30)]));
    const grid = buildWalkGrid(scene);
    const { x, z, yaw } = walkStart(scene, grid);
    for (let metres = 0; metres <= 12; metres += 0.5) expect(canStand(grid, x + Math.sin(yaw) * metres, z + Math.cos(yaw) * metres)).toBe(true);
    // Still into the hall, not along its front wall.
    expect(Math.cos(yaw)).toBeLessThan(-0.5);
  });

  it("starts facing the side where the stalls are", () => {
    // A row of stalls before the gate that reaches much further to the left (-x) than to the right.
    const row = Array.from({ length: 6 }, (_, i) => stall(`r${i}`, 40 + i * 30, 215));
    const scene = planToScene(hall(row));
    const { yaw } = walkStart(scene, buildWalkGrid(scene));
    expect(Math.sin(yaw)).toBeLessThan(0);
  });

  it("does not walk into a stall or out of the hall, and slides along a stall's wall", () => {
    // Stall a covers x -10..-7 m, z -5..-2 m.
    const scene = planToScene(hall([stall("a", 100, 100)]));
    const grid = buildWalkGrid(scene);
    expect(canStand(grid, -8.5, -3.5)).toBe(false);
    expect(canStand(grid, -8.5, 2)).toBe(true);
    expect(canStand(grid, 25, 0)).toBe(false);

    // Walking diagonally into the stall's front keeps only the sideways part of the step.
    const from = { x: -8.5, z: -1.4 };
    const next = moveWithin(grid, from.x, from.z, 0.5, -0.5);
    expect(next.z).toBeCloseTo(from.z, 5);
    expect(next.x).toBeCloseTo(from.x + 0.5, 5);
    // Straight into it does not move at all.
    expect(moveWithin(grid, from.x, from.z, 0, -0.5)).toEqual(from);
  });

  it("looks at a stall from where its name board can be read, also when the walk arrives at its side", () => {
    const booth = { x: 0, z: 0, width: 4, depth: 4, rotationY: 0, openSides: ["s", "e"] };
    const scene = { booths: [booth] } as unknown as ReturnType<typeof planToScene>;
    const front = viewpointFor(scene, 0, [{ x: 0, z: 9 }, { x: 0, z: 3 }], 5);
    expect(front).toEqual({ x: 0, z: 7 });
    const side = viewpointFor(scene, 0, [{ x: 9, z: 0 }, { x: 3, z: 0 }], 5);
    // Mostly in front of the board (the south side), a little towards the side the walk came from.
    expect(side.z).toBe(7);
    expect(side.x).toBeGreaterThan(0);
    expect(side.x).toBeLessThan(side.z);
  });
});
