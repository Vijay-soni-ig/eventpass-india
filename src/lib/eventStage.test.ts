import { describe, expect, it } from "vitest";
import { eventStage, saleOpensLabel, stageChipLabel } from "./eventStage";

const onSale = { soldOut: false, buyable: true };

describe("eventStage", () => {
  it("is ended when the server says so, whatever the dates", () => {
    expect(eventStage({ ended: true, phase: "upcoming", ticketing: true, tickets: [onSale] })).toBe("ended");
    expect(eventStage({ ended: false, phase: "ended", ticketing: true, tickets: [onSale] })).toBe("ended");
  });

  it("is live while the event runs", () => {
    expect(eventStage({ ended: false, phase: "live", ticketing: true, tickets: [onSale] })).toBe("live");
  });

  it("is on sale, or filling fast when the organizer's low stock rule says so", () => {
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: true, tickets: [onSale] })).toBe("onsale");
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: true, tickets: [onSale, { ...onSale, lowStock: true }] })).toBe("few");
    // A sold-out ticket that was filling fast does not make the rest "filling fast".
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: true, tickets: [onSale, { soldOut: true, lowStock: true, buyable: true }] })).toBe("onsale");
  });

  it("is sold out only when every listed ticket is", () => {
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: true, tickets: [{ soldOut: true, buyable: true }] })).toBe("soldout");
  });

  it("is info without ticketing, while tickets load, or when none can be bought yet", () => {
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: false, tickets: undefined })).toBe("info");
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: true, tickets: undefined })).toBe("info");
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: true, tickets: [] })).toBe("info");
    expect(eventStage({ ended: false, phase: "unknown", ticketing: true, tickets: [{ soldOut: false, buyable: false }] })).toBe("info");
  });

  it("is coming soon while nothing is on sale and a sale start is set", () => {
    const soon = "2027-02-01T04:30:00.000Z";
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: true, tickets: [], nextSaleStartsAt: soon })).toBe("soon");
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: true, tickets: [{ soldOut: true, buyable: true }], nextSaleStartsAt: soon })).toBe("soon");
    // Something already on sale wins over a later sale.
    expect(eventStage({ ended: false, phase: "upcoming", ticketing: true, tickets: [onSale], nextSaleStartsAt: soon })).toBe("onsale");
    expect(stageChipLabel("soon", saleOpensLabel(soon, "Asia/Kolkata"))).toMatch(/^Sales open 1 Feb,? 10:00\s?(am|AM)$/u);
  });

  it("labels the chip for every stage that has one", () => {
    expect(stageChipLabel("live")).toBe("Happening now");
    expect(stageChipLabel("few")).toBe("Filling fast");
    expect(stageChipLabel("info")).toBeNull();
  });
});
