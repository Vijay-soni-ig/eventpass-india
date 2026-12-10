import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import type { RasterImage } from "@/components/organizer/floorplan/vectorImport/rasterDetect";

// Same cap the dialog applies before detection (imageLoad.ts).
const MAX_SIDE = 2000;
const MAX_PIXELS = 60_000_000;

/** Decodes a PNG or JPEG the way the dialog does: composited over white, scaled to at most 2000px on the long side. */
export function decodeImage(buffer: Buffer, file: string): RasterImage {
  const isPng = /\.png$/i.test(file);
  const decoded = isPng
    ? (() => {
        const png = PNG.sync.read(buffer);
        return { width: png.width, height: png.height, data: png.data };
      })()
    : (() => {
        const j = jpeg.decode(buffer, { useTArray: true, formatAsRGBA: true });
        return { width: j.width, height: j.height, data: j.data };
      })();
  const { width: w, height: h, data } = decoded;
  if (w * h > MAX_PIXELS) throw new Error("image too large (over 60 megapixels); the app refuses it too");
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(h - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(w - 1, Math.floor((x + 0.5) / scale));
      const s = (sy * w + sx) * 4;
      const d = (y * width + x) * 4;
      // Composite over white, as the app does before reading pixels.
      const a = data[s + 3] / 255;
      out[d] = data[s] * a + 255 * (1 - a);
      out[d + 1] = data[s + 1] * a + 255 * (1 - a);
      out[d + 2] = data[s + 2] * a + 255 * (1 - a);
      out[d + 3] = 255;
    }
  }
  return { width, height, data: out };
}
