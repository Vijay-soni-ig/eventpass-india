import { describe, expect, it } from "vitest";
import { hallSections, hallTotal, lettersBySeat, withArrival, type HallSeat, type LiveHallState } from "./liveHall";

const seat = (id: string, section: string) => ({ id, section, row: "A", number: 1, ticketTypeId: "t", position: 1, accessible: false, x: null, y: null }) as unknown as HallSeat;
const seats = [seat("1", "Stalls"), seat("2", "Stalls"), seat("3", "Stalls"), seat("4", "Balcony")];
const type = (more = {}) => ({ id: "t", tickets: 3, arrived: 1, unseated: 0, unseatedArrived: 0, ...more });
const state: LiveHallState = { at: "", version: "v", today: false, states: "isxs", types: [type()] };

describe("the live hall", () => {
  it("never says everyone is in while one is missing, nor nobody once one is in", () => {
    expect(hallTotal([type({ tickets: 1000, arrived: 999 })])).toEqual({ tickets: 1000, arrived: 999, waiting: 1, percent: 99 });
    expect(hallTotal([type({ tickets: 1000, arrived: 1 })]).percent).toBe(1);
    expect(hallTotal([type({ tickets: 4, arrived: 4 })]).percent).toBe(100);
    expect(hallTotal([])).toEqual({ tickets: 0, arrived: 0, waiting: 0, percent: 0 });
  });
  it("counts each section, and tickets without a seat on their own", () => {
    const rows = hallSections(seats, lettersBySeat(seats, state.states), [type(), type({ id: "stand", unseated: 5, unseatedArrived: 2 })], (id) => (id === "stand" ? "Standing" : "Seat"));
    expect(rows).toEqual([{ name: "Stalls", tickets: 2, arrived: 1 }, { name: "Balcony", tickets: 1, arrived: 0 }, { name: "Standing, no seat", tickets: 5, arrived: 2 }]);
  });
  it("fills the seat of someone just let in, once", () => {
    const next = withArrival(state, seats, "2");
    expect(next.states).toBe("iixs");
    expect(next.types[0].arrived).toBe(2);
    expect(withArrival(next, seats, "2")).toBe(next);
    expect(withArrival(state, seats, "gone")).toBe(state);
  });
});
