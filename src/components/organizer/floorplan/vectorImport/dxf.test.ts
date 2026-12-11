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

describe("parseDxf: other ways CAD programs draw stalls", () => {
  const blockOf = (name: string, inner: Array<[number, string | number]>): Array<[number, string | number]> => [[0, "BLOCK"], [2, name], [8, "0"], [10, 0], [20, 0], ...inner, [0, "ENDBLK"]];
  const insert = (name: string, x: number, y: number, extra: Array<[number, string | number]> = []): Array<[number, string | number]> => [[0, "INSERT"], [8, "S"], [2, name], [10, x], [20, y], ...extra];

  it("resolves blocks placed inside blocks, with the transforms composed", () => {
    const booth = blockOf("BOOTH", rect("S", 0, 0, 30, 20));
    const hall = blockOf("HALL", [...insert("BOOTH", 0, 0), ...insert("BOOTH", 40, 0), ...insert("BOOTH", 80, 0)]);
    const text = doc([...insert("HALL", 1000, 500), ...insert("HALL", 2000, 500, [[41, -1], [42, 1]])], [...booth, ...hall]);
    const shapes = parseDxf(text).entities.filter((e) => e.kind === "shape");
    expect(shapes).toHaveLength(6);
    // First hall: booths start at x = 1000, 1040, 1080 (Y is flipped for the canvas).
    const xs = shapes.slice(0, 3).map((s) => Math.min(...(s as { points: number[][] }).points.map((p) => p[0]))).sort((a, b) => a - b);
    expect(xs).toEqual([1000, 1040, 1080]);
    // Mirrored hall: booths run to the left of x = 2000.
    const mirrored = shapes.slice(3).map((s) => Math.max(...(s as { points: number[][] }).points.map((p) => p[0])));
    expect(Math.max(...mirrored)).toBeCloseTo(2000);
    expect(Math.min(...mirrored)).toBeCloseTo(2000 - 80 - 0);
  });

  it("reads SOLID and 3DFACE stalls", () => {
    const text = doc([
      [0, "SOLID"], [8, "S"], [10, 0], [20, 0], [11, 30], [21, 0], [12, 0], [22, 20], [13, 30], [23, 20], // bow-tie corner order
      [0, "3DFACE"], [8, "S"], [10, 50], [20, 0], [30, 0], [11, 80], [21, 0], [31, 0], [12, 80], [22, 20], [32, 0], [13, 50], [23, 20], [33, 0],
    ]);
    const shapes = parseDxf(text).entities.filter((e) => e.kind === "shape") as Array<{ points: number[][] }>;
    expect(shapes).toHaveLength(2);
    const candidates = buildCandidates(shapes as never);
    expect(candidates).toHaveLength(2);
    expect(candidates[0].width * candidates[0].height).toBeCloseTo(600);
  });

  it("reads stall numbers kept as block attributes", () => {
    const booth = blockOf("B", [...rect("S", 0, 0, 30, 20), [0, "ATTDEF"], [8, "0"], [10, 5], [20, 5], [40, 4], [1, "0"], [3, "Number"], [2, "NUMBER"], [70, 0]]);
    const attrib = (x: number, y: number, v: string): Array<[number, string | number]> => [[0, "ATTRIB"], [8, "S"], [10, x + 5], [20, y + 5], [40, 4], [1, v], [2, "NUMBER"], [70, 0]];
    const text = doc(
      [...insert("B", 0, 0, [[66, 1]]), ...attrib(0, 0, "A1"), [0, "SEQEND"], [8, "S"], ...insert("B", 50, 0, [[66, 1]]), ...attrib(50, 0, "A2"), [0, "SEQEND"], [8, "S"]],
      booth
    );
    const parsed = parseDxf(text);
    const candidates = buildCandidates(parsed.entities);
    expect(candidates).toHaveLength(2);
    expect(Array.from(assignLabels(candidates, parsed.entities).values()).sort()).toEqual(["A1", "A2"]);
  });
});

describe("parseDxf: drawing units", () => {
  const withUnits = (units: number) =>
    dxf([0, "SECTION"], [2, "HEADER"], [9, "$INSUNITS"], [70, units], [0, "ENDSEC"], [0, "SECTION"], [2, "ENTITIES"], ...rect("S", 0, 0, 3000, 3000), [0, "ENDSEC"], [0, "EOF"]);

  it("reads metres per unit from $INSUNITS", () => {
    expect(parseDxf(withUnits(4)).metresPerUnit).toBeCloseTo(0.001);
    expect(parseDxf(withUnits(6)).metresPerUnit).toBe(1);
    expect(parseDxf(withUnits(1)).metresPerUnit).toBeCloseTo(0.0254);
  });

  it("says nothing when the file is unitless or has no header", () => {
    expect(parseDxf(withUnits(0)).metresPerUnit).toBeUndefined();
    expect(parseDxf(doc(rect("S", 0, 0, 10, 10))).metresPerUnit).toBeUndefined();
  });
});

