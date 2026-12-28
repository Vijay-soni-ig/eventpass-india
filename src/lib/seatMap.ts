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

/** "Stalls B12", or "Stalls B1-2" where the row's own name ends in a number. */
export const shortSeat = (seat: Pick<MapSeat, "section" | "row" | "number">) => `${seat.section} ${seat.row}${/\d$/.test(seat.row) ? "-" : ""}${seat.number}`;

/** "Row A seats 1, 2 and 3" style summary of chosen seats, in map order. */
export function describeChoice(seats: MapSeat[], selected: string[]): string {
  const chosen = seats.filter((seat) => selected.includes(seat.id));
  return chosen.map(shortSeat).join(", ");
}

/** "Stalls B1, Stalls B2", for any seats that have a name. */
export const seatRange = (seats: Array<Pick<MapSeat, "section" | "row" | "number">>) => seats.map(shortSeat).join(", ");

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

export interface MapPoint { x: number; y: number }

export const stageMiddle = (stage: StagePlace): MapPoint => ({ x: stage.stageX + stage.stageWidth / 2, y: stage.stageY + stage.stageHeight / 2 });

/**
 * The best `count` seats together for a buyer. When seats were already chosen (or lost to someone else) these are looked for
 * around them and at the same price first; otherwise as near the stage as there is room.
 */
export function bestSeats(seats: MapSeat[], count: number, stage: StagePlace, around: MapSeat[] = []): string[] {
  const type = around[0]?.ticketTypeId;
  if (type && around.every((seat) => seat.ticketTypeId === type && seat.x != null && seat.y != null)) {
    const middle = { x: around.reduce((sum, seat) => sum + seat.x!, 0) / around.length, y: around.reduce((sum, seat) => sum + seat.y!, 0) / around.length };
    const same = findSeatsTogether(seats.filter((seat) => seat.ticketTypeId === type), count, middle);
    if (same.length > 0) return same;
  }
  return findSeatsTogether(seats, count, stageMiddle(stage));
}

/**
 * Picks `count` seats side by side for a group: the free run nearest to `near`, with no gap in seat positions and all of
 * one ticket type. Without `near` (or for seats that have no place on the map) rows count from the first one, and the run
 * closest to the middle of its row wins. Seats with a limited view are only picked when no clear run is left. Returns an
 * empty list when no row has a long enough run.
 */
export function findSeatsTogether(seats: MapSeat[], count: number, near?: MapPoint): string[] {
  if (count < 1) return [];
  if (seats.some((seat) => seat.limitedView)) {
    const clear = runOfSeats(seats.map((seat) => (seat.limitedView && seat.state === "available" ? { ...seat, state: "blocked" as const } : seat)), count, near);
    if (clear.length > 0) return clear;
  }
  return runOfSeats(seats, count, near);
}

/** Wheelchair seats that come with a companion seat, and those companion seats, are kept for the people who need them. */
function reservedSeats(seats: MapSeat[]): Set<string> {
  const reserved = new Set<string>();
  for (const seat of seats) if (seat.companionOf) { reserved.add(seat.id); reserved.add(seat.companionOf); }
  return reserved;
}

/** The unbroken runs of free seats in one row, each of one ticket type. */
function freeRuns(row: MapSeat[], reserved: Set<string>): MapSeat[][] {
  const runs: MapSeat[][] = [];
  let last: MapSeat | null = null;
  for (const seat of row) {
    const free = seat.state === "available" && !reserved.has(seat.id);
    if (free && last && seat.position === last.position + 1 && seat.ticketTypeId === last.ticketTypeId) runs[runs.length - 1].push(seat);
    else if (free) runs.push([seat]);
    last = free ? seat : null;
  }
  return runs;
}

function runOfSeats(seats: MapSeat[], count: number, near?: MapPoint): string[] {
  const reserved = reservedSeats(seats);
  const nearest = near && seats.every((seat) => seat.x != null && seat.y != null) ? near : null;
  let best: { ids: string[]; distance: number } | null = null;
  for (const section of groupSeats(seats)) {
    for (const { seats: row } of section.rows) {
      const middle = (row.length - 1) / 2;
      const index = new Map(row.map((seat, i) => [seat.id, i]));
      for (const run of freeRuns(row, reserved)) {
        for (let start = 0; start + count <= run.length; start += 1) {
          const slice = run.slice(start, start + count);
          const average = (value: (seat: MapSeat) => number) => slice.reduce((sum, seat) => sum + value(seat), 0) / count;
          const distance = nearest ? Math.hypot(average((seat) => seat.x!) - nearest.x, average((seat) => seat.y!) - nearest.y) : Math.abs(average((seat) => index.get(seat.id)!) - middle);
          if (!best || distance < best.distance - 0.01) best = { ids: slice.map((seat) => seat.id), distance };
        }
      }
      if (best && !nearest) return best.ids;
    }
  }
  return best?.ids ?? [];
}

