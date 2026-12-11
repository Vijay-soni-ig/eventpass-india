import { describe, expect, it } from "vitest";
import { dropNestedFixtures } from "./rasterDetect";
import { unlikeNumberedStalls } from "./lookalike";
import type { RectCandidate, ShapeEntity } from "./types";

const stall = (id: string, width: number, height: number): RectCandidate => ({ id, layer: "L", cx: 0, cy: 0, width, height, rotation: 0, exact: true });
const box = (x: number, y: number, w: number, h: number): ShapeEntity => ({ kind: "shape", layer: "(image)", points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] });

describe("unlikeNumberedStalls", () => {
  const numbered = ["a", "b", "c", "d", "e"].map((id) => stall(id, 100, 100));
  const ids = new Set(numbered.map((c) => c.id));

  it("flags unnumbered shapes far bigger or smaller than the numbered stalls", () => {
    const flagged = unlikeNumberedStalls([...numbered, stall("table", 20, 20), stall("room", 400, 300), stall("unread", 100, 110)], ids);
    expect(Array.from(flagged).sort()).toEqual(["room", "table"]);
  });

  it("keeps stalls that are only somewhat different in size", () => {
    expect(unlikeNumberedStalls([...numbered, stall("double", 200, 100), stall("half", 100, 50)], ids).size).toBe(0);
  });

  it("never flags a numbered shape", () => {
    expect(unlikeNumberedStalls([...numbered, stall("big", 1000, 1000)], new Set([...ids, "big"])).has("big")).toBe(false);
  });

  it("does nothing when too few numbers were read to say what a stall looks like", () => {
    const few = new Set(["a", "b"]);
    expect(unlikeNumberedStalls([...numbered, stall("table", 5, 5)], few).size).toBe(0);
  });
});

describe("unlikeNumberedStalls: boxes holding a word", () => {
  const numbered = ["a", "b", "c", "d", "e"].map((id) => stall(id, 100, 100));
  const ids = new Set(numbered.map((c) => c.id));

  it("flags a stall-sized box that holds a word instead of a number", () => {
    const flagged = unlikeNumberedStalls([...numbered, stall("catering", 100, 100), stall("blank", 100, 100)], ids, new Set(["catering"]));
    expect(Array.from(flagged)).toEqual(["catering"]);
  });

  it("never flags a numbered box, even if a word was also found in it", () => {
    expect(unlikeNumberedStalls(numbered, ids, new Set(["a"])).size).toBe(0);
  });

  it("does nothing when too few stalls were numbered", () => {
    expect(unlikeNumberedStalls(numbered, new Set(["a", "b"]), new Set(["c"])).size).toBe(0);
  });
});

describe("unlikeNumberedStalls: doors and windows on plans of one stall size", () => {
  const uniform = Array.from({ length: 12 }, (_, i) => stall(`s${i}`, 20, 45));
  const ids = new Set(uniform.map((c) => c.id));

  it("flags boxes under 45% of the typical stall when all numbered stalls are one size", () => {
    const flagged = unlikeNumberedStalls([...uniform, stall("door", 12, 15), stall("window", 16, 9), stall("small stall", 18, 30)], ids);
    expect(Array.from(flagged).sort()).toEqual(["door", "window"]);
  });

  it("keeps the wide band when the numbered stalls come in many sizes", () => {
    const sized = [...uniform.slice(0, 5), ...Array.from({ length: 5 }, (_, i) => stall(`big${i}`, 60, 90)), stall("a", 40, 45), stall("b", 40, 45)];
    const sizedIds = new Set(sized.map((c) => c.id));
    expect(unlikeNumberedStalls([...sized, stall("small", 20, 30)], sizedIds).size).toBe(0);
  });

  it("does not apply with fewer than ten numbered stalls", () => {
    const few = uniform.slice(0, 6);
    expect(unlikeNumberedStalls([...few, stall("door", 12, 15)], new Set(few.map((c) => c.id))).size).toBe(0);
  });
});

describe("dropNestedFixtures", () => {
  it("drops a small shape inside a stall-sized box", () => {
    const table = box(0, 0, 60, 60);
    const chair = box(20, 20, 15, 15);
    expect(dropNestedFixtures([table, chair])).toEqual([table]);
  });

  it("keeps everything inside an outline that holds three or more shapes", () => {
    const hall = box(0, 0, 500, 400);
    const stalls = [box(10, 10, 50, 50), box(100, 10, 50, 50), box(200, 10, 50, 50)];
    expect(dropNestedFixtures([hall, ...stalls])).toHaveLength(4);
  });

  it("keeps boxes that are only slightly smaller than the one around them", () => {
    expect(dropNestedFixtures([box(0, 0, 100, 100), box(10, 10, 80, 80)])).toHaveLength(2);
  });
});
