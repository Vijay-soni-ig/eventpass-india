import { describe, expect, it } from "vitest";
import { eventKpis, formatEventRange } from "./eventKpis";
import type { EventSummary } from "@/hooks/useEvents";

const base: EventSummary = {
  tickets: { sold: 12, active: 9, used: 3, cancelled: 1, refunded: 1 },
  registrations: { confirmed: 20, pending: 2, cancelled: 0 },
  checkIns: 3,
  paidOrders: 5,
  money: { grossPaid: 5000, refundedAmount: 500, net: 4500 },
  exhibition: null,
};

describe("eventKpis", () => {
  it("shows sold, registrations and check-ins, with refunds kept separate from gross sales", () => {
    const tiles = eventKpis(base);
    expect(tiles.map((t) => t.key)).toEqual(["tickets", "registrations", "checkins", "sales"]);
    expect(tiles[0]).toMatchObject({ value: "12", hint: "2 cancelled or refunded" });
    expect(tiles[2].hint).toBe("of 12 tickets");
    expect(tiles[3].value).toContain("5,000");
    expect(tiles[3].hint).toContain("500");
  });

  it("hides money from members without payment access and adds stalls for exhibitions", () => {
    const tiles = eventKpis({ ...base, money: null, exhibition: { confirmedStallBookings: 4, paidVisitorTickets: 0 } });
    expect(tiles.some((t) => t.key === "sales")).toBe(false);
    expect(tiles.find((t) => t.key === "stalls")?.value).toBe("4");
  });
});

describe("eventKpis for exhibitions", () => {
  it("counts tickets sold at the exhibition checkout as sold", () => {
    const tiles = eventKpis({ ...base, tickets: { sold: 0, active: 0, used: 0, cancelled: 0, refunded: 0 }, exhibition: { confirmedStallBookings: 1, paidVisitorTickets: 3 } });
    expect(tiles[0].value).toBe("3");
    expect(tiles[2].hint).toBe("of 3 tickets");
  });
});

describe("formatEventRange", () => {
  it("uses day-month-year and never shifts a date-only value", () => {
    expect(formatEventRange("2026-12-10T00:00:00.000Z", "2026-12-11T00:00:00.000Z")).toBe("10 Dec 2026 – 11 Dec 2026");
    expect(formatEventRange("2026-12-10T00:00:00.000Z", "2026-12-10T00:00:00.000Z")).toBe("10 Dec 2026");
    expect(formatEventRange(null, null)).toBe("Dates to be announced");
  });
});
