import type { HallObstacle, PlacedSeat, SeatLayout, SeatPhoto, SectionHeight } from "@/lib/seatMap";

/**
 * The hall in metres, worked out from the flat seat map and the organizer's heights: x goes right on the map, z goes down
 * on the map, y goes up. The 3D view draws this, and the view in words is told from it.
 */
export interface HallSeat {
  id: string;
  section: string;
  row: string;
  number: string;
  x: number;
  z: number;
  /** The floor under the seat, above the hall floor. */
  floor: number;
  /** Which way the seat faces, as a turn around y: 0 looks along -z, up the map. */
  yaw: number;
  /** 1 for the row nearest the stage in this section. */
  rowIndex: number;
  rowCount: number;
}

export interface HallStage {
  x: number;
  z: number;
  width: number;
  depth: number;
  elevation: number;
  isScreen: boolean;
  /** From the audience to the stage, a unit vector along x or z; null when the audience sits all around it. */
  front: { x: number; z: number } | null;
}

/** A pillar, rail or wall in metres; `yaw` turns it around y as three.js does. */
export interface HallThing { id: string; kind: HallObstacle["kind"]; x: number; z: number; width: number; depth: number; yaw: number; bottom: number; height: number }

export interface SeatHall {
  seats: HallSeat[];
  stage: HallStage;
  things: HallThing[];
  /** Metres per map unit. */
  scale: number;
  /** The organizer gave the stage's real width, so distances are not a guess. */
  measured: boolean;
  /** Space between two seats, and between two rows, as drawn. */
  seatGap: number;
  rowGap: number;
}

/** Eyes above the floor of a seated adult. */
export const EYE_ABOVE_FLOOR = 1.15;
/** Sections with a floor this high are balconies: a slab in the air, not a raised floor. */
export const BALCONY_FROM = 2;
/** What theatre seats usually take across a row; gives a hall without a measured stage its size. */
const USUAL_SEAT_GAP = 0.55;

/** A usual height for a section, by its name. */
export function suggestedHeight(section: string): SectionHeight {
  if (/balcon|gallery|circle|upper|tier|mezz/i.test(section)) return { floor: 4, step: 0.35 };
  if (/\bbox/i.test(section)) return { floor: 2.5, step: 0.2 };
  return { floor: 0, step: 0.1 };
}

/** What the organizer set for a section, else the usual height. */
export function heightOf(layout: Pick<SeatLayout, "sectionHeights">, section: string): SectionHeight {
  return Object.prototype.hasOwnProperty.call(layout.sectionHeights, section) ? layout.sectionHeights[section] : suggestedHeight(section);
}

const median = (values: number[]) => (values.length === 0 ? null : [...values].sort((a, b) => a - b)[values.length >> 1]);
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** The side of the stage the audience looks from. Null when a fair part of it sits behind or beside, as in the round. */
function frontOf(seats: Array<{ px: number; py: number }>, layout: SeatLayout): HallStage["front"] {
  const cx = layout.stageX + layout.stageWidth / 2;
  const cy = layout.stageY + layout.stageHeight / 2;
  const dx = cx - mean(seats.map((seat) => seat.px));
  const dy = cy - mean(seats.map((seat) => seat.py));
  const front = Math.abs(dx) > Math.abs(dy) ? { x: Math.sign(dx), z: 0 } : { x: 0, z: Math.sign(dy) || -1 };
  const behind = seats.filter((seat) => (seat.px - cx) * front.x + (seat.py - cy) * front.z > 0).length;
  return behind > seats.length * 0.05 ? null : front;
}

