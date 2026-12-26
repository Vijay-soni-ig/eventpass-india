import { readScale } from "@/lib/planScale";

/**
 * Turns a published floor plan (rotated boxes in canvas units) into a 3D hall in metres.
 * Pure and framework-free so the geometry can be tested without WebGL.
 *
 * Axes: canvas x becomes world x, canvas y (pointing down the screen) becomes world z,
 * and y is up. The hall is centred on the origin.
 */

export type Side = "n" | "s" | "e" | "w";

export interface PlanInput {
  canvasWidth: string | number;
  canvasHeight: string | number;
  scaleMetresPerUnit?: string | number | null;
  objects: Array<{
    id: string;
    stallId: string;
    x: string | number;
    y: string | number;
    width: string | number;
    height: string | number;
    rotation: string | number;
    stall: { stallType?: string | null; size?: string | null; features?: string[] };
  }>;
  elements?: Array<{
    id: string;
    type: string;
    label: string | null;
    x: string | number;
    y: string | number;
    width: string | number;
    height: string | number;
    rotation: string | number;
  }>;
}

/** A box placed in the hall: centre, footprint and turn about the vertical axis, all in metres / radians. */
export interface Placed {
  x: number;
  z: number;
  /** Size along the box's own x axis. */
  width: number;
  /** Size along the box's own z axis. */
  depth: number;
  rotationY: number;
}

export interface SceneBooth extends Placed {
  objectId: string;
  stallId: string;
  /** Sides with no wall, where visitors walk in. The first one is the front, which carries the fascia. */
  openSides: Side[];
  walls: Array<Placed & { side: Side }>;
  /** Name board(s): one over the front, or two back to back on a pylon for an island stall. */
  fascias: Array<Placed & { y: number; height: number }>;
  /** Where the name is shown again inside, on the wall across from the front; null for an island. */
  backBoard: (Placed & { y: number; height: number }) | null;
  /** Where an exhibitor's counter stands, before that wall; null for an island or a stall too small for one. */
  counter: (Placed & { height: number }) | null;
}

export interface SceneElement extends Placed {
  id: string;
  type: string;
  label: string | null;
}

export interface HallScene {
  metresPerUnit: number;
  /** True when the organizer calibrated the plan; otherwise the scale was estimated from stall sizes. */
  measured: boolean;
  width: number;
  depth: number;
  booths: SceneBooth[];
  elements: SceneElement[];
}

export const BOOTH_HEIGHT = 2.5;
export const WALL_THICKNESS = 0.06;
export const FASCIA_HEIGHT = 0.4;
const BACK_BOARD_SHARE = 0.9;
export const COUNTER = { width: 1.8, depth: 0.5, height: 1, fromWall: 0.9, fromFront: 0.6, smallestStall: 2 };
export const smallestSide = (booth: { width: number; depth: number }) => Math.min(booth.width, booth.depth);
/** Used when the plan has neither a scale nor readable stall sizes: a typical shell-scheme stall is 3 m across. */
export const TYPICAL_STALL_METRES = 3;
/** How far outside a side we look to decide whether that side faces open floor. */
const PROBE_METRES = 1;

const num = (v: string | number | null | undefined) => (typeof v === "number" ? v : Number(v ?? 0));

/** Reads "3x3", "3 x 4.5 m", "3m × 2m" as [short, long] metres; null when the text is not a size. */
export function parseSizeMetres(size: string | null | undefined): [number, number] | null {
  const match = /(\d+(?:\.\d+)?)\s*m?\s*[x×*]\s*(\d+(?:\.\d+)?)/i.exec(size ?? "");
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (!(a > 0) || !(b > 0)) return null;
  return [Math.min(a, b), Math.max(a, b)];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Metres per canvas unit: the organizer's calibration, else the stalls' written sizes, else a typical stall width. */
export function resolveScale(plan: PlanInput): { metresPerUnit: number; measured: boolean } {
  const calibrated = readScale(plan.scaleMetresPerUnit ?? null);
  if (calibrated) return { metresPerUnit: calibrated, measured: true };
  const ratios: number[] = [];
  const shortSides: number[] = [];
  for (const o of plan.objects) {
    const short = Math.min(num(o.width), num(o.height));
    if (!(short > 0)) continue;
    shortSides.push(short);
    const size = parseSizeMetres(o.stall.size);
    if (size) ratios.push(size[0] / short);
  }
  if (ratios.length > 0) return { metresPerUnit: median(ratios), measured: false };
  if (shortSides.length > 0) return { metresPerUnit: TYPICAL_STALL_METRES / median(shortSides), measured: false };
  return { metresPerUnit: TYPICAL_STALL_METRES / 60, measured: false };
}

/** A rotated rectangle in canvas units (rotation in degrees, clockwise on screen, about its centre). */
interface CanvasRect {
  cx: number;
  cy: number;
  w: number;
  h: number;
  deg: number;
}

function rectOf(o: { x: string | number; y: string | number; width: string | number; height: string | number; rotation: string | number }): CanvasRect {
  const w = num(o.width);
  const h = num(o.height);
  return { cx: num(o.x) + w / 2, cy: num(o.y) + h / 2, w, h, deg: num(o.rotation) || 0 };
}

/** Local offset -> canvas offset for a box turned `deg` clockwise (screen y points down). */
function turn(dx: number, dy: number, deg: number): [number, number] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [dx * c - dy * s, dx * s + dy * c];
}