/** `count` free seats side by side that include this seat, as close around it as its row allows; empty when there is no room. */
export function seatsAround(seats: MapSeat[], seatId: string, count: number): string[] {
  const seat = seats.find((candidate) => candidate.id === seatId);
  if (!seat) return [];
  const row = seats.filter((candidate) => candidate.section === seat.section && candidate.row === seat.row).sort((a, b) => a.position - b.position);
  const run = freeRuns(row, reservedSeats(seats)).find((candidate) => candidate.includes(seat));
  if (!run || run.length < count) return [];
  const start = Math.min(run.indexOf(seat), run.length - count);
  return run.slice(start, start + count).map((candidate) => candidate.id);
}

/**
 * Who gets which of the chosen seats: a ticket whose own seat is among them keeps it, the others take the rest in the
 * order of the map. Null until there is a seat for every ticket.
 */
export function assignSeats(tickets: Array<{ id: string; seatId: string | null }>, seats: MapSeat[], chosen: string[]): Array<{ ticketId: string; seatId: string }> | null {
  if (chosen.length !== tickets.length) return null;
  const keeps = new Set(tickets.flatMap((ticket) => (ticket.seatId && chosen.includes(ticket.seatId) ? [ticket.seatId] : [])));
  const rest = seats.filter((seat) => chosen.includes(seat.id) && !keeps.has(seat.id)).map((seat) => seat.id);
  const moves = tickets.map((ticket) => ({ ticketId: ticket.id, seatId: ticket.seatId && keeps.has(ticket.seatId) ? ticket.seatId : rest.shift() }));
  return moves.every((move): move is { ticketId: string; seatId: string } => !!move.seatId) ? moves : null;
}

export interface SeatChoiceRules {
  /** The most seats of a ticket type one order can hold. */
  maxOf: (ticketTypeId: string) => number;
  typeName: (ticketTypeId: string) => string;
  /** How many seats the buyer said they want; a tap on another seat then moves the group. */
  want?: number | null;
  /** The buyer gets one seat only, so another tap changes the seat. */
  single?: boolean;
}

/** What one tap on a seat does to the choice, over every price of the hall. `notice` says what happened when it isn't plain to see. */
export function chooseSeat(seats: MapSeat[], selected: string[], seatId: string, rules: SeatChoiceRules): { selected: string[]; notice: string } {
  const seat = seats.find((candidate) => candidate.id === seatId);
  if (!seat) return { selected, notice: "" };
  const max = rules.maxOf(seat.ticketTypeId);
  if (selected.includes(seatId) || (seat.companionOf && !selected.includes(seat.companionOf))) return toggleSeatWithCompanion(seats, selected, seatId, Infinity);
  if (seat.state !== "available") return { selected, notice: "" };
  if (rules.single) return { selected: [seatId], notice: "" };

  let base = selected;
  let notice = "";
  const want = rules.want ?? null;
  if (want !== null && selected.length >= want) {
    const group = want <= max ? seatsAround(seats, seatId, want) : [];
    if (group.length > 0) return { selected: group, notice: want > 1 ? `Your ${want} seats moved to ${seat.section}, row ${seat.row}.` : "" };
    // No room for the whole group here: the seat chosen first makes way.
    const first = seats.find((candidate) => candidate.id === selected[0]);
    base = first ? toggleSeatWithCompanion(seats, selected, first.id, Infinity).selected : selected.slice(1);
    if (first && want > 1) notice = `There aren't ${want} free seats side by side here, so this seat replaced ${first.section}, row ${first.row}, seat ${first.number}.`;
  }
  const typeOf = new Map(seats.map((candidate) => [candidate.id, candidate.ticketTypeId]));
  const others = base.filter((id) => typeOf.get(id) !== seat.ticketTypeId);
  const same = base.filter((id) => typeOf.get(id) === seat.ticketTypeId);
  if (same.length >= max) return { selected, notice: `One order can hold ${max} ${rules.typeName(seat.ticketTypeId)} seat${max === 1 ? "" : "s"}. Take one off to choose another.` };
  const added = toggleSeatWithCompanion(seats, same, seatId, max);
  return { selected: [...others, ...added.selected], notice: [notice, added.notice].filter(Boolean).join(" ") };
}

