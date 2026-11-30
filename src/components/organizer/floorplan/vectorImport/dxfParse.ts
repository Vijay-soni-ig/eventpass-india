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

interface Transform {
  scaleX: number;
  scaleY: number;
  cos: number;
  sin: number;
  tx: number;
  ty: number;
  baseX: number;
  baseY: number;
}

function applyTransform(t: Transform, p: DxfPoint): DxfPoint {
  const x = (p.x - t.baseX) * t.scaleX;
  const y = (p.y - t.baseY) * t.scaleY;
  return { x: x * t.cos - y * t.sin + t.tx, y: x * t.sin + y * t.cos + t.ty };
}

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
        // Blocks are resolved one level deep; deeper nesting is skipped rather than risking cycles.
        const block = e.name ? dxf.blocks?.[e.name] : undefined;
        if (!block?.entities || !e.position || depth >= 1) {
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
            const child: Transform = {
              scaleX: e.xScale || 1,
              scaleY: e.yScale || 1,
              cos,
              sin,
              tx: e.position.x + dx * cos - dy * sin,
              ty: e.position.y + dx * sin + dy * cos,
              baseX: block.position?.x ?? 0,
              baseY: block.position?.y ?? 0,
            };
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
  return { entities, skipped: skipped + loops.unused };
}

/** Parses text DXF. Binary DXF is not supported. Runs in a Web Worker (pure JS parser). */
export function parseDxf(text: string, maxEntities: number = LIMITS.maxEntities): ParsedVector {
  if (text.length > LIMITS.maxBytes) throw new VectorImportError("This file is too large to import (max 10MB).");
  if (text.startsWith("AutoCAD Binary DXF")) {
    throw new VectorImportError("Binary DXF files are not supported. In your CAD program, save as an ASCII (text) DXF.");
  }
  let dxf: DxfLike | null;
  try {
    dxf = new DxfParser().parseSync(text) as unknown as DxfLike | null;
  } catch {
    throw new VectorImportError("This file could not be read as a DXF.");
  }
  if (!dxf) throw new VectorImportError("This file could not be read as a DXF.");
  return extractDxfEntities(dxf, maxEntities);
}
