/**
 * Measures the stall-number reader (OCR) on real plan images.
 *
 *   npm run eval:floorplans:ocr
 *
 * For every PNG/JPG in the plans folder it finds the stalls with the app's detector, reads the number in each
 * with the app's own reader (Tesseract, here running in Node instead of the browser), and writes:
 *   - ocr-report.md / ocr-report.json: per plan, how many stalls were found, read, left blank, or unreadable
 *   - overlays/<name>.png: the plan with every stall boxed (green = number read, red = lettering that could not
 *     be read, grey = empty), so you can judge by eye. Slow: allow about a minute per busy plan.
 * Set `ONLY` to a substring to run a single plan.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "vitest";
import { PNG } from "pngjs";
import { createWorker, OEM, PSM } from "tesseract.js";
import { decodeImage } from "./decode";
import { detectStallShapes } from "@/components/organizer/floorplan/vectorImport/rasterDetect";
import { readStallLabels, OCR_LAYER } from "@/components/organizer/floorplan/vectorImport/ocr/readStallLabels";
import { assignLabels, buildCandidates } from "@/components/organizer/floorplan/vectorImport/candidates";
import { unlikeNumberedStalls } from "@/components/organizer/floorplan/vectorImport/lookalike";
import type { OcrBitmap } from "@/components/organizer/floorplan/vectorImport/ocr/prepare";
import type { ShapeEntity } from "@/components/organizer/floorplan/vectorImport/types";

const DIR = path.resolve(process.env.FLOORPLAN_DIR ?? "tools/floorplan-eval/plans");
const ONLY = (process.env.ONLY ?? "").toLowerCase();
function loadExpected(): Map<string, number> {
  const file = path.join(DIR, "expected.csv");
  const map = new Map<string, number>();
  if (!existsSync(file)) return map;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/).slice(1)) {
    const [name, count] = line.split(",");
    if (name && Number.isFinite(Number(count))) map.set(name.trim(), Number(count));
  }
  return map;
}

const WHITELIST = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-/.";
const LANG_PATH = path.resolve("node_modules/@tesseract.js-data/eng/4.0.0_best_int");

interface Row {
  file: string;
  width: number;
  height: number;
  stalls: number;
  read: number;
  blank: number;
  unreadable: number;
  /** Distinct codes among those read; fewer than `read` means repeated reads (a sign of misreads). */
  distinct: number;
  /** Boxes the review screen would untick as unlike the numbered stalls. */
  unticked: number;
  /** Stalls you counted by hand (expected.csv), if any. */
  expected?: number;
  sample: string[];
  seconds: number;
  note: string;
}

function toPng(bitmap: OcrBitmap): Buffer {
  const png = new PNG({ width: bitmap.width, height: bitmap.height });
  png.data = Buffer.from(bitmap.data.buffer, bitmap.data.byteOffset, bitmap.data.byteLength);
  return PNG.sync.write(png);
}

function drawOverlay(image: { width: number; height: number; data: Uint8ClampedArray }, shapes: ShapeEntity[], state: Map<number, "read" | "bad" | "blank" | "flag">): Buffer {
  const png = new PNG({ width: image.width, height: image.height });
  png.data = Buffer.from(image.data);
  const colour = { read: [0, 170, 60], bad: [230, 30, 30], blank: [140, 140, 140], flag: [30, 90, 230] } as const;
  const put = (x: number, y: number, c: readonly number[]) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= image.width || yi >= image.height) return;
    const p = (yi * image.width + xi) * 4;
    png.data[p] = c[0];
    png.data[p + 1] = c[1];
    png.data[p + 2] = c[2];
    png.data[p + 3] = 255;
  };
  shapes.forEach((shape, index) => {
    const c = colour[state.get(index) ?? "bad"];
    for (let i = 0; i < shape.points.length; i++) {
      const [x0, y0] = shape.points[i];
      const [x1, y1] = shape.points[(i + 1) % shape.points.length];
      const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)));
      for (let s = 0; s <= steps; s++) {
        const t = steps === 0 ? 0 : s / steps;
        put(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, c);
        put(x0 + (x1 - x0) * t + 1, y0 + (y1 - y0) * t, c);
      }
    }
  });
  return PNG.sync.write(png);
}

