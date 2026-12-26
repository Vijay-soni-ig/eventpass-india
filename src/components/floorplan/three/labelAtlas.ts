import type { RGB } from "./themeColours";

/**
 * Every name board in the hall is drawn into a few shared canvases (atlases) so hundreds of stalls cost a handful
 * of draw calls. A cell is CELL_W x CELL_H pixels; boards stretch their cell over their own width.
 */

export const CELL_W = 512;
export const CELL_H = 64;
export const ATLAS_W = 2048;
export const MAX_ATLAS_H = 4096;
export const COLS = ATLAS_W / CELL_W;
export const ROWS_PER_ATLAS = MAX_ATLAS_H / CELL_H;
export const CELLS_PER_ATLAS = COLS * ROWS_PER_ATLAS;

export interface Cell {
  atlas: number;
  col: number;
  row: number;
  /** Texture coordinates (0..1, v pointing up as WebGL expects). */
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

/** Height in pixels of atlas `atlas` when `count` cells are laid out in total. */
export function atlasHeight(count: number, atlas: number): number {
  const inThis = Math.min(CELLS_PER_ATLAS, count - atlas * CELLS_PER_ATLAS);
  return nextPow2(Math.ceil(inThis / COLS) * CELL_H);
}

/** Where cell `index` of `count` sits. */
export function cellAt(index: number, count: number): Cell {
  const atlas = Math.floor(index / CELLS_PER_ATLAS);
  const local = index % CELLS_PER_ATLAS;
  const col = local % COLS;
  const row = Math.floor(local / COLS);
  const height = atlasHeight(count, atlas);
  const inset = 0.5; // half a pixel, so neighbouring cells never bleed in
  return {
    atlas,
    col,
    row,
    u0: (col * CELL_W + inset) / ATLAS_W,
    u1: ((col + 1) * CELL_W - inset) / ATLAS_W,
    v1: 1 - (row * CELL_H + inset) / height,
    v0: 1 - ((row + 1) * CELL_H - inset) / height,
  };
}

export function atlasCount(count: number): number {
  return Math.max(1, Math.ceil(count / CELLS_PER_ATLAS));
}

export interface LabelSpec {
  title: string;
  subtitle?: string | null;
  logoUrl?: string | null;
  background: RGB;
  foreground: RGB;
  /** A thin band along the bottom edge, e.g. the stall's colour. */
  accent?: RGB | null;
  /** Width / height of the board this label is shown on, so text keeps its proportions on any board. */
  aspect: number;
}

const css = (c: RGB) => `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`;

function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, start: number, maxWidth: number, family: string): number {
  let size = start;
  ctx.font = `${weight} ${size}px ${family}`;
  while (size > 10 && ctx.measureText(text).width > maxWidth) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${family}`;
  }
  return size;
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut}…`;
}