export function buildSeatHall(placed: PlacedSeat[], layout: SeatLayout): SeatHall | null {
  if (placed.length === 0) return null;
  const cx = layout.stageX + layout.stageWidth / 2;
  const cy = layout.stageY + layout.stageHeight / 2;

  // Ticket types can share a row (a dearer middle), so rows go by section name only.
  const sections = new Map<string, Map<string, PlacedSeat[]>>();
  for (const seat of placed) {
    const rows = sections.get(seat.section) ?? new Map<string, PlacedSeat[]>();
    rows.set(seat.row, [...(rows.get(seat.row) ?? []), seat]);
    sections.set(seat.section, rows);
  }

  const seatGaps: number[] = [];
  const rowGaps: number[] = [];
  const ordered = [...sections].map(([section, rows]) => {
    const byDistance = [...rows].map(([row, seats]) => {
      seats.sort((a, b) => a.position - b.position);
      for (let i = 1; i < seats.length; i += 1) {
        if (seats[i].position - seats[i - 1].position === 1) seatGaps.push(Math.hypot(seats[i].px - seats[i - 1].px, seats[i].py - seats[i - 1].py));
      }
      return { row, seats, distance: mean(seats.map((seat) => Math.hypot(seat.px - cx, seat.py - cy))) };
    }).sort((a, b) => a.distance - b.distance);
    for (let i = 1; i < byDistance.length; i += 1) {
      const [a, b] = [byDistance[i - 1].seats, byDistance[i].seats];
      const from = a[a.length >> 1];
      rowGaps.push(Math.min(...b.map((seat) => Math.hypot(seat.px - from.px, seat.py - from.py))));
    }
    return { section, rows: byDistance };
  });

  const seatUnits = median(seatGaps) || 36;
  const longSide = Math.max(layout.stageWidth, layout.stageHeight);
  const measured = layout.stageWidthMetres !== null;
  const scale = layout.stageWidthMetres !== null ? layout.stageWidthMetres / longSide : USUAL_SEAT_GAP / seatUnits;

  const seats: HallSeat[] = [];
  for (const { section, rows } of ordered) {
    const height = heightOf(layout, section);
    rows.forEach(({ row, seats: inRow }, index) => {
      inRow.forEach((seat, i) => {
        // A seat faces square to its row, on the side where the stage is.
        const a = inRow[Math.max(0, i - 1)];
        const b = inRow[Math.min(inRow.length - 1, i + 1)];
        const toStage = { x: cx - seat.px, z: cy - seat.py };
        let face = { x: -(b.py - a.py), z: b.px - a.px };
        if (a === b || (face.x === 0 && face.z === 0)) face = toStage;
        else if (face.x * toStage.x + face.z * toStage.z < 0) face = { x: -face.x, z: -face.z };
        seats.push({
          id: seat.id, section, row, number: seat.number,
          x: (seat.px - cx) * scale, z: (seat.py - cy) * scale,
          floor: height.floor + index * height.step,
          yaw: Math.atan2(-face.x, -face.z),
          rowIndex: index + 1, rowCount: rows.length,
        });
      });
    });
  }

  return {
    seats,
    stage: {
      x: 0, z: 0, width: layout.stageWidth * scale, depth: layout.stageHeight * scale,
      elevation: layout.stageElevation, isScreen: /screen|cinema/i.test(layout.stageLabel), front: frontOf(placed, layout),
    },
    things: layout.obstacles.map((thing) => ({
      id: thing.id, kind: thing.kind, x: (thing.x - cx) * scale, z: (thing.y - cy) * scale, width: thing.width * scale, depth: thing.depth * scale,
      yaw: (-thing.turn * Math.PI) / 180, bottom: thing.bottom, height: thing.height,
    })),
    scale,
    measured,
    seatGap: seatUnits * scale,
    rowGap: (median(rowGaps) || 44) * scale,
  };
}

/** Where a screen hangs: across the stage, its lower edge a little above the stage floor. */
export function screenSize(stage: HallStage): { width: number; height: number; bottom: number } {
  const width = stage.front && stage.front.x !== 0 ? stage.depth : stage.width;
  return { width, height: width * 0.45, bottom: stage.elevation + 0.6 };
}