/** The chosen seats that are still free, and the ones another buyer took. A companion seat goes with its wheelchair seat. */
export function dropTakenSeats(seats: MapSeat[], selected: string[]): { kept: string[]; lost: MapSeat[]; } {
  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  const gone = new Set(selected.filter((id) => byId.get(id)?.state !== "available"));
  if (gone.size === 0) return { kept: selected, lost: [] };
  const kept = selected.filter((id) => !gone.has(id) && !gone.has(byId.get(id)?.companionOf ?? ""));
  return { kept, lost: [...gone].flatMap((id) => byId.get(id) ?? []) };
}

/** Chosen seat ids by ticket type, which is how an order is made. */
export function seatsByType(seats: MapSeat[], selected: string[]): Record<string, string[]> {
  const typeOf = new Map(seats.map((seat) => [seat.id, seat.ticketTypeId]));
  const byType: Record<string, string[]> = {};
  for (const id of selected) { const type = typeOf.get(id); if (type) (byType[type] ??= []).push(id); }
  return byType;
}

const STATES = { a: "available", t: "taken", b: "blocked" } as const;

/** The same seats with fresh states ("a", "t" or "b" for each seat in order); the very same array when nothing changed. */
export function withSeatStates(seats: MapSeat[], letters: string): MapSeat[] {
  let changed = false;
  const next = seats.map((seat, i) => {
    const state = STATES[letters[i] as keyof typeof STATES] ?? seat.state;
    if (state === seat.state) return seat;
    changed = true;
    return { ...seat, state };
  });
  return changed ? next : seats;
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
  /** Buyers may keep seats for friends who each pay for their own. */
  friendBookingAllowed: boolean;
  /** Only the organizer gets these. */
  plan?: SeatingPlan | null;
  seatChangesAllowed?: boolean;
  seatChangeCutoffHours?: number;
}
export const DEFAULT_SEAT_LAYOUT: SeatLayout = {
  stageLabel: "Stage", stageX: 350, stageY: 20, stageWidth: 300, stageHeight: 60,
  seatViewEnabled: false, stageElevation: 1, stageWidthMetres: null, sectionHeights: {}, obstacles: [], photos: [], friendBookingAllowed: true,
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

/** The top of the seats under each section's name, which on a curved row is lower than the ends of the row. */
export function sectionNameTops(placed: PlacedSeat[], boxes: SectionBox[]): Map<string, number> {
  return new Map(boxes.map((box) => {
    const middle = (box.minX + box.maxX) / 2;
    const under = placed.filter((seat) => seat.section === box.section && seat.ticketTypeId === box.ticketTypeId && Math.abs(seat.px - middle) < 70);
    return [box.key, under.reduce((top, seat) => Math.min(top, seat.py - 16), under.length > 0 ? Infinity : box.minY)];
  }));
}

export interface RowName extends MapPoint { key: string; /** The section box it belongs to. */ section: string; row: string; end: "left" | "right" }

/** Where each row's name goes: beside its first and its last seat, unless another seat is in the way. */
export function rowNames(placed: PlacedSeat[]): RowName[] {
  const rows = new Map<string, { section: string; row: string; left: PlacedSeat; right: PlacedSeat }>();
  for (const seat of placed) {
    const section = `${seat.ticketTypeId}|${seat.section}`;
    const key = `${section}|${seat.row}`;
    const ends = rows.get(key);
    if (!ends) rows.set(key, { section, row: seat.row, left: seat, right: seat });
    else if (seat.px < ends.left.px) ends.left = seat;
    else if (seat.px > ends.right.px) ends.right = seat;
  }
  // Seats by the square of the map they are in, so a hall of thousands is quick to look through.
  const CELL = 40;
  const cells = new Map<string, PlacedSeat[]>();
  for (const seat of placed) {
    const key = `${Math.floor(seat.px / CELL)},${Math.floor(seat.py / CELL)}`;
    const cell = cells.get(key);
    if (cell) cell.push(seat); else cells.set(key, [seat]);
  }
  const taken = (x: number, y: number) => [-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) =>
    (cells.get(`${Math.floor(x / CELL) + dx},${Math.floor(y / CELL) + dy}`) ?? []).some((seat) => Math.abs(seat.px - x) < 20 && Math.abs(seat.py - y) < 20)));
  return [...rows].flatMap(([key, { section, row, left, right }]) => [
    { key: `${key}|left`, section, row, end: "left" as const, x: left.px - 20, y: left.py },
    { key: `${key}|right`, section, row, end: "right" as const, x: right.px + 20, y: right.py },
  ].filter(({ x, y, end }) => !taken(x + (end === "left" ? -6 : 6), y)));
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
