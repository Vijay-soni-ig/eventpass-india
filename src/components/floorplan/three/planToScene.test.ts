import { describe, expect, it } from "vitest";
import { backgroundPlacement, BOOTH_HEIGHT, openSidesFor, parseSizeMetres, planToScene, resolveScale, type PlanInput } from "./planToScene";

const stall = (id: string, x: number, y: number, w = 30, h = 30, extra: Partial<PlanInput["objects"][number]["stall"]> = {}, rotation = 0) => ({
  id: `o-${id}`,
  stallId: id,
  x,
  y,
  width: w,
  height: h,
  rotation,
  stall: { stallType: "standard", size: null, ...extra },
});

const plan = (objects: PlanInput["objects"], more: Partial<PlanInput> = {}): PlanInput => ({ canvasWidth: 300, canvasHeight: 200, objects, ...more });

describe("parseSizeMetres", () => {
  it("reads the ways organizers write sizes, shorter side first", () => {
    expect(parseSizeMetres("3x3")).toEqual([3, 3]);
    expect(parseSizeMetres("4.5 x 3 m")).toEqual([3, 4.5]);
    expect(parseSizeMetres("3m × 2m")).toEqual([2, 3]);
    expect(parseSizeMetres("large")).toBeNull();
    expect(parseSizeMetres(null)).toBeNull();
  });
});

describe("resolveScale", () => {
  it("uses the organizer's calibration first", () => {
    expect(resolveScale(plan([stall("a", 0, 0)], { scaleMetresPerUnit: "0.1" }))).toEqual({ metresPerUnit: 0.1, measured: true });
  });

  it("falls back to written stall sizes", () => {
    const result = resolveScale(plan([stall("a", 0, 0, 30, 30, { size: "3 x 3 m" }), stall("b", 40, 0, 60, 30, { size: "3x6" })]));
    expect(result.measured).toBe(false);
    expect(result.metresPerUnit).toBeCloseTo(0.1);
  });

  it("assumes a 3 m stall when nothing is written", () => {
    expect(resolveScale(plan([stall("a", 0, 0, 60, 60)])).metresPerUnit).toBeCloseTo(0.05);
  });
});

describe("planToScene", () => {
  it("centres the hall on the origin and converts to metres", () => {
    const scene = planToScene(plan([stall("a", 0, 0, 30, 30)], { scaleMetresPerUnit: 0.1 }));
    expect(scene.width).toBeCloseTo(30);
    expect(scene.depth).toBeCloseTo(20);
    const booth = scene.booths[0];
    // Canvas centre (15, 15) -> hall (15 - 150, 15 - 100) units.
    expect(booth.x).toBeCloseTo(-13.5);
    expect(booth.z).toBeCloseTo(-8.5);
    expect(booth.width).toBeCloseTo(3);
  });

  it("turns a stall the same way as the 2D map (clockwise on screen)", () => {
    const scene = planToScene(plan([stall("a", 100, 100, 30, 30, {}, 90)], { scaleMetresPerUnit: 0.1 }));
    expect(scene.booths[0].rotationY).toBeCloseTo(-Math.PI / 2);
  });

  it("gives a standard stall three walls, a corner stall two and an island none", () => {
    const scene = planToScene(
      plan(
        [stall("std", 100, 80), stall("corner", 200, 80, 30, 30, { stallType: "corner" }), stall("island", 20, 80, 30, 30, { stallType: "island" })],
        { scaleMetresPerUnit: 0.1 }
      )
    );
    const [std, corner, island] = scene.booths;
    expect(std.walls).toHaveLength(3);
    expect(std.openSides).toHaveLength(1);
    expect(corner.walls).toHaveLength(2);
    expect(island.walls).toHaveLength(0);
    expect(island.fascias).toHaveLength(2);
    expect(std.fascias[0].y).toBeLessThan(BOOTH_HEIGHT);
  });

  it("opens a stall towards free floor, not into its neighbour", () => {
    // Two stalls back to back: a above b. a must not open downwards into b, nor b upwards into a.
    const scene = planToScene(plan([stall("a", 100, 60), stall("b", 100, 90)], { scaleMetresPerUnit: 0.1 }));
    expect(scene.booths[0].openSides[0]).not.toBe("s");
    expect(scene.booths[1].openSides[0]).not.toBe("n");
  });

  it("prefers the side that faces an aisle", () => {
    const scene = planToScene(
      plan([stall("a", 100, 60)], {
        scaleMetresPerUnit: 0.1,
        elements: [{ id: "aisle", type: "aisle", label: null, x: 140, y: 0, width: 40, height: 200, rotation: 0 }],
      })
    );
    expect(scene.booths[0].openSides[0]).toBe("e");
  });
});

describe("inside a stall", () => {
  it("shows the name on the back wall, facing the front, with a counter before it", () => {
    // 3 x 3 m at 0.1 m per unit, front towards the bottom of the plan (+z).
    const [booth] = planToScene(plan([stall("a", 100, 100)], { scaleMetresPerUnit: 0.1 })).booths;
    expect(booth.openSides).toEqual(["s"]);
    expect(booth.backBoard?.rotationY).toBeCloseTo(0);
    expect(booth.backBoard!.z).toBeGreaterThan(booth.z - 1.5);
    expect(booth.backBoard!.z).toBeLessThan(booth.z - 1.3);
    expect(booth.counter!.z).toBeGreaterThan(booth.backBoard!.z + 0.5);
    expect(booth.counter!.z).toBeLessThan(booth.z);
    // One picture serves both boards, so their proportions must match.
    expect(booth.backBoard!.width / booth.backBoard!.height).toBeCloseTo(booth.fascias[0].width / booth.fascias[0].height);
  });

  it("leaves an island open and puts no counter in a tiny stall", () => {
    const { booths } = planToScene(plan([stall("i", 20, 20, 60, 60, { stallType: "island" }), stall("t", 200, 100, 15, 15)], { scaleMetresPerUnit: 0.1 }));
    expect([booths[0].backBoard, booths[0].counter]).toEqual([null, null]);
    expect(booths[1].backBoard).not.toBeNull();
    expect(booths[1].counter).toBeNull();
  });
});

describe("openSidesFor", () => {
  it("never opens onto the outside of the hall when another side is free", () => {
    const sides = openSidesFor({ cx: 15, cy: 100, w: 30, h: 30, deg: 0 }, { stallType: "standard" }, [], [], { width: 300, height: 200 }, 5);
    expect(sides).toEqual(["s"]);
    const atBottom = openSidesFor({ cx: 150, cy: 190, w: 30, h: 20, deg: 0 }, { stallType: "standard" }, [], [], { width: 300, height: 200 }, 15);
    expect(atBottom[0]).not.toBe("s");
  });
});

describe("backgroundPlacement", () => {
  it("contains, stretches and covers like the 2D background", () => {
    expect(backgroundPlacement("contain", 2, 30, 30)).toMatchObject({ width: 30, depth: 15 });
    expect(backgroundPlacement("stretch", 2, 30, 30)).toMatchObject({ width: 30, depth: 30, repeatX: 1 });
    const cover = backgroundPlacement("cover", 2, 30, 30);
    expect(cover).toMatchObject({ width: 30, depth: 30, repeatX: 0.5, offsetX: 0.25 });
  });
});
