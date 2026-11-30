import { describe, expect, it } from "vitest";
import { shapesFromSegments, type Segment } from "./segments";
import { assignLabels, buildCandidates, fitToCanvas, MAX_CANDIDATES } from "./candidates";
import { readingOrder } from "./codes";
import { parseSvg } from "./svgParse";
import { VectorImportError, type Entity, type RectCandidate, type ShapeEntity } from "./types";

const rect = (x: number, y: number, w: number, h: number, layer = "L"): ShapeEntity => ({
  kind: "shape",
  layer,
  points: [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ],
});

const candidate = (id: string, cx: number, cy: number, w = 100, h = 30): RectCandidate => ({ id, layer: "L", cx, cy, width: w, height: h, rotation: 0, exact: true });

describe("pathological line sets", () => {
  it("does not explode on densely cross-connected lines (a point joined to dozens of others)", () => {
    const lines: Segment[] = [];
    for (let i = 0; i < 30; i += 1) for (let j = 0; j < 30; j += 1) lines.push({ a: [i * 10, 0], b: [j * 10 + 3, 100], layer: "L" });
    const started = Date.now();
    expect(shapesFromSegments(lines).shapes.length).toBeLessThan(10);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("refuses a drawing that would yield an absurd number of loops", () => {
    const n = 80; // 6,400 shared-wall cells
    const lines: Segment[] = [];
    for (let r = 0; r <= n; r += 1) for (let c = 0; c < n; c += 1) lines.push({ a: [c * 10, r * 10], b: [(c + 1) * 10, r * 10], layer: "L" });
    for (let c = 0; c <= n; c += 1) for (let r = 0; r < n; r += 1) lines.push({ a: [c * 10, r * 10], b: [c * 10, (r + 1) * 10], layer: "L" });
    expect(() => shapesFromSegments(lines)).toThrow(VectorImportError);
  });

  it("copes with a hub: one point shared by thousands of lines", () => {
    const lines: Segment[] = Array.from({ length: 5000 }, (_, i) => ({ a: [0, 0], b: [100 + i, 50], layer: "L" }));
    const started = Date.now();
    shapesFromSegments(lines);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("large drawings", () => {
  it("handles thousands of stalls and labels quickly", () => {
    const entities: Entity[] = [];
    for (let i = 0; i < 4900; i += 1) {
      const x = (i % 70) * 120;
      const y = Math.floor(i / 70) * 80;
      entities.push(rect(x, y, 100, 60));
      entities.push({ kind: "text", layer: "T", text: `A${i}`, x: x + 50, y: y + 30 });
    }
    const started = Date.now();
    const candidates = buildCandidates(entities);
    expect(candidates).toHaveLength(4900);
    expect(assignLabels(candidates, entities).size).toBe(4900);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("refuses more stall-like shapes than a hall can have", () => {
    const entities: Entity[] = Array.from({ length: MAX_CANDIDATES + 1 }, (_, i) => rect((i % 100) * 120, Math.floor(i / 100) * 80, 100, 60));
    expect(() => buildCandidates(entities)).toThrow(VectorImportError);
  });

  it("fits tens of thousands of stalls without overflowing the call stack", () => {
    const many = Array.from({ length: 60_000 }, (_, i) => candidate(`c${i}`, (i % 300) * 120, Math.floor(i / 300) * 80));
    expect(fitToCanvas(many, 1600, 1000).stalls).toHaveLength(60_000);
  });
});

describe("corrupt coordinates", () => {
  it("drops only the shape with an infinite or NaN coordinate", () => {
    const bad: ShapeEntity = { kind: "shape", layer: "L", points: [[0, 0], [Infinity, 0], [Infinity, 60], [0, 60]] };
    const nan: ShapeEntity = { kind: "shape", layer: "L", points: [[0, 0], [NaN, 0], [100, 60], [0, 60]] };
    const candidates = buildCandidates([bad, nan, rect(0, 0, 100, 60), rect(200, 0, 100, 60)]);
    expect(candidates).toHaveLength(2);
  });

  it("ignores an SVG element with a huge number but keeps the rest", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><g id="s"><rect x="0" y="0" width="1e999" height="5"/><rect x="0" y="0" width="100" height="60"/><rect x="200" y="0" width="100" height="60"/></g></svg>`;
    expect(buildCandidates(parseSvg(svg).entities)).toHaveLength(2);
  });

  it("ignores text with a non-finite position", () => {
    const labels = assignLabels([candidate("a", 50, 30)], [{ kind: "text", layer: "T", text: "X", x: Infinity, y: 0 }]);
    expect(labels.size).toBe(0);
  });
});

describe("duplicate outlines", () => {
  it("turns the same outline drawn twice into one stall", () => {
    expect(buildCandidates([rect(0, 0, 100, 60), rect(0, 0, 100, 60), rect(200, 0, 100, 60)])).toHaveLength(2);
  });
});

describe("readingOrder", () => {
  it("keeps stalls of one visual row left to right even when their centres straddle a rounding boundary", () => {
    // Median height 30 gives a 15 band; 22.4 and 22.6 used to land in different rows.
    const order = readingOrder([candidate("right", 400, 22.6), candidate("left", 100, 22.4), candidate("far", 250, 22.5)]);
    expect(order.map((c) => c.id)).toEqual(["left", "far", "right"]);
  });

  it("still separates real rows", () => {
    const order = readingOrder([candidate("b2", 300, 100), candidate("a1", 100, 10), candidate("a2", 300, 12), candidate("b1", 100, 98)]);
    expect(order.map((c) => c.id)).toEqual(["a1", "a2", "b1", "b2"]);
  });
});