function contains(rect: CanvasRect, px: number, py: number): boolean {
  const [lx, ly] = turn(px - rect.cx, py - rect.cy, -rect.deg);
  return Math.abs(lx) <= rect.w / 2 && Math.abs(ly) <= rect.h / 2;
}

/** Outward unit direction of a side in the box's own frame (y down, like the canvas). */
const SIDE_DIR: Record<Side, [number, number]> = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
const ADJACENT: Record<Side, Side[]> = { n: ["e", "w"], s: ["e", "w"], e: ["s", "n"], w: ["s", "n"] };
export const OPPOSITE: Record<Side, Side> = { n: "s", s: "n", e: "w", w: "e" };
/** Plane turn that makes a board face out of this side, before the booth's own turn. */
export const SIDE_FACING: Record<Side, number> = { s: 0, n: Math.PI, e: Math.PI / 2, w: -Math.PI / 2 };

/**
 * Which sides of a stall are open. An island is open all round; a corner stall (or one tagged "two sides open")
 * opens its front and one neighbouring side; every other stall opens only its front.
 * The front is a side facing free floor, preferring one that faces an aisle, then the longer side, then the bottom
 * of the plan (the side people usually see first).
 */
export function openSidesFor(
  rect: CanvasRect,
  kind: { stallType?: string | null; features?: string[] },
  blockers: CanvasRect[],
  aisles: CanvasRect[],
  bounds: { width: number; height: number },
  probe: number
): Side[] {
  if (kind.stallType === "island") return ["s", "n", "e", "w"];
  const sides: Side[] = ["s", "n", "e", "w"];
  const probeAt = (side: Side): [number, number] => {
    const [dx, dy] = SIDE_DIR[side];
    const half = side === "n" || side === "s" ? rect.h / 2 : rect.w / 2;
    const [ox, oy] = turn(dx * (half + probe), dy * (half + probe), rect.deg);
    return [rect.cx + ox, rect.cy + oy];
  };
  const free = (side: Side) => {
    const [px, py] = probeAt(side);
    if (px < 0 || py < 0 || px > bounds.width || py > bounds.height) return false;
    return !blockers.some((b) => b !== rect && contains(b, px, py));
  };
  const facesAisle = (side: Side) => {
    const [px, py] = probeAt(side);
    return aisles.some((a) => contains(a, px, py));
  };
  const length = (side: Side) => (side === "n" || side === "s" ? rect.w : rect.h);
  const freeSides = sides.filter(free);
  const ranked = [...(freeSides.length ? freeSides : sides)].sort(
    (a, b) => Number(facesAisle(b)) - Number(facesAisle(a)) || length(b) - length(a) || sides.indexOf(a) - sides.indexOf(b)
  );
  const front = ranked[0];
  const twoOpen = kind.stallType === "corner" || kind.features?.includes("two_sides_open");
  if (!twoOpen) return [front];
  const second = ADJACENT[front].find((s) => freeSides.includes(s)) ?? ADJACENT[front][0];
  return [front, second];
}

function place(rect: CanvasRect, m: number, bounds: { width: number; height: number }): Placed {
  return {
    x: (rect.cx - bounds.width / 2) * m,
    z: (rect.cy - bounds.height / 2) * m,
    width: rect.w * m,
    depth: rect.h * m,
    rotationY: (-rect.deg * Math.PI) / 180,
  };
}

/** A point given in the booth's own frame (metres), moved into the hall. */
function offset(booth: Placed, lx: number, lz: number): { x: number; z: number } {
  const deg = (-booth.rotationY * 180) / Math.PI;
  const [dx, dz] = turn(lx, lz, deg);
  return { x: booth.x + dx, z: booth.z + dz };
}

/** A point `outward` metres outside the middle of one side of a booth (negative = inside), in hall metres. */
export function sidePoint(booth: Placed, side: Side, outward: number): { x: number; z: number } {
  const [dx, dz] = SIDE_DIR[side];
  const half = side === "n" || side === "s" ? booth.depth / 2 : booth.width / 2;
  return offset(booth, dx * (half + outward), dz * (half + outward));
}

