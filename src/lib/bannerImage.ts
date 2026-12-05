/** Checks an organizer's homepage banner picture before it is uploaded, so problems show up at once, not after a round trip. */

export const BANNER_MAX_BYTES = 5 * 1024 * 1024;
export const BANNER_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** The slider shows pictures about this shape (width : height), so this is what to design for. */
export const BANNER_RECOMMENDED = { width: 1920, height: 720 } as const;
/** Below this width the picture looks soft on a wide screen. */
export const BANNER_MIN_WIDTH = 1200;
/** Accepted width : height range. The slider crops to about 8:3 on wide screens and 16:9 on phones. */
export const BANNER_MIN_RATIO = 1.7;
export const BANNER_MAX_RATIO = 3.4;

/** A message when the file itself is unusable (wrong type or too big), otherwise null. */
export function bannerFileProblem(file: { type: string; size: number }): string | null {
  if (!(BANNER_TYPES as readonly string[]).includes(file.type)) return "Use a JPG, PNG or WebP picture.";
  if (file.size > BANNER_MAX_BYTES) return `The picture is too large. Keep it under ${BANNER_MAX_BYTES / (1024 * 1024)} MB.`;
  if (file.size === 0) return "That file is empty.";
  return null;
}

/** A message when the picture's size or shape will not work in the slider, otherwise null. */
export function bannerSizeProblem(width: number, height: number): string | null {
  if (!(width > 0) || !(height > 0)) return "We couldn't read the picture's size.";
  if (width < BANNER_MIN_WIDTH) return `The picture is ${width} px wide. Use at least ${BANNER_MIN_WIDTH} px (${BANNER_RECOMMENDED.width} x ${BANNER_RECOMMENDED.height} is ideal).`;
  const ratio = width / height;
  if (ratio < BANNER_MIN_RATIO) return "The picture is too tall for the banner. Use a wide picture, about 8 : 3 (for example 1920 x 720).";
  if (ratio > BANNER_MAX_RATIO) return "The picture is too thin for the banner. Use a wide picture, about 8 : 3 (for example 1920 x 720).";
  return null;
}

/** Reads a picture's pixel size in the browser. Rejects when the file is not a picture the browser can decode. */
export function readImageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file isn't a picture we can read."));
    };
    img.src = url;
  });
}
