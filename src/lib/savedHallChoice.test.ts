import { describe, expect, it } from "vitest";
import { firstDrafts, LEAVE_OUT, NEW_TICKET, readDrafts } from "./savedHallChoice";

const bands = [{ name: "Gold", price: 1200, seats: 100, sections: ["Stalls"] }, { name: "Balcony", price: 600, seats: 40, sections: ["Balcony"] }];
const ticket = (id: string, name: string, sold = 0) => ({ id, name, sold, reserved: 0 });

describe("using a saved hall", () => {
  it("starts with the event's own ticket of the same name, and a new ticket for the rest", () => {
    expect(firstDrafts(bands, [ticket("g", " gold ")])).toEqual([{ as: "g", name: "Gold", price: "1200" }, { as: NEW_TICKET, name: "Balcony", price: "600" }]);
  });

  it("does not offer a ticket that already sold without seats", () => {
    const tickets = [ticket("g", "Gold", 3)];
    const drafts = firstDrafts(bands, tickets);
    expect(drafts[0]).toEqual({ as: NEW_TICKET, name: "Gold seats", price: "1200" });
    expect(readDrafts(bands, drafts, tickets).error).toBeNull();
  });

  it("reads what was filled in and leaves out what isn't wanted", () => {
    const drafts = [{ as: NEW_TICKET, name: " Gold ", price: "999.50" }, { as: LEAVE_OUT, name: "", price: "" }];
    expect(readDrafts(bands, drafts, [])).toEqual({ choices: [{ band: 0, newTicket: { name: "Gold", price: 999.5 } }], error: null });
    expect(readDrafts(bands, [{ ...drafts[0], as: "g" }, { ...drafts[0], as: "g" }], []).choices).toEqual([{ band: 0, ticketTypeId: "g" }, { band: 1, ticketTypeId: "g" }]);
  });

  it("says which part is wrong", () => {
    const make = (name: string, price: string) => ({ as: NEW_TICKET, name, price });
    const at = (...drafts: ReturnType<typeof make>[]) => { const { error } = readDrafts(bands, drafts, [ticket("v", "VIP")]); return [error?.band, error?.field]; };
    expect(at(make("", "1"))).toEqual([0, "name"]);
    expect(at(make("vip", "1"))).toEqual([0, "name"]);
    expect(at(make("Same", "1"), make("same", "1"))).toEqual([1, "name"]);
    for (const price of ["", "abc", "-1", "1.234"]) expect(at(make("A", "1"), make("B", price))).toEqual([1, "price"]);
    expect(at({ ...make("", ""), as: LEAVE_OUT })).toEqual([-1, null]);
  });
});
