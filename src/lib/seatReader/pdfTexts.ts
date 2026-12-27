import type { PlanText } from "./types";

type Matrix = [number, number, number, number, number, number];

/** One piece of lettering as pdf.js gives it, already in page pixels: `matrix` holds its direction, size and start. */
export interface PdfTextPiece {
  text: string;
  matrix: number[];
  /** Length along its own direction, in page pixels. */
  width: number;
}

/**
 * Lettering with the place of its middle. A piece such as "14 | 15 | 16" is three seats, so it is cut at the lines and
 * spaces between numbers, each number at its own share of the length. Digits printed one by one are joined again.
 */
export function textsOfItems(pieces: PdfTextPiece[]): PlanText[] {
  const out: PlanText[] = [];
  const words: PlanText[] = [];
  const single: Array<{ digit: string; x: number; y: number; ux: number; uy: number; size: number; width: number; vx: number; vy: number }> = [];
  for (const piece of pieces) {
    const [a, b, c, d, e, f] = piece.matrix as Matrix;
    if (![a, b, c, d, e, f, piece.width].every(Number.isFinite)) continue;
    const size = Math.hypot(c, d);
    const along = Math.hypot(a, b);
    if (size < 1 || along === 0) continue;
    const [ux, uy] = [a / along, b / along];
    // Up from the line the letters stand on, to the middle of a digit.
    const [vx, vy] = [(c / size) * size * 0.35, (d / size) * size * 0.35];
    const angle = Math.round((Math.atan2(uy, ux) * 180) / Math.PI);
    const add = (text: string, from: number, to: number, list = out) => {
      const middle = ((from + to) / 2) * piece.width;
      list.push({ text, x: e + ux * middle + vx, y: f + uy * middle + vy, size, angle, width: (to - from) * piece.width });
    };
    const raw = piece.text;
    if (/^[\d\s|]+$/.test(raw)) {
      const at = shares(raw);
      if (/^\d$/.test(raw)) {
        single.push({ digit: raw, x: e, y: f, ux, uy, size, width: piece.width, vx, vy });
        continue;
      }
      for (const match of raw.matchAll(/\d+/g)) add(match[0], at[match.index], at[match.index + match[0].length]);
    } else {
      const text = raw.replace(/[|]/g, " ").replace(/\s+/g, " ").trim().replace(/^[([]\s*|\s*[)\]]$/g, "");
      if (text) add(text, 0, 1, words);
    }
  }
  // "1" and "2" set tightly after each other on one line are 12.
  const used = new Set<number>();
  single.forEach((first, i) => {
    if (used.has(i)) return;
    used.add(i);
    let text = first.digit;
    let end = first;
    for (;;) {
      const [px, py] = [end.x + end.ux * end.width, end.y + end.uy * end.width];
      const next = single.findIndex((other, j) => !used.has(j) && Math.abs(other.size - first.size) < first.size * 0.1 && Math.hypot(other.x - px, other.y - py) < first.size * 0.12);
      if (next < 0) break;
      used.add(next);
      end = single[next];
      text += end.digit;
    }
    const [endX, endY] = [end.x + end.ux * end.width, end.y + end.uy * end.width];
    out.push({ text, x: (first.x + endX) / 2 + first.vx, y: (first.y + endY) / 2 + first.vy, size: first.size, angle: Math.round((Math.atan2(first.uy, first.ux) * 180) / Math.PI), width: Math.hypot(endX - first.x, endY - first.y) });
  });
  return [...out, ...phrases(words)];
}

const CELL = /^[A-Z]{1,2}\s?\d{0,3}$/;

/** Words of one line that were printed one by one, put together again: "Full", "Stage" is not a stage. */
function phrases(words: PlanText[]): PlanText[] {
  const out: PlanText[] = [];
  for (const word of words) {
    const last = out[out.length - 1];
    // The cells of a table of seats (P1, P2 …) and row letters stay by themselves.
    if (last && !CELL.test(last.text) && !CELL.test(word.text) && last.angle === word.angle && Math.abs(last.size - word.size) < word.size * 0.1) {
      const turn = ((word.angle ?? 0) * Math.PI) / 180;
      const [dx, dy] = [word.x - last.x, word.y - last.y];
      const along = dx * Math.cos(turn) + dy * Math.sin(turn);
      const beside = Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn));
      const space = along - ((last.width ?? 0) + (word.width ?? 0)) / 2;
      if (beside < word.size * 0.3 && space > -word.size * 0.3 && space < word.size * 0.7) {
        const width = along + ((last.width ?? 0) + (word.width ?? 0)) / 2;
        const middle = (width - (last.width ?? 0)) / 2;
        out[out.length - 1] = { ...last, text: `${last.text}${space > word.size * 0.12 ? " " : ""}${word.text}`, x: last.x + Math.cos(turn) * middle, y: last.y + Math.sin(turn) * middle, width };
        continue;
      }
    }
    out.push(word);
  }
  return out;
}

/** Where each character of a line of numbers starts, as a share of the whole length: lines and spaces are narrower than digits. */
function shares(text: string): number[] {
  const widths = [...text].map((char) => (char === "1" ? 0.8 : /\d/.test(char) ? 1 : 0.5));
  const total = widths.reduce((sum, width) => sum + width, 0);
  const out = [0];
  for (const width of widths) out.push(out[out.length - 1] + width / total);
  return out;
}