function boothParts(booth: Placed, openSides: Side[], island: boolean): Pick<SceneBooth, "walls" | "fascias" | "backBoard" | "counter"> {
  const hw = booth.width / 2;
  const hd = booth.depth / 2;
  const t = WALL_THICKNESS;
  const walls: SceneBooth["walls"] = [];
  for (const side of ["n", "s", "e", "w"] as Side[]) {
    if (openSides.includes(side)) continue;
    const alongX = side === "n" || side === "s";
    const [dx, dz] = SIDE_DIR[side];
    const at = offset(booth, dx * (hw - t / 2), dz * (hd - t / 2));
    walls.push({ side, ...at, width: alongX ? booth.width : t, depth: alongX ? t : booth.depth, rotationY: booth.rotationY });
  }
  const fascias: SceneBooth["fascias"] = [];
  if (island) {
    const width = Math.min(booth.width, booth.depth) * 0.9;
    for (const side of ["s", "n"] as Side[]) {
      const at = offset(booth, 0, SIDE_DIR[side][1] * 0.08);
      fascias.push({ ...at, width, depth: 0, rotationY: booth.rotationY + SIDE_FACING[side], y: BOOTH_HEIGHT + 0.3, height: FASCIA_HEIGHT });
    }
  } else {
    const front = openSides[0];
    const [dx, dz] = SIDE_DIR[front];
    const alongX = front === "n" || front === "s";
    const at = offset(booth, dx * (hw + 0.01), dz * (hd + 0.01));
    fascias.push({
      ...at,
      width: alongX ? booth.width : booth.depth,
      depth: 0,
      rotationY: booth.rotationY + SIDE_FACING[front],
      y: BOOTH_HEIGHT - FASCIA_HEIGHT / 2,
      height: FASCIA_HEIGHT,
    });
  }
  const back = OPPOSITE[openSides[0]];
  if (openSides.includes(back)) return { walls, fascias, backBoard: null, counter: null };
  const [along, across] = back === "n" || back === "s" ? [booth.width, booth.depth] : [booth.depth, booth.width];
  const rotationY = booth.rotationY + SIDE_FACING[openSides[0]];
  return {
    walls,
    fascias,
    // The same proportions as the board over the front, so both can show one picture.
    backBoard: { ...sidePoint(booth, back, -(t + 0.02)), width: along * BACK_BOARD_SHARE, depth: 0, rotationY, y: 1.7, height: FASCIA_HEIGHT * BACK_BOARD_SHARE },
    counter:
      smallestSide(booth) < COUNTER.smallestStall
        ? null
        : { ...sidePoint(booth, back, -COUNTER.fromWall), width: Math.min(COUNTER.width, along * 0.5), depth: COUNTER.depth, rotationY, height: COUNTER.height },
  };
}

/**
 * Where the venue image lies on the hall floor, matching the 2D map's background-size: "contain" fits it inside,
 * "stretch" fills the hall, "cover" fills it and crops the image (as texture repeat/offset).
 */
export function backgroundPlacement(fit: string | null | undefined, imageAspect: number, hallWidth: number, hallDepth: number) {
  const hallAspect = hallWidth / Math.max(hallDepth, 1e-6);
  const full = { width: hallWidth, depth: hallDepth, repeatX: 1, repeatY: 1, offsetX: 0, offsetY: 0 };
  if (!(imageAspect > 0) || fit === "stretch") return full;
  if (fit === "cover") {
    if (imageAspect > hallAspect) {
      const repeatX = hallAspect / imageAspect;
      return { ...full, repeatX, offsetX: (1 - repeatX) / 2 };
    }
    const repeatY = imageAspect / hallAspect;
    return { ...full, repeatY, offsetY: (1 - repeatY) / 2 };
  }
  return imageAspect > hallAspect
    ? { ...full, depth: hallWidth / imageAspect }
    : { ...full, width: hallDepth * imageAspect };
}

/** Elements that a stall cannot open onto. */
const BLOCKING_ELEMENTS = new Set(["pillar", "stage", "restroom", "food", "info"]);

export function planToScene(plan: PlanInput): HallScene {
  const bounds = { width: num(plan.canvasWidth), height: num(plan.canvasHeight) };
  const { metresPerUnit: m, measured } = resolveScale(plan);
  const elements = plan.elements ?? [];
  const stallRects = plan.objects.map((o) => rectOf(o));
  const blockers = [...stallRects, ...elements.filter((e) => BLOCKING_ELEMENTS.has(e.type)).map(rectOf)];
  const aisles = elements.filter((e) => e.type === "aisle").map(rectOf);
  const probe = PROBE_METRES / m;

  const booths: SceneBooth[] = plan.objects.map((o, i) => {
    const rect = stallRects[i];
    const openSides = openSidesFor(rect, o.stall, blockers, aisles, bounds, probe);
    const placed = place(rect, m, bounds);
    return { objectId: o.id, stallId: o.stallId, openSides, ...placed, ...boothParts(placed, openSides, o.stall.stallType === "island") };
  });

  return {
    metresPerUnit: m,
    measured,
    width: bounds.width * m,
    depth: bounds.height * m,
    booths,
    elements: elements.map((e) => ({ id: e.id, type: e.type, label: e.label, ...place(rectOf(e), m, bounds) })),
  };
}
