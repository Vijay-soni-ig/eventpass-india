import assert from "node:assert/strict";
import { test } from "node:test";
import { expandSeatRows } from "../src/lib/eventSeats";

const geometry = { originX: 500, originY: 200, seatGap: 40, rowGap: 50, curve: 0, aisleAfter: [] as number[], aisleWidth: 30 };

test("a straight section is centred on its origin, rows stacked downwards", () => {
  const seats = expandSeatRows("Stalls", [{ row: "A", count: 3 }, { row: "B", count: 3 }], geometry);
  assert.deepEqual(seats.filter((seat) => seat.row === "A").map((seat) => seat.x), [460, 500, 540]);
  assert.deepEqual([...new Set(seats.filter((seat) => seat.row === "A").map((seat) => seat.y))], [200]);
  assert.deepEqual([...new Set(seats.filter((seat) => seat.row === "B").map((seat) => seat.y))], [250]);
});

test("an aisle leaves a gap in the drawing and skips a position number", () => {
  const seats = expandSeatRows("Stalls", [{ row: "A", count: 4 }], { ...geometry, aisleAfter: [2] });
  assert.deepEqual(seats.map((seat) => seat.position), [0, 1, 3, 4]);
  const xs = seats.map((seat) => seat.x as number);
  assert.equal(xs[2] - xs[1], 40 + 30);
  assert.equal((xs[0] + xs[3]) / 2, 500, "still centred");
});

test("a curve bends the ends of a row towards the stage, the middle stays put", () => {
  const seats = expandSeatRows("Stalls", [{ row: "A", count: 5 }], { ...geometry, curve: 40 });
  const ys = seats.map((seat) => seat.y as number);
  assert.equal(ys[2], 200);
  assert.ok(ys[0] < ys[1] && ys[1] < ys[2], "ends are closer to the stage (smaller y)");
  assert.equal(ys[0], ys[4]);
  assert.equal(ys[0], 160);
});

test("without geometry the seats have no map position", () => {
  const [seat] = expandSeatRows("Stalls", [{ row: "A", count: 1 }]);
  assert.equal(seat.x, null);
  assert.equal(seat.y, null);
});

test("aisles outside the row are ignored", () => {
  const seats = expandSeatRows("Stalls", [{ row: "A", count: 3 }], { ...geometry, aisleAfter: [0, 3, 9] });
  assert.deepEqual(seats.map((seat) => seat.position), [0, 1, 2]);
});
