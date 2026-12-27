import { readImageSize } from "@/lib/bannerImage";
import { isPdfFile, PdfConversionError, pdfFirstPageToImage } from "@/lib/pdfToImage";

/** Gets a seating plan ready to upload: a PDF becomes a picture, and a large photo from a phone is made smaller. */

const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_UPLOAD_BYTES = 4.8 * 1024 * 1024;
const MAX_INPUT_BYTES = 30 * 1024 * 1024;
/** Enough to read row letters on, and quick to draw while the map moves. */
const MAX_SIDE = 2400;

export class SeatingPlanError extends Error {}

export interface SeatingPlanFile { file: File; aspect: number; pageCount: number }

/** What is wrong with the file before it is even opened, or null. */
export function seatingPlanProblem(file: { name: string; type: string; size: number }): string | null {
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!pdf && !TYPES.includes(file.type)) return "Use a PNG, JPG, WebP or PDF file.";
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_INPUT_BYTES) return "That file is too large. Keep it under 30 MB.";
  return null;
}

/** A picture this long and narrow cannot be a hall. The server has the same limits. */
export function aspectProblem(aspect: number): string | null {
  return aspect >= 0.1 && aspect <= 10 ? null : "This picture is too long and narrow to be a seating plan.";
}

async function shrink(file: File, width: number, height: number): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    if (!blob || blob.size > MAX_UPLOAD_BYTES) throw new Error("still too large");
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "plan"}.jpg`, { type: "image/jpeg" });
  } catch {
    throw new SeatingPlanError("This picture is too large to use. Save it smaller and try again.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function prepareSeatingPlan(input: File): Promise<SeatingPlanFile> {
  const problem = seatingPlanProblem(input);
  if (problem) throw new SeatingPlanError(problem);
  let file = input;
  let pageCount = 1;
  if (isPdfFile(input)) {
    try {
      ({ file, pageCount } = await pdfFirstPageToImage(input));
    } catch (error) {
      throw new SeatingPlanError(error instanceof PdfConversionError ? error.message : "This PDF could not be read. Try a picture instead.");
    }
  }
  const size = await readImageSize(file).catch(() => { throw new SeatingPlanError("That file isn't a picture we can read."); });
  const aspect = size.width / size.height;
  const shape = aspectProblem(aspect);
  if (shape) throw new SeatingPlanError(shape);
  if (file.size > MAX_UPLOAD_BYTES || Math.max(size.width, size.height) > MAX_SIDE * 1.5) file = await shrink(file, size.width, size.height);
  return { file, aspect, pageCount };
}
