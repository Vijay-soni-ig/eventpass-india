import type { RasterImage } from "@/components/organizer/floorplan/vectorImport/rasterDetect";
import { cleanOcrText, type OcrRead } from "@/components/organizer/floorplan/vectorImport/ocr/normalize";
import { cropStall, rotateQuarter, toOcrBitmap, type GrayImage, type OcrBitmap } from "@/components/organizer/floorplan/vectorImport/ocr/prepare";
import type { Point } from "@/components/organizer/floorplan/vectorImport/types";
import type { Run } from "./rows";
import { MIN_SEATS, type PlanShape, type PlanText } from "./types";

interface Region { minX: number; minY: number; maxX: number; maxY: number; area: number }

/** Pixels belong together while no channel sum differs more than this from where the region began. */
const SAME_COLOUR = 48;

/** Areas of one colour: a filled seat, or the paper inside a seat drawn as an outline. */
function colourRegions(image: RasterImage): Region[] {
  const { width, height, data } = image;
  const total = width * height;
  const seen = new Uint8Array(total);
  const stack = new Int32Array(total);
  const regions: Region[] = [];
  for (let start = 0; start < total; start += 1) {
    if (seen[start]) continue;
    const [r, g, b] = [data[start * 4], data[start * 4 + 1], data[start * 4 + 2]];
    let [minX, minY, maxX, maxY, area, top] = [width, height, 0, 0, 0, 0];
    stack[top++] = start;
    seen[start] = 1;
    while (top > 0) {
      const at = stack[--top];
      const x = at % width;
      const y = (at - x) / width;
      area += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let side = 0; side < 4; side += 1) {
        if ((side === 0 && x === 0) || (side === 1 && x === width - 1) || (side === 2 && y === 0) || (side === 3 && y === height - 1)) continue;
        const next = side === 0 ? at - 1 : side === 1 ? at + 1 : side === 2 ? at - width : at + width;
        if (seen[next]) continue;
        const p = next * 4;
        if (Math.abs(data[p] - r) + Math.abs(data[p + 1] - g) + Math.abs(data[p + 2] - b) > SAME_COLOUR) continue;
        seen[next] = 1;
        stack[top++] = next;
      }
    }
    if (area >= 20) regions.push({ minX, minY, maxX, maxY, area });
  }
  return regions;
}

/**
 * The seats drawn on a plan: many shapes of nearly one size, about as wide as they are deep. Digits are alike too, but
 * smaller than the seats they stand in, so size counts as well as number.
 */
export function seatShapes(image: RasterImage): PlanShape[] {
  const largest = Math.max(image.width, image.height) / 12;
  const candidates = colourRegions(image).flatMap((region) => {
    const [w, h] = [region.maxX - region.minX + 1, region.maxY - region.minY + 1];
    if (Math.min(w, h) < 5 || Math.max(w, h) > largest || w / h > 2.3 || h / w > 2.3 || region.area < w * h * 0.38) return [];
    return [{ x: (region.minX + region.maxX) / 2, y: (region.minY + region.maxY) / 2, size: Math.sqrt(w * h), solid: Math.sqrt(region.area) }];
  }).sort((a, b) => a.solid - b.solid);
  let best = { from: 0, to: 0, score: 0 };
  let to = 0;
  for (let from = 0; from < candidates.length; from += 1) {
    while (to < candidates.length && candidates[to].solid <= candidates[from].solid * 1.45) to += 1;
    const score = (to - from) * candidates[from].solid;
    if (to - from >= MIN_SEATS && score > best.score) best = { from, to, score };
  }
  const chosen = candidates.slice(best.from, best.to);
  // A seat with an outline can count twice, as its line and as its inside.
  const out: PlanShape[] = [];
  const cells = new Map<string, PlanShape[]>();
  for (const shape of chosen.sort((a, b) => b.size - a.size)) {
    const cell = Math.max(shape.size, 4);
    const [cx, cy] = [Math.floor(shape.x / 40), Math.floor(shape.y / 40)];
    let double = false;
    for (let i = cx - 1; i <= cx + 1 && !double; i += 1) for (let j = cy - 1; j <= cy + 1 && !double; j += 1) double = (cells.get(`${i}:${j}`) ?? []).some((other) => Math.hypot(other.x - shape.x, other.y - shape.y) < cell * 0.5);
    if (double) continue;
    out.push({ x: shape.x, y: shape.y, size: shape.size });
    cells.set(`${cx}:${cy}`, [...(cells.get(`${cx}:${cy}`) ?? []), shape]);
  }
  return out.length >= MIN_SEATS ? out : [];
}

