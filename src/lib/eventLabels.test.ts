import { describe, expect, it } from "vitest";
import { eventCountLabel, eventTypeLabel, ticketPriceLabel } from "./eventLabels";

describe("eventLabels", () => {
  it("never shows a raw enum", () => {
    expect(eventTypeLabel("EXHIBITION")).toBe("Exhibition");
    expect(eventTypeLabel("TRADE_SHOW")).toBe("Trade show");
    expect(eventTypeLabel(null)).toBe("Event");
  });

  it("prices cards like a ticketing site", () => {
    expect(ticketPriceLabel(null)).toBeNull();
    expect(ticketPriceLabel({ minPrice: 0, maxPrice: 0, soldOut: false, currency: "INR" })?.text).toBe("Free");
    expect(ticketPriceLabel({ minPrice: 0, maxPrice: 500, soldOut: false, currency: "INR" })?.text).toBe("Free and paid tickets");
    expect(ticketPriceLabel({ minPrice: 1500, maxPrice: 4000, soldOut: false, currency: "INR" })?.text).toBe("From ₹1,500");
    expect(ticketPriceLabel({ minPrice: 1500, maxPrice: 1500, soldOut: true, currency: "INR" })).toEqual({ text: "Sold out", soldOut: true });
  });

  it("counts results in plain words", () => {
    expect(eventCountLabel(6, null)).toBe("6 events");
    expect(eventCountLabel(1, null)).toBe("1 event");
    expect(eventCountLabel(3, "EXHIBITION")).toBe("3 exhibitions");
    expect(eventCountLabel(2, "SPORTS")).toBe("2 sports events");
    expect(eventCountLabel(2, "OTHER")).toBe("2 other events");
  });
});
