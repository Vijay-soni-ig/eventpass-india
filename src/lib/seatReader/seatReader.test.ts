import { describe, expect, it } from "vitest";
import type { RasterImage } from "@/components/organizer/floorplan/vectorImport/rasterDetect";
import type { OcrEngine } from "@/components/organizer/floorplan/vectorImport/ocr/ocrEngine";
import { pageWithMostNumbers } from "./loadPlan";
import { textsOfItems } from "./pdfTexts";
import { countingOf, decode, seatShapes, visibleTexts } from "./picture";
import { findSeats, withoutGaps } from "./readSeats";
import { planFromTexts, rowNameAt } from "./rows";
import { seatsIn, seatTotal, type PlanText } from "./types";

/** Halls made up for these tests; the reader was also tried on real theatre plans, which are not ours to keep here. */

const frame = { width: 1200, height: 900 };
const text = (value: string, x: number, y: number, size = 10): PlanText => ({ text: value, x, y, size, angle: 0, width: value.length * size * 0.55 });

/** Rows of numbers with the row's letter at both ends; an aisle after some seats. */
function hall(rows: string[], count: number, options: { x?: number; y?: number; aisle?: number; bend?: number; letters?: boolean } = {}): PlanText[] {
  const { x = 300, y = 250, aisle = 0, bend = 0, letters = true } = options;
  return rows.flatMap((row, r) => {
    const at = (i: number) => {
      const across = i * 24 + (aisle && i >= aisle ? 40 : 0);
      const fromMiddle = across - ((count - 1) * 24 + (aisle ? 40 : 0)) / 2;
      return { x: x + across, y: y + r * 30 - bend * (fromMiddle / 200) ** 2 };
    };
    const seats = Array.from({ length: count }, (_, i) => text(String(i + 1), at(i).x, at(i).y));
    return [...seats, ...(letters ? [text(row, at(0).x - 34, at(0).y, 12), text(row, at(count - 1).x + 34, at(count - 1).y, 12)] : [])];
  });
}

const blank = (width = 1200, height = 900): RasterImage => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) });
function disc(image: RasterImage, cx: number, cy: number, radius: number, rgb: [number, number, number]) {
  for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
    for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
      if (Math.hypot(x - cx, y - cy) <= radius) image.data.set(rgb, (y * image.width + x) * 4);
    }
  }
}

describe("seats from the lettering of a plan", () => {
  it("reads rows, names, numbers and the stage", () => {
    const plan = planFromTexts([text("STAGE", 550, 120, 24), ...hall(["A", "B", "C", "D", "E"], 20)], frame)!;
    expect(plan.rows.map((row) => row.row)).toEqual(["A", "B", "C", "D", "E"]);
    expect(plan.rows.every((row) => row.named && row.numbered && seatsIn(row) === 20)).toBe(true);
    expect(plan.stage).toMatchObject({ found: true, label: "Stage" });
    expect(plan.stage.y).toBeLessThan(plan.rows[0].parts[0][0].y);
    expect(plan.seatGap).toBeCloseTo(24, 0);
    expect(plan.rowGap).toBeCloseTo(30, 0);
  });

  it("keeps a row whole across an aisle", () => {
    const plan = planFromTexts(hall(["A", "B", "C", "D"], 16, { aisle: 8 }), frame)!;
    expect(plan.rows).toHaveLength(4);
    expect(plan.rows.map((row) => row.parts.map((part) => part.length))).toEqual([[8, 8], [8, 8], [8, 8], [8, 8]]);
  });

  it("keeps the first row apart when its letter is missing, in a round hall of three blocks", () => {
    const names = ["A", "B", "C", "D", "E", "F"];
    const texts = names.flatMap((row, r) => {
      const [count, radius] = [20 + r, 230 + r * 24];
      const step = 21.5 / radius;
      const at = (angle: number) => [410 + radius * Math.sin(angle), radius * Math.cos(angle) - 100] as const;
      const angleOf = (i: number) => (i - (count - 1) / 2 + (i < 6 ? -1.3 : i >= count - 6 ? 1.3 : 0)) * step;
      const letters = r === 0 ? [] : [text(row, ...at(angleOf(0) - step * 1.3), 11), text(row, ...at(angleOf(count - 1) + step * 1.3), 11)];
      return [...Array.from({ length: count }, (_, i) => text(String(i + 1), ...at(angleOf(i)), 8)), ...letters];
    });
    const plan = planFromTexts([text("STAGE", 410, 55, 20), ...texts], frame)!;
    expect(plan.rows.map((row) => [row.row, row.named, seatsIn(row), row.parts.length])).toEqual(names.map((row, r) => [row, r > 0, 20 + r, 3]));
  });

  it("follows bent rows", () => {
    const plan = planFromTexts(hall(["A", "B", "C", "D", "E", "F"], 24, { bend: 40, y: 400 }), frame)!;
    expect(plan.rows.map((row) => [row.row, seatsIn(row)])).toEqual(["A", "B", "C", "D", "E", "F"].map((row) => [row, 24]));
  });

  it("leaves phone numbers, prices and years out", () => {
    const plan = planFromTexts([text("Box office 020 7946 0000", 200, 860), text("2026", 900, 860, 14), ...hall(["A", "B", "C", "D"], 15)], frame)!;
    expect(seatTotal(plan.rows)).toBe(60);
  });

  it("names rows by their place when the plan does not", () => {
    const plan = planFromTexts([text("STAGE", 550, 120, 24), ...hall(["A", "B", "C"], 12, { letters: false })], frame)!;
    expect(plan.rows.map((row) => [row.row, row.named])).toEqual([["A", false], ["B", false], ["C", false]]);
    // As theatres do, without the letters that look like 1 and 0.
    expect(rowNameAt(8)).toBe("J");
  });

  it("finds nothing in a letter or a small table", () => {
    expect(planFromTexts([text("Dear guest", 100, 100), text("12", 300, 100), text("2026", 400, 100)], frame)).toBeNull();
    expect(planFromTexts([], frame)).toBeNull();
  });
});

