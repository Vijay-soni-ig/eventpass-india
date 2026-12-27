// Turns the first page of a PDF floor plan into an image File, in the browser.
// The image then goes through the normal image upload (type, size and malware
// checks), so the server never has to parse an untrusted PDF.

import type { PageViewport, PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

const MAX_PDF_BYTES = 20 * 1024 * 1024;
// Longest side of the rendered page. Big enough to trace stalls on, small enough to stay within memory.
const MAX_RENDER_SIDE = 2400;
// Server limit for floor plan images is 5MB; stay a little under it.
const MAX_IMAGE_BYTES = 4.8 * 1024 * 1024;

export class PdfConversionError extends Error {}

/** Render scale for a page of this size (PDF points): longest side up to MAX_RENDER_SIDE pixels, at most 4x. */
export function pdfRenderScale(pageWidth: number, pageHeight: number): number {
  return Math.min(4, MAX_RENDER_SIDE / Math.max(pageWidth, pageHeight));
}

export interface PdfConversionResult {
  file: File;
  pageCount: number;
}

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Opens a PDF. Close it with `destroy` when done. Rejects with a PdfConversionError that can be shown as it is. */
export async function openPdf(file: File): Promise<{ pdf: PDFDocumentProxy; destroy: () => Promise<void> }> {
  if (file.size > MAX_PDF_BYTES) throw new PdfConversionError("This PDF is too large (max 20MB).");

  // Loaded on demand: pdf.js is large and only needed when someone picks a PDF.
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false });
  const destroy = () => loadingTask.destroy();
  try {
    return { pdf: await loadingTask.promise, destroy };
  } catch (error) {
    await destroy();
    throw pdfProblem(error);
  }
}

/** Any failure of pdf.js as something a person can act on. */
export function pdfProblem(error: unknown): PdfConversionError {
  if (error instanceof PdfConversionError) return error;
  const name = (error as { name?: string } | null)?.name;
  if (name === "PasswordException") return new PdfConversionError("This PDF is password protected. Remove the password and try again.");
  return new PdfConversionError("This PDF could not be read. Make sure it is a valid floor plan PDF, or upload an image instead.");
}

/** Draws a page on white (PDFs are often transparent), its longest side up to MAX_RENDER_SIDE pixels. */
export async function renderPdfPage(page: PDFPageProxy): Promise<{ canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; viewport: PageViewport }> {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: pdfRenderScale(base.width, base.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const context = canvas.getContext("2d");
  if (!context) throw new PdfConversionError("Your browser could not render this PDF.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: context, viewport }).promise;
  return { canvas, context, viewport };
}

/** The drawn page as an image file the server accepts: PNG, or JPEG when that is too large. */
export async function pdfCanvasToFile(canvas: HTMLCanvasElement, pdfName: string): Promise<File> {
  const baseName = pdfName.replace(/\.pdf$/i, "") || "floor-plan";
  let blob = await toBlob(canvas, "image/png");
  let type = "image/png";
  let extension = "png";
  if (!blob || blob.size > MAX_IMAGE_BYTES) {
    blob = await toBlob(canvas, "image/jpeg", 0.88);
    type = "image/jpeg";
    extension = "jpg";
  }
  if (!blob || blob.size > MAX_IMAGE_BYTES) {
    throw new PdfConversionError("This PDF page is too detailed to convert. Export it as a smaller image and upload that instead.");
  }
  return new File([blob], `${baseName}.${extension}`, { type });
}

/** Renders one page (the first by default) of a PDF to an image file. */
export async function pdfFirstPageToImage(file: File, pageNumber = 1): Promise<PdfConversionResult> {
  const { pdf, destroy } = await openPdf(file);
  try {
    const page = await pdf.getPage(Math.min(Math.max(1, Math.floor(pageNumber) || 1), pdf.numPages));
    const { canvas } = await renderPdfPage(page);
    return { file: await pdfCanvasToFile(canvas, file.name), pageCount: pdf.numPages };
  } catch (error) {
    throw pdfProblem(error);
  } finally {
    await destroy();
  }
}