const shade = (image: RasterImage, x: number, y: number) => {
  const p = (Math.min(image.height - 1, Math.max(0, Math.round(y))) * image.width + Math.min(image.width - 1, Math.max(0, Math.round(x)))) * 4;
  return 0.299 * image.data[p] + 0.587 * image.data[p + 1] + 0.114 * image.data[p + 2];
};

/**
 * Leaves out lettering that a PDF holds but does not show: numbers under the stage, or a whole second hall cut off by a
 * frame. Where nothing at all is printed at the place of a number, it is hidden; where that is so for many numbers of one
 * size, all of that size are.
 */
export function visibleTexts(texts: PlanText[], image: RasterImage): PlanText[] {
  const shown = texts.map((text) => {
    const reach = Math.max(text.size * 0.3, 2);
    let [low, high] = [255, 0];
    for (let i = -4; i <= 4; i += 1) {
      for (let j = -4; j <= 4; j += 1) {
        const value = shade(image, text.x + (i / 4) * reach, text.y + (j / 4) * reach);
        if (value < low) low = value;
        if (value > high) high = value;
      }
    }
    return high - low >= 24;
  });
  const sizes = new Map<string, { all: number; hidden: number }>();
  const key = (text: PlanText) => (/^\d+$/.test(text.text) ? text.size.toFixed(1) : "");
  texts.forEach((text, i) => {
    const entry = sizes.get(key(text)) ?? { all: 0, hidden: 0 };
    entry.all += 1;
    if (!shown[i]) entry.hidden += 1;
    sizes.set(key(text), entry);
  });
  return texts.filter((text, i) => {
    const entry = sizes.get(key(text))!;
    return shown[i] && !(key(text) && entry.hidden > entry.all * 0.2);
  });
}

export interface PictureReader {
  recognize: (bitmap: OcrBitmap) => Promise<OcrRead>;
  concurrency: number;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

async function each<T>(items: T[], reader: PictureReader, work: (item: T) => Promise<void>) {
  let next = 0;
  // Everyone finishes the read in hand first: the engine must not be closed under one.
  const ends = await Promise.allSettled(Array.from({ length: Math.min(Math.max(1, reader.concurrency), items.length) }, async () => {
    while (next < items.length) {
      if (reader.signal?.aborted) throw new DOMException("Reading was stopped", "AbortError");
      await work(items[next++]);
    }
  }));
  const failed = ends.find((end) => end.status === "rejected");
  if (failed) throw failed.reason;
}

const box = (x: number, y: number, w: number, h: number, angle: number): Point[] => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as Point[]).map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]);
};

const LOOKS_LIKE: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", G: "6", T: "7", B: "8" };

async function readCrop(crop: GrayImage | null, reader: PictureReader): Promise<OcrRead | null> {
  let best: OcrRead | null = null;
  if (!crop) return null;
  for (const height of [40, 28]) {
    const bitmap = toOcrBitmap(crop, height);
    if (!bitmap) return best;
    const read = await reader.recognize(bitmap);
    if (!best || read.confidence > best.confidence) best = read;
    if (read.confidence >= 75) break;
  }
  return best;
}

/** A number of a seat, or a code such as C12, as it was read. */
const seatText = (raw: string) => cleanOcrText(raw).replace(/[-./]/g, "");

async function readNumber(image: RasterImage, seat: { x: number; y: number }, size: number, angle: number, reader: PictureReader): Promise<string | null> {
  let best: { text: string; confidence: number } | null = null;
  // Numbers stand upright on most plans and turn with the row on others.
  for (const turned of Math.abs(angle) > 0.2 ? [0, angle] : [0]) {
    const read = await readCrop(cropStall(image, box(seat.x, seat.y, size, size, turned)), reader);
    const text = seatText(read?.text ?? "");
    if (read && /^[A-Z]{0,2}[0-9A-Z]{1,4}$/.test(text) && (!best || read.confidence > best.confidence)) best = { text, confidence: read.confidence };
  }
  return best && best.confidence >= 30 ? best.text : null;
}

