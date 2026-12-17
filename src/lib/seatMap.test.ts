import { describe, expect, it } from "vitest";
import { groupSeats, parseRowSpecs, seatAriaLabel, toggleSeat, type MapSeat } from "./seatMap";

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
