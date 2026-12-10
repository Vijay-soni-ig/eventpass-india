import type { Point, ShapeEntity, TextEntity } from "../types";
import type { RasterImage } from "../rasterDetect";
import { dominantFill, oddFills, outlineColour, SAME_OUTLINE_DISTANCE } from "../fillColour";
import { chooseCodes, cleanOcrText, isWordRead, type OcrRead } from "./normalize";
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
  /**
   * Boxes that are probably not stalls, on a plan where the stalls carry numbers: boxes holding a plain word
   * ("Catering", "Refreshments") and boxes filled with a colour none of the numbered stalls has (rooms, service points,
   * legend). Positioned at the box centre. Empty when too few numbers were read to tell.
   */
  notStalls: TextEntity[];
  /** Stalls that held lettering but gave no usable read. */
  unreadable: number;
  /** Stalls with nothing written in them. */
  blank: number;
  total: number;
}

export const OCR_LAYER = "(ocr)";

/** Share of the non-blank boxes that must carry a read number before an unseen fill colour is held against a box. */
const MIN_COLOUR_COVERAGE = 0.5;

/** Need at least this many numbered stalls before words in boxes are taken as "not a stall". */
const MIN_NUMBERED_FOR_WORDS = 5;

const centreOf = (points: Point[]): Point => [points.reduce((s, p) => s + p[0], 0) / points.length, points.reduce((s, p) => s + p[1], 0) / points.length];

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
  // Lettering printed along a stall is turned a quarter, to the right or to the left.
  if (!best || !usable(best)) {
    const right = rotateQuarter(crop);
    const quarters = [right, rotateQuarter(rotateQuarter(right))];
    for (const turned of quarters) {
      const read = await readLettering(turned, recognize);
      if (read && (!best || read.confidence > best.confidence)) best = read;
      if (best && usable(best)) break;
    }
  }
  return best;
}

/** Gap between a box and the strip beside it that is searched for its number (skips the outline). */
const BESIDE_GAP = 3;
/** A number printed beside a box is accepted only when the recogniser is quite sure and it is plain digits. */
const BESIDE_CONFIDENCE = 80;

/** The page with the inside of every detected box painted white, so a strip beside one box never picks up another box's number. */
function maskShapes(image: RasterImage, shapes: ShapeEntity[]): RasterImage {
  const data = new Uint8ClampedArray(image.data);
  for (const shape of shapes) {
    const xs = shape.points.map((p) => p[0]);
    const ys = shape.points.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs)));
    const x1 = Math.min(image.width - 1, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const y1 = Math.min(image.height - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) data.fill(255, (y * image.width + x) * 4, (y * image.width + x) * 4 + 4);
    }
  }
  return { width: image.width, height: image.height, data };
}

/** The two strips just outside a box, along its own width: where a number printed beside an empty box would be. */
function besideStrips(corners: Point[]): Point[][] {
  const [p0, p1, , p3] = corners;
  const u: Point = [p1[0] - p0[0], p1[1] - p0[1]];
  const v: Point = [p3[0] - p0[0], p3[1] - p0[1]];
  const w = Math.hypot(u[0], u[1]);
  const h = Math.hypot(v[0], v[1]);
  if (!(w > 0) || !(h > 0)) return [];
  const length = Math.max(w * 2, h * 0.8);
  const unit: Point = [u[0] / w, u[1] / w];
  const shift = (p: Point, d: number): Point => [p[0] + unit[0] * d, p[1] + unit[1] * d];
  return [
    [shift(p0, -(BESIDE_GAP + length)), shift(p0, -BESIDE_GAP), shift(p3, -BESIDE_GAP), shift(p3, -(BESIDE_GAP + length))],
    [shift(p1, BESIDE_GAP), shift(p1, BESIDE_GAP + length), shift([p1[0] + v[0], p1[1] + v[1]], BESIDE_GAP + length), shift([p1[0] + v[0], p1[1] + v[1]], BESIDE_GAP)],
  ];
}