/** What a person in the seat looks at: the middle of the screen, or a performer in the middle of the stage. */
export function lookPoint(stage: HallStage): { x: number; y: number; z: number } {
  if (!stage.isScreen) return { x: stage.x, y: stage.elevation + 1.3, z: stage.z };
  const { height, bottom } = screenSize(stage);
  return { x: stage.x, y: bottom + height / 2, z: stage.z };
}

/** From the seat's eyes to the middle of the stage: turn around y (0 looks along -z) and tilt, in radians. */
export function lookFrom(seat: HallSeat, stage: HallStage): { yaw: number; pitch: number } {
  const at = lookPoint(stage);
  const dx = at.x - seat.x;
  const dz = at.z - seat.z;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(at.y - (seat.floor + EYE_ABOVE_FLOOR), Math.hypot(dx, dz)) };
}

/** Metres over the floor from the seat to the nearest edge of the stage. */
export function distanceToStage(seat: HallSeat, stage: HallStage): number {
  const dx = Math.max(Math.abs(seat.x - stage.x) - stage.width / 2, 0);
  const dz = Math.max(Math.abs(seat.z - stage.z) - stage.depth / 2, 0);
  return Math.hypot(dx, dz);
}

/** Which side the seat is on, as its owner sees the stage. */
function sideOf(seat: HallSeat, stage: HallStage): string | null {
  if (!stage.front) return null;
  // Right of someone looking along `front`.
  const right = { x: -stage.front.z, z: stage.front.x };
  const across = (seat.x - stage.x) * right.x + (seat.z - stage.z) * right.z;
  const half = (stage.front.x !== 0 ? stage.depth : stage.width) / 2;
  const what = stage.isScreen ? "screen" : "stage";
  if (Math.abs(across) <= half / 3) return `in front of the middle of the ${what}`;
  const side = across > 0 ? "right" : "left";
  return Math.abs(across) <= half ? `in front of the ${side} part of the ${what}` : `to the ${side} of the ${what}`;
}

interface Point { x: number; y: number; z: number }

/** Whether the straight line between two points goes through a thing. Someone standing inside it looks out of it. */
function crosses(from: Point, to: Point, thing: HallThing): boolean {
  const [cos, sin] = [Math.cos(thing.yaw), Math.sin(thing.yaw)];
  const local = (point: Point) => {
    const [dx, dz] = [point.x - thing.x, point.z - thing.z];
    return [dx * cos - dz * sin, point.y - thing.bottom - thing.height / 2, dx * sin + dz * cos];
  };
  const [a, b] = [local(from), local(to)];
  const half = [thing.width / 2, thing.height / 2, thing.depth / 2];
  if (a.every((value, i) => Math.abs(value) <= half[i])) return false;
  let [enter, leave] = [0, 1];
  for (let i = 0; i < 3; i += 1) {
    const step = b[i] - a[i];
    if (Math.abs(step) < 1e-9) {
      if (Math.abs(a[i]) > half[i]) return false;
      continue;
    }
    const [near, far] = [(-half[i] - a[i]) / step, (half[i] - a[i]) / step];
    enter = Math.max(enter, Math.min(near, far));
    leave = Math.min(leave, Math.max(near, far));
  }
  return enter < leave;
}

/** Places across the stage a person wants to see, as shares of its width from the middle. */
const LOOKS_AT = [0, ...Array.from({ length: 12 }, (_, i) => (i + 1) * 0.036).flatMap((at) => [-at, at])];

export interface HiddenView {
  /** How much of the stage is hidden, from 0 to 1. */
  share: number;
  middle: boolean;
  kinds: HallObstacle["kind"][];
}

