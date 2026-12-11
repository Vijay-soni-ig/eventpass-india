/**
 * Measures how well the floor plan import finds stalls on real organizer files.
 *
 *   npm run eval:floorplans
 *
 * It runs the same readers and detector the Import dialog uses (SVG, DXF, PNG/JPG) over every file
 * in the plans folder and compares the number of stalls found with the number you expect. See README.md.
 * It is not part of `npm run test:unit` and never touches the app or the database.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { parseSvg } from "@/components/organizer/floorplan/vectorImport/svgParse";
import { readPdfVectorWith } from "@/components/organizer/floorplan/vectorImport/pdfVector";
import { parseDxf } from "@/components/organizer/floorplan/vectorImport/dxfParse";
import { decodeImage } from "./decode";
import { detectStallShapes } from "@/components/organizer/floorplan/vectorImport/rasterDetect";
import { assignLabels, buildCandidates, summarizeLayers } from "@/components/organizer/floorplan/vectorImport/candidates";
import { LIMITS, type ParsedVector } from "@/components/organizer/floorplan/vectorImport/types";

const DIR = path.resolve(process.env.FLOORPLAN_DIR ?? "tools/floorplan-eval/plans");
const TOLERANCE = Number(process.env.TOLERANCE ?? "0.1");
const REPORT_BASE = path.resolve(process.env.REPORT_DIR ?? DIR);

type Format = "svg" | "dxf" | "image" | "pdf" | "other";

interface Row {
  file: string;
  format: Format;
  expected: number | null;
  /** Stalls in the layer the dialog would pre-select (the one with the most shapes). */
  detected: number | null;
  /** Layer whose count is closest to the expected number (vector files only). */
  closestLayer: { layer: string; count: number } | null;
  layers: number;
  /** Share of detected stalls that got a label from the file's own text (vector files only). */
  labelled: number | null;
  ms: number;
  note: string;
}

function formatOf(file: string): Format {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".svg") return "svg";
  if (ext === ".dxf") return "dxf";
  if ([".png", ".jpg", ".jpeg"].includes(ext)) return "image";
  if (ext === ".pdf") return "pdf";
  return "other";
}

/** expected.csv: `file,stalls` (header optional, # for comments). */
function readExpected(): Map<string, number> {
  const out = new Map<string, number>();
  const file = path.join(DIR, "expected.csv");
  if (!existsSync(file)) return out;
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const comma = line.lastIndexOf(",");
    if (comma < 0) continue;
    const name = line.slice(0, comma).trim().replace(/^"|"$/g, "");
    const count = Number(line.slice(comma + 1).trim());
    if (Number.isFinite(count) && count >= 0) out.set(name.toLowerCase(), count);
  }
  return out;
}

async function measure(file: string, expected: number | null): Promise<Row> {
  const started = Date.now();
  const format = formatOf(file);
  const row: Row = { file: path.basename(file), format, expected, detected: null, closestLayer: null, layers: 0, labelled: null, ms: 0, note: "" };
  try {
    const stat = statSync(file);
    if (stat.size > LIMITS.maxBytes) throw new Error("larger than the 10MB the app accepts");
    if (format === "other") {
      row.note = "unsupported file type, skipped";
      return row;
    }
    let parsed: ParsedVector;
    if (format === "svg") parsed = parseSvg(readFileSync(file, "utf8"));
    else if (format === "dxf") parsed = parseDxf(readFileSync(file, "utf8"));
    else if (format === "pdf") {
      // Page 1's drawing instructions, as the app reads them (it falls back to detecting stalls in the rendered page for scans).
      const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as Parameters<typeof readPdfVectorWith>[0];
      pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.resolve("node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs")).href;
      const vector = await readPdfVectorWith(pdfjs, new Uint8Array(readFileSync(file)));
      if (!vector) {
        row.note = "no readable drawing on page 1 (a scan or picture): the app detects stalls in the rendered page instead; export a PNG to measure that";
        return row;
      }
      parsed = vector;
    } else parsed = { entities: detectStallShapes(decodeImage(readFileSync(file), file)), skipped: 0, source: "image" };

    const candidates = buildCandidates(parsed.entities);
    const layers = summarizeLayers(candidates);
    row.layers = layers.length;
    if (layers.length === 0) {
      row.detected = 0;
      row.note = "no stall-sized shapes found";
      return row;
    }
    const picked = layers[0].layer;
    const stalls = candidates.filter((c) => c.layer === picked);
    row.detected = stalls.length;
    if (format !== "image") row.labelled = stalls.length === 0 ? 0 : assignLabels(stalls, parsed.entities).size / stalls.length;
    if (expected !== null) {
      row.closestLayer = layers.reduce((best, l) => (Math.abs(l.count - expected) < Math.abs(best.count - expected) ? l : best));
    }
  } catch (error) {
    row.note = error instanceof Error ? error.message : String(error);
  } finally {
    row.ms = Date.now() - started;
  }
  return row;
}

const withinTolerance = (detected: number, expected: number) => Math.abs(detected - expected) <= Math.max(1, expected * TOLERANCE);
const pct = (n: number) => `${Math.round(n * 100)}%`;
const median = (v: number[]) => (v.length === 0 ? 0 : [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]);

