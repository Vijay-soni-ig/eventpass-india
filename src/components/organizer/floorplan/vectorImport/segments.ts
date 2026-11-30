import { VectorImportError, type Point, type ShapeEntity } from "./types";

// A stall corner joins at most 4 lines (shared walls); a point with far more is a hub or a tangle, not a stall layout.
const MAX_NODE_DEGREE = 8;
// More loops than any real hall has stalls: a sign of a pathological drawing, not a plan.
const MAX_LOOPS = 5000;

export interface Segment {
  a: Point;
  b: Point;
  layer: string;
}

export interface LoopResult {
  shapes: ShapeEntity[];
  /** Segments that did not end up in any four-sided loop. */
  unused: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  return sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)];
}

/**
 * Many CAD plans draw each stall as four loose lines instead of one closed polyline. This finds
 * the four-sided loops in a layer's lines (neighbouring stalls may share a wall) and returns each
 * as a closed outline. Endpoints that nearly meet are treated as one point (within 0.25% of the
 * median line length, so hand-drawn gaps still join). Only loops that are exactly four lines are
 * found; walls split into several collinear pieces are not joined.
 */
export function shapesFromSegments(segments: Segment[]): LoopResult {
  const byLayer = new Map<string, Segment[]>();
  for (const s of segments) {
    if (Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) === 0) continue;
    const list = byLayer.get(s.layer);
    if (list) list.push(s);
    else byLayer.set(s.layer, [s]);
  }
  const shapes: ShapeEntity[] = [];
  let used = 0;
  let total = 0;
  for (const [layer, lines] of byLayer) {
    total += lines.length;
    const tol = Math.max(1e-9, median(lines.map((s) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]))) * 0.0025);
    const cell = tol * 2;
    const nodes: Point[] = [];
    const grid = new Map<string, number[]>();
    const keyOf = (cx: number, cy: number) => `${cx},${cy}`;
    const nodeFor = (p: Point): number => {
      const cx = Math.floor(p[0] / cell);
      const cy = Math.floor(p[1] / cell);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (const id of grid.get(keyOf(cx + dx, cy + dy)) ?? []) {
            if (Math.hypot(nodes[id][0] - p[0], nodes[id][1] - p[1]) <= tol) return id;
          }
        }
      }
      const id = nodes.length;
      nodes.push(p);
      const key = keyOf(cx, cy);
      const bucket = grid.get(key);
      if (bucket) bucket.push(id);
      else grid.set(key, [id]);
      return id;
    };

    const edges = new Set<string>();
    const adjacency = new Map<number, Set<number>>();
    const link = (u: number, v: number) => {
      if (!adjacency.has(u)) adjacency.set(u, new Set());
      adjacency.get(u)!.add(v);
    };
    for (const s of lines) {
      const u = nodeFor(s.a);
      const v = nodeFor(s.b);
      if (u === v) continue;
      const key = u < v ? `${u}-${v}` : `${v}-${u}`;
      if (edges.has(key)) continue; // a duplicated line
      edges.add(key);
      link(u, v);
      link(v, u);
    }

    // Four-cycles u-v-x-w. Each cycle is found from every corner, so keep one by its sorted node ids.
    const seen = new Set<string>();
    const usedEdges = new Set<string>();
    for (const [u, neighbours] of adjacency) {
      if (neighbours.size > MAX_NODE_DEGREE) continue;
      const list = Array.from(neighbours);
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const v = list[i];
          const w = list[j];
          if ((adjacency.get(v)?.size ?? 0) > MAX_NODE_DEGREE) continue;
          for (const x of adjacency.get(v) ?? []) {
            if (x === u || x === w || !adjacency.get(w)?.has(x)) continue;
            const id = [u, v, w, x].sort((p, q) => p - q).join("-");
            if (seen.has(id)) continue;
            seen.add(id);
            if (shapes.length >= MAX_LOOPS) throw new VectorImportError("This drawing has too many overlapping lines to import. Export only the stall layer.");
            shapes.push({ kind: "shape", layer, points: [nodes[u], nodes[v], nodes[x], nodes[w]] });
            for (const [p, q] of [[u, v], [v, x], [x, w], [w, u]]) usedEdges.add(p < q ? `${p}-${q}` : `${q}-${p}`);
          }
        }
      }
    }
    used += usedEdges.size;
  }
  return { shapes, unused: Math.max(0, total - used) };
}
