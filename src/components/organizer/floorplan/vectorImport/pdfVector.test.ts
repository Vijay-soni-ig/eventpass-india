import { describe, expect, it } from "vitest";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { MAX_PDF_OPERATORS, entitiesFromPdf, readPdfVectorWith, type PdfOperatorList, type PdfOps } from "./pdfVector";
import { assignLabels, buildCandidates, summarizeLayers } from "./candidates";

// pdf.js operator codes, as in pdfjs.OPS (only the identities matter to the reader).
const OPS: PdfOps = {
  save: 10, restore: 11, transform: 12, moveTo: 13, lineTo: 14, curveTo: 15, curveTo2: 16, curveTo3: 17, closePath: 18, rectangle: 19,
  stroke: 20, closeStroke: 21, fill: 22, eoFill: 23, fillStroke: 24, eoFillStroke: 25, closeFillStroke: 26, closeEOFillStroke: 27, endPath: 28,
  constructPath: 91, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, setStrokeRGBColor: 58, setFillRGBColor: 59,
};

type Op = [number, unknown];
const list = (ops: Op[]): PdfOperatorList => ({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1]) });
const rect = (x: number, y: number, w: number, h: number): Op => [OPS.constructPath, [[OPS.rectangle], [x, y, w, h]]];
// A 600x400 page rendered at scale 1: PDF Y is up, the pixel space is Y down.
const VIEW: [number, number, number, number, number, number] = [1, 0, 0, -1, 0, 400];

describe("entitiesFromPdf", () => {
  it("reads stroked and filled rectangles as shapes, flipped into pixel space, grouped by colour", () => {
    const result = entitiesFromPdf(
      OPS,
      list([
        [OPS.setFillRGBColor, [204, 204, 204]],
        rect(40, 300, 60, 50), [OPS.fill, null],
        rect(120, 300, 60, 50), [OPS.fill, null],
        [OPS.setStrokeRGBColor, [0, 0, 0]],
        rect(40, 100, 60, 50), [OPS.stroke, null],
      ]),
      [],
      VIEW,
    );
    const shapes = result.entities.filter((e) => e.kind === "shape");
    expect(shapes).toHaveLength(3);
    expect(shapes[0]).toMatchObject({ layer: "Fill #cccccc" });
    expect(shapes[2]).toMatchObject({ layer: "Outline #000000" });
    // (40, 300) in PDF space is pixel y = 400 - 300 = 100 (and the rectangle spans up to y = 50).
    expect((shapes[0] as { points: number[][] }).points[0]).toEqual([40, 100]);
    expect((shapes[0] as { points: number[][] }).points[2]).toEqual([100, 50]);
  });

  it("applies save, restore and transform to what follows", () => {
    const result = entitiesFromPdf(OPS, list([[OPS.save, null], [OPS.transform, [1, 0, 0, 1, 300, 100]], rect(0, 0, 40, 40), [OPS.stroke, null], [OPS.restore, null], rect(0, 0, 10, 10), [OPS.stroke, null]]), [], VIEW);
    const shapes = result.entities.filter((e) => e.kind === "shape") as Array<{ points: number[][] }>;
    expect(shapes[0].points[0]).toEqual([300, 300]); // translated by (300, 100): pixel y = 400 - 100
    expect(shapes[1].points[0]).toEqual([0, 400]); // back at the origin
  });

  it("reads closed move/line paths, assembles loose lines into boxes, and ignores clipping paths", () => {
    const closed: Op = [OPS.constructPath, [[OPS.moveTo, OPS.lineTo, OPS.lineTo, OPS.lineTo, OPS.closePath], [100, 100, 160, 100, 160, 150, 100, 150]]];
    const line = (x1: number, y1: number, x2: number, y2: number): Op[] => [[OPS.constructPath, [[OPS.moveTo, OPS.lineTo], [x1, y1, x2, y2]]], [OPS.stroke, null]];
    const result = entitiesFromPdf(
      OPS,
      list([
        closed, [OPS.stroke, null],
        ...line(300, 100, 360, 100), ...line(360, 100, 360, 150), ...line(360, 150, 300, 150), ...line(300, 150, 300, 100),
        rect(0, 0, 500, 500), [OPS.endPath, null], // a clip: not a shape
      ]),
      [],
      VIEW,
    );
    expect(result.entities.filter((e) => e.kind === "shape")).toHaveLength(2);
  });

  it("keeps the printed text so it labels the stalls", () => {
    const result = entitiesFromPdf(OPS, list([rect(40, 300, 60, 50), [OPS.stroke, null], rect(120, 300, 60, 50), [OPS.stroke, null], rect(200, 300, 60, 50), [OPS.stroke, null]]), [
      { str: "A1", transform: [12, 0, 0, 12, 60, 320] },
      { str: " A2 ", transform: [12, 0, 0, 12, 140, 320] },
      { str: "   ", transform: [12, 0, 0, 12, 0, 0] },
    ], VIEW);
    const candidates = buildCandidates(result.entities);
    expect(summarizeLayers(candidates)).toHaveLength(1);
    expect(Array.from(assignLabels(candidates, result.entities).values()).sort()).toEqual(["A1", "A2"]);
  });

  it("refuses a page with more drawing instructions than the limit", () => {
    const huge: PdfOperatorList = { fnArray: new Array(MAX_PDF_OPERATORS + 1).fill(OPS.save), argsArray: [] };
    expect(() => entitiesFromPdf(OPS, huge, [], VIEW)).toThrow(/too complex/);
  });

  it("stops at the entity limit", () => {
    const many: Op[] = [];
    for (let i = 0; i < 20; i += 1) many.push(rect(i * 10, 0, 5, 5), [OPS.stroke, null]);
    expect(() => entitiesFromPdf(OPS, list(many), [], VIEW, 10)).toThrow();
  });
});


