import type { SeatLayout } from "@/lib/seatMap";
import { seatsIn, seatTotal, type FoundPlan, type FoundRow, type FoundSeat } from "./types";

/** What the organizer changes on the plan that was read, and how the result goes onto the hall map. No browser needed. */

/** The seats of a new hall are drawn this far apart, as when a section is added by hand. */
const SEAT_GAP = 36;
/** Seats are drawn 28 high, so rows closer than this would touch. */
const MIN_ROW_GAP = 30;
/** From the last row that is there to the first of the next floor. */
const BEHIND = 90;
/** The server takes places up to 10000. */
const MAX_EXTENT = 9000;
export const MAX_HALL_SEATS = 5000;

/** Sections in the order they were found. */
export const sectionsOf = (rows: FoundRow[]): string[] => [...new Set(rows.map((row) => row.section))];

export const renameSection = (rows: FoundRow[], from: string, to: string): FoundRow[] =>
  rows.map((row) => (row.section === from ? { ...row, section: to } : row));

export const renameRow = (rows: FoundRow[], id: string, name: string): FoundRow[] =>
  rows.map((row) => (row.id === id ? { ...row, row: name, named: true } : row));

export const moveRows = (rows: FoundRow[], ids: Set<string>, section: string): FoundRow[] =>
  rows.map((row) => (ids.has(row.id) ? { ...row, section } : row));

export const dropRows = (rows: FoundRow[], ids: Set<string>): FoundRow[] => rows.filter((row) => !ids.has(row.id));

export type RowEnd = "left" | "right";

/** Rows are kept in either direction; left is what is left on the plan (the upper end of a row that runs down it). */
function startsLeft(row: FoundRow): boolean {
  const seats = row.parts.flat();
  const [first, last] = [seats[0], seats[seats.length - 1]];
  return Math.abs(last.x - first.x) >= Math.abs(last.y - first.y) ? first.x <= last.x : first.y <= last.y;
}

/** Counts every chosen row 1, 2, 3 … from one side. */
export function countFrom(rows: FoundRow[], ids: Set<string>, side: RowEnd): FoundRow[] {
  return rows.map((row) => {
    if (!ids.has(row.id)) return row;
    const total = seatsIn(row);
    const forward = startsLeft(row) === (side === "left");
    let at = 0;
    const parts = row.parts.map((part) => part.map((seat) => { at += 1; return { ...seat, number: String(forward ? at : total + 1 - at) }; }));
    return { ...row, parts, numbered: true };
  });
}

/** One more seat at an end of the row: as far from the last one as the others, with the next number. */
function addSeat(row: FoundRow, atStart: boolean, gap: number): FoundRow {
  const parts = row.parts.map((part) => [...part]);
  const part = atStart ? parts[0] : parts[parts.length - 1];
  const [end, next] = atStart ? [part[0], part[1]] : [part[part.length - 1], part[part.length - 2]];
  const seats = parts.flat();
  const beside = next ?? { x: end.x + (atStart ? gap : -gap), y: end.y, number: "" };
  const step = next && /^\d+$/.test(end.number) && /^\d+$/.test(next.number) ? Number(end.number) - Number(next.number) : 1;
  const numbers = seats.map((seat) => Number(seat.number)).filter(Number.isInteger);
  let number = Number(end.number) + step;
  // Before seat 1 there is no number; the new seat then gets the first free one after the highest.
  if (!Number.isInteger(number) || number < 1 || numbers.includes(number)) number = Math.max(0, ...numbers) + 1;
  const seat: FoundSeat = { number: String(number), x: 2 * end.x - beside.x, y: 2 * end.y - beside.y };
  if (atStart) part.unshift(seat);
  else part.push(seat);
  return { ...row, parts };
}

function takeSeat(row: FoundRow, atStart: boolean): FoundRow {
  if (seatsIn(row) <= 1) return row;
  const parts = row.parts.map((part) => [...part]);
  if (atStart) parts[0].shift();
  else parts[parts.length - 1].pop();
  return { ...row, parts: parts.filter((part) => part.length > 0) };
}