describe("stall number reader (OCR) on real plans", () => {
  it("reads every plan image in the folder", { timeout: 4 * 60 * 60 * 1000 }, async () => {
    if (!existsSync(DIR)) {
      console.log(`No plans folder at ${DIR}. See tools/floorplan-eval/README.md.`);
      return;
    }
    const files = readdirSync(DIR)
      .filter((f) => /\.(png|jpe?g)$/i.test(f) && f.toLowerCase().includes(ONLY))
      .sort((a, b) => a.localeCompare(b));
    const out = path.join(DIR, "overlays");
    mkdirSync(out, { recursive: true });

    const worker = await createWorker("eng", OEM.LSTM_ONLY, { langPath: LANG_PATH, gzip: true, cachePath: os.tmpdir() });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: WHITELIST, preserve_interword_spaces: "0", user_defined_dpi: "300" });
    const recognize = async (bitmap: OcrBitmap) => {
      const { data } = await worker.recognize(toPng(bitmap));
      if (process.env.DEBUG_READS) console.log(`READ ${bitmap.width}x${bitmap.height} "${(data.text ?? "").trim()}" ${data.confidence}`);
      return { text: data.text ?? "", confidence: typeof data.confidence === "number" ? data.confidence : 0 };
    };

    const expected = loadExpected();
    const rows: Row[] = [];
    try {
      for (const file of files) {
        const started = Date.now();
        const row: Row = { file, width: 0, height: 0, stalls: 0, read: 0, blank: 0, unreadable: 0, distinct: 0, unticked: 0, sample: [], seconds: 0, note: "" };
        try {
          const image = decodeImage(readFileSync(path.join(DIR, file)), file);
          row.width = image.width;
          row.height = image.height;
          const shapes = detectStallShapes(image).filter((e): e is ShapeEntity => e.kind === "shape");
          row.stalls = shapes.length;
          if (shapes.length === 0) {
            row.note = "detector found no stalls";
          } else {
            const result = await readStallLabels(image, shapes, { recognize, concurrency: 1 });
            row.read = result.labels.length;
            row.blank = result.blank;
            row.unreadable = result.unreadable;
            row.distinct = new Set(result.labels.map((l) => l.text)).size;
            row.sample = result.labels.slice(0, 12).map((l) => l.text);
            // Which box got which state, for the overlay.
            const state = new Map<number, "read" | "bad" | "blank" | "flag">();
            const labelled = new Set<number>();
            result.labels.forEach((label) => {
              const index = shapes.findIndex((s) => {
                const cx = s.points.reduce((a, p) => a + p[0], 0) / s.points.length;
                const cy = s.points.reduce((a, p) => a + p[1], 0) / s.points.length;
                return Math.abs(cx - label.x) < 0.5 && Math.abs(cy - label.y) < 0.5;
              });
              if (index >= 0) labelled.add(index);
            });
            shapes.forEach((_, i) => state.set(i, labelled.has(i) ? "read" : "bad"));
            // Candidate/label matching the dialog would then do (for the labelled count only).
            const candidates = buildCandidates(shapes);
            const codeOf = assignLabels(candidates, result.labels.map((l) => ({ ...l, layer: OCR_LAYER })));
            const numbered = new Set(codeOf.keys());
            const flagged = unlikeNumberedStalls(candidates, numbered, new Set(assignLabels(candidates, result.notStalls).keys()), codeOf);
            row.unticked = flagged.size;
            if (process.env.DEBUG_RATIOS) {
              const nums = candidates.filter((c) => numbered.has(c.id)).map((c) => c.width * c.height).sort((x, y) => x - y);
              const med = nums[Math.floor(nums.length / 2)];
              const p10 = nums[Math.floor(nums.length * 0.1)];
              console.log(`RATIO ${file} n ${nums.length} median ${Math.round(med)} p10 ${Math.round(p10)} p20 ${Math.round(nums[Math.floor(nums.length * 0.2)])} p80 ${Math.round(nums[Math.floor(nums.length * 0.8)])} ratio ${(nums[Math.floor(nums.length * 0.8)] / nums[Math.floor(nums.length * 0.2)]).toFixed(2)}`);
              for (const c of candidates) if (!numbered.has(c.id) && !flagged.has(c.id)) console.log(`RATIO  ${Math.round(c.cx)},${Math.round(c.cy)} ${Math.round(c.width)}x${Math.round(c.height)} area/med ${((c.width * c.height) / med).toFixed(2)}`);
            }
            if (process.env.DEBUG_WHY) {
              const bySize = unlikeNumberedStalls(candidates, numbered);
              const byNot = new Set(assignLabels(candidates, result.notStalls).keys());
              for (const c of candidates) if (flagged.has(c.id)) console.log(`FLAG ${Math.round(c.cx)},${Math.round(c.cy)} ${Math.round(c.width)}x${Math.round(c.height)} ${Math.round(c.width * c.height)}`);
              console.log(`WHY ${file} size-only ${bySize.size} notStalls ${byNot.size} total ${flagged.size} numbered ${numbered.size}`);
            }
            const index = new Map(candidates.map((c) => [c.id, c]));
            // Overlay: flagged boxes are drawn blue so they can be told apart from unread stalls.
            shapes.forEach((shape, i) => {
              const c = candidates.find((k) => Math.abs(k.cx - shape.points.reduce((a, q) => a + q[0], 0) / shape.points.length) < 0.6 && Math.abs(k.cy - shape.points.reduce((a, q) => a + q[1], 0) / shape.points.length) < 0.6);
              if (c && flagged.has(c.id) && index.has(c.id)) state.set(i, "flag");
            });
            writeFileSync(path.join(out, file.replace(/\.[^.]+$/, "") + ".png"), drawOverlay(image, shapes, state));
          }
        } catch (error) {
          row.note = error instanceof Error ? error.message : String(error);
        }
        row.seconds = Math.round((Date.now() - started) / 100) / 10;
        row.expected = expected.get(file);
        rows.push(row);
        console.log(`${file}: stalls ${row.stalls}, unticked ${row.unticked}, read ${row.read}, unreadable ${row.unreadable}, blank ${row.blank} (${row.seconds}s) ${row.note}`);
      }
    } finally {
      await worker.terminate();
    }

    const lines = ["# OCR measurement", "", "| File | Size | Stalls | Read | Unreadable | Blank | Distinct | Unticked | Left ticked | Counted | Off by | First reads | Seconds | Note |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"];
    let off = 0;
    let counted = 0;
    for (const r of rows) {
      const left = r.stalls - r.unticked;
      const diff = r.expected === undefined ? "" : String(left - r.expected);
      if (r.expected !== undefined) {
        off += Math.abs(left - r.expected);
        counted += r.expected;
      }
      lines.push(`| ${r.file} | ${r.width}x${r.height} | ${r.stalls} | ${r.read} | ${r.unreadable} | ${r.blank} | ${r.distinct} | ${r.unticked} | ${left} | ${r.expected ?? ""} | ${diff} | ${r.sample.join(" ")} | ${r.seconds} | ${r.note} |`);
    }
    if (counted > 0) {
      const summary = `Left ticked vs counted: off by ${off} stalls in total across ${counted} counted (${Math.round((off / counted) * 100)}%).`;
      lines.push("", summary);
      console.log(summary);
    }
    writeFileSync(path.join(DIR, "ocr-report.md"), lines.join("\n") + "\n");
    writeFileSync(path.join(DIR, "ocr-report.json"), JSON.stringify(rows, null, 2));
  });
});