/** A one-page PDF with the given content stream (Helvetica as /F1), built by hand so the test needs no PDF library. */
function buildPdf(content: string, width = 600, height = 400): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe("readPdfVectorWith (real pdf.js)", () => {
  it("reads the stalls and their labels from an actual PDF page", { timeout: 60_000 }, async () => {
    const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as Parameters<typeof readPdfVectorWith>[0];
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.resolve("node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs")).href;
    let content = "1 w\n10 10 580 380 re S\n";
    for (let i = 0; i < 6; i += 1) content += `${40 + (i % 3) * 120} ${250 - Math.floor(i / 3) * 100} 100 70 re S\nBT /F1 12 Tf ${70 + (i % 3) * 120} ${280 - Math.floor(i / 3) * 100} Td (B${i + 1}) Tj ET\n`;
    const parsed = await readPdfVectorWith(pdfjs, buildPdf(content));
    expect(parsed).not.toBeNull();
    expect(parsed?.frame).toEqual({ width: 2400, height: 1600 }); // rendered at 4x, the largest scale the app uses
    const candidates = buildCandidates(parsed!.entities);
    // The hall outline is stall-sized only by accident of this tiny page, so judge by the labelled boxes.
    const labels = assignLabels(candidates, parsed!.entities);
    expect(Array.from(labels.values()).sort()).toEqual(["B1", "B2", "B3", "B4", "B5", "B6"]);
  });

  it("gives up on a PDF that takes longer than the time allowed", async () => {
    let destroyed = false;
    // A pdf.js whose document never finishes opening.
    const stuck = { getDocument: () => ({ promise: new Promise(() => undefined), destroy: async () => void (destroyed = true) }) } as unknown as Parameters<typeof readPdfVectorWith>[0];
    await expect(readPdfVectorWith(stuck, new Uint8Array(1), 1, 20)).rejects.toThrow(/too long/);
    expect(destroyed).toBe(true);
  });

  it("returns null for a file that is not a PDF", { timeout: 60_000 }, async () => {
    const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as Parameters<typeof readPdfVectorWith>[0];
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.resolve("node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs")).href;
    expect(await readPdfVectorWith(pdfjs, new TextEncoder().encode("not a pdf"))).toBeNull();
  });
});
