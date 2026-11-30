import { describe, expect, it } from "vitest";
import { cleanDxfText, extractDxfEntities, parseDxf, type DxfLike } from "./dxfParse";
import { assignLabels, buildCandidates, summarizeLayers } from "./candidates";
import { VectorImportError } from "./types";

/** Builds ASCII DXF text from [groupCode, value] pairs. */
const dxf = (...pairs: Array<[number, string | number]>) => pairs.map(([c, v]) => `${c}\n${v}`).join("\n") + "\n";

const rect = (layer: string, x: number, y: number, w: number, h: number, closed = 1): Array<[number, string | number]> => [
  [0, "LWPOLYLINE"], [8, layer], [90, 4], [70, closed],
  [10, x], [20, y], [10, x + w], [20, y], [10, x + w], [20, y + h], [10, x], [20, y + h],
];

const doc = (entities: Array<[number, string | number]>, blocks: Array<[number, string | number]> = []) =>
  dxf(
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1015"], [0, "ENDSEC"],
    ...(blocks.length ? ([[0, "SECTION"], [2, "BLOCKS"], ...blocks, [0, "ENDSEC"]] as Array<[number, string | number]>) : []),
    [0, "SECTION"], [2, "ENTITIES"], ...entities, [0, "ENDSEC"], [0, "EOF"]
  );

describe("cleanDxfText", () => {
  it("strips MTEXT formatting and symbols", () => {
    expect(cleanDxfText("{\\fArial|b0;A-12}")).toBe("A-12");
    expect(cleanDxfText("A\\PB")).toBe("A B");
    expect(cleanDxfText("\\pxqc;S 5")).toBe("S 5");
    expect(cleanDxfText("  ok  ")).toBe("ok");
  });
});

describe("parseDxf", () => {
  const text = doc([
    ...rect("STALLS", 0, 0, 100, 60),
    ...rect("STALLS", 120, 0, 100, 60),
    ...rect("STALLS", 240, 0, 100, 60, 0), // open polyline: not a stall outline
    ...rect("WALLS", -20, -20, 400, 300),
    [0, "TEXT"], [8, "LABELS"], [10, 30], [20, 25], [40, 5], [1, "B1"],
    [0, "MTEXT"], [8, "LABELS"], [10, 150], [20, 25], [40, 5], [1, "{\\fArial|b0;B2}"],
    [0, "CIRCLE"], [8, "STALLS"], [10, 0], [20, 0], [40, 5],
  ]);

  it("reads closed polylines and text, skips open shapes and unsupported entities", () => {
    const { entities, skipped } = parseDxf(text);
    expect(entities.filter((e) => e.kind === "shape")).toHaveLength(3);
    expect(entities.filter((e) => e.kind === "text").map((e) => e.kind === "text" && e.text).sort()).toEqual(["B1", "B2"]);
    expect(skipped).toBe(2); // the open polyline and the circle
  });

  it("flips Y so the plan is not mirrored", () => {
    const { entities } = parseDxf(text);
    const first = entities.find((e) => e.kind === "shape" && e.layer === "STALLS");
    // DXF y=0..60 (up) becomes y=0..-60 in canvas space (down): bottom edge is at 0.
    expect(first && first.kind === "shape" && first.points.map((p) => p[1])).toEqual([-0, -0, -60, -60]);
  });

  it("runs through the full pipeline: stall layer, frame dropped, labels matched", () => {
    const { entities } = parseDxf(text);
    const candidates = buildCandidates(entities);
    // 2 stalls + the wall box; the box contains only 2 centres so it stays a candidate here.
    expect(summarizeLayers(candidates)[0]).toEqual({ layer: "STALLS", count: 2 });
    const stalls = candidates.filter((c) => c.layer === "STALLS");
    const labels = assignLabels(stalls, entities);
    expect(new Set(labels.values())).toEqual(new Set(["B1", "B2"]));
  });

  it("rejects binary DXF, garbage and oversized input", () => {
    expect(() => parseDxf("AutoCAD Binary DXF\r\n\x1a\x00")).toThrow(VectorImportError);
    expect(() => parseDxf("not a dxf at all")).toThrow(VectorImportError);
    expect(() => parseDxf(" ".repeat(10 * 1024 * 1024 + 1))).toThrow(VectorImportError);
  });

  it("enforces the entity cap", () => {
    const many = doc(Array.from({ length: 6 }, (_, i) => rect("S", i * 10, 0, 5, 5)).flat());
    expect(() => parseDxf(many, 5)).toThrow(VectorImportError);
  });
});

describe("blocks", () => {
  const block: Array<[number, string | number]> = [
    [0, "BLOCK"], [8, "0"], [2, "STALL"], [70, 0], [10, 0], [20, 0], [30, 0], [3, "STALL"],
    ...rect("0", 0, 0, 100, 60),
    [0, "ENDBLK"], [8, "0"],
  ];

  it("places a block at its insert point, with scale, inheriting the insert's layer", () => {
    const text = doc([[0, "INSERT"], [8, "BOOTHS"], [2, "STALL"], [10, 500], [20, 200], [41, 2], [42, 2], [50, 0]], block);
    const { entities } = parseDxf(text);
    expect(entities).toHaveLength(1);
    const shape = entities[0];
    expect(shape.kind === "shape" && shape.layer).toBe("BOOTHS");
    // x: 500..700, y: 200..320 in DXF, flipped to -200..-320.
    const xs = shape.kind === "shape" ? shape.points.map((p) => p[0]) : [];
    const ys = shape.kind === "shape" ? shape.points.map((p) => p[1]) : [];
    expect(Math.min(...xs)).toBeCloseTo(500);
    expect(Math.max(...xs)).toBeCloseTo(700);
    expect(Math.min(...ys)).toBeCloseTo(-320);
    expect(Math.max(...ys)).toBeCloseTo(-200);
  });

  it("rotates a block about its insert point", () => {
    const text = doc([[0, "INSERT"], [8, "B"], [2, "STALL"], [10, 0], [20, 0], [41, 1], [42, 1], [50, 90]], block);
    const { entities } = parseDxf(text);
    const shape = entities[0];
    const xs = shape.kind === "shape" ? shape.points.map((p) => p[0]) : [];
    // 100 wide x 60 tall rotated 90deg CCW spans x -60..0.
    expect(Math.min(...xs)).toBeCloseTo(-60);
    expect(Math.max(...xs)).toBeCloseTo(0);
  });

  it("expands array inserts into one shape per cell", () => {
    const text = doc([[0, "INSERT"], [8, "B"], [2, "STALL"], [10, 0], [20, 0], [70, 4], [71, 3], [44, 150], [45, 100]], block);
    expect(parseDxf(text).entities).toHaveLength(12);
  });

  it("skips nested blocks and unknown block names instead of recursing", () => {
    const nested: DxfLike = {
      blocks: { A: { entities: [{ type: "INSERT", name: "A", position: { x: 0, y: 0 } }] } },
      entities: [{ type: "INSERT", name: "A", position: { x: 0, y: 0 } }, { type: "INSERT", name: "MISSING", position: { x: 0, y: 0 } }],
    };
    const result = extractDxfEntities(nested);
    expect(result.entities).toHaveLength(0);
    expect(result.skipped).toBe(2);
  });

  it("refuses an array big enough to explode", () => {
    const text = doc([[0, "INSERT"], [8, "B"], [2, "STALL"], [10, 0], [20, 0], [70, 100], [71, 100], [44, 1], [45, 1]], block);
    expect(() => parseDxf(text)).toThrow(VectorImportError);
  });
});