function summarise(rows: Row[]) {
  const formats = Array.from(new Set(rows.map((r) => r.format)));
  return formats.map((format) => {
    const group = rows.filter((r) => r.format === format);
    const scored = group.filter((r) => r.expected !== null && r.detected !== null);
    const ok = scored.filter((r) => withinTolerance(r.detected!, r.expected!));
    const anyLayerOk = scored.filter((r) => r.closestLayer && withinTolerance(r.closestLayer.count, r.expected!));
    const relErr = scored.filter((r) => r.expected! > 0).map((r) => Math.abs(r.detected! - r.expected!) / r.expected!);
    const found = scored.reduce((s, r) => s + Math.min(r.detected!, r.expected!), 0);
    const expectedTotal = scored.reduce((s, r) => s + r.expected!, 0);
    const detectedTotal = scored.reduce((s, r) => s + r.detected!, 0);
    return {
      format,
      files: group.length,
      scored: scored.length,
      withinTolerance: scored.length ? ok.length / scored.length : null,
      withinToleranceIfLayerChosenWell: scored.length ? anyLayerOk.length / scored.length : null,
      medianRelativeError: scored.length ? median(relErr) : null,
      // Of the stalls organizers expect, how many counts were reached; of the stalls found, how many are wanted. Counts only, not positions.
      recall: expectedTotal ? found / expectedTotal : null,
      precision: detectedTotal ? found / detectedTotal : null,
      failed: group.filter((r) => r.note && r.detected === null).length,
    };
  });
}

function markdown(rows: Row[], summary: ReturnType<typeof summarise>): string {
  const lines: string[] = [];
  lines.push(`# Floor plan import measurement`, ``, `Tolerance: within ${pct(TOLERANCE)} (at least 1 stall) of the expected count. Counts only: this does not check that each stall is in the right place.`, ``);
  lines.push(`## By file type`, ``, `| Type | Files | With expected count | Within tolerance | If best layer chosen | Median error | Recall | Precision | Failed |`, `|---|---|---|---|---|---|---|---|---|`);
  for (const s of summary) {
    const f = (n: number | null) => (n === null ? "n/a" : pct(n));
    lines.push(`| ${s.format} | ${s.files} | ${s.scored} | ${f(s.withinTolerance)} | ${f(s.withinToleranceIfLayerChosenWell)} | ${f(s.medianRelativeError)} | ${f(s.recall)} | ${f(s.precision)} | ${s.failed} |`);
  }
  lines.push(``, `## By file`, ``, `| File | Type | Expected | Detected | Result | Layers | Labelled | Seconds | Note |`, `|---|---|---|---|---|---|---|---|---|`);
  for (const r of rows) {
    const result = r.expected === null || r.detected === null ? "-" : withinTolerance(r.detected, r.expected) ? "ok" : r.detected < r.expected ? "missed" : "too many";
    const closest = r.closestLayer && r.expected !== null && r.detected !== null && !withinTolerance(r.detected, r.expected) && withinTolerance(r.closestLayer.count, r.expected) ? ` (layer "${r.closestLayer.layer}" has ${r.closestLayer.count})` : "";
    lines.push(`| ${r.file} | ${r.format} | ${r.expected ?? "-"} | ${r.detected ?? "-"} | ${result}${closest} | ${r.layers || "-"} | ${r.labelled === null ? "-" : pct(r.labelled)} | ${(r.ms / 1000).toFixed(1)} | ${r.note} |`);
  }
  return lines.join("\n") + "\n";
}

describe("floor plan import measurement", () => {
  it("measures every plan in the folder", { timeout: 30 * 60 * 1000 }, async () => {
    if (!existsSync(DIR)) {
      console.log(`\nNo plans folder at ${DIR}.\nCreate it, add plan files (and an expected.csv), then run again. See tools/floorplan-eval/README.md.\n`);
      return;
    }
    const expected = readExpected();
    const files = readdirSync(DIR)
      .filter((f) => formatOf(f) !== "other")
      .sort((a, b) => a.localeCompare(b));
    if (files.length === 0) {
      console.log(`\nNo plan files in ${DIR}. Add .svg, .dxf, .png or .jpg files.\n`);
      return;
    }
    const rows: Row[] = [];
    for (const f of files) rows.push(await measure(path.join(DIR, f), expected.get(f.toLowerCase()) ?? null));
    const summary = summarise(rows);
    const report = markdown(rows, summary);
    writeFileSync(path.join(REPORT_BASE, "report.md"), report);
    writeFileSync(path.join(REPORT_BASE, "report.json"), JSON.stringify({ tolerance: TOLERANCE, summary, rows }, null, 2));
    console.log("\n" + report + `\nWritten to ${path.join(REPORT_BASE, "report.md")} and report.json\n`);
    const unmatched = Array.from(expected.keys()).filter((name) => !files.some((f) => f.toLowerCase() === name));
    if (unmatched.length > 0) console.log(`expected.csv lists files that are not in the folder: ${unmatched.join(", ")}\n`);
    expect(rows.length).toBe(files.length);
  });
});
