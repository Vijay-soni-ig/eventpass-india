import { describe, expect, it } from "vitest";
import { guestTickets, lostSeats, MAX_COUNTER_TICKETS, moneyByMethod, moneyBySeller, parsePrice, saleLines, seatsNamed, tapCounterSeat, todayAt, visitDays, type BookTotal, type CounterTicketType } from "./counterSale";
import type { MapSeat } from "./seatMap";

const seat = (id: string, section: string, row: string, number: number, more: Partial<MapSeat> = {}): MapSeat =>
  ({ id, section, row, number, ticketTypeId: "stalls", state: "available", accessible: false, x: null, y: null, ...more }) as MapSeat;
const seats = [seat("a1", "Stalls", "A", 1), seat("a2", "Stalls", "A", 2, { state: "taken" }), seat("a3", "Stalls", "A", 3, { state: "blocked" }), seat("b1", "Balcony", "A", 1, { ticketTypeId: "balcony" })];
const type = (id: string, seated: boolean): CounterTicketType => ({ id, name: id, price: 100, currency: "INR", seated, remaining: 50 });

describe("choosing seats at the counter", () => {
  it("takes free seats and seats kept off sale, never a sold one, and lets go on a second tap", () => {
    expect(tapCounterSeat(seats, [], "a1")).toEqual({ selected: ["a1"], notice: "" });
    expect(tapCounterSeat(seats, [], "a3").selected).toEqual(["a3"]);
    expect(tapCounterSeat(seats, ["a1"], "a1").selected).toEqual([]);
    const sold = tapCounterSeat(seats, ["a1"], "a2");
    expect(sold.selected).toEqual(["a1"]);
    expect(sold.notice).toContain("already sold");
  });
  it("stops at the most tickets one sale can hold", () => {
    const full = Array.from({ length: MAX_COUNTER_TICKETS }, (_, i) => `x${i}`);
    expect(tapCounterSeat(seats, full, "a1").selected).toHaveLength(MAX_COUNTER_TICKETS);
  });
  it("names the chosen seats somebody else got", () => {
    expect(lostSeats(seats, ["a1", "a2"]).map((one) => one.id)).toEqual(["a2"]);
    expect(lostSeats(seats, [])).toEqual([]);
  });
  it("finds a seat however it is typed", () => {
    for (const text of ["A1", "a 1", "row A seat 1"]) expect(seatsNamed(seats, text).map((one) => one.id)).toEqual(["a1", "b1"]);
    expect(seatsNamed(seats, "Balcony A1").map((one) => one.id)).toEqual(["b1"]);
    expect(seatsNamed(seats, "Z9")).toEqual([]);
    expect(seatsNamed(seats, "  ")).toEqual([]);
  });
});

describe("the sale", () => {
  it("reads prices as people write them", () => {
    expect(parsePrice("₹1,200.50")).toBe(1200.5);
    expect(parsePrice("0")).toBe(0);
    for (const text of ["", "-5", "12.345", "abc", "1e5"]) expect(parsePrice(text)).toBeNull();
  });
  it("makes one line for each ticket type, seats and tickets without a seat together", () => {
    expect(saleLines([type("stalls", true), type("balcony", true), type("standing", false)], seats, ["b1", "a1", "a3"], { standing: 2, stalls: 9 })).toEqual([
      { eventTicketTypeId: "stalls", quantity: 2, seatIds: ["a1", "a3"] },
      { eventTicketTypeId: "balcony", quantity: 1, seatIds: ["b1"] },
      { eventTicketTypeId: "standing", quantity: 2, seatIds: [] },
    ]);
  });
  it("knows today where the event is, and which days are left", () => {
    const night = new Date("2027-01-31T20:00:00Z");
    expect(todayAt("Asia/Kolkata", night)).toBe("2027-02-01");
    expect(todayAt("UTC", night)).toBe("2027-01-31");
    expect(todayAt("Nowhere/Land", night)).toBe("2027-02-01");
    expect(visitDays("2027-01-30", "2027-02-02", "2027-02-01")).toEqual(["2027-02-01", "2027-02-02"]);
    expect(visitDays("2027-02-03", null, "2027-02-01")).toEqual(["2027-02-03"]);
    expect(visitDays("2027-01-01", "2027-01-02", "2027-02-01")).toEqual([]);
    expect(visitDays(null, null, "2027-02-01")).toEqual([]);
  });
});

describe("the money of the counter", () => {
  const row = (more: Partial<BookTotal>): BookTotal => ({ sellerId: "s1", seller: "Asha", kind: "SALE", method: "CASH", currency: "INR", tickets: 1, taken: 100, returned: 0, ...more });
  const totals = [row({}), row({ sellerId: "s2", seller: "Ravi", taken: 200.1, returned: 50 }), row({ method: "UPI", taken: 300 }), row({ kind: "GUEST", method: null, tickets: 4, taken: 0 }), row({ sellerId: null, seller: null, currency: "USD", taken: 9 })];
  it("counts what should be in the cash box, and never mixes currencies", () => {
    expect(moneyByMethod(totals).map(({ label, currency, inHand }) => [label, currency, inHand])).toEqual([["UPI", "INR", 300], ["Cash", "INR", 250.1], ["Cash", "USD", 9]]);
  });
  it("counts for each seller, guest tickets too", () => {
    expect(moneyBySeller(totals).map(({ label, tickets, inHand }) => [label, tickets, inHand])).toEqual([["Asha", 6, 400], ["Ravi", 1, 150.1], ["Someone no longer here", 1, 9]]);
    expect(guestTickets(totals)).toBe(4);
  });
});
