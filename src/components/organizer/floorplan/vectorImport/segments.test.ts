import { describe, expect, it } from "vitest";
import { shapesFromSegments, type Segment } from "./segments";
import { parseSvg } from "./svgParse";
import { extractDxfEntities } from "./dxfParse";
import { buildCandidates } from "./candidates";
import type { Point } from "./types";

const line = (a: Point, b: Point, layer = "L"): Segment => ({ a, b, layer });
const box = (x: number, y: number, w: number, h: number, layer = "L"): Segment[] => [
  line([x, y], [x + w, y], layer),
  line([x + w, y], [x + w, y + h], layer),
  line([x + w, y + h], [x, y + h], layer),
  line([x, y + h], [x, y], layer),
];

describe("shapesFromSegments", () => {
  it("assembles four loose lines into one closed outline", () => {
    const { shapes, unused } = shapesFromSegments(box(0, 0, 100, 60));
    expect(shapes).toHaveLength(1);
    expect(shapes[0].points).toHaveLength(4);
    expect(unused).toBe(0);
  });

  it("joins lines whose ends nearly meet and is order/direction independent", () => {
    const lines = [
      line([100.1, 60], [0, 60]),
      line([0, 0.1], [0, 60]),
      line([0, 0], [100, 0.05]),
      line([100, 60], [99.95, 0]),
    ];
    expect(shapesFromSegments(lines).shapes).toHaveLength(1);
  });

  it("finds every cell of a grid whose stalls share walls, and nothing else", () => {
    // 3 columns x 2 rows of 100x60 cells drawn with shared walls: 17 lines, 6 cells.
    const lines: Segment[] = [];
    for (let r = 0; r <= 2; r += 1) for (let c = 0; c < 3; c += 1) lines.push(line([c * 100, r * 60], [(c + 1) * 100, r * 60]));
    for (let c = 0; c <= 3; c += 1) for (let r = 0; r < 2; r += 1) lines.push(line([c * 100, r * 60], [c * 100, (r + 1) * 60]));
    const { shapes, unused } = shapesFromSegments(lines);
    expect(shapes).toHaveLength(6);
    expect(unused).toBe(0);
  });

  it("handles a hall-sized shared-wall grid (900 cells) quickly", () => {
    const n = 30;
    const lines: Segment[] = [];
    for (let r = 0; r <= n; r += 1) for (let c = 0; c < n; c += 1) lines.push(line([c * 100, r * 60], [(c + 1) * 100, r * 60]));
    for (let c = 0; c <= n; c += 1) for (let r = 0; r < n; r += 1) lines.push(line([c * 100, r * 60], [c * 100, (r + 1) * 60]));
    const started = Date.now();
    const { shapes, unused } = shapesFromSegments(lines);
    expect(shapes).toHaveLength(n * n);
    expect(unused).toBe(0);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("ignores open shapes and reports leftover lines", () => {
    const lines = [...box(0, 0, 100, 60), line([200, 0], [300, 0]), line([300, 0], [300, 60])];
    const { shapes, unused } = shapesFromSegments(lines);
    expect(shapes).toHaveLength(1);
    expect(unused).toBe(2);
  });

  it("does not double count duplicated lines and keeps layers apart", () => {
    const { shapes } = shapesFromSegments([...box(0, 0, 100, 60, "A"), ...box(0, 0, 100, 60, "A"), ...box(500, 0, 100, 60, "B")]);
    expect(shapes.map((s) => s.layer).sort()).toEqual(["A", "B"]);
  });

  it("ignores zero-length lines and handles empty input", () => {
    expect(shapesFromSegments([line([5, 5], [5, 5])]).shapes).toHaveLength(0);
    expect(shapesFromSegments([])).toEqual({ shapes: [], unused: 0 });
  });
});

describe("through the parsers", () => {
  it("turns four SVG <line> elements into a stall candidate", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><g id="stalls">
      <line x1="0" y1="0" x2="100" y2="0"/><line x1="100" y1="0" x2="100" y2="60"/>
      <line x1="100" y1="60" x2="0" y2="60"/><line x1="0" y1="60" x2="0" y2="0"/></g></svg>`;
    const candidates = buildCandidates(parseSvg(svg).entities);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ layer: "stalls", width: 100, height: 60, exact: true });
  });

  it("turns four DXF LINE entities into a stall candidate on the right layer", () => {
    const v = (x: number, y: number) => ({ x, y });
    const lines = [[v(0, 0), v(100, 0)], [v(100, 0), v(100, 60)], [v(100, 60), v(0, 60)], [v(0, 60), v(0, 0)]];
    const { entities } = extractDxfEntities({ entities: lines.map((vertices) => ({ type: "LINE", layer: "BOOTHS", vertices })) });
    const candidates = buildCandidates(entities);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ layer: "BOOTHS", width: 100, height: 60 });
  });
});
