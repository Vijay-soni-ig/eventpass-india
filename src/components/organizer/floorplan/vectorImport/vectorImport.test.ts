import { describe, expect, it } from "vitest";
import { parseSvg, parseTransform, pathToPolygon, svgMetresPerUnit } from "./svgParse";
import { assignLabels, buildCandidates, containsPoint, fitToCanvas, countOverlapping, rectFromPoints, sizeLabelsFromScale, summarizeLayers, typicalSideMetres } from "./candidates";
import { assignCodes, codeIssues, readingOrder } from "./codes";
import { VectorImportError, type Point } from "./types";

const stallRects = (count: number, y = 100) =>
  Array.from({ length: count }, (_, i) => `<rect x="${100 + i * 120}" y="${y}" width="100" height="60"/>`).join("");

const HALL = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 600">
  <g id="walls"><rect x="10" y="10" width="980" height="580"/></g>
  <g id="stalls">${stallRects(5)}${stallRects(5, 300)}</g>
  <g id="labels">${Array.from({ length: 5 }, (_, i) => `<text x="${130 + i * 120}" y="135">A${i + 1}</text>`).join("")}</g>
  <rect x="0" y="0" width="1" height="1"/>
</svg>`;

describe("parseSvg", () => {
  it("reads rects and text with their group as layer", () => {
    const { entities } = parseSvg(HALL);
    expect(entities.filter((e) => e.kind === "shape")).toHaveLength(12);
    expect(entities.filter((e) => e.kind === "text")).toHaveLength(5);
    expect(entities.find((e) => e.kind === "shape" && e.layer === "walls")).toBeTruthy();
  });

  it("applies group transforms to geometry", () => {
    const { entities } = parseSvg(`<svg xmlns="http://www.w3.org/2000/svg"><g transform="translate(50 20) scale(2)"><rect x="10" y="10" width="10" height="5"/></g></svg>`);
    const shape = entities[0];
    expect(shape.kind === "shape" && shape.points[0]).toEqual([70, 40]);
    expect(shape.kind === "shape" && shape.points[2]).toEqual([90, 50]);
  });

  it("reads closed straight-line paths and ignores open or curved-only ones", () => {
    expect(pathToPolygon("M0 0 H10 V5 H0 Z")).toEqual([[0, 0], [10, 0], [10, 5], [0, 5]]);
    expect(pathToPolygon("m0 0 l10 0 0 5 -10 0 z")).toEqual([[0, 0], [10, 0], [10, 5], [0, 5]]);
    expect(pathToPolygon("M0 0 L10 0 L10 5")).toBeNull();
    expect(pathToPolygon("M0 0 L1 1 L2 0 Z M5 5 L6 6 L7 5 Z")).toBeNull();
    expect(pathToPolygon("garbage")).toBeNull();
  });

  it("composes rotate-about-point transforms", () => {
    const m = parseTransform("rotate(90 10 10)");
    const x = m[0] * 20 + m[2] * 10 + m[4];
    const y = m[1] * 20 + m[3] * 10 + m[5];
    expect(x).toBeCloseTo(10);
    expect(y).toBeCloseTo(20);
  });

  it("rejects malformed and non-SVG input", () => {
    expect(() => parseSvg("<svg><rect></svg>")).toThrow(VectorImportError);
    expect(() => parseSvg("<html></html>")).toThrow(VectorImportError);
  });

  it("never executes or keeps script content and keeps no markup", () => {
    const { entities } = parseSvg(`<svg xmlns="http://www.w3.org/2000/svg"><script>window.__pwned = 1</script><rect x="0" y="0" width="5" height="5" onload="window.__pwned = 2"/></svg>`);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    expect(entities).toHaveLength(1);
  });

  it("refuses oversized and over-complex files", () => {
    expect(() => parseSvg(" ".repeat(10 * 1024 * 1024 + 1))).toThrow(VectorImportError);
    const many = `<svg xmlns="http://www.w3.org/2000/svg">${"<rect x='0' y='0' width='1' height='1'/>".repeat(11)}</svg>`;
    expect(() => parseSvg(many, 10)).toThrow(VectorImportError);
  });
});

describe("parseSvg: <use>", () => {
  const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';

  it("places a booth defined once in <defs> wherever it is used, in the layer of the use", () => {
    const { entities } = parseSvg(`<svg ${NS}><defs><g id="booth"><rect width="60" height="50"/></g></defs><g id="Booths"><use xlink:href="#booth" x="10" y="20"/><use href="#booth" x="100" y="20" transform="translate(0 100)"/></g></svg>`);
    const shapes = entities.filter((e) => e.kind === "shape") as Array<{ points: number[][]; layer: string }>;
    expect(shapes).toHaveLength(2);
    expect(shapes.map((s) => s.layer)).toEqual(["Booths", "Booths"]);
    expect(shapes[0].points[0]).toEqual([10, 20]);
    expect(shapes[1].points[0]).toEqual([100, 120]);
  });

  it("follows a <symbol> and a group that uses another booth", () => {
    const { entities } = parseSvg(`<svg ${NS}><defs><symbol id="s"><rect width="10" height="10"/></symbol><g id="pair"><use href="#s"/><use href="#s" x="20"/></g></defs><use href="#pair" x="5" y="5"/></svg>`);
    expect(entities.filter((e) => e.kind === "shape")).toHaveLength(2);
  });

  it("stops a use that leads back to itself and skips a missing target", () => {
    const { entities, skipped } = parseSvg(`<svg ${NS}><defs><g id="a"><use href="#a"/></g></defs><use href="#a"/><use href="#nothing"/></svg>`);
    expect(entities).toHaveLength(0);
    expect(skipped).toBeGreaterThan(0);
  });
});

describe("units stated by the file", () => {
  const svg = (attrs: string) => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><rect x="0" y="0" width="3000" height="3000"/></svg>`;

  it("works out metres per unit from a physical width and a viewBox", () => {
    expect(parseSvg(svg('width="12000mm" viewBox="0 0 12000 6000"')).metresPerUnit).toBeCloseTo(0.001);
    expect(parseSvg(svg('width="40cm" viewBox="0 0 400 200"')).metresPerUnit).toBeCloseTo(0.001);
    expect(parseSvg(svg('width="10in" viewBox="0 0 100 50"')).metresPerUnit).toBeCloseTo(0.00254);
  });

  it("says nothing for pixel or missing sizes, or when there is no viewBox", () => {
    expect(parseSvg(svg('width="800" height="600" viewBox="0 0 800 600"')).metresPerUnit).toBeUndefined();
    expect(parseSvg(svg('width="800px" viewBox="0 0 800 600"')).metresPerUnit).toBeUndefined();
    expect(parseSvg(svg('width="400mm"')).metresPerUnit).toBeUndefined();
    expect(svgMetresPerUnit(new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" width="1e999mm" viewBox="0 0 1 1"/>', "image/svg+xml").documentElement)).toBeNull();
  });

  it("gives a believable typical stall side in metres, or null for a wrong unit", () => {
    const { entities } = parseSvg(svg('width="12000mm" viewBox="0 0 12000 6000"'));
    const candidates = buildCandidates(entities);
    expect(typicalSideMetres(candidates, 0.001)).toBe(3);
    expect(typicalSideMetres(candidates, 1)).toBeNull(); // 3000 m
    expect(typicalSideMetres(candidates, 0.000001)).toBeNull(); // 3 mm
    expect(typicalSideMetres(candidates, undefined)).toBeNull();
    expect(Array.from(sizeLabelsFromScale(candidates, 0.001).values())).toEqual(["3 x 3 m"]);
  });
});

