import { inside } from "@/components/floorplan/walk/walkGrid";
import { TWO_STAFF_FROM, type Person } from "./hallCrowd";
import { BOOTH_HEIGHT, COUNTER, FASCIA_HEIGHT, SIDE_FACING, sidePoint, smallestSide, type HallScene, type Placed, type SceneBooth, type SceneElement, type Side } from "./planToScene";

/**
 * What stands in the hall besides walls and what exhibitors designed: the frame of a stall, the table and plant of one
 * that has an exhibitor, and the stage, food court, restrooms, help desk and gates. Pure geometry in hall metres.
 */

/** Colours of the hall itself; "fill" and "edge" are the element's own, "soft" lies between them. */
export type Tint = "metal" | "wood" | "leaf" | "dark" | "pale" | "seat" | "fill" | "edge" | "soft";
/** A box, a round post or table top, a tuft of leaves, a mat of carpet on the floor, or a floor of boards. */
export type Shape = "box" | "round" | "leaf" | "mat" | "deck";

export interface Piece extends Placed {
  shape: Shape;
  /** Its middle above the floor. */
  y: number;
  height: number;
  tint: Tint;
}

/** Someone who sits or works at a place, or a sign's spot there. */
export interface Spot { x: number; z: number; yaw: number }
export interface SignSpot extends Spot { y: number; width: number }
export interface Place { pieces: Piece[]; sign: SignSpot | null; seats: Spot[]; staff: Spot[] }

type Build = (shape: Shape, tint: Tint, right: number, y: number, ahead: number, width: number, height: number, depth: number) => void;

/** Things placed in a box's own space: `right` and `ahead` of its middle for someone who looks out over its front, `y` their underside. */
function builder(at: Spot, pieces: Piece[]): { put: Build; spot: (right: number, ahead: number, turn?: number) => Spot } {
  const [c, s] = [Math.cos(at.yaw), Math.sin(at.yaw)];
  const spot = (right: number, ahead: number, turn = 0) => ({ x: at.x + right * c + ahead * s, z: at.z - right * s + ahead * c, yaw: at.yaw + turn });
  return {
    spot,
    put: (shape, tint, right, y, ahead, width, height, depth) => {
      const { x, z } = spot(right, ahead);
      pieces.push({ shape, tint, x, z, y: y + height / 2, width, height, depth, rotationY: at.yaw });
    },
  };
}

function plant(put: Build, right: number, ahead: number, size = 1) {
  put("round", "dark", right, 0, ahead, 0.3 * size, 0.32 * size, 0.3 * size);
  put("leaf", "leaf", right, 0.3 * size, ahead, 0.58 * size, 0.85 * size, 0.58 * size);
}

function table(put: Build, right: number, ahead: number, y = 0) {
  put("round", "metal", right, y, ahead, 0.36, 0.03, 0.36);
  put("round", "metal", right, y, ahead, 0.07, 0.72, 0.07);
  put("round", "wood", right, y + 0.72, ahead, 0.72, 0.035, 0.72);
}

function stool(put: Build, right: number, ahead: number, y = 0) {
  put("round", "metal", right, y, ahead, 0.05, 0.43, 0.05);
  put("round", "seat", right, y + 0.42, ahead, 0.36, 0.05, 0.36);
}

const POST = 0.05;
/** A stall this small has no room left for a table beside its counter. */
const TABLE_FROM = 2.6;

/** The posts and the beam under the name board that hold up a rented stall. An island's name hangs on a post in its middle. */
export function stallFrame(booth: SceneBooth): Piece[] {
  const pieces: Piece[] = [];
  const [w, d] = [booth.width / 2 - POST / 2, booth.depth / 2 - POST / 2];
  const { put } = builder({ x: booth.x, z: booth.z, yaw: booth.rotationY }, pieces);
  if (booth.walls.length === 0) {
    put("box", "metal", 0, 0, 0, POST, BOOTH_HEIGHT + 0.3 + FASCIA_HEIGHT / 2, POST);
    put("box", "metal", 0, 0, 0, 0.6, 0.09, 0.6);
    return pieces;
  }
  for (const [x, z] of [[-w, -d], [w, -d], [w, d], [-w, d]]) put("box", "metal", x, 0, z, POST, BOOTH_HEIGHT, POST);
  for (const side of booth.openSides) {
    const { x, z } = sidePoint(booth, side, -POST / 2);
    const long = side === "n" || side === "s" ? booth.width : booth.depth;
    const front = side === booth.openSides[0];
    const height = front ? FASCIA_HEIGHT : 0.06;
    pieces.push({ shape: "box", tint: "metal", x, z, y: BOOTH_HEIGHT - height / 2, width: long - 0.01, height: height - 0.01, depth: POST - 0.01, rotationY: booth.rotationY + SIDE_FACING[side] });
  }
  return pieces;
}