export function changeEnds(rows: FoundRow[], ids: Set<string>, side: RowEnd, change: "add" | "take", gap: number): FoundRow[] {
  return rows.map((row) => {
    if (!ids.has(row.id)) return row;
    const atStart = startsLeft(row) === (side === "left");
    return change === "add" ? addSeat(row, atStart, gap) : takeSeat(row, atStart);
  });
}

/** "1 to 24", or "2 to 24, 25 to 40" where an aisle divides the row. */
export function numbersOf(row: FoundRow): string {
  const order = startsLeft(row) ? row.parts : [...row.parts].reverse().map((part) => [...part].reverse());
  return order.map((part) => (part.length === 1 ? part[0].number : `${part[0].number} to ${part[part.length - 1].number}`)).join(", ");
}

export interface RowProblem { rowId: string; text: string }

/** What would be refused, said per row so it can be put right. */
export function rowProblems(rows: FoundRow[]): RowProblem[] {
  const problems: RowProblem[] = [];
  const seen = new Map<string, Set<string>>();
  for (const row of rows) {
    const name = row.row.trim();
    if (!name) { problems.push({ rowId: row.id, text: "Give this row a name." }); continue; }
    if (name.length > 8) problems.push({ rowId: row.id, text: "A row name can have at most 8 characters." });
    const key = JSON.stringify([row.section.trim(), name]);
    const taken = seen.get(key) ?? new Set<string>();
    const numbers = row.parts.flat().map((seat) => seat.number);
    const twice = numbers.find((number, i) => taken.has(number) || numbers.indexOf(number) !== i);
    if (twice !== undefined) problems.push({ rowId: row.id, text: `Seat ${name}${twice} is there twice in this section. Rename the row, or count its seats again.` });
    numbers.forEach((number) => taken.add(number));
    seen.set(key, taken);
  }
  return problems;
}

/** Puts every row problem right: a row whose numbers repeat is counted again, and a name that is taken, empty or too long is replaced. */
export function repairRows(rows: FoundRow[], isSold: (section: string) => boolean): FoundRow[] {
  let fixed = rows;
  for (const { id } of rows) {
    const problem = rowProblems(fixed.filter((row) => isSold(row.section))).some((candidate) => candidate.rowId === id);
    if (!problem) continue;
    const numbers = fixed.find((row) => row.id === id)!.parts.flat().map((seat) => seat.number);
    if (new Set(numbers).size < numbers.length) fixed = countFrom(fixed, new Set([id]), "left");
    const row = fixed.find((candidate) => candidate.id === id)!;
    const taken = new Set(fixed.filter((other) => other.id !== id && other.section.trim() === row.section.trim()).map((other) => other.row.trim()));
    const base = row.row.trim().slice(0, 5) || "R";
    let name = row.row.trim().slice(0, 8) || base;
    for (let i = 2; taken.has(name); i += 1) name = `${base}-${i}`;
    fixed = renameRow(fixed, id, name);
  }
  return fixed;
}

/** What the plan did not say, in plain words. */
export function thingsToCheck(plan: Pick<FoundPlan, "rows" | "leftOver" | "stage">, read: { fromPicture: boolean; coarse: boolean }): string[] {
  const notes: string[] = [];
  const rows = (count: number) => (count === 1 ? "1 row" : `${count} rows`);
  const unnamed = plan.rows.filter((row) => !row.named).length;
  const uncounted = plan.rows.filter((row) => !row.numbered).length;
  if (read.fromPicture) notes.push("This was read from a picture, so a seat or number can be missing. Compare the dots with the plan. The original PDF from the hall is read exactly.");
  if (read.coarse) notes.push("This picture is small and its numbers are hard to read. A larger or sharper one gives a better result.");
  if (unnamed > 0) notes.push(`${rows(unnamed)} had no name we could read. We named ${unnamed === 1 ? "it" : "them"} by ${unnamed === 1 ? "its" : "their"} place; check ${unnamed === 1 ? "it" : "them"} below.`);
  if (uncounted > 0) notes.push(`${rows(uncounted)} had no seat numbers we could read, so we counted the seats. You can count from the other side.`);
  if (!plan.stage.found) notes.push("The plan does not say where the stage is. We put it in front of the first row; you can drag it on the map afterwards.");
  if (plan.leftOver >= 5) notes.push(`${plan.leftOver} numbers on the plan did not fit into a row and were left out.`);
  return notes;
}

