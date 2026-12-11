import { LIMITS, VectorImportError, type Entity, type ParsedVector, type Point } from "./types";
import { shapesFromSegments, type Segment } from "./segments";
import { pdfRenderScale } from "@/lib/pdfToImage";

/** The pdf.js operator codes this reader needs (taken from `pdfjs.OPS` at run time). */
export interface PdfOps {
  save: number;
  restore: number;
  transform: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  constructPath: number;
  moveTo: number;
  lineTo: number;
  curveTo: number;
  curveTo2: number;
  curveTo3: number;
  closePath: number;
  rectangle: number;
  stroke: number;
  closeStroke: number;
  fill: number;
  eoFill: number;
  fillStroke: number;
  eoFillStroke: number;
  closeFillStroke: number;
  closeEOFillStroke: number;
  endPath: number;
  setStrokeRGBColor: number;
  setFillRGBColor: number;
}

export interface PdfOperatorList {
  fnArray: number[];
  argsArray: unknown[];
}

export interface PdfTextItem {
  str: string;
  /** [a, b, c, d, e, f] in PDF user space; e, f is where the text starts. */
  transform: number[];
}

type Matrix = [number, number, number, number, number, number];

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Matrix, x: number, y: number): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
function colourName(rgb: ArrayLike<number> | null | undefined): string {
  // PDF's default colour is black.
  const [r, g, b] = rgb ? [rgb[0], rgb[1], rgb[2]] : [0, 0, 0];
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** Drawing instructions on one page above which the PDF is refused. */
export const MAX_PDF_OPERATORS = 1_000_000;
/** Longest the PDF may take to open and read before the import gives up. */
export const PDF_READ_TIMEOUT_MS = 20_000;

const isMatrix = (v: unknown): v is Matrix => Array.isArray(v) && v.length === 6 && v.every((n) => typeof n === "number" && Number.isFinite(n));

/**
 * Reads the drawing instructions of a PDF page into shapes and text, in the pixel space of the rendered page
 * (`viewTransform` is the page viewport's transform at the render scale, so shapes line up with the page image).
 * Rectangles and closed straight-line paths that are stroked or filled become shapes; two-point lines are
 * assembled into boxes like the SVG and DXF readers do. Shapes are grouped into "layers" by their fill (or outline)
 * colour, because PDFs have no layers a stall can be picked by but a plan colours its stalls alike.
 */
export function entitiesFromPdf(
  ops: PdfOps,
  list: PdfOperatorList,
  text: PdfTextItem[],
  viewTransform: Matrix,
  maxEntities: number = LIMITS.maxEntities,
): ParsedVector {
  // A map-sized PDF can hold millions of drawing instructions; refuse rather than stall the page.
  if (list.fnArray.length > MAX_PDF_OPERATORS) throw new VectorImportError("This PDF drawing is too complex to import (too many elements). Export the plan as SVG, DXF or an image instead.");
  const entities: Entity[] = [];
  const segments: Segment[] = [];
  let skipped = 0;
  let ctm: Matrix = viewTransform;
  const stack: Matrix[] = [];
  let fill: ArrayLike<number> | null = null;
  let stroke: ArrayLike<number> | null = null;
  // Paths built since the last painting operator.
  // Curves are approximated by their end points, like in the SVG reader (stalls are drawn as rectangles).
  let pending: Array<{ points: Point[]; closed: boolean; curved: boolean }> = [];

  const finish = (painted: "fill" | "stroke" | "both", closeAll: boolean) => {
    const layer = painted === "stroke" ? `Outline ${colourName(stroke)}` : `Fill ${colourName(fill)}`;
    for (const sub of pending) {
      const points = sub.points;
      if (points.length < 2) continue;
      const closed = sub.closed || closeAll;
      if (closed && points.length >= 3) {
        const first = points[0];
        const last = points[points.length - 1];
        const ring = points.length > 3 && first[0] === last[0] && first[1] === last[1] ? points.slice(0, -1) : points;
        entities.push({ kind: "shape", points: ring, layer });
      } else if (painted !== "fill") {
        for (let i = 0; i + 1 < points.length; i += 1) segments.push({ a: points[i], b: points[i + 1], layer });
        if (closed && points.length === 2) segments.push({ a: points[1], b: points[0], layer });
      } else skipped += 1;
      if (entities.length + segments.length > maxEntities) throw new VectorImportError("This drawing is too complex to import (too many elements).");
    }
    pending = [];
  };

  for (let i = 0; i < list.fnArray.length; i += 1) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i];
    if (fn === ops.save) stack.push(ctm);
    else if (fn === ops.restore) ctm = stack.pop() ?? ctm;
    else if (fn === ops.transform) {
      if (isMatrix(args)) ctm = multiply(ctm, args);
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = Array.isArray(args) ? args[0] : null;
      if (isMatrix(m)) ctm = multiply(ctm, m);
    } else if (fn === ops.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === ops.setFillRGBColor) fill = args as ArrayLike<number>;
    else if (fn === ops.setStrokeRGBColor) stroke = args as ArrayLike<number>;
    else if (fn === ops.constructPath) {
      const [pathOps, coords] = (Array.isArray(args) ? args : []) as [number[] | undefined, number[] | undefined];
      if (!pathOps || !coords) continue;
      let k = 0;
      let current: { points: Point[]; closed: boolean; curved: boolean } | null = null;
      const point = (x: number, y: number): Point => apply(ctm, x, y);
      for (const op of pathOps) {
        if (op === ops.moveTo) {
          current = { points: [point(coords[k], coords[k + 1])], closed: false, curved: false };
          pending.push(current);
          k += 2;
        } else if (op === ops.lineTo) {
          if (!current) {
            current = { points: [], closed: false, curved: false };
            pending.push(current);
          }
          current.points.push(point(coords[k], coords[k + 1]));
          k += 2;
        } else if (op === ops.curveTo) {
          current?.points.push(point(coords[k + 4], coords[k + 5]));
          if (current) current.curved = true;
          k += 6;
        } else if (op === ops.curveTo2 || op === ops.curveTo3) {
          current?.points.push(point(coords[k + 2], coords[k + 3]));
          if (current) current.curved = true;
          k += 4;
        } else if (op === ops.closePath) {
          if (current) current.closed = true;
        } else if (op === ops.rectangle) {
          const [x, y, w, h] = [coords[k], coords[k + 1], coords[k + 2], coords[k + 3]];
          pending.push({ points: [point(x, y), point(x + w, y), point(x + w, y + h), point(x, y + h)], closed: true, curved: false });
          current = null;
          k += 4;
        }
      }
    } else if (fn === ops.stroke) finish("stroke", false);
    else if (fn === ops.closeStroke) finish("stroke", true);
    else if (fn === ops.fill || fn === ops.eoFill) finish("fill", false);
    else if (fn === ops.fillStroke || fn === ops.eoFillStroke) finish("both", false);
    else if (fn === ops.closeFillStroke || fn === ops.closeEOFillStroke) finish("both", true);
    else if (fn === ops.endPath) pending = []; // a path that is only a clip, or nothing
  }

  for (const item of text) {
    const t = item.transform;
    const label = item.str.replace(/\s+/g, " ").trim();
    if (!label || t.length < 6 || !Number.isFinite(t[4]) || !Number.isFinite(t[5])) continue;
    const [x, y] = apply(viewTransform, t[4], t[5]);
    entities.push({ kind: "text", text: label, x, y, layer: "(text)" });
  }

  const loops = shapesFromSegments(segments);
  entities.push(...loops.shapes);
  return { entities, skipped: skipped + loops.unused };
}

