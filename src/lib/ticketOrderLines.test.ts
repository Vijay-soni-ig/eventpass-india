import { describe, expect, it } from "vitest";
import { basketFromParam, basketToParam, clampBasket, initialBasket, linesFromTickets, ticketOrderLinesLabel } from "./ticketOrderLines";

describe("ticketOrderLinesLabel", () => {
  it("shows a single ticket type as it always has", () => {
    expect(ticketOrderLinesLabel([{ name: "General", quantity: 3 }])).toBe("General × 3");
  });

  it("lists every ticket type of a mixed order", () => {
    expect(ticketOrderLinesLabel([{ name: "Adult", quantity: 2 }, { name: "Student", quantity: 1 }])).toBe("Adult × 2, Student × 1");
  });

  it("leaves out types with nothing bought", () => {
    expect(ticketOrderLinesLabel([{ name: "Adult", quantity: 0 }, { name: "Student", quantity: 1 }])).toBe("Student × 1");
    expect(ticketOrderLinesLabel([])).toBe("");
  });
});

describe("linesFromTickets", () => {
  it("counts issued tickets by type, in first-seen order", () => {
    expect(linesFromTickets([{ ticketTypeName: "Adult" }, { ticketTypeName: "Student" }, { ticketTypeName: "Adult" }]))
      .toEqual([{ name: "Adult", quantity: 2 }, { name: "Student", quantity: 1 }]);
  });
});

const adult = { id: "adult", soldOut: false, remaining: 10, maxPerOrder: 5 };
const student = { id: "student", soldOut: false, remaining: 2, maxPerOrder: 5 };
const gone = { id: "gone", soldOut: true, remaining: 0, maxPerOrder: 5 };

describe("basket", () => {
  it("round-trips through a link", () => {
    const basket = { adult: 2, student: 1 };
    expect(basketFromParam(basketToParam(basket))).toEqual(basket);
    expect(basketFromParam("adult:0,student:x,:3,adult:2")).toEqual({ adult: 2 });
    expect(basketFromParam(null)).toEqual({});
  });

  it("lowers counts to what is left and drops sold-out types", () => {
    expect(clampBasket({ adult: 7, student: 3, gone: 1, missing: 1 }, [adult, student, gone])).toEqual({ adult: 5, student: 2 });
  });

  it("starts from the link's basket, else its one ticket, else the only type on sale", () => {
    expect(initialBasket([adult, student], { basket: { student: 1, adult: 2 }, ticketId: "", quantity: 1 })).toEqual({ student: 1, adult: 2 });
    expect(initialBasket([adult, student], { basket: {}, ticketId: "student", quantity: 4 })).toEqual({ student: 2 });
    expect(initialBasket([adult, gone], { basket: {}, ticketId: "gone", quantity: 1 })).toEqual({});
    expect(initialBasket([adult, gone], { basket: {}, ticketId: "", quantity: 1 })).toEqual({ adult: 1 });
  });

  it("chooses nothing for the visitor when several types are on sale", () => {
    expect(initialBasket([adult, student], { basket: {}, ticketId: "", quantity: 1 })).toEqual({});
  });
});