describe("rectFromPoints", () => {
  it("detects an axis-aligned rectangle", () => {
    const r = rectFromPoints([[0, 0], [100, 0], [100, 60], [0, 60]], "a", "L");
    expect(r).toMatchObject({ cx: 50, cy: 30, width: 100, height: 60, rotation: 0, exact: true });
  });

  it("detects a rotated rectangle and its angle", () => {
    const a = (30 * Math.PI) / 180;
    const rot = (x: number, y: number): Point => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    const r = rectFromPoints([rot(0, 0), rot(100, 0), rot(100, 60), rot(0, 60)], "a", "L");
    expect(r?.exact).toBe(true);
    expect(r?.rotation).toBeCloseTo(30, 1);
    expect(r?.width).toBeCloseTo(100, 1);
    expect(r?.height).toBeCloseTo(60, 1);
  });

  it("treats a quarter turn as a swapped box", () => {
    const r = rectFromPoints([[0, 0], [0, 100], [-60, 100], [-60, 0]], "a", "L");
    expect(r?.rotation).toBe(0);
    expect(r).toMatchObject({ width: 60, height: 100, exact: true });
  });

  it("falls back to the bounding box for non-rectangles", () => {
    const r = rectFromPoints([[0, 0], [100, 0], [50, 60]], "a", "L");
    expect(r).toMatchObject({ width: 100, height: 60, rotation: 0, exact: false });
  });

  it("rejects degenerate outlines", () => {
    expect(rectFromPoints([[0, 0], [10, 0], [20, 0]], "a", "L")).toBeNull();
  });

  it("hit-tests inside a rotated rectangle", () => {
    const r = rectFromPoints([[0, 0], [100, 0], [100, 10], [0, 10]], "a", "L")!;
    expect(containsPoint(r, 50, 5)).toBe(true);
    expect(containsPoint(r, 50, 20)).toBe(false);
  });
});