/** What an exhibitor without a design of their own has beside the counter: a table with two stools, and a plant. */
export function stallProps(booth: SceneBooth, index: number): Piece[] {
  const front = booth.openSides[0];
  const [along, across] = front === "n" || front === "s" ? [booth.width, booth.depth] : [booth.depth, booth.width];
  const pieces: Piece[] = [];
  const { put } = builder({ x: booth.x, z: booth.z, yaw: booth.rotationY + SIDE_FACING[front] }, pieces);
  if (booth.counter) {
    // Its top, a little wider than the counter, with leaflets on it.
    const ahead = -across / 2 + COUNTER.fromWall;
    put("box", "wood", 0, COUNTER.height, ahead, booth.counter.width + 0.08, 0.04, COUNTER.depth + 0.08);
    put("box", "pale", booth.counter.width * 0.25, COUNTER.height + 0.04, ahead, 0.21, 0.05, 0.3);
  }
  if (smallestSide(booth) < TABLE_FROM) return pieces;
  if (booth.walls.length === 0) {
    // An island is open all round: a desk at its front, and the table behind it.
    const wide = Math.min(COUNTER.width, along * 0.4);
    put("box", "pale", 0, 0, across / 2 - 0.75, wide, COUNTER.height, COUNTER.depth);
    put("box", "wood", 0, COUNTER.height, across / 2 - 0.75, wide + 0.08, 0.04, COUNTER.depth + 0.08);
    table(put, 0, -across / 2 + 0.95);
    for (const side of [-1, 1]) {
      stool(put, side * 0.66, -across / 2 + 0.95);
      plant(put, side * (along / 2 - 0.4), -across / 2 + 0.4, 1.2);
    }
    return pieces;
  }
  // On the other side from whoever works here (see staffIn), and nearer to the front where two of them do.
  const aside = index % 2 ? -1 : 1;
  const right = aside * (along / 2 - 0.62);
  const ahead = booth.width * booth.depth >= TWO_STAFF_FROM ? across * 0.28 : 0.1;
  table(put, right, ahead);
  stool(put, right - aside * 0.12, ahead + 0.62);
  if (ahead < 0.5) stool(put, right - aside * 0.12, ahead - 0.6);
  plant(put, -aside * (along / 2 - 0.36), -across / 2 + 0.38);
  return pieces;
}

const SIDES: Side[] = ["s", "n", "e", "w"];
/** Things nobody can look through or walk over. */
const SOLID = new Set(["pillar", "stage", "restroom", "food", "info"]);
const FAR = 14;

/** How far someone who steps out of the middle of this side can go before something is in the way. */
function freeBefore(scene: HallScene, element: SceneElement, side: Side): number {
  for (let away = 0.5; away <= FAR; away += 0.5) {
    const { x, z } = sidePoint(element, side, away);
    if (Math.abs(x) > scene.width / 2 || Math.abs(z) > scene.depth / 2) return away - 0.5;
    if (scene.booths.some((booth) => inside(booth, x, z)) || scene.elements.some((other) => other !== element && SOLID.has(other.type) && inside(other, x, z))) return away - 0.5;
  }
  return FAR;
}

/** Less than this before a side and nobody can stand there. */
const ROOM_TO_STAND = 1.5;

