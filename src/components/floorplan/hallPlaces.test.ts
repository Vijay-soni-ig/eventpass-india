import { describe, expect, it } from "vitest";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import { filterOptions } from "@/lib/searchOptions";
import { hallOf, hasPlace, placeOptions, toCanvas } from "./hallPlaces";

const object = (id: string, code: string, x: number, exhibitor?: string) => ({ id: `o-${id}`, stallId: id, x, y: 100, width: 30, height: 30, rotation: 0, zIndex: 1, labelVisible: true, stall: { id, code, stallType: "standard", size: null, price: 1, status: "sold", exhibitor: exhibitor ? { name: exhibitor } : undefined } });
const element = (id: string, type: string, x: number, label: string | null = null) => ({ id, type, label, x, y: 280, width: 40, height: 15, rotation: 0, zIndex: 0 });
const plan = {
  id: "p",
  name: "Hall 1",
  canvasWidth: 400,
  canvasHeight: 300,
  scaleMetresPerUnit: 0.1,
  objects: [object("s10", "A-10", 300, "Acme"), object("s2", "A-2", 20)],
  elements: [element("wc", "restroom", 200), element("aisle", "aisle", 0), element("e1", "entrance", 10), element("e2", "entrance", 320), element("e3", "entrance", 150, "VIP gate")],
} as unknown as PublicFloorPlan;

describe("hallPlaces", () => {
  const { places, scene } = hallOf(plan);

  it("lists entrances, services, then stalls by number, and leaves out what nobody goes to", () => {
    expect(places.map((p) => p.id)).toEqual(["e1", "e2", "e3", "wc", "s2", "s10"]);
    expect(hasPlace(plan, "e1") && hasPlace(plan, "s2")).toBe(true);
    expect(hasPlace(plan, "aisle") || hasPlace(plan, "nope")).toBe(false);
  });

  it("names places as a visitor would, telling two of the same apart by the stall beside them", () => {
    expect(places.map((p) => p.name)).toEqual(["the entrance near A-2", "the entrance near A-10", "VIP gate", "the restrooms", "Stall A-2", "Acme (A-10)"]);
  });

  it("finds a place by company, number with or without its dash, or kind", () => {
    const find = (query: string) => filterOptions(placeOptions(places), query).options.map((o) => o.value);
    expect(find("acme")).toEqual(["s10"]);
    expect(find("a10")).toEqual(["s10"]);
    expect(find("entrance")).toEqual(["e1", "e2", "e3"]);
  });

  it("puts hall points back where they are on the plan", () => {
    const [p] = toCanvas(plan, scene, [{ x: scene.booths[0].x, z: scene.booths[0].z }]);
    expect(p.x).toBeCloseTo(315);
    expect(p.y).toBeCloseTo(115);
  });
});
