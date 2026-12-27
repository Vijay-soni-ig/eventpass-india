import type { RasterImage } from "@/components/organizer/floorplan/vectorImport/rasterDetect";
import { loadRasterImage } from "@/components/organizer/floorplan/vectorImport/imageLoad";
import { VectorImportError } from "@/components/organizer/floorplan/vectorImport/types";
import { isPdfFile, openPdf, pdfCanvasToFile, PdfConversionError, pdfProblem, renderPdfPage } from "@/lib/pdfToImage";
import { aspectProblem, prepareSeatingPlan, SeatingPlanError, seatingPlanProblem } from "@/lib/seatingPlanFile";
import { textsOfItems } from "./pdfTexts";
import { findSeats, type ReadOptions } from "./readSeats";
import type { FoundPlan, PlanText } from "./types";

/** What was read from one page of the organizer's file. All of it happens in the browser; the file is not sent anywhere. */
export interface ReadPlan {
  found: FoundPlan | null;
  /** The page as a picture, ready to go under the seats. */
  picture: File;
  aspect: number;
  page: number;
  pageCount: number;
  /** The numbers were read from a picture, so some may be wrong or missing. */
  fromPicture: boolean;
  /** Too few pixels to read numbers well. */
  coarse: boolean;
}

/** More pages than this are not looked through; the organizer can still choose any of them. */
const PAGES_TO_COMPARE = 12;
/** Pictures with a longer side below this blur the seat numbers. */
const FINE_ENOUGH = 1500;
/** With this much lettering a page was drawn by a computer and tells its numbers itself. */
const LETTERED = 12;

/** The page that says the most numbers: a brochure has its seating plan somewhere inside. */
export function pageWithMostNumbers(pages: string[][]): number {
  const counts = pages.map((texts) => texts.reduce((sum, text) => sum + (/[a-z]{3}/i.test(text) ? 0 : (text.match(/\b[A-Z]{0,2}\d{1,3}\b/g) ?? []).length), 0));
  const most = Math.max(...counts);
  return most < LETTERED ? 1 : counts.indexOf(most) + 1;
}

const stopped = (signal?: AbortSignal) => { if (signal?.aborted) throw new DOMException("Stopped", "AbortError"); };

/** Reads the seats from a PDF or a picture. Without a page, the page that looks most like a seating plan is taken. */
export async function readPlanFile(file: File, page: number | null, options: Omit<ReadOptions, "startOcr"> = {}): Promise<ReadPlan> {
  const problem = seatingPlanProblem(file);
  if (problem) throw new SeatingPlanError(problem);
  options.onProgress?.("Opening the plan…");
  try {
    const opened = isPdfFile(file) ? await openPage(file, page, options.signal) : await openPicture(file);
    stopped(options.signal);
    const wrongShape = aspectProblem(opened.aspect);
    if (wrongShape) throw new SeatingPlanError(wrongShape);
    const { image, texts, ...rest } = opened;
    // Lets the browser show the message before the page is searched.
    await new Promise((resolve) => setTimeout(resolve));
    const found = await findSeats(image, texts, {
      ...options,
      startOcr: async () => (await import("@/components/organizer/floorplan/vectorImport/ocr/ocrEngine")).createOcrEngine(options.onProgress),
    });
    stopped(options.signal);
    const fromPicture = texts.length < LETTERED;
    return { ...rest, found, fromPicture, coarse: fromPicture && Math.max(image.width, image.height) < FINE_ENOUGH };
  } catch (error) {
    stopped(options.signal);
    if (error instanceof PdfConversionError || error instanceof VectorImportError) throw new SeatingPlanError(error.message);
    throw error;
  }
}

interface OpenedPlan { image: RasterImage; texts: PlanText[]; picture: File; aspect: number; page: number; pageCount: number }

async function openPicture(file: File): Promise<OpenedPlan> {
  const [image, prepared] = [await loadRasterImage(file), await prepareSeatingPlan(file)];
  return { image, texts: [], picture: prepared.file, aspect: prepared.aspect, page: 1, pageCount: 1 };
}

async function openPage(file: File, wanted: number | null, signal?: AbortSignal): Promise<OpenedPlan> {
  const { pdf, destroy } = await openPdf(file);
  try {
    let number = Math.min(Math.max(1, wanted ?? 1), pdf.numPages);
    if (wanted === null && pdf.numPages > 1) {
      const pages: string[][] = [];
      for (let i = 1; i <= Math.min(pdf.numPages, PAGES_TO_COMPARE); i += 1) {
        stopped(signal);
        const { items } = await (await pdf.getPage(i)).getTextContent();
        pages.push(items.flatMap((item) => ("str" in item ? [item.str] : [])));
      }
      number = pageWithMostNumbers(pages);
    }
    const page = await pdf.getPage(number);
    const [{ canvas, context, viewport }, content] = [await renderPdfPage(page), await page.getTextContent()];
    stopped(signal);
    const { Util } = await import("pdfjs-dist");
    const pieces = content.items.flatMap((item) => ("str" in item ? [{ text: item.str, matrix: Util.transform(viewport.transform, item.transform) as number[], width: item.width * viewport.scale }] : []));
    const { width, height } = canvas;
    const image = { width, height, data: context.getImageData(0, 0, width, height).data };
    return { image, texts: textsOfItems(pieces), picture: await pdfCanvasToFile(canvas, file.name), aspect: width / height, page: number, pageCount: pdf.numPages };
  } catch (error) {
    stopped(signal);
    throw error instanceof SeatingPlanError ? error : pdfProblem(error);
  } finally {
    await destroy();
  }
}
