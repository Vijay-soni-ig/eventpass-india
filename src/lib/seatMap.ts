/** One seat as the public seat map returns it. */
export interface MapSeat {
  id: string;
  ticketTypeId: string;
  section: string;
  row: string;
  number: string;
  position: number;
  /** Place on the hall map; missing for seats laid out before the map existed. */
  x?: number | null;
  y?: number | null;
  accessible: boolean;
  /** Set on a companion seat: the id of the wheelchair seat it sits beside. */
  companionOf?: string | null;
  /** Something is in the way of the stage; the buyer is told. */
  limitedView?: boolean;
  state: "available" | "taken" | "blocked";
}

export interface SeatRowGroup { row: string; seats: MapSeat[] }
export interface SeatSectionGroup { section: string; rows: SeatRowGroup[] }

/** Seats grouped by section and row, in the order the server sends them (section, row, position). */
export function groupSeats(seats: MapSeat[]): SeatSectionGroup[] {
  const sections: SeatSectionGroup[] = [];
  for (const seat of seats) {
    let section = sections.find((candidate) => candidate.section === seat.section);
    if (!section) { section = { section: seat.section, rows: [] }; sections.push(section); }
    let row = section.rows.find((candidate) => candidate.row === seat.row);
    if (!row) { row = { row: seat.row, seats: [] }; section.rows.push(row); }
    row.seats.push(seat);
  }
  for (const section of sections) for (const row of section.rows) row.seats.sort((a, b) => a.position - b.position);
  return sections;
}

/** Adds or removes one seat from the visitor's choice; a full choice ignores a further seat. */
export function toggleSeat(selected: string[], seatId: string, max: number): string[] {
  if (selected.includes(seatId)) return selected.filter((id) => id !== seatId);
  if (selected.length >= max) return selected;
  return [...selected, seatId];
}

/** What a screen reader hears for one seat. */
export function seatAriaLabel(seat: MapSeat, selected: boolean): string {
  const status = selected ? "selected" : seat.state === "available" ? "available" : seat.state === "blocked" ? "not on sale" : "taken";
  return `${seat.section}, row ${seat.row}, seat ${seat.number}${seat.accessible ? ", accessible" : ""}${seat.companionOf ? ", companion seat" : ""}${seat.limitedView ? ", limited view" : ""}, ${status}`;
}

/** "Row A seats 1, 2 and 3" style summary of chosen seats, in map order. */
export function describeChoice(seats: MapSeat[], selected: string[]): string {
  const chosen = seats.filter((seat) => selected.includes(seat.id));
  return chosen.map((seat) => `${seat.section} ${seat.row}${seat.number}`).join(", ");
}

/** "A:10, B:10, C:12" into rows of seats. Row names are up to 8 characters; each row holds 1 to 200 seats. */
export function parseRowSpecs(text: string): { rows: Array<{ row: string; count: number }>; error: string | null } {
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return { rows: [], error: "Add at least one row, for example A:10" };
  const rows: Array<{ row: string; count: number }> = [];
  for (const part of parts) {
    const match = /^([^:\s]{1,8})\s*:\s*(\d{1,3})$/.exec(part);
    if (!match) return { rows: [], error: `"${part}" is not a row. Write it like A:10 (row name, colon, number of seats).` };
    const count = Number(match[2]);
    if (count < 1 || count > 200) return { rows: [], error: `Row ${match[1]} needs between 1 and 200 seats.` };
    if (rows.some((existing) => existing.row.toLowerCase() === match[1].toLowerCase())) return { rows: [], error: `Row ${match[1]} is listed twice.` };
    rows.push({ row: match[1], count });
  }
  return { rows, error: null };
}

/**
 * Picks `count` seats side by side for a group. Looks for the nearest row to the front (rows are in map order, the
 * first row is nearest the stage), an unbroken run of available seats with no gap in seat positions, and within a
 * row the run closest to the middle. Seats with a limited view are only picked when no clear run is left. Returns an
 * empty list when no row has a long enough run.
 */
export function findSeatsTogether(seats: MapSeat[], count: number): string[] {
  if (count < 1) return [];
  if (seats.some((seat) => seat.limitedView)) {
    const clear = runOfSeats(seats.map((seat) => (seat.limitedView && seat.state === "available" ? { ...seat, state: "blocked" as const } : seat)), count);
    if (clear.length > 0) return clear;
  }
  return runOfSeats(seats, count);
}