/** Numbers of one row, from what was read in it. A letter in front of most of them is the row's name. */
export function decode(reads: Array<{ at: number; text: string }>): { row: string | null; values: Array<{ at: number; value: number }> } {
  const front = new Map<string, number>();
  for (const read of reads) {
    const letter = /^([A-Z])\1?(?=[0-9OIL]{1,3}$)/.exec(read.text)?.[0];
    if (letter) front.set(letter, (front.get(letter) ?? 0) + 1);
  }
  const [row, count] = [...front].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  const coded = count >= 2 && count >= reads.length * 0.5;
  const values = reads.flatMap((read) => {
    const rest = coded && read.text.startsWith(row) ? read.text.slice(row.length) : read.text;
    const digits = rest.replace(/[A-Z]/g, (letter) => LOOKS_LIKE[letter] ?? letter);
    return /^\d{1,4}$/.test(digits) && Number(digits) > 0 ? [{ at: read.at, value: Number(digits) }] : [];
  });
  return { row: coded ? row : null, values };
}

/** The way of counting along a row that most of the numbers read there agree with. */
export function countingOf(reads: Array<{ at: number; value: number }>, length: number): { start: number; step: number } | null {
  let best: { start: number; step: number; votes: number } | null = null;
  for (const step of [1, -1, 2, -2]) {
    const votes = new Map<number, number>();
    for (const read of reads) votes.set(read.value - step * read.at, (votes.get(read.value - step * read.at) ?? 0) + 1);
    votes.forEach((count, start) => {
      if (start < 1 || start + step * (length - 1) < 1) return;
      if (!best || count > best.votes) best = { start, step, votes: count };
    });
  }
  const found = best as { start: number; step: number; votes: number } | null;
  if (!found || found.votes < Math.min(length, 3) || found.votes < reads.length * 0.5) return null;
  return found;
}

/**
 * Reads the numbers in the seats of a picture. A few seats of each row are enough: the row counts on between them, and a
 * number read wrongly is outvoted by the others. A row whose numbers cannot be read stays without.
 */
export async function numberRuns(image: RasterImage, runs: Run[], size: number, reader: PictureReader): Promise<Run[]> {
  // Smaller than this no digit can be made out.
  if (size < 11) return runs;
  let done = 0;
  const out = new Map<Run, Run>();
  await each(runs, reader, async (run) => {
    const last = run.seats.length - 1;
    const angle = Math.atan2(run.seats[last].y - run.seats[0].y, run.seats[last].x - run.seats[0].x);
    const level = angle > Math.PI / 2 ? angle - Math.PI : angle < -Math.PI / 2 ? angle + Math.PI : angle;
    const order = [...new Set([0, last, Math.round(last / 2), Math.round(last / 4), Math.round((last * 3) / 4), ...run.seats.keys()])].slice(0, 14);
    const reads: Array<{ at: number; text: string }> = [];
    let row: string | null = null;
    let counting: ReturnType<typeof countingOf> = null;
    for (const [tried, at] of order.entries()) {
      // Nothing readable in the first seats: this plan has no numbers here.
      if (tried >= 6 && reads.length === 0) break;
      const text = await readNumber(image, run.seats[at], size, level, reader);
      if (text !== null) reads.push({ at, text });
      const decoded = decode(reads);
      row = decoded.row;
      counting = tried >= Math.min(2, last) ? countingOf(decoded.values, run.seats.length) : null;
      if (counting) break;
    }
    const found = counting;
    out.set(run, found ? { ...run, row: row ?? run.row, seats: run.seats.map((seat, i) => ({ ...seat, number: found.start + found.step * i })) } : run);
    done += 1;
    reader.onProgress?.(done, runs.length);
  });
  return runs.map((run) => out.get(run) ?? run);
}