describe("buildCandidates", () => {
  const { entities } = parseSvg(HALL);
  const candidates = buildCandidates(entities);

  it("keeps the stalls and drops the hall frame and specks", () => {
    expect(candidates).toHaveLength(10);
    expect(candidates.some((c) => c.layer === "walls")).toBe(false);
  });

  it("suggests the stall layer first", () => {
    expect(summarizeLayers(candidates)[0]).toEqual({ layer: "stalls", count: 10 });
  });

  it("matches labels inside stalls and leaves the others unlabelled", () => {
    const labels = assignLabels(candidates, entities);
    expect(labels.size).toBe(5);
    expect(new Set(labels.values())).toEqual(new Set(["A1", "A2", "A3", "A4", "A5"]));
  });
});

describe("fitToCanvas", () => {
  const { entities } = parseSvg(HALL);
  const candidates = buildCandidates(entities);

  it("keeps every stall inside the canvas with the margin", () => {
    const { stalls } = fitToCanvas(candidates, 1600, 1000, 20);
    expect(stalls).toHaveLength(10);
    for (const s of stalls) {
      expect(s.x).toBeGreaterThanOrEqual(20 - 0.01);
      expect(s.y).toBeGreaterThanOrEqual(20 - 0.01);
      expect(s.x + s.width).toBeLessThanOrEqual(1580 + 0.01);
      expect(s.y + s.height).toBeLessThanOrEqual(980 + 0.01);
    }
  });

  it("keeps rotated stalls inside the canvas by the unrotated box too", () => {
    const a = (80 * Math.PI) / 180;
    const rot = (x: number, y: number): Point => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    const r = rectFromPoints([rot(0, 0), rot(300, 0), rot(300, 10), rot(0, 10)], "r", "L")!;
    const { stalls } = fitToCanvas([r], 400, 400, 5);
    const s = stalls[0];
    expect(s.x).toBeGreaterThanOrEqual(0);
    expect(s.y).toBeGreaterThanOrEqual(0);
    expect(s.x + s.width).toBeLessThanOrEqual(400);
    expect(s.y + s.height).toBeLessThanOrEqual(400);
  });

  it("returns nothing for no stalls", () => {
    expect(fitToCanvas([], 100, 100)).toEqual({ scale: 1, stalls: [] });
  });
});

