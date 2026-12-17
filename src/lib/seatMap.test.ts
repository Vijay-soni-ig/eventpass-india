import { describe, expect, it } from "vitest";
import { fitView, mapBounds, placeSeats, sectionBoxes, zoomAt, findSeatsTogether, groupSeats, parseRowSpecs, seatAriaLabel, toggleSeat, toggleSeatWithCompanion, type MapSeat } from "./seatMap";

const seat = (over: Partial<MapSeat>): MapSeat => ({ id: "s", ticketTypeId: "t", section: "Stalls", row: "A", number: "1", position: 0, accessible: false, state: "available", ...over });

describe("groupSeats", () => {
  it("groups by section and row and orders seats by position", () => {
    const groups = groupSeats([seat({ id: "a2", number: "2", position: 1 }), seat({ id: "a1" }), seat({ id: "b1", row: "B" }), seat({ id: "c1", section: "Circle", row: "C" })]);
    expect(groups.map((group) => group.section)).toEqual(["Stalls", "Circle"]);
    expect(groups[0].rows.map((row) => row.row)).toEqual(["A", "B"]);
    expect(groups[0].rows[0].seats.map((s) => s.id)).toEqual(["a1", "a2"]);
  });
});

describe("toggleSeat", () => {
  it("adds, removes and stops at the maximum", () => {
    expect(toggleSeat([], "a", 2)).toEqual(["a"]);
    expect(toggleSeat(["a"], "b", 2)).toEqual(["a", "b"]);
    expect(toggleSeat(["a", "b"], "c", 2)).toEqual(["a", "b"]);
    expect(toggleSeat(["a", "b"], "a", 2)).toEqual(["b"]);
  });
});

describe("seatAriaLabel", () => {
  it("says where the seat is and whether it can be chosen", () => {
    expect(seatAriaLabel(seat({ accessible: true }), false)).toBe("Stalls, row A, seat 1, accessible, available");
    expect(seatAriaLabel(seat({ state: "taken" }), false)).toBe("Stalls, row A, seat 1, taken");
    expect(seatAriaLabel(seat({}), true)).toBe("Stalls, row A, seat 1, selected");
    expect(seatAriaLabel(seat({ state: "blocked" }), false)).toBe("Stalls, row A, seat 1, not on sale");
  });
});

describe("parseRowSpecs", () => {
  it("reads rows and counts", () => {
    expect(parseRowSpecs("A:10, B: 12")).toEqual({ rows: [{ row: "A", count: 10 }, { row: "B", count: 12 }], error: null });
  });
  it("explains what is wrong", () => {
    expect(parseRowSpecs("").error).toMatch(/at least one row/);
    expect(parseRowSpecs("A10").error).toMatch(/A10/);
    expect(parseRowSpecs("A:0").error).toMatch(/between 1 and 200/);
    expect(parseRowSpecs("A:5, a:6").error).toMatch(/twice/);
  });
});

describe("findSeatsTogether", () => {
  const rowOf = (row: string, states: Array<MapSeat["state"]>) => states.map((state, i) => seat({ id: `${row}${i + 1}`, row, number: String(i + 1), position: i, state }));
  it("takes the middle of the front row when it has room", () => {
    const seats = [...rowOf("A", ["available", "available", "available", "available", "available"]), ...rowOf("B", ["available", "available", "available"])];
    expect(findSeatsTogether(seats, 2)).toEqual(["A2", "A3"]);
    expect(findSeatsTogether(seats, 3)).toEqual(["A2", "A3", "A4"]);
  });
  it("skips a row where taken seats break the run", () => {
    const seats = [...rowOf("A", ["available", "taken", "available", "taken", "available"]), ...rowOf("B", ["available", "available", "available"])];
    expect(findSeatsTogether(seats, 2)).toEqual(["B1", "B2"]);
  });
  it("does not join seats across an aisle gap", () => {
    const gap = [seat({ id: "A1", row: "A", position: 0 }), seat({ id: "A2", row: "A", number: "2", position: 2 })];
    expect(findSeatsTogether(gap, 2)).toEqual([]);
  });
  it("returns nothing when no row is long enough", () => {
    expect(findSeatsTogether(rowOf("A", ["available", "taken", "available"]), 2)).toEqual([]);
    expect(findSeatsTogether(rowOf("A", ["available"]), 0)).toEqual([]);
  });
});

