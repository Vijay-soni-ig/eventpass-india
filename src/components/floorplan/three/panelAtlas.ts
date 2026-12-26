import { loadLogo } from "./labelAtlas";
import type { RGB } from "./themeColours";

/**
 * The words on exhibitors' screens and banners. All of a hall's are drawn into one picture of a fixed largest size, in
 * equal square cells: a few are sharp, a thousand are coarser but cost a phone no more memory.
 */

export const MAX_PANEL_ATLAS = 2048;
const MAX_CELL = 512;
const LINE = 1.2;

export interface PanelSpec {
  text: string;
  logoUrl?: string | null;
  background: RGB;
  foreground: RGB;
  /** Behind the logo, so a dark logo is seen on a dark banner too. */
  plate: RGB;
  /** Width / height of the face it is shown on. */
  aspect: number;
}

export interface PanelGrid {
  cell: number;
  cols: number;
  width: number;
  height: number;
}

export function panelGrid(count: number): PanelGrid {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  const cell = Math.min(MAX_CELL, Math.floor(MAX_PANEL_ATLAS / cols));
  return { cell, cols, width: cols * cell, height: Math.max(1, Math.ceil(count / cols)) * cell };
}

/** Texture coordinates of cell `index` (0..1, v pointing up), half a pixel in so neighbours never bleed. */
export function panelUv(index: number, grid: PanelGrid) {
  const col = index % grid.cols;
  const row = Math.floor(index / grid.cols);
  const inset = 0.5;
  return {
    u0: (col * grid.cell + inset) / grid.width,
    u1: ((col + 1) * grid.cell - inset) / grid.width,
    v1: 1 - (row * grid.cell + inset) / grid.height,
    v0: 1 - ((row + 1) * grid.cell - inset) / grid.height,
  };
}

/** Breaks words over lines no wider than `width`; a word that is wider than that gets a line of its own. */
export function wrapWords(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && measure(`${last} ${word}`) <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** The largest size at which the words fit the box, and their lines at that size. `measure` is for size 1. */
export function fitWords(text: string, width: number, height: number, largest: number, measure: (text: string) => number): { size: number; lines: string[] } {
  const smallest = largest / 6;
  for (let size = largest; size > smallest; size *= 0.92) {
    const lines = wrapWords(text, width, (t) => measure(t) * size);
    if (lines.length * size * LINE <= height && lines.every((line) => measure(line) * size <= width)) return { size, lines };
  }
  return { size: smallest, lines: wrapWords(text, width, (t) => measure(t) * smallest) };
}

const css = (c: RGB) => `rgb(${c.map((v) => Math.round(v * 255)).join(", ")})`;

function drawPanel(ctx: CanvasRenderingContext2D, index: number, grid: PanelGrid, spec: PanelSpec, family: string, logo: HTMLImageElement | null) {
  // The square cell is stretched over the face: draw at the face's own shape, squeezed to fit.
  const [vw, vh] = spec.aspect >= 1 ? [grid.cell * spec.aspect, grid.cell] : [grid.cell, grid.cell / spec.aspect];
  ctx.save();
  ctx.beginPath();
  ctx.rect((index % grid.cols) * grid.cell, Math.floor(index / grid.cols) * grid.cell, grid.cell, grid.cell);
  ctx.clip();
  ctx.translate((index % grid.cols) * grid.cell, Math.floor(index / grid.cols) * grid.cell);
  ctx.scale(grid.cell / vw, grid.cell / vh);
  ctx.fillStyle = css(spec.background);
  ctx.fillRect(0, 0, vw, vh);
  const pad = Math.min(vw, vh) * 0.1;
  let top = pad;
  if (logo) {
    const ratio = logo.naturalWidth / Math.max(1, logo.naturalHeight);
    const boxW = vw - pad * 2;
    const boxH = Math.min(vh * 0.32, boxW);
    ctx.fillStyle = css(spec.plate);
    ctx.fillRect(pad, pad, boxW, boxH);
    const h = Math.min(boxH * 0.8, (boxW * 0.9) / Math.max(ratio, 0.01));
    ctx.drawImage(logo, vw / 2 - (h * ratio) / 2, pad + (boxH - h) / 2, h * ratio, h);
    top += boxH + pad;
  }
  const height = vh - pad - top;
  ctx.font = `700 100px ${family}`;
  const { size, lines } = fitWords(spec.text, vw - pad * 2, height, Math.min(vw, vh) * 0.3, (t) => ctx.measureText(t).width / 100);
  ctx.font = `700 ${size}px ${family}`;
  ctx.fillStyle = css(spec.foreground);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach((line, i) => ctx.fillText(line, vw / 2, top + height / 2 + (i - (lines.length - 1) / 2) * size * LINE, vw - pad * 2));
  ctx.restore();
}

/** Draws every panel; a logo that loads later draws its panel again and calls `onUpdate`. */
export function drawPanels(specs: PanelSpec[], family: string, onUpdate: () => void): { canvas: HTMLCanvasElement; grid: PanelGrid; cancel: () => void } {
  const grid = panelGrid(specs.length);
  const canvas = document.createElement("canvas");
  canvas.width = grid.width;
  canvas.height = grid.height;
  const ctx = canvas.getContext("2d");
  let cancelled = false;
  specs.forEach((spec, i) => {
    if (!ctx) return;
    drawPanel(ctx, i, grid, spec, family, null);
    if (!spec.logoUrl) return;
    void loadLogo(spec.logoUrl).then((logo) => {
      if (cancelled || !logo) return;
      drawPanel(ctx, i, grid, spec, family, logo);
      onUpdate();
    });
  });
  return { canvas, grid, cancel: () => { cancelled = true; } };
}
