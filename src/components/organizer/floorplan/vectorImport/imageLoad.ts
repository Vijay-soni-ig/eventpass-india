import type { RasterImage } from "./rasterDetect";
import { VectorImportError } from "./types";

// Detection works on at most this many pixels along the longer side; big images are scaled down.
const MAX_SIDE = 2000;
// Refuse absurd images before decoding them into memory (a decompression-bomb guard).
const MAX_PIXELS = 60_000_000;

/** Decodes an image file to RGBA pixels, scaled to at most 2000px on the longer side. Browser only. */
export async function loadRasterImage(file: File): Promise<RasterImage> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new VectorImportError("This image could not be read."));
      el.src = url;
    });
    const { naturalWidth: w, naturalHeight: h } = image;
    if (!w || !h) throw new VectorImportError("This image could not be read.");
    if (w * h > MAX_PIXELS) throw new VectorImportError("This image is too large to analyse. Export it at a smaller size.");
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    const width = Math.max(1, Math.round(w * scale));
    const height = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new VectorImportError("Your browser could not analyse this image.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    return { width, height, data };
  } finally {
    URL.revokeObjectURL(url);
  }
}
