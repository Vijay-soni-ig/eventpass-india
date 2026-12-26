import { describe, expect, it } from "vitest";
import { planToScene, type PlanInput } from "@/components/floorplan/three/planToScene";
import { planDirections, type Spot } from "./directions";
import { buildWalkGrid } from "./walkGrid";

const box = (id: string, x: number, y: number, width: number, height: number) => ({ id: `o-${id}`, stallId: id, x, y, width, height, rotation: 0, stall: { stallType: "standard", size: null } });
const element = (type: string, x: number, y: number, width: number, height: number) => ({ id: type + x, type, label: null, x, y, width, height, rotation: 0 });

// A 40 m x 30 m hall (0.1 m per unit). A wall of stall W spans it from the left with a gap on the right; the gate is
// bottom left, so the way to the back goes right along the front aisle and left again behind W.
const plan: PlanInput = {
  canvasWidth: 400,
  canvasHeight: 300,
  scaleMetresPerUnit: 0.1,
  objects: [box("W", 0, 120, 340, 60), box("back", 40, 0, 40, 40), box("front", 150, 210, 30, 30)],
  elements: [element("entrance", 20, 285, 40, 15), element("restroom", 0, 60, 20, 30), element("restroom", 380, 200, 20, 30)],
};
const names = ["W", "back", "front"];
const nameOf = (spot: Spot) => ("booth" in spot ? names[spot.booth] : plan.elements![spot.element].type);

describe("planDirections", () => {
  const scene = planToScene(plan);
  const grid = buildWalkGrid(scene);

  it("tells a visitor from the entrance each turn, by what is at the corner", () => {
    const way = planDirections(scene, grid, null, [{ booth: 1 }], nameOf)!;
    expect(way.points[0].z).toBeGreaterThan(12);
    // Right out of the gate, then left around both corners of W.
    expect(way.steps.map((s) => s.turn)).toEqual(["right", "left", "left", "arrive"]);
    expect(way.steps[0].text).toMatch(/^From entrance, /);
    expect(way.steps[1].text).toMatch(/^At W, turn left and walk \d+ m\.$/);
    expect(way.steps[3].text).toMatch(/^You will see back /);
  });

  it("names the entrance the walk starts at when there are several and the visitor has not said", () => {
    const two = planToScene({ ...plan, elements: [element("entrance", 20, 285, 40, 15), element("entrance", 340, 285, 40, 15)] });
    const way = planDirections(two, buildWalkGrid(two), null, [{ booth: 1 }], (spot) => ("booth" in spot ? names[spot.booth] : ["West gate", "East gate"][spot.element]))!;
    expect(way.steps[0].text).toMatch(/^From East gate, /);
  });

  it("starts from a stall with the stall behind the visitor", () => {
    // Out of the front of "front" (the side facing the aisle), and never "At front, turn".
    const way = planDirections(scene, grid, { booth: 2 }, [{ booth: 1 }], nameOf)!;
    expect(way.steps[0].text).toMatch(/^With front behind you, /);
    expect(way.steps.slice(1).map((s) => s.text).join(" ")).not.toContain("front");
  });

  it("turns the right way round when walked back", () => {
    const back = planDirections(scene, grid, { booth: 1 }, [{ booth: 2 }], nameOf)!;
    const turns = back.steps.filter((s) => s.text.startsWith("At W")).map((s) => s.turn);
    expect(turns.length).toBeGreaterThan(0);
    expect(new Set(turns)).toEqual(new Set(["right"]));
  });

  it("goes to the nearest of several places, by walking and not in a straight line", () => {
    // In a straight line the left restroom is nearer to the gate, but W is in the way.
    const way = planDirections(scene, grid, { element: 0 }, [{ element: 1 }, { element: 2 }], nameOf)!;
    expect(way.to).toEqual({ element: 2 });
  });

  it("says every turn of a zigzag, though each brings the walk back to the way it was going", () => {
    // Two walls with their gaps at opposite ends of the middle aisle; the walk to the far corner bends right, left, right.
    const zigzag = planToScene({
      ...plan,
      objects: [box("a", 0, 60, 150, 100), box("b", 190, 60, 210, 100), box("goal", 340, 0, 40, 25)],
      elements: [element("entrance", 0, 200, 20, 40)],
    });
    const way = planDirections(zigzag, buildWalkGrid(zigzag), { element: 0 }, [{ booth: 2 }], (spot) => ("booth" in spot ? ["a", "b", "goal"][spot.booth] : "gate"))!;
    expect(way.steps.map((s) => s.turn).slice(1)).toEqual(["left", "right", "arrive"]);
  });

  it("has no way to somewhere closed off", () => {
    const closed = planToScene({ ...plan, objects: [box("wall", 0, 120, 400, 60), box("back", 40, 0, 40, 40)] });
    expect(planDirections(closed, buildWalkGrid(closed), null, [{ booth: 1 }], nameOf)).toBeNull();
  });

  it("says so when the walk is no walk at all", () => {
    const way = planDirections(scene, grid, { booth: 1 }, [{ booth: 1 }], nameOf)!;
    expect(way.metres).toBe(0);
    expect(way.steps).toHaveLength(1);
  });
});
