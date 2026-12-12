import { POSTER_FORMATS, placeText, whenText, wrapLines, type PosterFormat, type SocialEvent } from "@/lib/socialKit";

/** A colour from the app's own theme (a CSS variable holding "h s% l%"), so the poster matches the brand and the theme file stays the only place colours are set. */
function themeColour(name: string, alpha = 1): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return `hsl(${value || "0 0% 0%"} / ${alpha})`;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function drawCover(ctx: CanvasRenderingContext2D, image: HTMLImageElement, width: number, height: number) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  ctx.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export interface PosterInput {
  event: SocialEvent;
  format: PosterFormat;
  /** Where the QR code image comes from; it opens the event page. */
  qrUrl: string;
  /** Short address printed under the title block, e.g. "exhibittix.com/event/…". */
  displayUrl: string;
}

/**
 * Draws the poster: the cover picture (or a brand gradient) under a dark fade, the event name,
 * when and where, and a QR code to the event page. Colours come from the theme variables.
 * Resolves false only when the canvas cannot be drawn on.
 */
export async function renderPoster(canvas: HTMLCanvasElement, input: PosterInput): Promise<boolean> {
  const spec = POSTER_FORMATS.find((format) => format.value === input.format) ?? POSTER_FORMATS[0];
  const { width, height } = spec;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  const [cover, qr] = await Promise.all([
    input.event.coverImageUrl ? loadImage(input.event.coverImageUrl) : Promise.resolve(null),
    loadImage(input.qrUrl),
  ]);

  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, themeColour("--brand-navy-deep"));
  gradient.addColorStop(1, themeColour("--brand-blue"));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  if (cover) drawCover(ctx, cover, width, height);

  // A fade from the top to the bottom keeps the white text readable over any picture.
  const fade = ctx.createLinearGradient(0, 0, 0, height);
  fade.addColorStop(0, themeColour("--brand-navy-deep", cover ? 0.25 : 0));
  fade.addColorStop(0.45, themeColour("--brand-navy-deep", cover ? 0.55 : 0.1));
  fade.addColorStop(1, themeColour("--brand-navy-deep", 0.94));
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, width, height);

  const wide = spec.value === "wide";
  const margin = Math.round(width * (wide ? 0.05 : 0.07));
  const qrSize = Math.round(Math.min(width, height) * (wide ? 0.3 : 0.2));
  const fontFamily = getComputedStyle(document.body).fontFamily || "sans-serif";
  const textColour = themeColour("--on-brand");
  const mutedColour = themeColour("--on-brand", 0.82);
  ctx.textBaseline = "alphabetic";

  // Bottom block, built upwards from the bottom margin so it never runs off the picture.
  const bottom = height - margin;
  const textWidth = width - margin * 2 - (qrSize + margin * 0.6);

  ctx.font = `600 ${Math.round(width * (wide ? 0.022 : 0.028))}px ${fontFamily}`;
  ctx.fillStyle = mutedColour;
  // A long address is cut with an ellipsis rather than running under the QR code (the QR is the real link).
  let shownUrl = input.displayUrl;
  while (shownUrl.length > 8 && ctx.measureText(shownUrl).width > textWidth) shownUrl = shownUrl.slice(0, -2);
  if (shownUrl !== input.displayUrl) shownUrl = `${shownUrl.trimEnd()}…`;
  ctx.fillText(shownUrl, margin, bottom);
  const urlTop = bottom - Math.round(width * 0.04);

  const detailSize = Math.round(width * (wide ? 0.03 : 0.036));
  ctx.font = `500 ${detailSize}px ${fontFamily}`;
  const details = [whenText(input.event), placeText(input.event)].filter(Boolean);
  const detailLines = details.flatMap((line) => wrapLines(line, textWidth, 2, (value) => ctx.measureText(value).width));
  ctx.fillStyle = textColour;
  let y = urlTop - Math.round(detailSize * 0.6);
  for (const line of [...detailLines].reverse()) {
    ctx.fillText(line, margin, y);
    y -= Math.round(detailSize * 1.4);
  }

  const titleSize = Math.round(width * (wide ? 0.055 : spec.value === "story" ? 0.075 : 0.07));
  ctx.font = `700 ${titleSize}px ${fontFamily}`;
  const titleLines = wrapLines(input.event.title, width - margin * 2, wide ? 2 : 4, (value) => ctx.measureText(value).width);
  ctx.fillStyle = textColour;
  y -= Math.round(titleSize * 0.35);
  for (const line of [...titleLines].reverse()) {
    ctx.fillText(line, margin, y);
    y -= Math.round(titleSize * 1.15);
  }

  const label = (input.event.category ?? "").trim();
  if (label) {
    ctx.font = `700 ${Math.round(width * 0.022)}px ${fontFamily}`;
    ctx.fillStyle = mutedColour;
    ctx.fillText(label.toUpperCase(), margin, y - Math.round(titleSize * 0.1));
  }

  // QR code on a white tile, bottom right.
  const tile = qrSize + Math.round(margin * 0.45);
  const tileX = width - margin - tile;
  const tileY = bottom - tile;
  ctx.fillStyle = themeColour("--card");
  roundedRect(ctx, tileX, tileY, tile, tile, Math.round(tile * 0.08));
  ctx.fill();
  if (qr) ctx.drawImage(qr, tileX + (tile - qrSize) / 2, tileY + (tile - qrSize) / 2, qrSize, qrSize);

  return true;
}
