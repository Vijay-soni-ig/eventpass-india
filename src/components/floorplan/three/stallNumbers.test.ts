import { describe, expect, it } from "vitest";
import { canWrite, charactersOf, numberPlace, numbersGeometry, numbersSide, upsideDown, type GlyphSheet } from "./stallNumbers";

const booth = { x: 0, z: 0, width: 3, depth: 3, rotationY: 0, openSides: ["s" as const] };

describe("numberPlace", () => {
  it("lies along the front of a stall that opens towards the viewer", () => {
    const place = numberPlace(booth, 2);
    expect(place.x).toBeCloseTo(0);
    expect(place.z).toBeGreaterThan(0.75);
    expect(place.line * 2).toBeLessThan(3);
  });

  it("moves to the far edge when a wall stands in front of it", () => {
    expect(numberPlace({ ...booth, openSides: ["n"] }, 2).z).toBeLessThan(-0.75);
  });

  it("reads upright on a turned stall, by the side that faces the viewer", () => {
    // Half a turn: the stall's own north side is the near one.
    const half = { ...booth, rotationY: Math.PI };
    expect(Math.cos(numberPlace(half, 2).turn)).toBeCloseTo(1);
    expect(numberPlace({ ...half, openSides: ["n"] }, 2).z).toBeGreaterThan(0.75);
    expect(numberPlace({ ...half, openSides: ["s"] }, 2).z).toBeLessThan(-0.75);
    // A quarter turn either way: canvas +90 degrees is rotationY -90, which turns the east side towards the viewer.
    const right = { ...booth, width: 6, rotationY: -Math.PI / 2 };
    expect(Math.cos(numberPlace(right, 2).turn)).toBeCloseTo(1);
    expect(numberPlace(right, 2).line * 2).toBeLessThan(3);
    expect(numberPlace({ ...right, openSides: ["e"] }, 2).z).toBeGreaterThan(1.5);
    expect(numberPlace({ ...right, rotationY: Math.PI / 2, openSides: ["w"] }, 2).z).toBeGreaterThan(1.5);
  });

  it("turns to a viewer on another side of the hall", () => {
    // Seen from behind the plan: upright means half a turn, and the near edge is the north one.
    const back = numberPlace({ ...booth, openSides: ["n"] }, 2, 2);
    expect(Math.cos(back.turn)).toBeCloseTo(-1);
    expect(back.z).toBeLessThan(-0.75);
    expect(numberPlace(booth, 2, 2).z).toBeGreaterThan(0.75);
    // From the right (+x) and the left.
    const right = numberPlace({ ...booth, openSides: ["e"] }, 2, 1);
    expect(Math.sin(right.turn)).toBeCloseTo(1);
    expect(right.x).toBeGreaterThan(0.75);
    const left = numberPlace({ ...booth, openSides: ["w"] }, 2, 3);
    expect(Math.sin(left.turn)).toBeCloseTo(-1);
    expect(left.x).toBeLessThan(-0.75);
  });

  it("keeps a slight turn, so the number follows the stall", () => {
    expect(numberPlace({ ...booth, rotationY: 0.3 }, 2).turn).toBeCloseTo(0.3);
  });
});

describe("numbersSide", () => {
  const degrees = (value: number) => (value * Math.PI) / 180;

  it("follows the viewer around the hall", () => {
    expect([0, 90, 180, -90].map((angle) => numbersSide(degrees(angle), angle === 0 ? 2 : 0))).toEqual([0, 1, 2, 3]);
    expect(numbersSide(degrees(-179), 0)).toBe(2);
  });

  it("does not turn back and forth around a diagonal", () => {
    expect(numbersSide(degrees(50), 0)).toBe(0);
    expect(numbersSide(degrees(40), 1)).toBe(1);
    expect(numbersSide(degrees(60), 0)).toBe(1);
    expect(numbersSide(degrees(-50), 0)).toBe(0);
  });
});

it("turns a floor text round only when it is upside down", () => {
  expect(upsideDown(0, 0)).toBe(false);
  expect(upsideDown(0, 2)).toBe(true);
  expect(upsideDown(Math.PI, 2)).toBe(false);
  // Seen from the side it reads up or down, which is as good either way.
  expect(upsideDown(0, 1)).toBe(false);
  expect(upsideDown(0, 3)).toBe(false);
  expect(upsideDown(Math.PI / 2, 3)).toBe(true);
});

describe("numbersGeometry", () => {
  const glyphs: GlyphSheet["glyphs"] = new Map(Array.from("A-12").map((c) => [c, { u0: 0, u1: 1, v0: 0, v1: 1, width: 0.5 }]));

  it("writes a number inside its stall", () => {
    const g = numbersGeometry([{ code: "A-12", colour: [0, 0, 0], booth }], glyphs, (c) => c);
    const p = g.getAttribute("position");
    expect(p.count).toBe(16);
    const xs = Array.from({ length: p.count }, (_, i) => p.getX(i));
    const zs = Array.from({ length: p.count }, (_, i) => p.getZ(i));
    expect(Math.max(...xs.map(Math.abs))).toBeLessThan(1.5);
    expect(Math.min(...zs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...zs)).toBeLessThanOrEqual(1.5);
  });
});

it("leaves codes in joined scripts to the name board", () => {
  expect(canWrite("A-12")).toBe(true);
  expect(canWrite("स्टॉल")).toBe(false);
  expect(canWrite(null)).toBe(false);
  expect(charactersOf(["B1", "A1", "अ1", null])).toBe("1AB");
});