/** Seat number, its place in the row, and where it is on the map. */
export type ImportSeat = [string, number, number, number];
export interface ImportGroup { ticketTypeId: string; section: string; rows: Array<{ row: string; seats: ImportSeat[] }> }
export interface PlanPlace { x: number; y: number; width: number }
export interface SeatImport {
  groups: ImportGroup[];
  stage?: Pick<SeatLayout, "stageLabel" | "stageX" | "stageY" | "stageWidth" | "stageHeight">;
  /** Where the plan's picture belongs, so that it lies under its own seats. */
  plan: PlanPlace;
}

const round = (value: number) => Math.round(value * 10) / 10;
const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * The seats at the size the map uses. A new hall also takes over the plan's stage. When there are seats already
 * (`existing`), the new ones are another floor or part of the same hall: they go behind them, away from the stage.
 */
export function seatImport(plan: FoundPlan, rows: FoundRow[], typeOf: (section: string) => string | null, existing: { minX: number; maxX: number; minY: number; maxY: number; stageBelow: boolean } | null): SeatImport {
  const wanted = Math.max(SEAT_GAP / Math.max(plan.seatGap, 0.1), MIN_ROW_GAP / Math.max(plan.rowGap, 0.1));
  const scale = Math.min(wanted, MAX_EXTENT / Math.max(plan.width, plan.height));
  let [left, top] = [0, 0];
  if (existing) {
    const seats = rows.filter((row) => typeOf(row.section)).flatMap((row) => row.parts.flat());
    const [xs, ys] = [seats.map((seat) => seat.x * scale), seats.map((seat) => seat.y * scale)];
    const span = (values: number[]) => values.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]);
    const [[minX, maxX], [minY, maxY]] = [span(xs), span(ys)];
    left = (existing.minX + existing.maxX - minX - maxX) / 2;
    top = existing.stageBelow ? existing.minY - BEHIND - maxY : existing.maxY + BEHIND - minY;
  }
  const x = (value: number) => round(left + value * scale);
  const y = (value: number) => round(top + value * scale);

  const groups = new Map<string, ImportGroup & { byRow: Map<string, ImportSeat[]> }>();
  for (const row of rows) {
    const ticketTypeId = typeOf(row.section);
    if (!ticketTypeId) continue;
    const section = row.section.trim();
    const group = groups.get(row.section) ?? { ticketTypeId, section, rows: [], byRow: new Map() };
    groups.set(row.section, group);
    // Two stretches with one name (left and right of the middle block) are one row.
    const seats = group.byRow.get(row.row.trim()) ?? [];
    let position = seats.length > 0 ? seats[seats.length - 1][1] + 2 : 0;
    row.parts.forEach((part, i) => {
      if (i > 0) position += 1;
      for (const seat of part) {
        seats.push([seat.number, position, x(seat.x), y(seat.y)]);
        position += 1;
      }
    });
    group.byRow.set(row.row.trim(), seats);
  }
  const { stage } = plan;
  const [stageWidth, stageHeight] = [round(within(stage.width * scale, 40, 3000)), round(within(stage.height * scale, 20, 1000))];
  return {
    groups: [...groups.values()].map(({ byRow, ticketTypeId, section }) => ({ ticketTypeId, section, rows: [...byRow].map(([row, seats]) => ({ row, seats })) })),
    ...(existing === null
      ? { stage: { stageLabel: stage.label.slice(0, 40), stageWidth, stageHeight, stageX: round(within(stage.x * scale - stageWidth / 2, -2000, 6000)), stageY: round(within(stage.y * scale - stageHeight / 2, -2000, 6000)) } }
      : {}),
    plan: { x: round(left), y: round(top), width: round(plan.width * scale) },
  };
}

export const seatsToCreate = (rows: FoundRow[], typeOf: (section: string) => string | null): number => seatTotal(rows.filter((row) => typeOf(row.section)));
