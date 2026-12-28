import { describe, expect, it } from "vitest";
import { inside } from "@/components/floorplan/walk/walkGrid";
import { audience, frontOf, offTheWay, placeOf, sitting, stallFrame, stallProps, type Piece } from "./places";
import { planToScene, type PlanInput } from "./planToScene";

type Element = NonNullable<PlanInput["elements"]>[number];
const stall = (id: string, x: number, y: number, more: Partial<{ width: number; height: number; rotation: number; stallType: string }> = {}) => ({ id, stallId: id, x, y, width: more.width ?? 3, height: more.height ?? 3, rotation: more.rotation ?? 0, stall: { stallType: more.stallType ?? "standard" } });
const element = (type: string, x: number, y: number, width: number, height: number, rotation = 0): Element => ({ id: type, type, label: null, x, y, width, height, rotation });
const hall = (objects: PlanInput["objects"], elements: Element[] = []) => planToScene({ canvasWidth: 60, canvasHeight: 40, scaleMetresPerUnit: 1, objects, elements });
/** Whether all of a piece lies on this footprint, give or take a hand. */
const on = (at: Parameters<typeof inside>[0], piece: Piece, spare = 0.2) => {
  const [c, s] = [Math.cos(piece.rotationY), Math.sin(piece.rotationY)];
  return [-0.5, 0.5].every((i) => [-0.5, 0.5].every((j) => inside(at, piece.x + i * piece.width * c + j * piece.depth * s, piece.z - i * piece.width * s + j * piece.depth * c, spare)));
};

describe("what stands in a stall", () => {
  const scene = hall([stall("a", 5, 5), stall("b", 15, 5, { width: 6, height: 6 }), stall("island", 25, 5, { width: 6, height: 6, stallType: "island" }), stall("turned", 40, 5, { rotation: 33 }), stall("small", 50, 5, { width: 1.5, height: 1.5 })]);

  it("keeps every post, table and plant inside its own stall, also when the stall is turned", () => {
    scene.booths.forEach((booth, i) => {
      for (const piece of [...stallFrame(booth), ...stallProps(booth, i)]) expect(on(booth, piece, 0.06), `${booth.stallId} ${piece.shape} ${piece.tint}`).toBe(true);
    });
  });

  it("has a table and a plant where there is room, and none in a small stall", () => {
    const shapes = (i: number) => stallProps(scene.booths[i], i).map((piece) => piece.shape);
    for (const i of [0, 1, 2, 3]) expect(shapes(i)).toEqual(expect.arrayContaining(["round", "leaf"]));
    expect(shapes(4)).toEqual([]);
  });

  it("holds the name of an island up by a post, as nothing else does", () => {
    const [post] = stallFrame(scene.booths[2]);
    expect(post.height).toBeGreaterThan(2.8);
    expect([post.x, post.z]).toEqual([scene.booths[2].x, scene.booths[2].z]);
  });
});

describe("the places of a hall", () => {
  it("turns to the side with the most free floor", () => {
    // At the top edge of the hall, so only the side towards the stalls is free.
    const scene = hall([stall("a", 5, 30)], [element("stage", 20, 0.5, 12, 6)]);
    expect(frontOf(scene, scene.elements[0])).toMatchObject({ side: "s", free: 14 });
    const below = hall([stall("a", 5, 5)], [element("stage", 20, 33.5, 12, 6)]);
    expect(frontOf(below, below.elements[0]).side).toBe("n");
  });

  it("stay on their own spot on the plan, whatever their size and turn", () => {
    for (const type of ["stage", "food", "restroom", "info", "entrance", "exit", "pillar", "something new"]) {
      for (const [width, height] of [[12, 6], [4, 9], [1, 1], [0.4, 3], [30, 20]]) {
        for (const rotation of [0, 30, 90]) {
          const scene = hall([], [element(type, 15, 10, width, height, rotation)]);
          const place = placeOf(scene, scene.elements[0])!;
          expect(place.pieces.length).toBeGreaterThan(0);
          for (const piece of place.pieces) {
            expect([piece.x, piece.y, piece.z, piece.width, piece.height, piece.depth].every(Number.isFinite)).toBe(true);
            expect(Math.min(piece.width, piece.height, piece.depth), `${type} ${width}x${height}`).toBeGreaterThan(0);
            expect(piece.y - piece.height / 2).toBeGreaterThan(-0.001);
            // The steps of a stage stand just before it, and a roof or a post reaches over the edge a little.
            expect(on(scene.elements[0], piece, 0.55), `${type} ${width}x${height} turned ${rotation}: ${piece.shape} ${piece.tint}`).toBe(true);
          }
          for (const spot of [...place.seats, ...place.staff]) expect(inside(scene.elements[0], spot.x, spot.z)).toBe(true);
          if (type !== "pillar") expect(place.sign).not.toBeNull();
        }
      }
    }
  });

  it("draws nothing standing for texts and aisles", () => {
    const scene = hall([], [element("label", 5, 5, 6, 1), element("aisle", 5, 10, 20, 3)]);
    expect(scene.elements.map((one) => placeOf(scene, one))).toEqual([null, null]);
  });
});

describe("chairs before a stage", () => {
  const stage = element("stage", 20, 1, 12, 5);

  it("stand in rows on free floor, all turned to the stage", () => {
    const scene = hall([stall("a", 5, 30)], [stage]);
    const { seats, pieces } = audience(scene, scene.elements[0]);
    expect(seats.length).toBeGreaterThan(40);
    expect(pieces.length % seats.length).toBe(0);
    for (const seat of seats) {
      expect(seat.z).toBeGreaterThan(scene.elements[0].z + 2.5);
      expect(Math.cos(seat.yaw)).toBeCloseTo(-1);
    }
  });

  it("keep away from stalls, doors and marked aisles", () => {
    const scene = hall([stall("near", 18, 10), stall("b", 40, 20)], [stage, element("aisle", 24, 6, 3, 20), element("entrance", 34, 9, 1, 3)]);
    for (const { x, z } of audience(scene, scene.elements[0]).seats) {
      for (const booth of scene.booths) expect(inside(booth, x, z, 2.4)).toBe(false);
      expect(inside(scene.elements[1], x, z)).toBe(false);
      expect(inside(scene.elements[2], x, z, 2.9)).toBe(false);
    }
  });

  it("are left out where the floor before the stage is short or the stage is small", () => {
    const packed = hall([0, 1, 2, 3, 4].map((i) => stall(String(i), 18 + i * 3, 9)), [stage]);
    expect(audience(packed, packed.elements[0]).seats).toEqual([]);
    const small = hall([], [element("stage", 20, 1, 3, 2)]);
    expect(audience(small, small.elements[0]).seats).toEqual([]);
  });

  it("make room for a way that is drawn on the floor", () => {
    const way = [{ x: 0, z: -5 }, { x: 0, z: 5 }];
    expect(offTheWay({ x: 0.5, z: 0 }, way)).toBe(false);
    expect(offTheWay({ x: 0.5, z: 8 }, way)).toBe(true);
    expect(offTheWay({ x: 2, z: 0 }, way)).toBe(true);
  });

  it("are partly taken, by the same people each time", () => {
    const seats = Array.from({ length: 200 }, (_, i) => ({ x: i, z: 0, yaw: 0 }));
    const people = sitting(seats, 0.45);
    expect(people.length).toBeGreaterThan(60);
    expect(people.length).toBeLessThan(120);
    expect(people.every((person) => person.pose === "sit")).toBe(true);
    expect(sitting(seats, 0.45)).toEqual(people);
  });
});
