/**
 * The booth postcard: a portrait picture (1080 × 1350, the shape social feeds show largest) of the exhibitor's stall in
 * the 3D hall, wearing their brand, with where to find them underneath. Browser only.
 */

export const POSTCARD_WIDTH = 1080;
export const POSTCARD_HEIGHT = 1350;
/** The hall picture's share of the card; the rest is the caption panel. */
const PICTURE_HEIGHT = 900;
/** Half the size the server draws the QR code at. */
const QR_SIZE = 240;
/** White kept around the QR code; scanners need it when the card itself is dark. */
const QR_MARGIN = 16;
/** Clear space between the text and the QR code. */
const QR_GAP = 40;

export interface PostcardText {
  /** The exhibitor's name. */
  name: string;
  /** e.g. "Find us at Stall B14, Hall A": the stall first, so a long hall name is what gets cut. */
  where: string;
  /** e.g. "Tech Expo 2027 · 12 Mar – 14 Mar 2027". */
  when: string;
}

/** A theme colour as a canvas fill (`--card` → `hsl(…)`), read from the page's stylesheet. */
function themeColour(name: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value ? `hsl(${value})` : "transparent";
}

/** Loads a logo or the QR code for drawing; null when it cannot be loaded or would block saving the picture (no CORS). */
function loadPicture(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** The largest size, from `from` down to `to`, at which the longest word of `text` fits `width`; `measure` is given the size. */
export function fitSize(measure: (word: string, size: number) => number, text: string, width: number, from: number, to: number): number {
  const words = text.split(/\s+/).filter(Boolean);
  let size = from;
  while (size > to && words.some((word) => measure(word, size) > width)) size -= 2;
  return size;
}

/** Breaks `text` into at most `maxLines` lines that fit `width`, ending with "…" when it had to cut. A word wider than a line is cut too. */
export function wrapText(measure: (text: string) => number, text: string, width: number, maxLines: number): string[] {
  const cut = (word: string) => {
    if (measure(word) <= width) return word;
    let kept = word;
    while (kept && measure(`${kept}…`) > width) kept = kept.slice(0, -1);
    return `${kept}…`;
  };
  const words = text.split(/\s+/).filter(Boolean).map(cut);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && lines.join(" ").length < words.join(" ").length) {
    let last = lines[maxLines - 1];
    while (last && measure(`${last}…`) > width) last = last.slice(0, -1).trimEnd();
    lines[maxLines - 1] = `${last}…`;
  }
  return lines;
}

/**
 * Draws the postcard. `capture` copies the 3D hall into the picture area; `accent` is the brand colour as a canvas
 * fill (the theme's primary when the exhibitor has none). `qrUrl` is a QR code that opens the stall on the hall map;
 * it is left off when there is none or it does not load (the event is not public yet).
 */
export async function drawPostcard(
  capture: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  text: PostcardText,
  logoUrl: string | null,
  accent: string | null,
  qrUrl: string | null = null
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = POSTCARD_WIDTH;
  canvas.height = POSTCARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't draw the picture.");
  const font = getComputedStyle(document.body).fontFamily || "sans-serif";
  const colours = { card: themeColour("--card"), title: themeColour("--foreground"), line: themeColour("--muted-foreground"), accent: accent ?? themeColour("--primary") };

  ctx.fillStyle = colours.card;
  ctx.fillRect(0, 0, POSTCARD_WIDTH, POSTCARD_HEIGHT);
  capture(ctx, POSTCARD_WIDTH, PICTURE_HEIGHT);
  ctx.fillStyle = colours.card;
  ctx.fillRect(0, PICTURE_HEIGHT, POSTCARD_WIDTH, POSTCARD_HEIGHT - PICTURE_HEIGHT);
  ctx.fillStyle = colours.accent;
  ctx.fillRect(0, PICTURE_HEIGHT, POSTCARD_WIDTH, 16);

  const pad = 64;
  let x = pad;
  const logo = await loadPicture(logoUrl);
  if (logo) {
    const box = 144;
    const scale = Math.min(box / logo.naturalWidth, box / logo.naturalHeight);
    const w = logo.naturalWidth * scale;
    const h = logo.naturalHeight * scale;
    ctx.drawImage(logo, pad + (box - w) / 2, PICTURE_HEIGHT + 64 + (box - h) / 2, w, h);
    x = pad + box + 40;
  }
  const qr = await loadPicture(qrUrl);
  if (qr) {
    // Drawn at a whole fraction of its own size and never smoothed, so a phone can still read it.
    ctx.fillStyle = "white";
    ctx.fillRect(POSTCARD_WIDTH - pad - QR_SIZE - QR_MARGIN, PICTURE_HEIGHT + 64 - QR_MARGIN, QR_SIZE + QR_MARGIN * 2, QR_SIZE + QR_MARGIN * 2);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qr, POSTCARD_WIDTH - pad - QR_SIZE, PICTURE_HEIGHT + 64, QR_SIZE, QR_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = colours.line;
    ctx.font = `400 28px ${font}`;
    ctx.fillText("Scan to find us", POSTCARD_WIDTH - pad - QR_SIZE / 2, PICTURE_HEIGHT + 64 + QR_SIZE + QR_MARGIN + 4);
    ctx.textAlign = "left";
  }
  const width = POSTCARD_WIDTH - x - pad - (qr ? QR_SIZE + QR_GAP : 0);
  ctx.textBaseline = "top";
  ctx.fillStyle = colours.title;
  const nameSize = fitSize((word, size) => {
    ctx.font = `700 ${size}px ${font}`;
    return ctx.measureText(word).width;
  }, text.name, width, 60, 40);
  ctx.font = `700 ${nameSize}px ${font}`;
  const nameLines = wrapText((t) => ctx.measureText(t).width, text.name, width, 2);
  let y = PICTURE_HEIGHT + 64;
  for (const line of nameLines) {
    ctx.fillText(line, x, y);
    y += 72;
  }
  y += 12;
  // In the text colour: a brand colour can be too pale or too dark to read on the card, so it only marks the bar.
  ctx.fillStyle = colours.title;
  ctx.font = `600 44px ${font}`;
  for (const line of wrapText((t) => ctx.measureText(t).width, text.where, width, 2)) {
    ctx.fillText(line, x, y);
    y += 56;
  }
  y += 8;
  ctx.fillStyle = colours.line;
  ctx.font = `400 34px ${font}`;
  for (const line of wrapText((t) => ctx.measureText(t).width, text.when, width, 2)) {
    ctx.fillText(line, x, y);
    y += 44;
  }
  return canvas;
}

/** The card as a PNG file, for downloading or sharing. */
export function postcardFile(canvas: HTMLCanvasElement, fileName: string): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(new File([blob], fileName, { type: "image/png" })) : reject(new Error("The picture could not be saved."))), "image/png");
  });
}