/** The side of a place that people come to: a long side, unless both are shut off, and of those the one with the most free floor before it. */
export function frontOf(scene: HallScene, element: SceneElement): { side: Side; free: number } {
  const sides = SIDES.map((side) => ({ side, free: freeBefore(scene, element, side) }));
  const open = (list: typeof sides) => list.reduce((best, one) => (one.free > best.free ? one : best));
  const ratio = element.width / element.depth;
  const long = open(sides.filter(({ side }) => (ratio > 1.25 ? side === "s" || side === "n" : ratio < 0.8 ? side === "e" || side === "w" : true)));
  return long.free >= ROOM_TO_STAND ? long : open(sides);
}

const STAGE_HEIGHT = 0.6;
const CABIN_HEIGHT = 2.5;
const signHeight = (width: number) => width / 6;

function stage(put: Build, along: number, across: number): number {
  put("box", "dark", 0, 0, 0, along - 0.06, STAGE_HEIGHT - 0.08, across - 0.06);
  put("deck", "fill", 0, STAGE_HEIGHT - 0.08, 0, along, 0.08, across);
  if (along < 2.4 || across < 1.6) return 0;
  // Steps up at one end of the front, inside the stage's own place on the plan, so nobody trips over them.
  for (const step of [0, 1]) put("box", "metal", -along / 2 + 0.6, 0, across / 2 + 0.01 + step * 0.26, 0.9, STAGE_HEIGHT * (step ? 0.33 : 0.67), 0.27);
  for (const side of [-1, 1]) {
    put("box", "dark", side * (along / 2 - 0.35), STAGE_HEIGHT, across / 2 - 0.4, 0.42, 1.15, 0.4);
    put("box", "metal", side * (along / 2 - 0.35), STAGE_HEIGHT + 0.12, across / 2 - 0.19, 0.3, 0.9, 0.02);
  }
  if (along > 5 && across > 2.5) {
    put("box", "wood", along * 0.22, STAGE_HEIGHT, across * 0.12, 0.6, 1.08, 0.42);
    put("box", "wood", along * 0.22, STAGE_HEIGHT + 1.08, across * 0.12, 0.7, 0.05, 0.5);
  }
  return Math.min(along * 0.72, 7);
}

