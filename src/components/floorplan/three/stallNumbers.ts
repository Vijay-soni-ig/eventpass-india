import { BufferGeometry, Float32BufferAttribute } from "three";
import type { SceneBooth } from "./planToScene";
import type { RGB } from "./themeColours";

/**
 * Stall numbers written large on the stall floors, so they can be read from above, where the name boards are too thin.
 * Every number is put together from one small sheet of characters: a drawn cell per stall, as the name boards have,
 * would cost a phone tens of megabytes of graphics memory in a big hall.
 */

/** Just above the floor tile. */
const HEIGHT = 0.07;
const GLYPH_PX = 128;
const SHEET_COLS = 8;
/** The largest a number is written, in metres from the top to the bottom of its line, so a huge stall's stays in proportion. */
const MAX_LINE = 4;

export interface GlyphSheet {
  canvas: HTMLCanvasElement;
  /** Texture coordinates of each character, and how wide it is for a line one unit high. */
  glyphs: Map<string, { u0: number; u1: number; v0: number; v1: number; width: number }>;
}

/** Characters that can be set one by one. Others (joined scripts, emoji) stay on the name board only. */
export const canWrite = (code: string | null | undefined): code is string => !!code && /^[\x20-\x7e]+$/.test(code);

export function charactersOf(codes: Array<string | null | undefined>): string {
  return Array.from(new Set(codes.filter(canWrite).join(""))).sort().join("");
}

export function drawGlyphSheet(characters: string, family: string): GlyphSheet {
  const rows = Math.max(1, Math.ceil(characters.length / SHEET_COLS));
  const canvas = document.createElement("canvas");
  canvas.width = SHEET_COLS * GLYPH_PX;
  canvas.height = 2 ** Math.ceil(Math.log2(rows * GLYPH_PX));
  const ctx = canvas.getContext("2d");
  const glyphs: GlyphSheet["glyphs"] = new Map();
  if (!ctx) return { canvas, glyphs };
  ctx.font = `700 ${GLYPH_PX * 0.8}px ${family}`;
  ctx.fillStyle = "white";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  Array.from(characters).forEach((character, i) => {
    const x = (i % SHEET_COLS) * GLYPH_PX;
    const y = Math.floor(i / SHEET_COLS) * GLYPH_PX;
    ctx.fillText(character, x + GLYPH_PX / 2, y + GLYPH_PX / 2);
    const width = Math.min(GLYPH_PX, ctx.measureText(character).width + 2);
    glyphs.set(character, {
      u0: (x + (GLYPH_PX - width) / 2) / canvas.width,
      u1: (x + (GLYPH_PX + width) / 2) / canvas.width,
      v1: 1 - y / canvas.height,
      v0: 1 - (y + GLYPH_PX) / canvas.height,
      width: width / GLYPH_PX,
    });
  });
  return { canvas, glyphs };
}

/** Past the diagonal by this much before the numbers turn, so they do not flicker when the hall is held at an angle. */
const TURN_MARGIN = (10 * Math.PI) / 180;

/**
 * The side of the hall the numbers are written to be read from: the quarter turn (0 to 3) nearest to the viewer, who
 * stands at `azimuth` around what they look at (0 at the bottom of the plan, growing towards +x). `current` is kept
 * until another side is clearly nearer.
 */
export function numbersSide(azimuth: number, current: number): number {
  const off = azimuth - (current * Math.PI) / 2;
  if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= Math.PI / 4 + TURN_MARGIN) return current;
  return ((Math.round(azimuth / (Math.PI / 2)) % 4) + 4) % 4;
}

/** Whether a text lying on the floor at `rotationY` is upside down for a viewer at `side`, and so has to be turned round. */
export const upsideDown = (rotationY: number, side: number): boolean => Math.cos(rotationY - (side * Math.PI) / 2) < -0.01;

/**
 * Where a number goes on a stall's floor: read from `side` of the hall (see numbersSide), against the edge of the floor
 * a viewer there can see. That is the near edge, in front of what the name board hides; behind a near wall it is the far
 * edge. `length` is the number's width for a line one metre high.
 */
export function numberPlace(booth: Pick<SceneBooth, "x" | "z" | "width" | "depth" | "rotationY" | "openSides">, length: number, side = 0) {
  // The quarter turn of the stall that brings the text closest to upright for that viewer.
  const quarter = side + Math.round(-booth.rotationY / (Math.PI / 2));
  const turn = booth.rotationY + (quarter * Math.PI) / 2;
  const odd = Math.abs(quarter) % 2 === 1;
  const across = odd ? booth.depth : booth.width;
  const along = odd ? booth.width : booth.depth;
  const near = (["s", "e", "n", "w"] as const)[((quarter % 4) + 4) % 4];
  const direction = booth.openSides.includes(near) ? 1 : -1;
  const line = Math.min(MAX_LINE, along * 0.42, (across * 0.76) / length);
  const shift = direction * (along / 2 - line / 2);
  return { x: booth.x + Math.sin(turn) * shift, z: booth.z + Math.cos(turn) * shift, turn, line };
}

export interface StallNumber {
  code: string;
  colour: RGB;
  booth: Parameters<typeof numberPlace>[0];
}

/** One mesh's worth of characters lying on the floors, to be read from `side` of the hall. `linear` turns a theme colour into what the renderer mixes in. */
export function numbersGeometry(numbers: StallNumber[], glyphs: GlyphSheet["glyphs"], linear: (colour: RGB) => RGB, side = 0): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const colours: number[] = [];
  const idx: number[] = [];
  for (const { code, colour, booth } of numbers) {
    const letters = Array.from(code).flatMap((character) => glyphs.get(character) ?? []);
    const total = letters.reduce((sum, letter) => sum + letter.width, 0);
    if (total === 0) continue;
    const place = numberPlace(booth, total, side);
    const { line } = place;
    const c = Math.cos(place.turn);
    const s = Math.sin(place.turn);
    const tint = linear(colour);
    let left = (-total * line) / 2;
    for (const letter of letters) {
      const right = left + letter.width * line;
      const base = pos.length / 3;
      for (const [lx, lz] of [[left, line / 2], [right, line / 2], [right, -line / 2], [left, -line / 2]]) {
        pos.push(place.x + lx * c + lz * s, HEIGHT, place.z - lx * s + lz * c);
        colours.push(...tint);
      }
      uv.push(letter.u0, letter.v0, letter.u1, letter.v0, letter.u1, letter.v1, letter.u0, letter.v1);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      left = right;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(pos, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
  geometry.setIndex(idx);
  return geometry;
}
