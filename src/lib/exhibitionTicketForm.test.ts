import { describe, expect, it } from "vitest";
import { readTicketForm } from "./exhibitionTicketForm";

const none = { description: null, allDays: false, saleStartsAt: null, saleEndsAt: null };
const ok = { name: " VIP ", price: "499.999", quantity: "100", tax: "18" };

describe("readTicketForm", () => {
  it("returns a trimmed, rounded payload", () => {
    expect(readTicketForm(ok)).toEqual({ payload: { name: "VIP", price: 500, quantity: 100, taxPercent: 18, ...none } });
  });

  it("allows a free ticket and an empty tax", () => {
    expect(readTicketForm({ ...ok, price: "0", tax: "" })).toEqual({ payload: { name: "VIP", price: 0, quantity: 100, taxPercent: 0, ...none } });
  });

  it("says what is wrong", () => {
    expect(readTicketForm({ ...ok, name: "  " })).toEqual({ error: "Enter a ticket name" });
    expect(readTicketForm({ ...ok, price: "" })).toEqual({ error: "Enter a price (0 for a free ticket)" });
    expect(readTicketForm({ ...ok, price: "-1" })).toEqual({ error: "Price can't be negative" });
    expect(readTicketForm({ ...ok, quantity: "" })).toEqual({ error: "Enter how many tickets are for sale (1 or more)" });
    expect(readTicketForm({ ...ok, quantity: "0" })).toEqual({ error: "Enter how many tickets are for sale (1 or more)" });
    expect(readTicketForm({ ...ok, quantity: "2.5" })).toEqual({ error: "Enter how many tickets are for sale (1 or more)" });
    expect(readTicketForm({ ...ok, tax: "120" })).toEqual({ error: "Tax must be between 0 and 100%" });
  });

  it("sends the description and sale window, and refuses a window that closes before it opens", () => {
    const window = { saleStartsAt: "2027-01-10T09:00", saleEndsAt: "2027-01-20T18:00" };
    expect(readTicketForm({ ...ok, description: " All days ", ...window })).toMatchObject({
      payload: { description: "All days", saleStartsAt: new Date(window.saleStartsAt).toISOString(), saleEndsAt: new Date(window.saleEndsAt).toISOString() },
    });
    expect(readTicketForm({ ...ok, saleStartsAt: window.saleEndsAt, saleEndsAt: window.saleStartsAt })).toEqual({ error: "Sales must end after they start" });
  });

  it("won't go below what is already sold", () => {
    expect(readTicketForm({ ...ok, quantity: "4" }, 5)).toEqual({ error: "5 tickets are already sold, so the quantity can't go below 5" });
    expect(readTicketForm({ ...ok, quantity: "5" }, 5)).toMatchObject({ payload: { quantity: 5 } });
  });
});