/** Dark strokes outside the seats (or white ones, on a dark stage), put together into words. */
function wordBoxes(image: RasterImage, shapes: PlanShape[], light = false, dark = 150): Array<Region & { letters: number }> {
  const { width, height } = image;
  const ink = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < ink.length; i += 1, p += 4) {
    const value = 0.299 * image.data[p] + 0.587 * image.data[p + 1] + 0.114 * image.data[p + 2];
    if (light ? value > 225 : value < dark) ink[i] = 1;
  }
  for (const shape of shapes) {
    const half = shape.size * 0.62;
    for (let y = Math.max(0, Math.floor(shape.y - half)); y <= Math.min(height - 1, shape.y + half); y += 1) for (let x = Math.max(0, Math.floor(shape.x - half)); x <= Math.min(width - 1, shape.x + half); x += 1) ink[y * width + x] = 0;
  }
  const stack = new Int32Array(ink.length);
  const glyphs: Region[] = [];
  const tallest = Math.max(width, height) / 18;
  for (let start = 0; start < ink.length; start += 1) {
    if (!ink[start]) continue;
    let [minX, minY, maxX, maxY, area, top] = [width, height, 0, 0, 0, 0];
    stack[top++] = start;
    ink[start] = 0;
    while (top > 0) {
      const at = stack[--top];
      const x = at % width;
      const y = (at - x) / width;
      area += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const [nx, ny] = [x + dx, y + dy];
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || !ink[ny * width + nx]) continue;
        ink[ny * width + nx] = 0;
        stack[top++] = ny * width + nx;
      }
    }
    const [w, h] = [maxX - minX + 1, maxY - minY + 1];
    if (h >= 7 && h <= tallest && w <= tallest * 1.3 && area >= 8) glyphs.push({ minX, minY, maxX, maxY, area });
  }
  glyphs.sort((a, b) => a.minX - b.minX);
  const words: Array<Region & { letters: number }> = [];
  for (const glyph of glyphs) {
    const h = glyph.maxY - glyph.minY + 1;
    const word = words.find((other) => {
      const tall = Math.max(h, other.maxY - other.minY + 1);
      return glyph.minX - other.maxX < tall * 0.6 && glyph.minX >= other.minX && Math.abs((glyph.minY + glyph.maxY) / 2 - (other.minY + other.maxY) / 2) < tall * 0.35 && Math.min(h, other.maxY - other.minY + 1) > tall * 0.5;
    });
    if (word) {
      word.maxX = Math.max(word.maxX, glyph.maxX);
      word.minY = Math.min(word.minY, glyph.minY);
      word.maxY = Math.max(word.maxY, glyph.maxY);
      word.letters += 1;
    } else words.push({ ...glyph, letters: 1 });
  }
  return words;
}

/** Reads the words that matter on a picture: row names beside the rows, and the largest words (the stage, the balcony). */
export async function readWords(image: RasterImage, shapes: PlanShape[], runs: Run[], gap: number, reader: PictureReader): Promise<PlanText[]> {
  const words = wordBoxes(image, shapes);
  const ends = runs.flatMap((run) => [run.seats[0], run.seats[run.seats.length - 1]]);
  const middle = (word: Region) => ({ x: (word.minX + word.maxX) / 2, y: (word.minY + word.maxY) / 2 });
  const names = words.filter((word) => word.letters <= 3 && word.maxX - word.minX < gap * 3 && ends.some((end) => Math.hypot(end.x - middle(word).x, end.y - middle(word).y) < gap * 5)).slice(0, 240);
  const largest = (list: typeof words) => list.filter((word) => word.letters >= 4 && word.letters <= 24).sort((a, b) => b.maxY - b.minY - (a.maxY - a.minY)).slice(0, 24);
  const large = [...largest(words), ...largest(wordBoxes(image, shapes, true))];
  const out: PlanText[] = [];
  await each([...names, ...large], reader, async (word) => {
    const at = middle(word);
    const [w, h] = [word.maxX - word.minX + 1, word.maxY - word.minY + 1];
    const crop = cropStall(image, box(at.x, at.y, (w + h * 0.5) / 0.84, (h * 1.5) / 0.84, 0));
    const read = await readCrop(crop, reader);
    const text = cleanOcrText(read?.text ?? "");
    // Up to three letters is a row's name; anything else that short is a scrap of the drawing.
    if (word.letters <= 3 && !/^([A-Z])\1{0,2}$|^[A-Z]{0,2}\d{1,2}$/.test(text)) return;
    if (read && text && read.confidence >= 50) out.push({ text, x: at.x, y: at.y, size: h, angle: 0, width: w });
  });
  return [...out, ...(await sideways(image, words, reader))];
}

