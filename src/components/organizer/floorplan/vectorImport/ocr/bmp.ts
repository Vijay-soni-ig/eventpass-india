import type { OcrBitmap } from "./prepare";

const HEADER_BYTES = 54;

/**
 * Packs a crop as an uncompressed 24-bit BMP file for the recogniser. Going through a canvas instead
 * (canvas.toBlob) is not reliable for hundreds of crops: Chromium now and then never calls back, and one lost
 * call left the whole reading waiting forever.
 */
export function toBmp({ width, height, data }: OcrBitmap): Uint8Array<ArrayBuffer> {
  const rowBytes = Math.ceil((width * 3) / 4) * 4;
  const bytes = new Uint8Array(HEADER_BYTES + rowBytes * height);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x42; // "BM"
  bytes[1] = 0x4d;
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, HEADER_BYTES, true);
  view.setUint32(14, 40, true); // size of the info header that starts here
  view.setInt32(18, width, true);
  view.setInt32(22, height, true); // positive: rows are stored bottom to top
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, rowBytes * height, true);
  for (let y = 0; y < height; y += 1) {
    let to = HEADER_BYTES + (height - 1 - y) * rowBytes;
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      bytes[to++] = data[from + 2];
      bytes[to++] = data[from + 1];
      bytes[to++] = data[from];
    }
  }
  return bytes;
}
