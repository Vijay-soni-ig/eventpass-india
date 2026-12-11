// Turns the first page of a PDF floor plan into an image File, in the browser.
// The image then goes through the normal image upload (type, size and malware
// checks), so the server never has to parse an untrusted PDF.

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

/** Renders one page (the first by default) of a PDF to an image file. */
export async function pdfFirstPageToImage(file: File, pageNumber = 1): Promise<PdfConversionResult> {
  if (file.size > MAX_PDF_BYTES) throw new PdfConversionError("This PDF is too large (max 20MB).");

  // Loaded on demand: pdf.js is large and only needed when someone picks a PDF.
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false });
  try {
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(Math.min(Math.max(1, Math.floor(pageNumber) || 1), pdf.numPages));
    const base = page.getViewport({ scale: 1 });
    const scale = pdfRenderScale(base.width, base.height);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const context = canvas.getContext("2d");
    if (!context) throw new PdfConversionError("Your browser could not render this PDF.");
    // PDFs are often transparent; a floor plan on a transparent background is unreadable.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;

    const baseName = file.name.replace(/\.pdf$/i, "") || "floor-plan";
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
    return { file: new File([blob], `${baseName}.${extension}`, { type }), pageCount: pdf.numPages };
  } catch (error) {
    if (error instanceof PdfConversionError) throw error;
    const name = (error as { name?: string } | null)?.name;
    if (name === "PasswordException") throw new PdfConversionError("This PDF is password protected. Remove the password and try again.");
    throw new PdfConversionError("This PDF could not be read. Make sure it is a valid floor plan PDF, or upload an image instead.");
  } finally {
    await loadingTask.destroy();
  }
}
