import { describe, expect, it } from "vitest";
import { assignSeats, seatRange, describeChoice, bestSeats, chooseSeat, dropTakenSeats, seatsAround, seatsByType, withSeatStates, fitView, mapBounds, placeSeats, rowNames, sectionBoxes, zoomAt, findSeatsTogether, groupSeats, parseRowSpecs, seatAriaLabel, toggleSeat, toggleSeatWithCompanion, type MapSeat } from "./seatMap";

const seat = (over: Partial<MapSeat>): MapSeat => ({ id: "s", ticketTypeId: "t", section: "Stalls", row: "A", number: "1", position: 0, accessible: false, state: "available", ...over });

describe("groupSeats", () => {
  it("groups by section and row and orders seats by position", () => {
    const groups = groupSeats([seat({ id: "a2", number: "2", position: 1 }), seat({ id: "a1" }), seat({ id: "b1", row: "B" }), seat({ id: "c1", section: "Circle", row: "C" })]);
    expect(groups.map((group) => group.section)).toEqual(["Stalls", "Circle"]);
    expect(groups[0].rows.map((row) => row.row)).toEqual(["A", "B"]);
    expect(groups[0].rows[0].seats.map((s) => s.id)).toEqual(["a1", "a2"]);
  });
});

describe("rowNames", () => {
  const at = (id: string, row: string, px: number, py: number, over: Partial<MapSeat> = {}) => ({ ...seat({ id, row, ...over }), px, py });
  it("stands at both ends of a row, not in its aisle", () => {
    const names = rowNames([at("1", "A", 100, 0), at("2", "A", 136, 0), at("3", "A", 300, 4)]);
    expect(names.map(({ row, end, x, y }) => [row, end, x, y])).toEqual([["A", "left", 80, 0], ["A", "right", 320, 4]]);
  });
  it("leaves out an end where another seat stands", () => {
    const names = rowNames([at("1", "A", 100, 0), at("2", "A", 136, 0, { ticketTypeId: "vip" }), at("3", "A", 172, 0, { ticketTypeId: "vip" })]);
    expect(names.map(({ section, end }) => [section, end])).toEqual([["t|Stalls", "left"], ["vip|Stalls", "right"]]);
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

describe("describeChoice", () => {
  it("keeps the row and the seat apart when the row's name ends in a number", () => {
    const seats = [seat({ id: "a", row: "B", number: "12" }), seat({ id: "b", row: "B1", number: "2" })];
    expect(describeChoice(seats, ["a", "b"])).toBe("Stalls B12, Stalls B1-2");
  });
});

describe("choosing over every price of a hall", () => {
  // Two rows of six, the dearer one nearest the stage (which is at 500, 50).
  const row = (type: string, section: string, name: string, y: number, over: Record<number, Partial<MapSeat>> = {}) =>
    Array.from({ length: 6 }, (_, i) => seat({ id: `${name}${i + 1}`, ticketTypeId: type, section, row: name, number: String(i + 1), position: i, x: 410 + i * 36, y, ...over[i + 1] }));
  const hall = [...row("gold", "Balcony", "B", 300), ...row("vip", "Front", "A", 160)];
  const stage = { stageLabel: "Stage", stageX: 350, stageY: 20, stageWidth: 300, stageHeight: 60 };
  const rules = { maxOf: () => 4, typeName: (id: string) => (id === "vip" ? "VIP" : "Gold") };

  it("finds the seats nearest the stage, whatever the section is called", () => {
    expect(bestSeats(hall, 2, stage)).toEqual(["A3", "A4"]);
  });
  it("looks around the seats a buyer had, at the same price, before anywhere else", () => {
    const had = hall.filter((s) => s.id === "B1");
    const map = hall.map((s) => (s.id === "B1" ? { ...s, state: "taken" as const } : s));
    expect(bestSeats(map, 2, stage, had)).toEqual(["B2", "B3"]);
    const full = map.map((s) => (s.ticketTypeId === "gold" ? { ...s, state: "taken" as const } : s));
    expect(bestSeats(full, 2, stage, had)).toEqual(["A3", "A4"]);
  });
  it("never puts a group in two prices of one row", () => {
    const mixed = [...row("vip", "Hall", "A", 160).slice(0, 3), ...row("gold", "Hall", "A", 160).slice(3)];
    expect(bestSeats(mixed, 4, stage)).toEqual([]);
    expect(bestSeats(mixed, 3, stage)).toHaveLength(3);
  });
  it("takes seats of two prices one by one, each up to its own limit, and says when a limit is reached", () => {
    let chosen: string[] = [];
    for (const id of ["A1", "A2", "A3", "A4", "B1"]) chosen = chooseSeat(hall, chosen, id, rules).selected;
    expect(seatsByType(hall, chosen)).toEqual({ vip: ["A1", "A2", "A3", "A4"], gold: ["B1"] });
    const full = chooseSeat(hall, chosen, "A5", rules);
    expect(full.selected).toBe(chosen);
    expect(full.notice).toBe("One order can hold 4 VIP seats. Take one off to choose another.");
  });
  it("moves the whole group to the tapped seat once the buyer has as many as they want", () => {
    const moved = chooseSeat(hall, ["A3", "A4"], "B5", { ...rules, want: 2 });
    expect(moved.selected).toEqual(["B5", "B6"]);
    expect(moved.notice).toBe("Your 2 seats moved to Balcony, row B.");
    // At the end of the row the group shifts back so that it fits.
    expect(chooseSeat(hall, ["A3", "A4"], "B6", { ...rules, want: 2 }).selected).toEqual(["B5", "B6"]);
  });
  it("swaps one seat when the group has no room there", () => {
    const tight = hall.map((s) => (["B1", "B3"].includes(s.id) ? { ...s, state: "taken" as const } : s));
    const swapped = chooseSeat(tight, ["A3", "A4"], "B2", { ...rules, want: 2 });
    expect(swapped.selected).toEqual(["A4", "B2"]);
    expect(swapped.notice).toContain("replaced Front, row A, seat 3");
  });
  it("changes the seat of a buyer who gets only one", () => {
    expect(chooseSeat(hall, ["A3"], "B2", { ...rules, single: true }).selected).toEqual(["B2"]);
    expect(chooseSeat(hall, ["A3"], "A3", { ...rules, single: true }).selected).toEqual([]);
  });
  it("ignores a taken seat", () => {
    const map = hall.map((s) => (s.id === "A1" ? { ...s, state: "taken" as const } : s));
    expect(chooseSeat(map, [], "A1", rules).selected).toEqual([]);
    expect(seatsAround(map, "A1", 2)).toEqual([]);
  });
  it("drops seats other buyers took, and a companion seat with its wheelchair seat", () => {
    expect(dropTakenSeats(hall, ["A1", "A2"])).toEqual({ kept: ["A1", "A2"], lost: [] });
    const map = [seat({ id: "chair", state: "taken", accessible: true }), seat({ id: "buddy", companionOf: "chair", position: 1 }), seat({ id: "c", position: 2 })];
    const result = dropTakenSeats(map, ["chair", "buddy", "c", "gone"]);
    expect(result.kept).toEqual(["c"]);
    expect(result.lost.map((s) => s.id)).toEqual(["chair"]);
  });
  it("puts fresh states on the seats and keeps the same list when nothing changed", () => {
    expect(withSeatStates(hall, "a".repeat(12))).toBe(hall);
    const next = withSeatStates(hall, `t${"a".repeat(10)}b`);
    expect(next.filter((s) => s.state !== "available").map((s) => [s.id, s.state])).toEqual([["B1", "taken"], ["A6", "blocked"]]);
    expect(next[1]).toBe(hall[1]);
  });
});

describe("assignSeats", () => {
  const map = ["A1", "A2", "A3", "A4"].map((id, position) => seat({ id, number: id.slice(1), position }));
  const tickets = [{ id: "asha", seatId: "A1" }, { id: "ben", seatId: "A2" }];
  it("moves only the ticket whose own seat was given up", () => {
    expect(assignSeats(tickets, map, ["A3", "A2"])).toEqual([{ ticketId: "asha", seatId: "A3" }, { ticketId: "ben", seatId: "A2" }]);
  });
  it("gives new seats in the order of the map, however they were tapped", () => {
    expect(assignSeats(tickets, map, ["A4", "A3"])).toEqual([{ ticketId: "asha", seatId: "A3" }, { ticketId: "ben", seatId: "A4" }]);
  });
  it("finds a seat for a ticket that has none yet", () => {
    expect(assignSeats([{ id: "asha", seatId: null }], map, ["A2"])).toEqual([{ ticketId: "asha", seatId: "A2" }]);
  });
  it("waits until there is a seat for every ticket", () => {
    expect(assignSeats(tickets, map, ["A3"])).toBeNull();
    expect(assignSeats(tickets, map, ["A3", "gone"])).toBeNull();
  });
  it("names the seats of a booking", () => {
    expect(seatRange(map.slice(0, 2))).toBe("Stalls A1, Stalls A2");
  });
});