/** What pillars, rails and walls hide of the stage from this seat. */
export function hiddenFrom(hall: SeatHall, seat: HallSeat): HiddenView {
  if (hall.things.length === 0) return { share: 0, middle: false, kinds: [] };
  const { stage } = hall;
  const eyes = { x: seat.x, y: seat.floor + EYE_ABOVE_FLOOR, z: seat.z };
  const middle = lookPoint(stage);
  let [ax, az, wide] = [1, 0, stage.width];
  if (stage.front) {
    if (stage.front.x !== 0) [ax, az, wide] = [0, 1, stage.depth];
  } else {
    // With people all around, "across" is seen from this seat.
    const away = Math.hypot(middle.x - eyes.x, middle.z - eyes.z) || 1;
    [ax, az, wide] = [-(middle.z - eyes.z) / away, (middle.x - eyes.x) / away, Math.min(stage.width, stage.depth)];
  }
  const kinds = new Set<HallObstacle["kind"]>();
  const hidden = LOOKS_AT.map((at) => {
    const target = { x: middle.x + ax * wide * at, y: middle.y, z: middle.z + az * wide * at };
    const inTheWay = hall.things.filter((thing) => crosses(eyes, target, thing));
    inTheWay.forEach((thing) => kinds.add(thing.kind));
    return inTheWay.length > 0;
  });
  return { share: hidden.filter(Boolean).length / LOOKS_AT.length, middle: hidden[0], kinds: [...kinds] };
}

/** Enough is hidden that a buyer has to know before paying. */
export const isLimited = (view: HiddenView): boolean => view.middle || view.share >= 0.4;

const THING_NAMES: Record<HallObstacle["kind"], string> = { pillar: "a pillar", rail: "a rail", wall: "a wall" };

function hiddenInWords(view: HiddenView, what: string): string | null {
  if (view.share === 0) return null;
  const names = view.kinds.map((kind) => THING_NAMES[kind]);
  const things = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const part = view.share === 1 ? `the ${what}` : view.middle ? `the middle of the ${what}` : `a part of the ${what}`;
  return `${things[0].toUpperCase()}${things.slice(1)} ${names.length > 1 ? "hide" : "hides"} ${part} from here.`;
}

/** The real photo that shows the most of what this seat sees: from its own row, else the nearest row, else its section. */
export function photoForSeat(photos: SeatPhoto[], hall: SeatHall, seat: HallSeat): { photo: SeatPhoto; words: string } | null {
  const rowIndex = new Map(hall.seats.filter((other) => other.section === seat.section).map((other) => [other.row, other.rowIndex]));
  const own = photos.filter((photo) => photo.section === seat.section);
  const byRow = own.flatMap((photo) => {
    const index = photo.row === null ? undefined : rowIndex.get(photo.row);
    return index === undefined ? [] : [{ photo, away: Math.abs(index - seat.rowIndex) }];
  }).sort((a, b) => a.away - b.away);
  if (byRow[0]?.away === 0) return { photo: byRow[0].photo, words: `A photo taken from your row, row ${seat.row}. Your own seat can be more to the left or right.` };
  if (byRow[0]) return { photo: byRow[0].photo, words: `A photo taken from row ${byRow[0].photo.row} in ${seat.section}. You sit in row ${seat.row}.` };
  const anywhere = own.find((photo) => photo.row === null);
  return anywhere ? { photo: anywhere, words: `A photo taken from ${seat.section}. Your own seat can be nearer, farther or more to one side.` } : null;
}

const SIZES_IN_METRES: Record<HallObstacle["kind"], { width: number; depth: number; height: number }> = {
  pillar: { width: 0.5, depth: 0.5, height: 6 },
  rail: { width: 4, depth: 0.1, height: 0.9 },
  wall: { width: 4, depth: 0.2, height: 3 },
};
const onMap = (value: number) => Math.round(value * 10) / 10;

/** A new pillar or wall, between the stage and the middle of the audience, ready to be put in its place. */
export function newObstacle(id: string, kind: HallObstacle["kind"], hall: SeatHall, layout: SeatLayout): HallObstacle {
  const size = SIZES_IN_METRES[kind];
  const [x, z] = [mean(hall.seats.map((seat) => seat.x)) / 2, mean(hall.seats.map((seat) => seat.z)) / 2];
  // Beside what was added before, so that nothing hides under it.
  const aside = layout.obstacles.filter((other) => other.kind !== "rail").length * 60;
  return {
    id, kind, x: onMap(aside + layout.stageX + layout.stageWidth / 2 + x / hall.scale), y: onMap(layout.stageY + layout.stageHeight / 2 + z / hall.scale),
    width: onMap(size.width / hall.scale), depth: onMap(Math.max(size.depth / hall.scale, 6)), turn: 0, bottom: 0, height: size.height,
  };
}

