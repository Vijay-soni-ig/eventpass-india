import assert from "node:assert/strict";
import { test } from "node:test";
import { ordinal, seatDirections, type HallSeat } from "../src/lib/ticketSeat";

/** The words that lead someone to their seat. */

const stage = { stageLabel: "Stage", stageX: 400, stageY: 0, stageWidth: 200, stageHeight: 60 };
const seat = (section: string, row: string, number: number, x: number | null, y: number | null): HallSeat =>
  ({ id: `${section}-${row}${number}`, ticketTypeId: "t", section, row, number: String(number), position: number, x, y, accessible: false, companionOf: null, limitedView: false });
const block = (section: string, rows: string[], count: number, place: (row: number, i: number) => [number, number]) =>
  rows.flatMap((row, r) => Array.from({ length: count }, (_, i) => seat(section, row, i + 1, ...place(r, i))));

test("ordinals", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "103rd", "111th"]);
});

test("a hall in front of the stage: the row from the stage and the seat from the nearer end", () => {
  const seats = block("Stalls", ["A", "B", "C", "D"], 10, (r, i) => [320 + i * 40, 200 + r * 44]);
  assert.deepEqual(seatDirections(seats, "Stalls-C3", stage), ["Row C is the 3rd row of Stalls, counted from the stage.", "Seat 3 is the 3rd seat from the left when you face the stage."]);
  assert.deepEqual(seatDirections(seats, "Stalls-A10", stage), ["Row A is the front row of Stalls.", "Seat 10 is at the right end of the row when you face the stage."]);
  assert.deepEqual(seatDirections(seats, "Stalls-D9", { ...stage, stageLabel: "Screen" }), ["Row D is the last of the 4 rows of Stalls.", "Seat 9 is the 2nd seat from the right when you face the screen."]);
});

test("left and right turn with the seats: a block behind the stage and one at its side", () => {
  const behind = block("Choir", ["A", "B"], 6, (r, i) => [400 + i * 40, -100 - r * 44]);
  assert.match(seatDirections(behind, "Choir-A1", stage)[1], /right end/);
  const side = block("Box", ["A", "B"], 6, (r, i) => [0 - r * 44, -70 + i * 40]);
  // Someone at the left of the hall looks to the right at the stage, so the seat nearest the top of the map is at the left hand.
  assert.match(seatDirections(side, "Box-A1", stage)[1], /left end/);
});

test("a block away from the middle of the hall still has its left and right; a ring around the stage has none", () => {
  const aside = block("Wing", ["A", "B"], 10, (r, i) => [i * 40, 500 + r * 44]);
  assert.match(seatDirections(aside, "Wing-A2", stage)[1], /2nd seat from the left/);
  for (const part of [0.75, 1]) {
    const ring = block("Ring", ["A", "B"], 24, (r, i) => { const a = (i / 24) * part * 2 * Math.PI; return [500 + (300 + r * 44) * Math.cos(a), 30 + (300 + r * 44) * Math.sin(a)]; });
    assert.equal(seatDirections(ring, "Ring-A5", stage).length, 1);
  }
});

test("nothing is made up: rows that run towards the stage, seats without a place, single rows and seats", () => {
  const towards = block("Aisle", ["A", "B"], 8, (r, i) => [500 + r * 44, 100 + i * 40]);
  assert.equal(seatDirections(towards, "Aisle-A4", stage).length, 1);
  assert.deepEqual(seatDirections([seat("Old", "A", 1, null, null), seat("Old", "A", 2, null, null)], "Old-A1", stage), []);
  assert.deepEqual(seatDirections([seat("Box 1", "A", 1, 500, 300)], "Box 1-A1", stage), []);
  assert.deepEqual(seatDirections([], "gone", stage), []);
});
