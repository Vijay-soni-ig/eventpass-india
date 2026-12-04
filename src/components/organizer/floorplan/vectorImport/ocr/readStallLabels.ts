import type { Point, ShapeEntity, TextEntity } from "../types";
import type { RasterImage } from "../rasterDetect";
import { chooseCodes, cleanOcrText, type OcrRead } from "./normalize";
import { cropStall, rotateQuarter, RETRY_TEXT_HEIGHTS, TARGET_TEXT_HEIGHT, toOcrBitmap, type GrayImage, type OcrBitmap } from "./prepare";

/** Recognises the lettering in one prepared crop. Supplied by the OCR engine (or a fake in tests). */
export type RecognizeBitmap = (bitmap: OcrBitmap) => Promise<OcrRead>;

export interface ReadLabelsOptions {
  recognize: RecognizeBitmap;
  /** How many stalls to read at once (the engine's worker count). */
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export interface ReadLabelsResult {
  /** One label per stall whose number could be read, positioned at the stall's centre. */
  labels: TextEntity[];
  /** Stalls that held lettering but gave no usable read. */
  unreadable: number;
  /** Stalls with nothing written in them. */
  blank: number;
  total: number;
}

export const OCR_LAYER = "(ocr)";

const centreOf = (points: Point[]): Point => [points.reduce((s, p) => s + p[0], 0) / points.length, points.reduce((s, p) => s + p[1], 0) / points.length];

/** A tall stall may carry its number turned a quarter. */
const TALL_STALL = 1.5;

const usable = (r: OcrRead) => cleanOcrText(r.text).length > 0 && r.confidence >= 60;

/** Tries the lettering at a few sizes (and turned, for tall stalls) until a read is usable; keeps the most confident. */
async function readLettering(gray: GrayImage, recognize: RecognizeBitmap): Promise<OcrRead | null> {
  let best: OcrRead | null = null;
  for (const height of [TARGET_TEXT_HEIGHT, ...RETRY_TEXT_HEIGHTS]) {
    const bitmap = toOcrBitmap(gray, height);
    if (!bitmap) return best;
    const read = await recognize(bitmap);
    if (!best || read.confidence > best.confidence) best = read;
    if (usable(read)) return best;
  }
  return best;
}

async function readOne(image: RasterImage, shape: ShapeEntity, recognize: RecognizeBitmap): Promise<OcrRead | "blank" | null> {
  const crop = cropStall(image, shape.points);
  if (!crop || !toOcrBitmap(crop)) return "blank";
  let best = await readLettering(crop, recognize);
  if ((!best || !usable(best)) && crop.height >= crop.width * TALL_STALL) {
    const turned = await readLettering(rotateQuarter(crop), recognize);
    if (turned && (!best || turned.confidence > best.confidence)) best = turned;
  }
  return best;
}

/**
 * Reads the number printed inside each detected stall of a plan image. Each stall is cut out, straightened and
 * cleaned up on its own, which is far more reliable than reading the whole page: no neighbouring lines, no
 * guessing which text belongs to which box. The caller turns the result into stall codes through the usual
 * label matching, so every read still goes through the review screen.
 */
export async function readStallLabels(image: RasterImage, shapes: ShapeEntity[], options: ReadLabelsOptions): Promise<ReadLabelsResult> {
  const { recognize, onProgress, signal } = options;
  const concurrency = Math.max(1, options.concurrency ?? 2);
  const reads = new Map<string, OcrRead | null>();
  let blank = 0;
  let done = 0;
  let next = 0;
  onProgress?.(0, shapes.length);

  async function worker() {
    while (true) {
      if (signal?.aborted) return;
      const index = next++;
      if (index >= shapes.length) return;
      try {
        const result = await readOne(image, shapes[index], recognize);
        if (result === "blank") blank += 1;
        else reads.set(String(index), result);
      } catch (error) {
        if (signal?.aborted) return;
        // One bad crop must not lose the whole run.
        reads.set(String(index), null);
        if (error instanceof Error && /terminated|out of memory/i.test(error.message)) throw error;
      }
      done += 1;
      onProgress?.(done, shapes.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, shapes.length)) }, worker));
  if (signal?.aborted) throw new DOMException("OCR cancelled", "AbortError");

  const codes = chooseCodes(reads);
  const labels: TextEntity[] = [];
  codes.forEach((text, key) => {
    const [x, y] = centreOf(shapes[Number(key)].points);
    labels.push({ kind: "text", text, x, y, layer: OCR_LAYER });
  });
  const unreadable = shapes.length - blank - labels.length;
  return { labels, unreadable: Math.max(0, unreadable), blank, total: shapes.length };
}