describe("countOverlapping", () => {
  const box = (x: number, y: number, w = 10, h = 10) => ({ x, y, width: w, height: h });

  it("counts the boxes that sit on existing ones, not the ones next to them", () => {
    const existing = [box(0, 0), box(30, 0)];
    expect(countOverlapping([box(5, 5), box(10, 0), box(32, 2), box(100, 100)], existing)).toBe(2);
  });

  it("ignores a sliver of overlap and an empty plan", () => {
    expect(countOverlapping([box(9.5, 0)], [box(0, 0)])).toBe(0);
    expect(countOverlapping([box(0, 0)], [])).toBe(0);
  });
});

describe("codes", () => {
  const { entities } = parseSvg(HALL);
  const candidates = buildCandidates(entities);
  const labels = assignLabels(candidates, entities);

  it("uses labels where present and numbers the rest in reading order, skipping taken codes", () => {
    const codes = assignCodes(candidates, labels, ["S-001"]);
    const values = candidates.map((c) => codes.get(c.id)!);
    expect(values.filter((v) => /^A\d$/.test(v))).toHaveLength(5);
    const generated = values.filter((v) => v.startsWith("S-")).sort();
    expect(generated).toEqual(["S-002", "S-003", "S-004", "S-005", "S-006"]);
    expect(new Set(values).size).toBe(10);
  });

  it("names the stalls without a number from a chosen prefix and first number", () => {
    const codes = assignCodes(candidates, labels, [], "B-", 101);
    const generated = candidates.map((c) => codes.get(c.id)!).filter((v) => v.startsWith("B-")).sort();
    expect(generated).toEqual(["B-101", "B-102", "B-103", "B-104", "B-105"]);
    // A bad start falls back to 1; a clash with an existing code is skipped.
    expect(assignCodes(candidates, new Map(), ["S-001"], "S-", 0).get(candidates[0].id)).not.toBe("S-001");
    expect(Array.from(assignCodes(candidates, new Map(), [], "S-", Number.NaN).values()).includes("S-001")).toBe(true);
  });

  it("hands existing unplaced codes to the chosen stalls without a label first, then makes up names", () => {
    const labelsSet = new Set(labels.values());
    const ids = new Set(candidates.map((c) => c.id));
    // "a1" is a label of the file already, so it is not handed out a second time.
    const pool = [Array.from(labelsSet)[0].toLowerCase(), "X1", "X2"];
    const codes = assignCodes(candidates, labels, ["X1", "X2"], "S-", 1, { codes: pool, ids });
    const rest = readingOrder(candidates).filter((c) => !labels.has(c.id)).map((c) => codes.get(c.id));
    expect(rest).toEqual(["X1", "X2", "S-001", "S-002", "S-003"]);
    // A stall that is left out takes none.
    const first = readingOrder(candidates).find((c) => !labels.has(c.id))!;
    ids.delete(first.id);
    const without = assignCodes(candidates, labels, ["X1", "X2"], "S-", 1, { codes: pool, ids });
    expect(without.get(first.id)).toBe("S-001");
    expect(Array.from(without.values()).filter((c) => c.startsWith("X"))).toEqual(["X1", "X2"]);
  });

  it("flags duplicates, existing codes, empty and over-long codes case-insensitively", () => {
    const issues = codeIssues(
      [
        { id: "1", code: "A1" },
        { id: "2", code: "a1" },
        { id: "3", code: "B7" },
        { id: "4", code: " " },
        { id: "5", code: "x".repeat(41) },
        { id: "6", code: "OK" },
      ],
      ["b7"]
    );
    expect(issues.get("1")).toBeUndefined();
    expect(issues.get("2")).toBe("duplicate");
    expect(issues.get("3")).toBe("exists");
    expect(issues.get("4")).toBe("empty");
    expect(issues.get("5")).toBe("too-long");
    expect(issues.get("6")).toBeUndefined();
  });
});