/** Reads the digits printed next to an empty box (a number outside the box, as on architectural plans), or null. */
async function readBeside(masked: RasterImage, shape: ShapeEntity, recognize: RecognizeBitmap): Promise<OcrRead | null> {
  let best: OcrRead | null = null;
  for (const strip of besideStrips(shape.points)) {
    const crop = cropStall(masked, strip);
    if (!crop) continue;
    const read = await readLettering(crop, recognize);
    if (!read || read.confidence < BESIDE_CONFIDENCE || !/^[0-9]{1,3}$/.test(cleanOcrText(read.text))) continue;
    if (!best || read.confidence > best.confidence) best = read;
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
  const blankIndexes: number[] = [];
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
        if (result === "blank") {
          blank += 1;
          blankIndexes.push(index);
        }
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

  // Empty boxes may have their number printed beside them rather than inside.
  if (blankIndexes.length > 0) {
    const masked = maskShapes(image, shapes);
    let at = 0;
    const beside = new Map<string, OcrRead>();
    const besideWorker = async () => {
      while (!signal?.aborted) {
        const index = blankIndexes[at++];
        if (index === undefined) return;
        try {
          const read = await readBeside(masked, shapes[index], recognize);
          if (read) beside.set(String(index), read);
        } catch (error) {
          if (signal?.aborted) return;
          if (error instanceof Error && /terminated|out of memory/i.test(error.message)) throw error;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, blankIndexes.length) }, besideWorker));
    if (signal?.aborted) throw new DOMException("OCR cancelled", "AbortError");
    // A number already read inside another box, or seen beside several boxes, is a dimension or a note, not a stall number.
    const taken = new Set(Array.from(reads.values()).map((r) => (r ? cleanOcrText(r.text) : "")));
    const seen = new Map<string, number>();
    beside.forEach((read) => seen.set(cleanOcrText(read.text), (seen.get(cleanOcrText(read.text)) ?? 0) + 1));
    beside.forEach((read, key) => {
      const text = cleanOcrText(read.text);
      if (taken.has(text) || (seen.get(text) ?? 0) > 1) return;
      reads.set(key, read);
      blank -= 1;
    });
  }

  const codes = chooseCodes(reads);
  const wordKeys = new Set<string>();
  reads.forEach((read, key) => {
    if (isWordRead(read)) wordKeys.add(key);
  });
  const numberedCount = Array.from(codes.entries()).filter(([key, code]) => !wordKeys.has(key) && /[0-9]/.test(code)).length;
  // Numbers dominate: words in boxes are rooms and service points. Otherwise the stalls are named (exhibitor names), keep them.
  const wordsAreNotStalls = numberedCount >= MIN_NUMBERED_FOR_WORDS && numberedCount > wordKeys.size;
  const labels: TextEntity[] = [];
  codes.forEach((text, key) => {
    if (wordsAreNotStalls && wordKeys.has(key)) return;
    const [x, y] = centreOf(shapes[Number(key)].points);
    labels.push({ kind: "text", text, x, y, layer: OCR_LAYER });
  });
  const notStalls: TextEntity[] = [];
  if (wordsAreNotStalls) {
    const flagged = new Set<number>(Array.from(wordKeys, Number));
    const numbered = new Set<number>();
    codes.forEach((code, key) => {
      if (!wordKeys.has(key) && /[0-9]/.test(code)) numbered.add(Number(key));
    });
    // Colour is only evidence when the numbered stalls cover most of the lettered boxes: where many were not read,
    // a colour never seen on a numbered stall may well be a stall colour (plans coloured by size or tier).
    if (numbered.size >= MIN_COLOUR_COVERAGE * (shapes.length - blank)) {
      const fills = shapes.map((shape) => dominantFill(image, shape.points));
      oddFills(fills, numbered, MIN_NUMBERED_FOR_WORDS).forEach((i) => flagged.add(i));
      const outlines = shapes.map((shape) => outlineColour(image, shape.points));
      oddFills(outlines, numbered, MIN_NUMBERED_FOR_WORDS, SAME_OUTLINE_DISTANCE).forEach((i) => flagged.add(i));
    }
    flagged.forEach((i) => {
      const [x, y] = centreOf(shapes[i].points);
      notStalls.push({ kind: "text", text: "", x, y, layer: OCR_LAYER });
    });
  }
  const unreadable = shapes.length - blank - labels.length;
  return { labels, notStalls, unreadable: Math.max(0, unreadable), blank, total: shapes.length };
}