/** The place a plan element stands for, on the element's own spot. Null for what only lies on the floor. */
export function placeOf(scene: HallScene, element: SceneElement): Place | null {
  const { type } = element;
  if (type === "label" || type === "aisle") return null;
  const pieces: Piece[] = [];
  const place: Place = { pieces, sign: null, seats: [], staff: [] };
  const gate = type === "entrance" || type === "exit";
  const side: Side = gate ? (element.width >= element.depth ? "s" : "e") : frontOf(scene, element).side;
  const [along, across] = side === "n" || side === "s" ? [element.width, element.depth] : [element.depth, element.width];
  const { put, spot } = builder({ x: element.x, z: element.z, yaw: element.rotationY + SIDE_FACING[side] }, pieces);
  const width = Math.min(Math.max(along, 1.6), 6);
  const sign = (y: number, ahead: number, wide = width) => { place.sign = { ...spot(0, ahead), y: y + signHeight(wide) / 2, width: wide }; };

  if (type === "pillar") {
    const across2 = Math.max(0.3, Math.min(element.width, element.depth));
    put("round", "edge", 0, 0, 0, across2, PILLAR_HEIGHT, across2);
    put("round", "dark", 0, 0, 0, across2 + 0.06, 0.12, across2 + 0.06);
    return place;
  }
  if (gate) {
    const post = 0.34;
    const board = signHeight(width);
    put("mat", "fill", 0, 0, 0, along, 0.012, across);
    for (const end of [-1, 1]) put("box", "edge", end * (along / 2), 0, 0, post, 2.9 + board + 0.16, post);
    put("box", "edge", 0, 2.9, 0, along, board + 0.16, 0.22);
    if (along > 2.5) for (const end of [-1, 1]) plant(put, end * (along / 2 - 0.42), 0, 0.9);
    // Its board is on both faces of the beam.
    sign(2.98, 0);
    return place;
  }
  if (type === "stage") {
    const wide = stage(put, along, across);
    if (!wide) {
      sign(STAGE_HEIGHT + 1.1, 0);
      return place;
    }
    // A wide screen at the back, on a frame, with what is on in the middle of it.
    const tall = Math.min(3, Math.max(1.6, wide * 0.42));
    const [bottom, back] = [STAGE_HEIGHT + 0.7, -across / 2 + 0.25];
    for (const end of [-1, 1]) put("box", "metal", end * (wide / 2 + 0.14), STAGE_HEIGHT, back, 0.14, bottom - STAGE_HEIGHT + tall + 0.25, 0.14);
    put("box", "metal", 0, bottom + tall + 0.1, back, wide + 0.42, 0.14, 0.14);
    put("box", "dark", 0, bottom - 0.06, back, wide + 0.12, tall + 0.12, 0.1);
    put("box", "fill", 0, bottom, back, wide, tall, 0.13);
    sign(bottom + tall / 2 - signHeight(wide * 0.96) / 2, back, wide * 0.96);
    return place;
  }
  if (type === "restroom") {
    put("box", "fill", 0, 0, 0, along, CABIN_HEIGHT, across);
    put("box", "soft", 0, CABIN_HEIGHT, 0, along + 0.08, 0.08, across + 0.08);
    const doors = along >= 2.6 ? [-1, 1] : along >= 1.2 ? [0] : [];
    for (const door of doors) {
      const right = door * Math.min(along / 4, 1.2);
      put("box", "soft", right, 0, across / 2, 1.02, 2.12, 0.05);
      put("box", "pale", right, 0.02, across / 2 + 0.02, 0.86, 2.02, 0.05);
      put("box", "metal", right + 0.32, 1, across / 2 + 0.05, 0.05, 0.16, 0.04);
    }
    sign(CABIN_HEIGHT + 0.1, across / 2 - 0.1);
    return place;
  }
  if (type === "info") {
    const deep = Math.min(0.7, across);
    put("box", "fill", 0, 0, across / 2 - deep / 2, along, 1.02, deep);
    put("box", "wood", 0, 1.02, across / 2 - deep / 2, along + 0.08, 0.05, deep + 0.08);
    const back = -across / 2 + 0.1;
    for (const end of [-1, 1]) put("box", "metal", end * (Math.min(width, along) / 2 - 0.05), 0, back, 0.07, 2.3, 0.07);
    sign(2.15, back);
    if (across - deep > 0.9) for (const right of along > 3 ? [-along / 4, along / 4] : [0]) place.staff.push(spot(right, across / 2 - deep - 0.45));
    return place;
  }
  if (type === "food") {
    // A kiosk at the back with its roof, and tables with stools on the rest of the floor.
    const deep = Math.min(across, 2.2);
    const wide = across > deep ? Math.min(along * 0.8, 9) : along;
    const back = -across / 2;
    put("mat", "fill", 0, 0, 0, along, 0.02, across);
    put("box", "fill", 0, 0, back + deep - 0.35, wide, 1.02, 0.6);
    put("box", "wood", 0, 1.02, back + deep - 0.35, wide + 0.08, 0.05, 0.7);
    if (deep > 1.5) put("box", "pale", 0, 0, back + 0.08, wide, 2.5, 0.1);
    for (const end of [-1, 1]) for (const z of [back + 0.08, back + deep - 0.1]) put("box", "metal", end * (wide / 2 - 0.04), 0, z, 0.07, 2.5, 0.07);
    put("box", "soft", 0, 2.5, back + deep / 2, wide + 0.3, 0.1, deep + 0.3);
    sign(2.6, back + deep);
    if (deep > 1.5) for (const right of wide > 4 ? [-wide / 4, wide / 4] : [0]) place.staff.push(spot(right, back + 0.9));
    const [columns, rows] = [Math.floor((along - 0.3) / TABLE_EVERY), Math.floor((across - deep - 0.5) / TABLE_EVERY)];
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const right = (column - (columns - 1) / 2) * ((along - 0.3) / columns);
        const ahead = back + deep + 0.5 + (row + 0.5) * ((across - deep - 0.5) / rows);
        table(put, right, ahead);
        for (const turn of [0.5, 0.5 + (Math.PI * 2) / 3, 0.5 + (Math.PI * 4) / 3]) {
          const [x, z] = [right + Math.sin(turn) * 0.72, ahead + Math.cos(turn) * 0.72];
          stool(put, x, z);
          place.seats.push(spot(x, z, turn + Math.PI));
        }
      }
    }
    return place;
  }
  put("box", "fill", 0, 0, 0, along, 1.1, across);
  sign(1.9, 0);
  return place;
}