type PdfJs = typeof import("pdfjs-dist");

/** Reads one page (the first by default) of PDF bytes with the given pdf.js (the browser build in the app, the Node build in tests and tools). */
export async function readPdfVectorWith(pdfjs: PdfJs, data: Uint8Array, pageNumber = 1, timeoutMs: number = PDF_READ_TIMEOUT_MS): Promise<ParsedVector | null> {
  const loadingTask = pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new VectorImportError("This PDF took too long to read. Export the plan as SVG, DXF or an image instead.")), timeoutMs);
  });
  const read = async (): Promise<ParsedVector | null> => {
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(Math.min(Math.max(1, Math.floor(pageNumber) || 1), pdf.numPages));
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: pdfRenderScale(base.width, base.height) });
    const [list, content] = await Promise.all([page.getOperatorList(), page.getTextContent()]);
    const text = content.items.filter((item): item is typeof item & { str: string; transform: number[] } => "str" in item).map((item) => ({ str: item.str, transform: item.transform }));
    const parsed = entitiesFromPdf(pdfjs.OPS as unknown as PdfOps, list as unknown as PdfOperatorList, text, viewport.transform as Matrix);
    return { ...parsed, pageCount: pdf.numPages, frame: { width: Math.max(1, Math.floor(viewport.width)), height: Math.max(1, Math.floor(viewport.height)) } };
  };
  try {
    return await Promise.race([read(), timedOut]);
  } catch (error) {
    if (error instanceof VectorImportError) throw error;
    return null;
  } finally {
    clearTimeout(timer);
    await loadingTask.destroy();
  }
}

/**
 * Reads a page of a PDF as vector drawing: exact stall outlines and the text printed next to them, no
 * picture detection or number reading needed. Returns null when the page has no usable drawing (a scan or
 * a picture placed on the page), so the caller can fall back to detecting stalls in the rendered image.
 */
export async function readPdfVector(file: File, pageNumber = 1): Promise<ParsedVector | null> {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return readPdfVectorWith(pdfjs, new Uint8Array(await file.arrayBuffer()), pageNumber);
}
