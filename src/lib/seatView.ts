import type { PlacedSeat, SeatLayout, SectionHeight } from "@/lib/seatMap";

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

export interface SeatHall {
  seats: HallSeat[];
  stage: HallStage;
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
  if (/balcon|gallery|circle|upper|tier/i.test(section)) return { floor: 4, step: 0.35 };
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

const inMetres = (value: number) => (value < 10 ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value)));

/** The view from a seat in words, for everyone who cannot see the picture. */
export function describeSeatView(hall: SeatHall, seat: HallSeat): string[] {
  const lines: string[] = [];
  lines.push(seat.rowCount === 1 ? `Row ${seat.row} is the only row of ${seat.section}.` : `Row ${seat.rowIndex} of ${seat.rowCount} in ${seat.section}, counted from the ${hall.stage.isScreen ? "screen" : "stage"}.`);
  const side = sideOf(seat, hall.stage);
  if (side) lines.push(`You sit ${side}, as you look at it.`);
  if (hall.measured) lines.push(`About ${inMetres(distanceToStage(seat, hall.stage))} m from the ${hall.stage.isScreen ? "screen" : "stage"}.`);
  if (seat.floor >= 0.5) lines.push(`About ${inMetres(seat.floor)} m above the hall floor.`);
  return lines;
}