describe("placeSeats", () => {
  it("keeps saved places and lays older seats out as plain rows under the stage", () => {
    const placed = placeSeats([
      seat({ id: "a", x: 500, y: 300 }),
      seat({ id: "b", section: "Old", row: "A", position: 0 }),
      seat({ id: "c", section: "Old", row: "A", number: "2", position: 1 }),
      seat({ id: "d", section: "Old", row: "B", number: "1", position: 0 }),
    ]);
    expect(placed.find((s) => s.id === "a")).toMatchObject({ px: 500, py: 300 });
    const b = placed.find((s) => s.id === "b")!;
    const c = placed.find((s) => s.id === "c")!;
    const d = placed.find((s) => s.id === "d")!;
    expect(c.px - b.px).toBe(36);
    expect(d.py - b.py).toBe(44);
    expect(b.py).toBeGreaterThan(80);
  });
});

describe("view helpers", () => {
  const placed = placeSeats([seat({ id: "a", x: 100, y: 200 }), seat({ id: "b", x: 900, y: 600, number: "2" })]);
  it("fits the whole map in the box and centres it", () => {
    const box = mapBounds(placed);
    const view = fitView(box, 500, 300);
    expect(view.scale).toBeGreaterThan(0);
    expect(view.scale).toBeLessThanOrEqual(1.4);
    const left = box.minX * view.scale + view.tx;
    const right = box.maxX * view.scale + view.tx;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(500);
  });
  it("zooms around a point and keeps that point still", () => {
    const view = { scale: 1, tx: 0, ty: 0 };
    const zoomed = zoomAt(view, 2, 100, 50);
    expect(zoomed.scale).toBe(2);
    expect(100 * zoomed.scale + zoomed.tx - 0).toBeCloseTo(200 + zoomed.tx);
    expect((100 - zoomed.tx) / zoomed.scale).toBeCloseTo(100 / 1 - 0);
  });
  it("limits zoom", () => {
    expect(zoomAt({ scale: 3.9, tx: 0, ty: 0 }, 5, 0, 0).scale).toBe(4);
    expect(zoomAt({ scale: 0.2, tx: 0, ty: 0 }, 0.01, 0, 0).scale).toBe(0.15);
  });
  it("boxes each section of each ticket type", () => {
    const boxes = sectionBoxes(placed);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ minX: 84, maxX: 916 });
  });
});

describe("wheelchair seats with companion seats", () => {
  const seat = (id: string, position: number, extra: Partial<MapSeat> = {}): MapSeat => ({
    id, ticketTypeId: "t", section: "S", row: "A", number: String(position + 1), position, accessible: false, state: "available", ...extra,
  });
  // Positions 0 and 1 are a wheelchair seat and its companion; 2 to 5 are plain seats.
  const seats = [seat("chair", 0, { accessible: true }), seat("buddy", 1, { companionOf: "chair" }), seat("c", 2), seat("d", 3), seat("e", 4), seat("f", 5)];

  it("takes the companion seat with the wheelchair seat when there is room", () => {
    const result = toggleSeatWithCompanion(seats, [], "chair", 4);
    expect(result.selected).toEqual(["chair", "buddy"]);
    expect(result.notice).toMatch(/companion/i);
  });

  it("takes only the wheelchair seat, and says why, when the order has room for one", () => {
    const result = toggleSeatWithCompanion(seats, [], "chair", 1);
    expect(result.selected).toEqual(["chair"]);
    expect(result.notice).toMatch(/one more seat/i);
  });

  it("does not offer a companion seat that is already taken", () => {
    const taken = seats.map((s) => (s.id === "buddy" ? { ...s, state: "taken" as const } : s));
    expect(toggleSeatWithCompanion(taken, [], "chair", 4)).toEqual({ selected: ["chair"], notice: "" });
  });

  it("refuses a companion seat on its own, and drops it when the wheelchair seat is dropped", () => {
    const alone = toggleSeatWithCompanion(seats, [], "buddy", 4);
    expect(alone.selected).toEqual([]);
    expect(alone.notice).toMatch(/wheelchair seat first/i);
    expect(toggleSeatWithCompanion(seats, ["chair", "buddy", "c"], "chair", 4).selected).toEqual(["c"]);
    expect(toggleSeatWithCompanion(seats, ["chair", "buddy"], "buddy", 4).selected).toEqual(["chair"]);
  });

  it("keeps plain seats working as before", () => {
    expect(toggleSeatWithCompanion(seats, [], "c", 2)).toEqual({ selected: ["c"], notice: "" });
    expect(toggleSeatWithCompanion(seats, ["c", "d"], "e", 2)).toEqual({ selected: ["c", "d"], notice: "" });
  });

  it("never offers the reserved pair to a group looking for seats together", () => {
    expect(findSeatsTogether(seats, 2)).toEqual(["c", "d"]);
    expect(findSeatsTogether(seats, 5)).toEqual([]);
  });

  it("names the companion seat for a screen reader", () => {
    expect(seatAriaLabel(seats[1], false)).toContain("companion seat");
  });
});
