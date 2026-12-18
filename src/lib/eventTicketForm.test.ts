import { describe, expect, it } from "vitest";
import { EMPTY_TICKET_FORM, perOrderForCapacity, ticketToForm, toTicketPayload, validateTicketForm, type TicketFormValues } from "./eventTicketForm";

const valid: TicketFormValues = { ...EMPTY_TICKET_FORM, name: "Gold", price: "410", capacity: "100" };

describe("Filling fast threshold in the ticket form", () => {
  it("starts at 20 percent and goes to the server as a number", () => {
    expect(EMPTY_TICKET_FORM.lowStockPercent).toBe("20");
    expect(toTicketPayload(valid).lowStockPercent).toBe(20);
  });

  it("accepts 0 to 50 whole percent", () => {
    for (const value of ["0", "20", "50"]) expect(validateTicketForm({ ...valid, lowStockPercent: value }).lowStockPercent).toBeUndefined();
    expect(toTicketPayload({ ...valid, lowStockPercent: "0" }).lowStockPercent).toBe(0);
  });

  it("refuses more than 50, decimals and negatives", () => {
    for (const value of ["51", "12.5", "-1", "abc"]) expect(validateTicketForm({ ...valid, lowStockPercent: value }).lowStockPercent).toBeTruthy();
  });

  it("falls back to 20 when the field is left empty and loads an existing value back", () => {
    expect(toTicketPayload({ ...valid, lowStockPercent: "" }).lowStockPercent).toBe(20);
    const form = ticketToForm({ name: "Gold", description: null, price: "410", capacity: 100, maxPerOrder: 10, maxPerAttendee: null, lowStockPercent: 35, saleStartsAt: null, saleEndsAt: null, status: "ACTIVE" });
    expect(form.lowStockPercent).toBe("35");
  });
});

describe("perOrderForCapacity", () => {
  it("keeps the default per-order limit within a small capacity", () => {
    expect(perOrderForCapacity("3", "10")).toBe("3");
    expect(perOrderForCapacity("500", "3")).toBe("10");
    expect(perOrderForCapacity("10", "10")).toBe("10");
  });

  it("leaves the limit alone while the capacity is not a usable number", () => {
    expect(perOrderForCapacity("", "10")).toBe("10");
    expect(perOrderForCapacity("0", "10")).toBe("10");
    expect(perOrderForCapacity("2.5", "10")).toBe("10");
  });
});
