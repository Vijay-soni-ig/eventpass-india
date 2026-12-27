import type { RasterImage } from "@/components/organizer/floorplan/vectorImport/rasterDetect";
import type { OcrEngine } from "@/components/organizer/floorplan/vectorImport/ocr/ocrEngine";
import { decode, numberRuns, readAllNumbers, readWords, seatShapes, visibleTexts, type PictureReader } from "./picture";
import { buildPlan, findStage, planFromTexts, runsFromMarks, runsFromShapes, type Run } from "./rows";
import { MIN_SEATS, seatTotal, type FoundPlan, type PlanShape, type PlanText } from "./types";

export interface ReadOptions {
  /** Starts the reader of lettering in pictures. Only called when the plan is a picture. */
  startOcr?: () => Promise<OcrEngine>;
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

const middleOf = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Names of rows are letters on most plans; numbers count only where hardly any letter stands beside the rows. */
const lettersNameRows = (texts: PlanText[]) => new Set(texts.filter((text) => /^[A-Z]{1,2}$/.test(text.text)).map((text) => text.text)).size >= 4;

/**
 * Finds the seats of a hall on one page: from its lettering when the page has any (exact), else from the shapes drawn on
 * it, with the numbers read from the picture. Null when neither shows rows of seats.
 */
export async function findSeats(image: RasterImage, lettering: PlanText[], options: ReadOptions = {}): Promise<FoundPlan | null> {
  const frame = { width: image.width, height: image.height };
  const texts = visibleTexts(lettering, image);
  options.onProgress?.("Looking for rows of seats…");
  const written = planFromTexts(texts, frame);
  if (written && seatTotal(written.rows) >= 300) return written;

  const shapes = seatShapes(image);
  if (written && shapes.length < seatTotal(written.rows) * 2) return written;
  const stage = findStage(texts);
  // A page with lettering tells its row names itself; only a picture has to be read.
  const lettered = texts.length >= 12;
  if (lettered || !options.startOcr) return fromShapes(shapes, stage, texts, frame) ?? written;

  const engine = await options.startOcr();
  const reader: PictureReader = { recognize: (bitmap) => engine.recognize(bitmap), concurrency: engine.concurrency, signal: options.signal };
  try {
    options.onProgress?.("Reading the row names…");
    let runs = runsFromShapes(shapes, stage);
    const drawn = shapes.length > 0 && inLongRuns(runs) >= shapes.length * 0.6;
    const words = [...texts, ...(await readWords(image, shapes, drawn ? runs : [], gapOf(runs), reader))];
    const found = findStage(words);
    let best: FoundPlan | null = null;
    if (drawn) {
      if (found && !stage) runs = runsFromShapes(shapes, found);
      runs = await numberRuns(image, runs, middleOf(shapes.map((shape) => shape.size)), { ...reader, onProgress: (done, total) => options.onProgress?.(`Reading the seat numbers… row ${done} of ${total}`) });
      best = fromRuns(withoutGaps(runs), words, frame);
      if (best && best.rows.filter((row) => row.numbered).length >= best.rows.length * 0.6) return best;
    }
    // Faintly drawn seats: go by the numbers instead.
    const all = await readAllNumbers(image, { ...reader, onProgress: (done, total) => options.onProgress?.(`Reading the numbers on the plan… ${Math.round((done / total) * 100)}%`) });
    const read = runsFromMarks(all.marks.flatMap((mark) => decode([{ at: 0, text: mark.text }]).values.map(({ value }) => ({ x: mark.x, y: mark.y, size: mark.size, number: value }))), found);
    if (inLongRuns(read) >= MIN_SEATS) {
      const plan = fromRuns(withoutGaps(read), [...words, ...all.words], frame);
      if (plan && (!best || worth(plan) > worth(best))) best = plan;
    }
    return best ?? written;
  } finally {
    await engine.terminate();
  }
}

const inLongRuns = (runs: Run[]) => runs.reduce((sum, run) => sum + (run.seats.length >= 3 ? run.seats.length : 0), 0);
const gapOf = (runs: Run[]) => middleOf(runs.flatMap((run) => run.seats.slice(1).map((seat, i) => Math.hypot(seat.x - run.seats[i].x, seat.y - run.seats[i].y))));
/** A seat whose number was read is worth more than one that was only counted. */
const worth = (plan: FoundPlan) => plan.rows.reduce((sum, row) => sum + (row.parts.reduce((s, part) => s + part.length, 0) * (row.numbered ? 2 : 1)) * (row.named ? 1.2 : 1), 0);

function fromRuns(runs: Run[], words: PlanText[], frame: { width: number; height: number }): FoundPlan | null {
  const letters = lettersNameRows(words);
  return buildPlan(runs, words, frame, { rowNumbers: !letters, labelReach: letters ? 5 : 14 });
}

function fromShapes(shapes: PlanShape[], stage: { x: number; y: number } | null, texts: PlanText[], frame: { width: number; height: number }): FoundPlan | null {
  const runs = runsFromShapes(shapes, stage);
  return shapes.length > 0 && inLongRuns(runs) >= shapes.length * 0.6 ? fromRuns(runs, texts, frame) : null;
}

/**
 * A seat the picture did not show clearly leaves a hole: 34 and 36 with room for one seat between them. The hole is
 * filled, and the two runs are one again.
 */
export function withoutGaps(runs: Run[]): Run[] {
  const gap = gapOf(runs);
  const list = runs.map((run) => {
    const steps = run.seats.slice(1).map((seat, i) => (seat.number ?? 0) - (run.seats[i].number ?? 0)).sort((a, b) => Math.abs(a) - Math.abs(b));
    const step = steps[0] || 1;
    const seats = run.seats.flatMap((seat, i) => {
      const last = run.seats[i - 1];
      const missing = last?.number != null && seat.number !== null ? Math.round((seat.number - last.number) / step) - 1 : 0;
      const between = Array.from({ length: Math.max(0, missing) }, (_, k) => {
        const share = (k + 1) / (missing + 1);
        return { x: last.x + (seat.x - last.x) * share, y: last.y + (seat.y - last.y) * share, number: last.number! + step * (k + 1) };
      });
      return [...between, seat];
    });
    return { ...run, seats };
  });
  for (let i = 0; i < list.length; i += 1) {
    for (let again = true; again; ) {
      again = false;
      for (let j = 0; j < list.length; j += 1) {
        if (i === j || list[j].seats.length === 0 || list[i].seats.length === 0) continue;
        for (const seats of [list[j].seats, [...list[j].seats].reverse()]) {
          const [end, start] = [list[i].seats[list[i].seats.length - 1], seats[0]];
          if (end.number === null || start.number === null) continue;
          const own = list[i].seats.length > 1 ? end.number - list[i].seats[list[i].seats.length - 2].number! : null;
          const theirs = seats.length > 1 ? seats[1].number! - start.number : null;
          const step = own ?? theirs;
          if (!step || (theirs !== null && theirs !== step)) continue;
          const missing = (start.number - end.number) / step - 1;
          const away = Math.hypot(start.x - end.x, start.y - end.y);
          if (!Number.isInteger(missing) || missing < 0 || missing > 2 || Math.abs(away / gap - (missing + 1)) > 0.45) continue;
          for (let k = 1; k <= missing; k += 1) list[i].seats.push({ x: end.x + ((start.x - end.x) * k) / (missing + 1), y: end.y + ((start.y - end.y) * k) / (missing + 1), number: end.number + step * k });
          list[i].seats.push(...seats);
          list[i].row = list[i].row ?? list[j].row;
          list[j].seats = [];
          again = true;
          break;
        }
      }
    }
  }
  return list.filter((run) => run.seats.length > 0);
}
