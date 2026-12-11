import { parseSvg } from "./svgParse";
import { detectStallShapes } from "./rasterDetect";
import { loadRasterImage } from "./imageLoad";
import { isPdfFile, pdfFirstPageToImage, PdfConversionError } from "@/lib/pdfToImage";
import { readPdfVector } from "./pdfVector";
import { buildCandidates } from "./candidates";
import type { DxfWorkerReply } from "./dxfWorker";
import { LIMITS, VectorImportError, type ParsedVector } from "./types";

const DXF_TIMEOUT_MS = 15_000;

export const IMPORT_ACCEPT = ".svg,.dxf,.png,.jpg,.jpeg,.webp,.pdf,image/svg+xml,image/png,image/jpeg,image/webp,application/pdf";

function parseDxfInWorker(text: string): Promise<ParsedVector> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./dxfWorker.ts", import.meta.url), { type: "module" });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new VectorImportError("This DXF took too long to read. Try a smaller file or export only the stall layer."));
    }, DXF_TIMEOUT_MS);
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    worker.onmessage = (e: MessageEvent<DxfWorkerReply>) => {
      finish();
      const reply = e.data;
      if ("result" in reply) resolve(reply.result);
      else reject(new VectorImportError(reply.message));
    };
    worker.onerror = () => {
      finish();
      reject(new VectorImportError("This file could not be read as a DXF."));
    };
    worker.postMessage(text);
  });
}

const RASTER_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** Detects stalls in a plan image (or page 1 of a PDF). Only clean line-art plans give good results. */
async function detectFromImage(file: File, page = 1): Promise<ParsedVector> {
  let source = file;
  let pageCount: number | undefined;
  if (isPdfFile(file)) {
    try {
      const converted = await pdfFirstPageToImage(file, page);
      source = converted.file;
      pageCount = converted.pageCount;
    } catch (error) {
      throw new VectorImportError(error instanceof PdfConversionError ? error.message : "This PDF could not be read.");
    }
  }
  const image = await loadRasterImage(source);
  const shapes = detectStallShapes(image);
  if (shapes.length === 0) {
    const error = new VectorImportError(
      pageCount && pageCount > 1
        ? `No stalls were detected on page ${page}. Choose another page, or use Draw stall, or import an SVG or DXF.`
        : "No stalls were detected in this image. Detection works best on clean line drawings with closed stall outlines. Use Draw stall, or import an SVG or DXF."
    );
    error.pageCount = pageCount;
    throw error;
  }
  return { entities: shapes, skipped: 0, source: "image", frame: { width: image.width, height: image.height }, imageFile: source, pageCount };
}

/** A PDF page needs at least this many stall-sized shapes in its drawing before the drawing is trusted over the picture. */
const MIN_PDF_STALLS = 3;

/**
 * Most plans exported to PDF keep their drawing as vector paths: those give exact stalls and the printed numbers as text.
 * A scanned PDF or a picture placed on the page has none, and is detected from the rendered page instead.
 */
async function parsePdf(file: File, page: number): Promise<ParsedVector> {
  const vector = await readPdfVector(file, page).catch((error) => {
    if (error instanceof VectorImportError) throw error;
    return null;
  });
  if (vector && vector.frame && buildCandidates(vector.entities).length >= MIN_PDF_STALLS) {
    let image: File;
    try {
      image = (await pdfFirstPageToImage(file, page)).file;
    } catch (error) {
      throw new VectorImportError(error instanceof PdfConversionError ? error.message : "This PDF could not be read.");
    }
    return { ...vector, source: "pdf", imageFile: image };
  }
  return detectFromImage(file, page);
}

/** Reads an SVG or DXF file, or detects stalls in an image/PDF. Throws VectorImportError with a user-safe message. */
export async function parseVectorFile(file: File, page = 1): Promise<ParsedVector> {
  if (file.size > LIMITS.maxBytes) throw new VectorImportError("This file is too large to import (max 10MB).");
  const isSvg = /\.svg$/i.test(file.name) || file.type === "image/svg+xml";
  const isDxf = /\.dxf$/i.test(file.name);
  if (/\.dwg$/i.test(file.name)) {
    throw new VectorImportError("DWG files are not supported. In your CAD program, export the plan as DXF (or SVG) and import that.");
  }
  const isRaster = RASTER_TYPES.includes(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name) || isPdfFile(file);
  if (!isSvg && !isDxf && !isRaster) throw new VectorImportError("Choose an SVG, DXF, image or PDF file.");
  if (isPdfFile(file) && !isSvg && !isDxf) return parsePdf(file, page);
  if (isRaster && !isSvg && !isDxf) return detectFromImage(file);
  const text = await file.text();
  return isSvg ? parseSvg(text) : parseDxfInWorker(text);
}