const TABLE_EVERY = 2.2;
/** From above; for a walker it reaches the ceiling. */
export const PILLAR_HEIGHT = 4.5;

const SEAT_GAP = 0.62;
const ROW_GAP = 1.05;
const MOST_ROWS = 6;
/** Free floor kept between the last row and whatever is behind it, and around stalls and doors, in metres. */
const WAY_PAST = 3;

/**
 * Rows of chairs before a stage. They are not on the organizer's plan, so they only stand where nothing is lost by it:
 * on free floor, well away from stalls, doors and marked aisles, with a way past behind them.
 */
export function audience(scene: HallScene, element: SceneElement): { pieces: Piece[]; seats: Spot[] } {
  const pieces: Piece[] = [];
  const seats: Spot[] = [];
  const { side, free } = frontOf(scene, element);
  const [along, across] = side === "n" || side === "s" ? [element.width, element.depth] : [element.depth, element.width];
  if (along < 4) return { pieces, seats };
  const { spot } = builder({ x: element.x, z: element.z, yaw: element.rotationY + SIDE_FACING[side] }, pieces);
  const half = Math.min(8, Math.floor((along / 2 - 0.4) / SEAT_GAP));
  const kept = scene.elements.filter((other) => other !== element && other.type !== "label");
  const clear = ({ x, z }: Spot) =>
    Math.abs(x) < scene.width / 2 - 1 && Math.abs(z) < scene.depth / 2 - 1 &&
    !scene.booths.some((booth) => inside(booth, x, z, WAY_PAST - 0.5)) &&
    !kept.some((other) => inside(other, x, z, other.type === "aisle" ? 0.4 : other.type === "entrance" || other.type === "exit" ? WAY_PAST : 1.5));
  for (let row = 0; row < MOST_ROWS; row += 1) {
    const ahead = across / 2 + 2.2 + row * ROW_GAP;
    if (ahead - across / 2 + WAY_PAST > free + 0.5) break;
    for (let place = 0; place < half; place += 1) {
      for (const end of [-1, 1]) {
        // A way through the middle, and the seats turned to the stage.
        const at = spot(end * (0.55 + (place + 0.5) * SEAT_GAP), ahead, Math.PI);
        if (!clear(at)) continue;
        seats.push(at);
        chair(pieces, at);
      }
    }
  }
  return { pieces, seats };
}

function chair(pieces: Piece[], at: Spot) {
  const { put } = builder(at, pieces);
  put("box", "seat", 0, 0.42, 0, 0.44, 0.05, 0.44);
  put("box", "seat", 0, 0.56, -0.21, 0.44, 0.36, 0.04);
  for (const end of [-1, 1]) {
    put("box", "metal", end * 0.21, 0, 0.18, 0.025, 0.43, 0.025);
    put("box", "metal", end * 0.21, 0, -0.21, 0.025, 0.88, 0.025);
  }
}

/** How near a drawn way a chair may stand. */
const OFF_THE_WAY = 0.9;

/** Whether a spot is clear of a way drawn on the floor, so that nobody is led through a row of chairs. */
export function offTheWay({ x, z }: { x: number; z: number }, way: Array<{ x: number; z: number }>): boolean {
  return way.every((b, i) => {
    if (i === 0) return true;
    const a = way[i - 1];
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x - a.x - dx * t, z - a.z - dz * t) > OFF_THE_WAY;
  });
}

/** Some of the seats taken, the same ones each time. */
export function sitting(seats: Spot[], share: number): Person[] {
  return seats.flatMap(({ x, z, yaw }, i): Person[] => {
    const look = (i * 7919 + 13) % 997;
    return look / 997 < share ? [{ x, z, yaw, look, tall: 0.96 + (look % 7) * 0.012, pose: "sit" }] : [];
  });
}

/** The floor the thing stands on, for its soft shadow; null for what lies flat or hangs. */
export const standsOn = (piece: Piece): Placed | null => (piece.shape !== "mat" && piece.y - piece.height / 2 < 0.02 && piece.height > 0.02 ? piece : null);
