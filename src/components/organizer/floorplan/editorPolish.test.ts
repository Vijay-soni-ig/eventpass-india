import { describe, expect, it } from "vitest";
import { alignmentSnap, gridStepFor, snapToGrid, type Box } from "./floorPlanGeometry";
import { MAX_PASTE, PASTE_OFFSET, buildClipboard, planPaste, uniqueCode, type CopySource } from "./stallClipboard";

const box = (id: string, x: number, y: number, width = 100, height = 60): Box => ({ id, x, y, width, height });

describe("gridStepFor", () => {
  it("uses the fixed grid without a scale", () => {
    expect(gridStepFor(null)).toEqual({ step: 10, label: "10 px" });
    expect(gridStepFor(0)).toEqual({ step: 10, label: "10 px" });
  });
  it("snaps to whole metres on a calibrated plan", () => {
    expect(gridStepFor(0.05)).toEqual({ step: 20, label: "1 m" });
  });
  it("uses a coarser metre step when one metre is too few canvas units", () => {
    // 1 m = 5 units (too dense), 2 m = 10 units.
    expect(gridStepFor(0.2)).toEqual({ step: 10, label: "2 m" });
    expect(gridStepFor(100)).toEqual({ step: 0.2, label: "20 m" });
  });
});

describe("snapToGrid", () => {
  it("snaps to the given step and is a no-op when off", () => {
    expect(snapToGrid(47, true)).toBe(50);
    expect(snapToGrid(47, true, 20)).toBe(40);
    expect(snapToGrid(51, true, 20)).toBe(60);
    expect(snapToGrid(47, false, 20)).toBe(47);
    expect(snapToGrid(47, true, 0)).toBe(50);
  });
});

describe("alignmentSnap", () => {
  it("pulls an edge onto a neighbour's edge within the threshold and reports the guide", () => {
    const r = alignmentSnap(box("m", 203, 400), [box("a", 200, 0)], 6);
    expect(r.dx).toBe(-3);
    expect(r.dy).toBe(0);
    expect(r.guides.x).toContain(200);
  });

  it("aligns centres too", () => {
    // Moving box centre x = 250 + 50 = ... box at x=205 width 100 -> centre 255; other centre 250.
    const r = alignmentSnap(box("m", 205, 400), [box("a", 200, 0)], 6);
    expect(Math.abs(r.dx)).toBeLessThanOrEqual(5);
    expect(r.guides.x.length).toBeGreaterThan(0);
  });

  it("does nothing outside the threshold", () => {
    const r = alignmentSnap(box("m", 230, 400), [box("a", 200, 0)], 6);
    expect(r.dx).toBe(0);
    expect(r.guides.x).toEqual([]);
  });

  it("snaps each axis independently", () => {
    const r = alignmentSnap(box("m", 202, 63), [box("a", 200, 0, 100, 60)], 6);
    expect(r.dx).toBe(-2);
    // top edge 63 vs the neighbour's bottom edge 60.
    expect(r.dy).toBe(-3);
    expect(r.guides.y).toContain(60);
  });

  it("copes with no neighbours", () => {
    expect(alignmentSnap(box("m", 5, 5), [], 6)).toEqual({ dx: 0, dy: 0, guides: { x: [], y: [] } });
  });
});

describe("uniqueCode", () => {
  const taken = (...codes: string[]) => new Set(codes.map((c) => c.toLowerCase()));
  it("keeps a free code", () => expect(uniqueCode("A-12", taken("b-1"))).toBe("A-12"));
  it("counts up a trailing number", () => {
    expect(uniqueCode("A-12", taken("a-12"))).toBe("A-13");
    expect(uniqueCode("A-12", taken("a-12", "a-13", "a-14"))).toBe("A-15");
    expect(uniqueCode("S-09", taken("s-09"))).toBe("S-10");
    expect(uniqueCode("A-099", taken("a-099"))).toBe("A-100");
  });
  it("appends a number when there is none", () => {
    expect(uniqueCode("Corner", taken("corner"))).toBe("Corner-2");
    expect(uniqueCode("Corner", taken("corner", "corner-2"))).toBe("Corner-3");
  });
  it("gives a blank code a name", () => expect(uniqueCode(null, taken())).toBe("S"));
});

describe("clipboard", () => {
  const src = (over: Partial<CopySource> = {}): CopySource => ({ code: "A-1", stallType: "corner", size: "3 x 3 m", price: "12000", x: 100, y: 50, width: 90, height: 60, rotation: 0, ...over });

  it("records shapes relative to the group's top-left", () => {
    const clip = buildClipboard("ex1", [src(), src({ code: "A-2", x: 220, y: 50 })]);
    expect(clip?.stalls.map((s) => [s.dx, s.dy])).toEqual([[0, 0], [120, 0]]);
    expect(clip?.stalls[0]).toMatchObject({ code: "A-1", stallType: "corner", price: 12000 });
  });

  it("rejects nothing usable and caps the size", () => {
    expect(buildClipboard("ex1", [])).toBeNull();
    expect(buildClipboard("ex1", [src({ width: 0 })])).toBeNull();
    expect(buildClipboard("ex1", Array.from({ length: MAX_PASTE + 50 }, () => src()))?.stalls).toHaveLength(MAX_PASTE);
  });

  it("plans a paste offset from the original with fresh codes", () => {
    const clip = buildClipboard("ex1", [src(), src({ code: "A-2", x: 220, y: 50 })]);
    const plan = planPaste(clip!, ["A-1", "A-2"], { x: 100, y: 50 }, { width: 1000, height: 700 });
    expect(plan?.map((s) => s.code)).toEqual(["A-3", "A-4"]);
    expect(plan?.[0]).toMatchObject({ x: 100 + PASTE_OFFSET, y: 50 + PASTE_OFFSET, width: 90, height: 60, price: 12000, stallType: "corner", size: "3 x 3 m" });
    expect(plan?.[1].x).toBe(220 + PASTE_OFFSET);
  });

  it("steps further for a repeated paste and stays inside the canvas", () => {
    const clip = buildClipboard("ex1", [src({ x: 880, y: 600 })]);
    const plan = planPaste(clip!, [], { x: 880, y: 600 }, { width: 1000, height: 700 }, 5);
    expect(plan?.[0].x).toBe(910);
    expect(plan?.[0].y).toBe(640);
  });

  it("refuses a group bigger than the target canvas", () => {
    const clip = buildClipboard("ex1", [src({ width: 900 })]);
    expect(planPaste(clip!, [], { x: 0, y: 0 }, { width: 500, height: 500 })).toBeNull();
  });
});