function drawCell(ctx: CanvasRenderingContext2D, cell: Cell, spec: LabelSpec, family: string, logo: HTMLImageElement | null) {
  // The cell is stretched over the board; draw squeezed (or widened) by the inverse so text keeps its shape.
  const sx = Math.min(4, Math.max(0.25, CELL_W / CELL_H / Math.max(spec.aspect, 0.1)));
  const vw = CELL_W / sx;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cell.col * CELL_W, cell.row * CELL_H, CELL_W, CELL_H);
  ctx.clip();
  ctx.translate(cell.col * CELL_W, cell.row * CELL_H);
  ctx.scale(sx, 1);
  ctx.fillStyle = css(spec.background);
  ctx.fillRect(0, 0, vw, CELL_H);
  const band = spec.accent ? 6 : 0;
  if (spec.accent) {
    ctx.fillStyle = css(spec.accent);
    ctx.fillRect(0, CELL_H - band, vw, band);
  }
  const pad = 8;
  let textX = pad;
  if (logo) {
    const box = CELL_H - band - pad * 2;
    const ratio = logo.naturalWidth / Math.max(1, logo.naturalHeight);
    const w = Math.min(box * 3, box * ratio);
    const h = w / Math.max(ratio, 0.01);
    ctx.drawImage(logo, textX, (CELL_H - band - h) / 2, w, h);
    textX += w + pad;
  }
  const maxWidth = vw - pad - textX;
  ctx.fillStyle = css(spec.foreground);
  ctx.textBaseline = "middle";
  ctx.textAlign = logo ? "left" : "center";
  const anchorX = logo ? textX : vw / 2;
  const middle = (CELL_H - band) / 2;
  if (maxWidth > 12) {
    if (spec.subtitle) {
      fitFont(ctx, spec.title, 700, 24, maxWidth, family);
      ctx.fillText(ellipsize(ctx, spec.title, maxWidth), anchorX, middle - 11);
      ctx.font = `500 17px ${family}`;
      ctx.fillText(ellipsize(ctx, spec.subtitle, maxWidth), anchorX, middle + 13);
    } else {
      fitFont(ctx, spec.title, 700, 34, maxWidth, family);
      ctx.fillText(ellipsize(ctx, spec.title, maxWidth), anchorX, middle);
    }
  }
  ctx.restore();
}

/** Logos, loaded once per address for the whole page (null when the image server does not allow drawing them). */
const logoLoads = new Map<string, Promise<HTMLImageElement | null>>();
const logosReady = new Map<string, HTMLImageElement>();

export function loadLogo(url: string): Promise<HTMLImageElement | null> {
  let load = logoLoads.get(url);
  if (!load) {
    load = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => {
        logosReady.set(url, img);
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
    logoLoads.set(url, load);
  }
  return load;
}

export interface DrawnAtlases {
  canvases: HTMLCanvasElement[];
  /** Draws these cells again with their new labels (same layout); returns the atlases that changed. */
  redraw: (indexes: number[], specs: LabelSpec[]) => number[];
  cancel: () => void;
}

/**
 * Draws all labels and returns the canvases. Logos load afterwards (only when the image server allows it); each
 * one redraws its cell and calls `onUpdate` with the atlas that changed. `redraw` repaints only the cells whose
 * label changed — selecting a stall changes one or two boards, not the hall's thousand.
 */
export function drawAtlases(specs: LabelSpec[], family: string, onUpdate: (atlas: number) => void): DrawnAtlases {
  const canvases: HTMLCanvasElement[] = [];
  const count = specs.length;
  for (let a = 0; a < atlasCount(count); a++) {
    const canvas = document.createElement("canvas");
    canvas.width = ATLAS_W;
    canvas.height = atlasHeight(count, a);
    canvases.push(canvas);
  }
  let cancelled = false;
  // A cell drawn again while its logo is still loading must not be overwritten by the older label.
  const generation = new Uint32Array(count);
  const draw = (i: number, spec: LabelSpec): number | null => {
    const cell = cellAt(i, count);
    const ctx = canvases[cell.atlas].getContext("2d");
    if (!ctx) return null;
    const gen = ++generation[i];
    const ready = spec.logoUrl ? logosReady.get(spec.logoUrl) ?? null : null;
    drawCell(ctx, cell, spec, family, ready);
    if (spec.logoUrl && !ready) {
      void loadLogo(spec.logoUrl).then((img) => {
        if (cancelled || !img || generation[i] !== gen) return;
        drawCell(ctx, cell, spec, family, img);
        onUpdate(cell.atlas);
      });
    }
    return cell.atlas;
  };
  specs.forEach((spec, i) => draw(i, spec));
  return {
    canvases,
    redraw: (indexes, next) => {
      const changed = new Set<number>();
      for (const i of indexes) {
        if (i < 0 || i >= count) continue;
        const atlas = draw(i, next[i]);
        if (atlas !== null) changed.add(atlas);
      }
      return Array.from(changed);
    },
    cancel: () => {
      cancelled = true;
    },
  };
}
