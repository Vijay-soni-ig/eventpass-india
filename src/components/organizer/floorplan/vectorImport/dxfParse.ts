import DxfParser from "dxf-parser";
import { LIMITS, VectorImportError, type Entity, type ParsedVector, type Point } from "./types";
import { shapesFromSegments, type Segment } from "./segments";

// Just the parts of dxf-parser's output this importer reads. Kept local so the parser library
// can be swapped (it is unmaintained) without touching the rest of the importer.
interface DxfPoint {
  x: number;
  y: number;
}
export interface DxfEntityLike {
  type: string;
  layer?: string;
  vertices?: DxfPoint[];
  points?: DxfPoint[];
  shape?: boolean;
  text?: string;
  startPoint?: DxfPoint;
  position?: DxfPoint;
  name?: string;
  xScale?: number;
  yScale?: number;
  rotation?: number;
  columnCount?: number;
  rowCount?: number;
  columnSpacing?: number;
  rowSpacing?: number;
}
export interface DxfLike {
  header?: Record<string, unknown>;
  entities?: DxfEntityLike[];
  blocks?: Record<string, { position?: DxfPoint; entities?: DxfEntityLike[] }>;
}

// Stalls are often placed as arrays of one block; cap the copies so a hostile file cannot explode.
const MAX_INSERT_COPIES = 2000;

