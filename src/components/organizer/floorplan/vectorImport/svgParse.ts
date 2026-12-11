import { LIMITS, VectorImportError, type Entity, type ParsedVector, type Point } from "./types";
import { shapesFromSegments, type Segment } from "./segments";

type Matrix = [number, number, number, number, number, number]; // a b c d e f
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function apply(m: Matrix, [x, y]: Point): Point {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

const NUMBER = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;

function nums(text: string): number[] {
  return (text.match(NUMBER) ?? []).map(Number);
}

/** Reads an SVG `transform` attribute (translate, scale, rotate, matrix, skew). */
export function parseTransform(value: string | null): Matrix {
  let result = IDENTITY;
  if (!value) return result;
  for (const [, name, args] of value.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const n = nums(args);
    let m: Matrix = IDENTITY;
    switch (name) {
      case "translate":
        m = [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
        break;
      case "scale":
        m = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
        break;
      case "rotate": {
        const a = ((n[0] ?? 0) * Math.PI) / 180;
        const r: Matrix = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
        m = n.length >= 3 ? multiply(multiply([1, 0, 0, 1, n[1], n[2]], r), [1, 0, 0, 1, -n[1], -n[2]]) : r;
        break;
      }
      case "matrix":
        if (n.length === 6) m = n as Matrix;
        break;
      case "skewX":
        m = [1, 0, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case "skewY":
        m = [1, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
      default:
        break;
    }
    result = multiply(result, m);
  }
  return result;
}

const ARG_COUNT: Record<string, number> = { L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };

/**
 * Flattens a path to a polygon. Straight segments (M L H V Z, upper and lower case)
 * are exact; curves are approximated by their end points, which is enough for the
 * rectangles stalls are drawn as. Returns null for open paths and multi-subpath shapes.
 */
export function pathToPolygon(d: string): Point[] | null {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return null;
  const isCommand = (t: string) => /^[a-zA-Z]$/.test(t);
  const points: Point[] = [];
  let i = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let closed = false;
  let subpaths = 0;

  while (i < tokens.length) {
    if (isCommand(tokens[i])) cmd = tokens[i++];
    else if (!cmd) return null;
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    if (up === "Z") {
      closed = true;
      cx = startX;
      cy = startY;
      continue;
    }
    if (closed) return null; // anything after Z starts a second subpath
    const count = up === "M" ? 2 : ARG_COUNT[up];
    if (!count) return null;
    const v: number[] = [];
    for (let k = 0; k < count; k += 1) {
      if (i >= tokens.length || isCommand(tokens[i])) return null;
      v.push(Number(tokens[i++]));
    }
    // The last pair (or single value) of every command is where the pen ends up.
    if (up === "H") cx = rel ? cx + v[0] : v[0];
    else if (up === "V") cy = rel ? cy + v[0] : v[0];
    else {
      const ex = v[count - 2];
      const ey = v[count - 1];
      cx = rel ? cx + ex : ex;
      cy = rel ? cy + ey : ey;
    }
    if (up === "M") {
      subpaths += 1;
      if (subpaths > 1) return null;
      startX = cx;
      startY = cy;
      cmd = rel ? "l" : "L"; // extra pairs after M are implicit lineto
    }
    points.push([cx, cy]);
  }
  if (!closed || points.length < 3) return null;
  const first = points[0];
  const last = points[points.length - 1];
  if (points.length > 3 && first[0] === last[0] && first[1] === last[1]) points.pop();
  return points;
}

function layerOf(el: Element): string {
  for (let node: Element | null = el.parentElement; node; node = node.parentElement) {
    if (node.tagName.toLowerCase() === "g") {
      const name = node.getAttribute("inkscape:label") ?? node.getAttribute("id");
      if (name) return name;
    }
  }
  return "(none)";
}

/** How many <use> elements may lead to one another (a group of booths that itself uses a booth). */
const MAX_USE_DEPTH = 4;

const SKIP_TAGS = new Set(["defs", "clippath", "mask", "symbol", "style", "script", "metadata", "title", "desc"]);

const LENGTH_UNIT_METRES: Record<string, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, pt: 0.0254 / 72, pc: 0.0254 / 6 };

/**
 * Metres per drawing unit, when the SVG is sized in a physical unit (width="400mm") and has a viewBox: the viewBox
 * width then spans that many metres. A size in pixels (or none) says nothing about the real plan, so it gives null.
 */
export function svgMetresPerUnit(root: Element): number | null {
  const width = /^\s*([0-9.]+)\s*(mm|cm|m|in|pt|pc)\s*$/i.exec(root.getAttribute("width") ?? "");
  const box = nums(root.getAttribute("viewBox") ?? "");
  if (!width || box.length !== 4 || !(box[2] > 0)) return null;
  const metres = Number(width[1]) * LENGTH_UNIT_METRES[width[2].toLowerCase()];
  return metres > 0 && Number.isFinite(metres) ? metres / box[2] : null;
}

/** Reads a parsed SVG document into shapes and text. Never inserts the SVG into the page. */
export function extractSvgEntities(doc: Document, maxEntities: number = LIMITS.maxEntities): ParsedVector {
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg") throw new VectorImportError("This file is not a valid SVG.");
  const entities: Entity[] = [];
  const segments: Segment[] = [];
  let skipped = 0;
  let visited = 0;

  // Elements that <use> can point at, by id (getElementById is not reliable on a document parsed as XML).
  const byId = new Map<string, Element>();
  for (const el of Array.from(doc.getElementsByTagName("*"))) {
    const id = el.getAttribute("id");
    if (id && !byId.has(id)) byId.set(id, el);
  }

  /** `placedIn` is the layer of the <use> that put this element on the page, if any (an element in <defs> has no layer of its own). */
  const walk = (el: Element, parent: Matrix, placedIn: string | null = null, useDepth = 0) => {
    visited += 1;
    if (visited > maxEntities) throw new VectorImportError("This drawing is too complex to import (too many elements).");
    const tag = el.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag)) return;
    const m = multiply(parent, parseTransform(el.getAttribute("transform")));
    // Infinity ("1e999") is treated as missing, so one corrupt element cannot poison the whole drawing.
    const attr = (name: string) => {
      const v = Number(el.getAttribute(name) ?? 0);
      return Number.isFinite(v) ? v : 0;
    };
    const layer = () => placedIn ?? layerOf(el);
    const addShape = (pts: Point[]) => entities.push({ kind: "shape", points: pts.map((p) => apply(m, p)), layer: layer() });
    switch (tag) {
      case "rect": {
        const x = attr("x");
        const y = attr("y");
        const w = attr("width");
        const h = attr("height");
        if (w > 0 && h > 0) {
          addShape([
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
          ]);
        } else skipped += 1;
        break;
      }
      case "polygon": {
        const n = nums(el.getAttribute("points") ?? "");
        const pts: Point[] = [];
        for (let k = 0; k + 1 < n.length; k += 2) pts.push([n[k], n[k + 1]]);
        if (pts.length >= 3) addShape(pts);
        else skipped += 1;
        break;
      }
      case "path": {
        const poly = pathToPolygon(el.getAttribute("d") ?? "");
        if (poly) addShape(poly);
        else skipped += 1;
        break;
      }
      case "text": {
        const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text) {
          const [x, y] = apply(m, [attr("x"), attr("y")]);
          entities.push({ kind: "text", text, x, y, layer: layer() });
        }
        return; // children (tspan) are part of the text
      }
      case "line": {
        // Loose lines are assembled into four-sided loops once everything has been read.
        segments.push({ a: apply(m, [attr("x1"), attr("y1")]), b: apply(m, [attr("x2"), attr("y2")]), layer: layer() });
        break;
      }
      case "polyline": {
        const n = nums(el.getAttribute("points") ?? "");
        const pts: Point[] = [];
        for (let k = 0; k + 1 < n.length; k += 2) pts.push(apply(m, [n[k], n[k + 1]]));
        if (pts.length < 2) skipped += 1;
        for (let k = 0; k + 1 < pts.length; k += 1) segments.push({ a: pts[k], b: pts[k + 1], layer: layer() });
        break;
      }
      case "use": {
        // A booth drawn once and placed many times. Followed up to MAX_USE_DEPTH levels so a use that points at itself ends.
        const ref = (el.getAttribute("href") ?? el.getAttribute("xlink:href") ?? "").replace(/^#/, "");
        const target = ref ? byId.get(ref) : undefined;
        if (!target || useDepth >= MAX_USE_DEPTH) {
          skipped += 1;
          return;
        }
        const placed = multiply(m, [1, 0, 0, 1, attr("x"), attr("y")]);
        const inLayer = placedIn ?? layerOf(el);
        if (target.tagName.toLowerCase() === "symbol") for (const child of Array.from(target.children)) walk(child, placed, inLayer, useDepth + 1);
        else walk(target, placed, inLayer, useDepth + 1);
        return;
      }
      case "circle":
      case "ellipse":
      case "image":
        skipped += 1;
        break;
      default:
        break;
    }
    for (const child of Array.from(el.children)) walk(child, m, placedIn, useDepth);
  };
  walk(root, IDENTITY);
  const loops = shapesFromSegments(segments);
  entities.push(...loops.shapes);
  return { entities, skipped: skipped + loops.unused, metresPerUnit: svgMetresPerUnit(root) ?? undefined };
}

/** Parses SVG text. DOMParser builds an inert document: scripts never run and nothing is rendered. */
export function parseSvg(text: string, maxEntities: number = LIMITS.maxEntities): ParsedVector {
  if (text.length > LIMITS.maxBytes) throw new VectorImportError("This file is too large to import (max 10MB).");
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new VectorImportError("This file is not a valid SVG.");
  return extractSvgEntities(doc, maxEntities);
}