function runOfSeats(seats: MapSeat[], count: number): string[] {
  // Wheelchair seats that come with a companion seat, and those companion seats, are kept for the people who need them.
  const reserved = new Set<string>();
  for (const seat of seats) if (seat.companionOf) { reserved.add(seat.id); reserved.add(seat.companionOf); }
  const pool = seats.map((seat) => (reserved.has(seat.id) && seat.state === "available" ? { ...seat, state: "blocked" as const } : seat));
  for (const section of groupSeats(pool)) {
    for (const row of section.rows) {
      const runs: MapSeat[][] = [];
      let run: MapSeat[] = [];
      for (const seat of row.seats) {
        const connected = run.length > 0 && seat.position === run[run.length - 1].position + 1;
        if (seat.state === "available") {
          if (run.length > 0 && !connected) { runs.push(run); run = []; }
          run.push(seat);
        } else if (run.length > 0) { runs.push(run); run = []; }
      }
      if (run.length > 0) runs.push(run);
      const middle = (row.seats.length - 1) / 2;
      let best: { ids: string[]; distance: number } | null = null;
      for (const candidate of runs) {
        for (let start = 0; start + count <= candidate.length; start += 1) {
          const slice = candidate.slice(start, start + count);
          const centre = slice.reduce((sum, seat) => sum + row.seats.indexOf(seat), 0) / count;
          const distance = Math.abs(centre - middle);
          if (!best || distance < best.distance) best = { ids: slice.map((seat) => seat.id), distance };
        }
      }
      if (best) return best.ids;
    }
  }
  return [];
}

/** The stage (or screen) drawn at the front of the hall. */
export interface StagePlace { stageLabel: string; stageX: number; stageY: number; stageWidth: number; stageHeight: number }

/** Heights of a section in metres: the floor of its row nearest the stage, and the rise of each row behind it. */
export interface SectionHeight { floor: number; step: number }

/** The hall's own seating plan, under the seats on the organizer's map. */
export interface SeatingPlan { url: string; x: number; y: number; width: number; /** Width divided by height. */ aspect: number; opacity: number }

/** Something that can stand between a seat and the stage: its middle and size on the map, turned clockwise in degrees, its heights in metres. */
export interface HallObstacle { id: string; kind: "pillar" | "rail" | "wall"; x: number; y: number; width: number; depth: number; turn: number; bottom: number; height: number }

/** A real photo of the stage, taken from a row, or from somewhere in the section when no row is named. */
export interface SeatPhoto { id: string; section: string; row: string | null; url: string; aspect: number }

const OBSTACLE_NAMES = { pillar: "Pillar", rail: "Rail", wall: "Wall" } as const;

/** "Pillar 2": the kind, counted in the order they were added. */
export function obstacleNames(obstacles: HallObstacle[]): Map<string, string> {
  const counts = { pillar: 0, rail: 0, wall: 0 };
  return new Map(obstacles.map(({ id, kind }) => { counts[kind] += 1; return [id, `${OBSTACLE_NAMES[kind]} ${counts[kind]}`]; }));
}

export interface SeatLayout extends StagePlace {
  /** Visitors can look at the stage from a seat. */
  seatViewEnabled: boolean;
  /** Metres from the hall floor to the stage floor. */
  stageElevation: number;
  /** The real length of the stage's longer side; gives the map its scale. */
  stageWidthMetres: number | null;
  sectionHeights: Record<string, SectionHeight>;
  obstacles: HallObstacle[];
  photos: SeatPhoto[];
  /** Only the organizer gets this. */
  plan?: SeatingPlan | null;
}
export const DEFAULT_SEAT_LAYOUT: SeatLayout = {
  stageLabel: "Stage", stageX: 350, stageY: 20, stageWidth: 300, stageHeight: 60,
  seatViewEnabled: false, stageElevation: 1, stageWidthMetres: null, sectionHeights: {}, obstacles: [], photos: [],
};

export interface PlacedSeat extends MapSeat { px: number; py: number }

const FALLBACK_SEAT_GAP = 36;
const FALLBACK_ROW_GAP = 44;

/**
 * Where each seat is drawn. Seats with a saved place keep it. Older seats without one are laid out as plain rows,
 * one section under the other below the stage, so every seat can still be seen and chosen.
 */
export function placeSeats(seats: MapSeat[], layout: SeatLayout = DEFAULT_SEAT_LAYOUT): PlacedSeat[] {
  const placed: PlacedSeat[] = [];
  let top = layout.stageY + layout.stageHeight + 80;
  for (const section of groupSeats(seats)) {
    const missing = section.rows.some((row) => row.seats.some((seat) => seat.x == null || seat.y == null));
    section.rows.forEach((row, rowIndex) => {
      for (const seat of row.seats) {
        if (seat.x != null && seat.y != null) placed.push({ ...seat, px: seat.x, py: seat.y });
        else placed.push({ ...seat, px: 60 + seat.position * FALLBACK_SEAT_GAP, py: top + rowIndex * FALLBACK_ROW_GAP });
      }
    });
    if (missing) top += section.rows.length * FALLBACK_ROW_GAP + 70;
  }
  return placed;
}

export interface Box { minX: number; minY: number; maxX: number; maxY: number }