/** "STAGE" or "SCREEN" written up the side of the page: its letters stand above each other. */
async function sideways(image: RasterImage, words: Array<Region & { letters: number }>, reader: PictureReader): Promise<PlanText[]> {
  const singles = words.filter((word) => word.letters === 1).sort((a, b) => a.minY - b.minY);
  const columns: Array<Region & { letters: number }> = [];
  for (const glyph of singles) {
    const wide = glyph.maxX - glyph.minX + 1;
    const column = columns.find((other) => glyph.minY - other.maxY < wide * 0.7 && glyph.minY > other.minY && Math.abs(glyph.minX - other.minX) < wide * 0.35 && Math.abs(glyph.maxX - other.maxX) < wide * 0.35);
    if (column) {
      column.maxY = glyph.maxY;
      column.minX = Math.min(column.minX, glyph.minX);
      column.maxX = Math.max(column.maxX, glyph.maxX);
      column.letters += 1;
    } else columns.push({ ...glyph });
  }
  const out: PlanText[] = [];
  await each(columns.filter((column) => column.letters >= 5 && column.letters <= 14).slice(0, 12), reader, async (column) => {
    const [w, h] = [column.maxX - column.minX + 1, column.maxY - column.minY + 1];
    const [x, y] = [(column.minX + column.maxX) / 2, (column.minY + column.maxY) / 2];
    const crop = cropStall(image, box(x, y, (w * 1.5) / 0.84, (h + w * 0.5) / 0.84, 0));
    if (!crop) return;
    const right = rotateQuarter(crop);
    for (const turned of [right, rotateQuarter(rotateQuarter(right))]) {
      const read = await readCrop(turned, reader);
      const text = cleanOcrText(read?.text ?? "");
      if (read && read.confidence >= 60 && /^[A-Z]{4,}$/.test(text)) { out.push({ text, x, y, size: w, angle: 90, width: h }); return; }
    }
  });
  return out;
}

/**
 * Seats drawn too faintly to be found by their shape still have dark numbers. Every number on the picture is read and
 * stands for its seat; which row it is in follows from its place, and a wrongly read one is outvoted by its row.
 */
export async function readAllNumbers(image: RasterImage, reader: PictureReader): Promise<{ marks: Array<PlanShape & { text: string }>; words: PlanText[] }> {
  // A scan can be pale. Of a few ways to tell ink from paper, the one that shows most lettering of one size is used.
  const alike = (list: Region[]) => {
    const heights = new Map<number, number>();
    for (const word of list) heights.set(word.maxY - word.minY, (heights.get(word.maxY - word.minY) ?? 0) + 1);
    return Math.max(0, ...[...heights.keys()].map((h) => (heights.get(h - 1) ?? 0) + heights.get(h)! + (heights.get(h + 1) ?? 0)));
  };
  const boxes = [150, 180, 205].map((dark) => wordBoxes(image, [], false, dark)).sort((a, b) => alike(b) - alike(a))[0];
  const words = boxes.filter((word) => word.letters <= 4 && word.maxX - word.minX < image.width / 20).slice(0, 4000);
  const marks: Array<PlanShape & { text: string }> = [];
  const names: PlanText[] = [];
  let done = 0;
  await each(words, reader, async (word) => {
    const [w, h] = [word.maxX - word.minX + 1, word.maxY - word.minY + 1];
    const at = { x: (word.minX + word.maxX) / 2, y: (word.minY + word.maxY) / 2 };
    const read = await readCrop(cropStall(image, box(at.x, at.y, (w + h * 0.4) / 0.84, (h * 1.4) / 0.84, 0)), reader);
    const text = seatText(read?.text ?? "");
    if (read && read.confidence >= 40 && /\d/.test(text) && text.length <= 5) marks.push({ ...at, size: h, text });
    else if (read && read.confidence >= 50 && /^([A-Z])\1{0,2}$/.test(text)) names.push({ text, ...at, size: h, angle: 0, width: w });
    done += 1;
    if (done % 25 === 0) reader.onProgress?.(done, words.length);
  });
  return { marks, words: names };
}