describe("the lettering of a PDF", () => {
  const piece = (value: string, x: number, y: number, width: number) => ({ text: value, matrix: [10, 0, 0, -10, x, y], width });

  it("cuts a line of numbers into seats, each at its own place", () => {
    const found = textsOfItems([piece("14 | 15 | 16", 100, 200, 90)]);
    expect(found.map((item) => item.text)).toEqual(["14", "15", "16"]);
    expect(found[0].x).toBeLessThan(found[1].x);
    expect(found[1].x).toBeCloseTo(145, 0);
  });

  it("joins digits that were printed one by one, and words of one line", () => {
    expect(textsOfItems([piece("1", 100, 200, 5), piece("2", 105, 200, 5), piece("7", 140, 200, 5)]).map((item) => item.text)).toEqual(["12", "7"]);
    expect(textsOfItems([piece("Full", 100, 200, 20), piece("Stage", 123, 200, 25)]).map((item) => item.text)).toEqual(["Full Stage"]);
  });

  it("does not trip over broken pieces", () => {
    expect(textsOfItems([piece("5", NaN, 0, 5), { text: "6", matrix: [0, 0, 0, 0, 1, 1], width: 5 }, piece("", 1, 1, 0)])).toEqual([]);
  });

  it("leaves out lettering that the page does not show", () => {
    const image = blank();
    const seen = hall(["A", "B"], 12);
    for (const item of seen) disc(image, item.x, item.y, 3, [20, 20, 20]);
    const hidden = Array.from({ length: 12 }, (_, i) => text(String(i + 1), 300 + i * 24, 700, 8));
    const shown = visibleTexts([...seen, ...hidden], image);
    expect(shown.filter((item) => item.y === 700)).toEqual([]);
    expect(shown).toHaveLength(seen.length);
  });

  it("opens a brochure on the page with the seats", () => {
    const seats = Array.from({ length: 60 }, (_, i) => String(i + 1));
    expect(pageWithMostNumbers([["Welcome", "2026"], ["Prices", "20", "30"], seats, ["Contact"]])).toBe(3);
    expect(pageWithMostNumbers([["Welcome"], ["Thank you"]])).toBe(1);
  });
});

describe("seats from a picture", () => {
  const drawn = () => {
    const image = blank();
    for (let r = 0; r < 6; r += 1) for (let i = 0; i < 18; i += 1) disc(image, 300 + i * 30, 300 + r * 40, 9, r < 3 ? [40, 90, 200] : [200, 60, 60]);
    return image;
  };

  it("sees every dot, whatever its colour", () => {
    expect(seatShapes(drawn())).toHaveLength(6 * 18);
    expect(seatShapes(blank())).toEqual([]);
  });

  it("counts the seats when a page has shapes and no numbers", async () => {
    const words = ["Main", "Hall", "Doors", "Bar", "Exit", "Foyer", "Lift", "Stairs", "Toilets", "Shop", "Desk", "Coats"].map((word, i) => text(word, 80, 60 + i * 60));
    // Black lettering, so that it counts as shown.
    const image = drawn();
    for (const word of words) disc(image, word.x, word.y, 3, [0, 0, 0]);
    const plan = (await findSeats(image, words))!;
    expect(plan.rows).toHaveLength(6);
    expect(plan.rows.every((row) => seatsIn(row) === 18 && !row.numbered)).toBe(true);
  });

  it("always closes the reader of pictures, also when it is stopped", async () => {
    let closed = 0;
    const engine: OcrEngine = { concurrency: 1, recognize: () => Promise.resolve({ text: "", confidence: 0 }), terminate: () => { closed += 1; return Promise.resolve(); } };
    const stop = new AbortController();
    stop.abort();
    await findSeats(drawn(), [], { startOcr: () => Promise.resolve(engine), signal: stop.signal }).catch(() => null);
    expect(closed).toBe(1);
  });

  it("hears the row and its numbers in what was read", () => {
    expect(decode([{ at: 0, text: "C" }, { at: 1, text: "12" }]).values).toContainEqual({ at: 1, value: 12 });
    // One number read wrongly does not change the count.
    expect(countingOf([{ at: 0, value: 1 }, { at: 3, value: 4 }, { at: 5, value: 6 }, { at: 7, value: 9 }, { at: 9, value: 10 }], 12)).toMatchObject({ start: 1, step: 1 });
  });

  it("fills a seat the picture did not show between two numbers", () => {
    const [run] = withoutGaps([{ row: "A", seats: [1, 2, 3, 5, 6].map((number) => ({ x: number * 20, y: 0, number })) }]);
    expect(run.seats.map((seat) => seat.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(run.seats[3].x).toBe(80);
  });
});