export function mapBounds(placed: PlacedSeat[], layout: SeatLayout = DEFAULT_SEAT_LAYOUT): Box {
  const box: Box = { minX: layout.stageX, minY: layout.stageY, maxX: layout.stageX + layout.stageWidth, maxY: layout.stageY + layout.stageHeight };
  if (layout.plan) {
    const { x, y, width, aspect } = layout.plan;
    box.minX = Math.min(box.minX, x);
    box.minY = Math.min(box.minY, y);
    box.maxX = Math.max(box.maxX, x + width);
    box.maxY = Math.max(box.maxY, y + width / aspect);
  }
  for (const { x, y, width, depth } of layout.obstacles) {
    const reach = Math.hypot(width, depth) / 2;
    box.minX = Math.min(box.minX, x - reach);
    box.minY = Math.min(box.minY, y - reach);
    box.maxX = Math.max(box.maxX, x + reach);
    box.maxY = Math.max(box.maxY, y + reach);
  }
  for (const seat of placed) {
    box.minX = Math.min(box.minX, seat.px - 16);
    box.maxX = Math.max(box.maxX, seat.px + 16);
    box.minY = Math.min(box.minY, seat.py - 40);
    box.maxY = Math.max(box.maxY, seat.py + 16);
  }
  return box;
}

export interface ViewState { scale: number; tx: number; ty: number }
export const MIN_SCALE = 0.15;
export const MAX_SCALE = 4;

/** The view that shows the whole map in a box of the given size, never zoomed in past 1.4 times. */
export function fitView(box: Box, width: number, height: number, padding = 24): ViewState {
  const w = Math.max(box.maxX - box.minX, 1);
  const h = Math.max(box.maxY - box.minY, 1);
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min((width - padding * 2) / w, (height - padding * 2) / h, 1.4)));
  return { scale, tx: (width - w * scale) / 2 - box.minX * scale, ty: (height - h * scale) / 2 - box.minY * scale };
}

/** Zooms by `factor` keeping the point (cx, cy) of the screen where it is. */
export function zoomAt(view: ViewState, factor: number, cx: number, cy: number): ViewState {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
  const ratio = scale / view.scale;
  return { scale, tx: cx - (cx - view.tx) * ratio, ty: cy - (cy - view.ty) * ratio };
}

export interface SectionBox extends Box { key: string; section: string; ticketTypeId: string }

/** A box around each section (per ticket type), for its label and for dragging it as a whole. */
export function sectionBoxes(placed: PlacedSeat[]): SectionBox[] {
  const boxes = new Map<string, SectionBox>();
  for (const seat of placed) {
    const key = `${seat.ticketTypeId}|${seat.section}`;
    const box = boxes.get(key);
    if (!box) boxes.set(key, { key, section: seat.section, ticketTypeId: seat.ticketTypeId, minX: seat.px - 16, maxX: seat.px + 16, minY: seat.py - 16, maxY: seat.py + 16 });
    else { box.minX = Math.min(box.minX, seat.px - 16); box.maxX = Math.max(box.maxX, seat.px + 16); box.minY = Math.min(box.minY, seat.py - 16); box.maxY = Math.max(box.maxY, seat.py + 16); }
  }
  return [...boxes.values()];
}

/**
 * Adds or removes one seat, keeping wheelchair seats and their companion seats together. Choosing a wheelchair seat
 * also takes the free companion seat beside it when there is room; taking the wheelchair seat off takes its companion
 * off too; a companion seat can only be chosen once its wheelchair seat is. `notice` says what was done, if anything.
 */
export function toggleSeatWithCompanion(seats: MapSeat[], selected: string[], seatId: string, max: number): { selected: string[]; notice: string } {
  const seat = seats.find((candidate) => candidate.id === seatId);
  if (!seat) return { selected, notice: "" };
  const companions = seats.filter((candidate) => candidate.companionOf === seat.id);
  if (selected.includes(seatId)) {
    const dropped = new Set([seatId, ...companions.map((companion) => companion.id)]);
    return { selected: selected.filter((id) => !dropped.has(id)), notice: "" };
  }
  if (seat.companionOf && !selected.includes(seat.companionOf)) {
    return { selected, notice: "A companion seat is sold with the wheelchair seat beside it. Choose the wheelchair seat first." };
  }
  if (selected.length >= max) return { selected, notice: "" };
  const next = [...selected, seatId];
  const free = companions.filter((companion) => companion.state === "available");
  const room = max - next.length;
  const added = free.slice(0, Math.max(room, 0));
  if (free.length === 0) return { selected: next, notice: "" };
  if (added.length < free.length) return { selected: next, notice: "There is a companion seat beside this wheelchair seat. Allow one more seat per order to add it." };
  return { selected: [...next, ...added.map((companion) => companion.id)], notice: "We also added the companion seat beside it." };
}