/** Removes MTEXT formatting (\P breaks, {\fFont;...} runs, \pxqc; codes) and %%-symbols, leaving the visible text. */
export function cleanDxfText(raw: string): string {
  return raw
    .replace(/\\P/g, " ")
    .replace(/\\[A-Za-z][^;\\]*;/g, "")
    .replace(/\\([\\{}])/g, "$1")
    .replace(/[{}]/g, "")
    .replace(/%%[a-zA-Z]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** An affine transform: x' = a*x + c*y + tx, y' = b*x + d*y + ty. */
interface Transform {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

function applyTransform(t: Transform, p: DxfPoint): DxfPoint {
  return { x: t.a * p.x + t.c * p.y + t.tx, y: t.b * p.x + t.d * p.y + t.ty };
}

/** `outer` applied after `inner`. */
function compose(outer: Transform | null, inner: Transform): Transform {
  if (!outer) return inner;
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    tx: outer.a * inner.tx + outer.c * inner.ty + outer.tx,
    ty: outer.b * inner.tx + outer.d * inner.ty + outer.ty,
  };
}

/** Blocks may be placed inside blocks (a hall made of booth blocks); deeper than this is skipped rather than risking cycles. */
const MAX_BLOCK_DEPTH = 4;

/** Metres per drawing unit for the DXF $INSUNITS codes that name a length unit (0 = unitless, and the rest are not plan scales). */
const INSUNITS_METRES: Record<number, number> = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 10: 0.9144 };

/** Reads DXF entities into shapes and text. DXF is Y-up, so Y is flipped to match the plan canvas (Y down). */
export function extractDxfEntities(dxf: DxfLike, maxEntities: number = LIMITS.maxEntities): ParsedVector {
  const entities: Entity[] = [];
  const segments: Segment[] = [];
  let skipped = 0;
  let visited = 0;
  const count = () => {
    visited += 1;
    if (visited > maxEntities) throw new VectorImportError("This drawing is too complex to import (too many elements).");
  };
  const flip = (p: DxfPoint): Point => [p.x, -p.y];

  const visit = (e: DxfEntityLike, t: Transform | null, inheritLayer: string, depth: number) => {
    count();
    const own = e.layer && e.layer !== "0" ? e.layer : "";
    const layer = own || inheritLayer || "0";
    const place = (p: DxfPoint) => (t ? applyTransform(t, p) : p);
    switch (e.type) {
      case "LWPOLYLINE":
      case "POLYLINE": {
        const v = e.vertices ?? [];
        const first = v[0];
        const last = v[v.length - 1];
        const closed = e.shape === true || (v.length > 3 && first.x === last.x && first.y === last.y);
        if (!closed || v.length < 3) {
          skipped += 1;
          break;
        }
        entities.push({ kind: "shape", points: v.map((p) => flip(place(p))), layer });
        break;
      }
      case "SOLID":
      case "3DFACE": {
        // SOLID lists its corners in a bow-tie order (1, 2, 4, 3); 3DFACE is in order. A flat face with 3 or 4 corners is a shape.
        const raw = e.type === "SOLID" ? e.points : e.vertices;
        // The parser leaves an empty trailing point on a 3DFACE.
        const c = (raw ?? []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
        const ordered = e.type === "SOLID" && c.length === 4 ? [c[0], c[1], c[3], c[2]] : c;
        const distinct = ordered.filter((p, i) => i === 0 || p.x !== ordered[i - 1].x || p.y !== ordered[i - 1].y);
        if (distinct.length < 3 || distinct.length > 4) {
          skipped += 1;
          break;
        }
        entities.push({ kind: "shape", points: distinct.map((p) => flip(place(p))), layer });
        break;
      }
      case "LINE": {
        // Loose lines are assembled into four-sided loops once everything has been read.
        const [a, b] = e.vertices ?? [];
        if (a && b) segments.push({ a: flip(place(a)), b: flip(place(b)), layer });
        else skipped += 1;
        break;
      }
      case "TEXT":
      case "MTEXT": {
        const at = e.type === "TEXT" ? e.startPoint : e.position;
        const text = cleanDxfText(e.text ?? "");
        if (at && text) {
          const [x, y] = flip(place(at));
          entities.push({ kind: "text", text, x, y, layer });
        }
        break;
      }
      case "INSERT": {
        // Blocks inside blocks are resolved up to MAX_BLOCK_DEPTH levels; deeper nesting is skipped rather than risking cycles.
        const block = e.name ? dxf.blocks?.[e.name] : undefined;
        if (!block?.entities || !e.position || depth >= MAX_BLOCK_DEPTH) {
          skipped += 1;
          break;
        }
        const rotation = ((e.rotation ?? 0) * Math.PI) / 180;
        const columns = Math.max(1, e.columnCount ?? 1);
        const rows = Math.max(1, e.rowCount ?? 1);
        if (columns * rows > MAX_INSERT_COPIES) throw new VectorImportError("This drawing is too complex to import (too many repeated blocks).");
        for (let row = 0; row < rows; row += 1) {
          for (let col = 0; col < columns; col += 1) {
            // Array spacing is along the insert's own rotated axes.
            const dx = col * (e.columnSpacing ?? 0);
            const dy = row * (e.rowSpacing ?? 0);
            const cos = Math.cos(rotation);
            const sin = Math.sin(rotation);
            const sx = e.xScale || 1;
            const sy = e.yScale || 1;
            const baseX = block.position?.x ?? 0;
            const baseY = block.position?.y ?? 0;
            const tx = e.position.x + dx * cos - dy * sin;
            const ty = e.position.y + dx * sin + dy * cos;
            // p -> R * S * (p - base) + t, then whatever placed this block itself.
            const child = compose(t, { a: cos * sx, b: sin * sx, c: -sin * sy, d: cos * sy, tx: tx - (cos * sx * baseX - sin * sy * baseY), ty: ty - (sin * sx * baseX + cos * sy * baseY) });
            for (const inner of block.entities) visit(inner, child, layer, depth + 1);
          }
        }
        break;
      }
      default:
        // Arcs, circles, splines, hatches... are not stall outlines.
        skipped += 1;
        break;
    }
  };

  for (const e of dxf.entities ?? []) visit(e, null, "", 0);
  const loops = shapesFromSegments(segments);
  entities.push(...loops.shapes);
  const units = Number(dxf.header?.$INSUNITS);
  return { entities, skipped: skipped + loops.unused, metresPerUnit: INSUNITS_METRES[units] };
}

/** Parses text DXF. Binary DXF is not supported. Runs in a Web Worker (pure JS parser). */
export function parseDxf(text: string, maxEntities: number = LIMITS.maxEntities): ParsedVector {
  if (text.length > LIMITS.maxBytes) throw new VectorImportError("This file is too large to import (max 10MB).");
  if (text.startsWith("AutoCAD Binary DXF")) {
    throw new VectorImportError("Binary DXF files are not supported. In your CAD program, save as an ASCII (text) DXF.");
  }
  let dxf: DxfLike | null;
  try {
    // Stall numbers are often block attributes: ATTRIB entities follow their INSERT. The parser does not know ATTRIB,
    // but it has the same fields as TEXT, so it is read as TEXT (ATTDEF, the template inside a block, is left alone).
    dxf = new DxfParser().parseSync(text.replace(/(^|\n)([ \t]*0\r?\n[ \t]*)ATTRIB([ \t]*\r?\n)/g, "$1$2TEXT$3")) as unknown as DxfLike | null;
  } catch {
    throw new VectorImportError("This file could not be read as a DXF.");
  }
  if (!dxf) throw new VectorImportError("This file could not be read as a DXF.");
  return extractDxfEntities(dxf, maxEntities);
}
