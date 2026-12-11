export type Point = [number, number];

/** A closed outline read from the file, in the file's own coordinates (Y down for SVG). */
export interface ShapeEntity {
  kind: "shape";
  points: Point[];
  /** Group/layer the shape sits in; "(none)" when it has no named group. */
  layer: string;
}

export interface TextEntity {
  kind: "text";
  text: string;
  x: number;
  y: number;
  layer: string;
}

export type Entity = ShapeEntity | TextEntity;

export interface ParsedVector {
  entities: Entity[];
  /** "image": shapes detected from a raster image. "pdf": read from the drawing instructions of a PDF page. Unset for SVG and DXF. */
  source?: "image" | "pdf";
  /** Pixel size of the source image; stalls are then placed as they sit in the image. */
  frame?: { width: number; height: number };
  /** The image (page 1 for a PDF) the shapes were detected in; needed to read the stall numbers afterwards. */
  imageFile?: File;
  /** Real-world metres per drawing unit, when the file says so itself (DXF drawing units, an SVG sized in mm/cm/in). Unset when unknown. */
  metresPerUnit?: number;
  /** Pages in the PDF the shapes came from (set for PDFs only); the shapes are from the page asked for. */
  pageCount?: number;
  /** Entities skipped because they were unsupported (curves-only paths, images...). */
  skipped: number;
}

/** Safety caps for untrusted files. */
export const LIMITS = { maxBytes: 10 * 1024 * 1024, maxEntities: 50_000 } as const;

export class VectorImportError extends Error {
  /** Pages in the PDF, when the error is about one page of it (so another page can still be chosen). */
  pageCount?: number;
}

/** A stall-shaped rectangle: width/height are the UNROTATED box, rotated about its centre (cx, cy). */
export interface RectCandidate {
  id: string;
  layer: string;
  cx: number;
  cy: number;
  width: number;
  height: number;
  /** Degrees, clockwise (CSS convention), in (-90, 90]. */
  rotation: number;
  /** False when the outline was not a clean rectangle and only its bounding box is used. */
  exact: boolean;
}
