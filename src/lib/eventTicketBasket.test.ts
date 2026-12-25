import { describe, expect, it } from "vitest";
import { basketSummary, checkoutPath } from "./eventTicketBasket";

const tickets = [{ id: "a", price: 500 }, { id: "b", price: "1000" }, { id: "c", price: 0 }];

describe("basketSummary", () => {
  it("adds up the picked tickets and leaves out the rest", () => {
    const summary = basketSummary({ a: 2, b: 1, c: 0 }, tickets, []);
    expect(summary.quantity).toBe(3);
    expect(summary.subtotal).toBe(2000);
    expect(summary.discount).toBe(0);
    expect(summary.total).toBe(2000);
    expect(summary.lines.map((line) => line.ticket.id)).toEqual(["a", "b"]);
  });

  it("takes off the best group discount the order reaches", () => {
    const tiers = [{ minQuantity: 3, percentOff: 10 }, { minQuantity: 5, percentOff: 20 }];
    expect(basketSummary({ a: 2 }, tickets, tiers).discount).toBe(0);
    expect(basketSummary({ a: 3 }, tickets, tiers)).toMatchObject({ discount: 150, total: 1350 });
    expect(basketSummary({ a: 5 }, tickets, tiers)).toMatchObject({ discount: 500, total: 2000 });
  });
});

describe("checkoutPath", () => {
  it("carries the picked tickets to checkout", () => {
    expect(checkoutPath("ev1", { a: 2, b: 0, c: 1 })).toBe("/event/ev1/tickets?tickets=a%3A2%2Cc%3A1");
    expect(checkoutPath("ev1", {})).toBe("/event/ev1/tickets");
  });
});