/** From a rail to the seats behind it, in metres. */
const RAIL_BEFORE_SEATS = 0.6;
/** A bent row gets a rail in straight pieces; this far from the seats (in metres) a piece is split. */
const RAIL_BEND = 0.3;
const RAIL_PIECES = 3;

/** The rail or balcony front along the first row of a section, at that section's height. */
export function railBefore(section: string, hall: SeatHall, layout: SeatLayout, newId: () => string): HallObstacle[] {
  const row = hall.seats.filter((seat) => seat.section === section && seat.rowIndex === 1);
  if (row.length === 0) return [];
  const pieces: HallObstacle[] = [];
  const add = (seats: HallSeat[], splits: number) => {
    const [first, last] = [seats[0], seats[seats.length - 1]];
    const length = Math.hypot(last.x - first.x, last.z - first.z);
    const [ux, uz] = length > 0 ? [(last.x - first.x) / length, (last.z - first.z) / length] : [Math.cos(-first.yaw), Math.sin(-first.yaw)];
    const bend = Math.max(...seats.map((seat) => Math.abs((seat.x - first.x) * uz - (seat.z - first.z) * ux)));
    if (bend > RAIL_BEND && splits > 0 && seats.length >= 4) {
      const middle = seats.length >> 1;
      add(seats.slice(0, middle + 1), splits - 1);
      add(seats.slice(middle), splits - 1);
      return;
    }
    // Towards the stage, square to the row.
    const centre = { x: (first.x + last.x) / 2, z: (first.z + last.z) / 2 };
    const side = uz * -centre.x + -ux * -centre.z >= 0 ? 1 : -1;
    const forward = RAIL_BEFORE_SEATS + (seats.length > 2 ? Math.max(0, ...seats.map((seat) => ((seat.x - first.x) * uz - (seat.z - first.z) * ux) * side)) : 0);
    const turn = (Math.atan2(uz, ux) * 180) / Math.PI;
    pieces.push({
      id: newId(), kind: "rail",
      x: onMap(layout.stageX + layout.stageWidth / 2 + (centre.x + uz * side * forward) / hall.scale),
      y: onMap(layout.stageY + layout.stageHeight / 2 + (centre.z - ux * side * forward) / hall.scale),
      width: onMap((length + hall.seatGap) / hall.scale), depth: onMap(Math.max(SIZES_IN_METRES.rail.depth / hall.scale, 6)),
      turn: onMap(turn), bottom: first.floor, height: SIZES_IN_METRES.rail.height,
    });
  };
  add(row, RAIL_PIECES);
  return pieces;
}

const inMetres = (value: number) => (value < 10 ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value)));

/** The view from a seat in words, for everyone who cannot see the picture. */
export function describeSeatView(hall: SeatHall, seat: HallSeat): string[] {
  const lines: string[] = [];
  lines.push(seat.rowCount === 1 ? `Row ${seat.row} is the only row of ${seat.section}.` : `Row ${seat.rowIndex} of ${seat.rowCount} in ${seat.section}, counted from the ${hall.stage.isScreen ? "screen" : "stage"}.`);
  const side = sideOf(seat, hall.stage);
  if (side) lines.push(`You sit ${side}, as you look at it.`);
  if (hall.measured) lines.push(`About ${inMetres(distanceToStage(seat, hall.stage))} m from the ${hall.stage.isScreen ? "screen" : "stage"}.`);
  if (seat.floor >= 0.5) lines.push(`About ${inMetres(seat.floor)} m above the hall floor.`);
  const hidden = hiddenInWords(hiddenFrom(hall, seat), hall.stage.isScreen ? "screen" : "stage");
  if (hidden) lines.push(hidden);
  return lines;
}
