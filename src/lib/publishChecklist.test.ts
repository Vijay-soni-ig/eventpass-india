import { describe, expect, it } from "vitest";
import { getEventChecklist, getExhibitionChecklist, PAYMENT_ACCOUNT_PATH, summarizeChecklist } from "./publishChecklist";
import type { Exhibition } from "@/types/exhibitor";

const emptyExhibition = { id: "x1", name: "Expo", startDate: null, endDate: null, venue: null, city: null, description: null, coverImageUrl: null, refundPolicy: null, category: null } as unknown as Exhibition;

describe("getExhibitionChecklist", () => {
  it("lists what is missing on a bare draft, with the server-required items first", () => {
    const summary = summarizeChecklist(getExhibitionChecklist(emptyExhibition));
    expect(summary.missingRequired.map((item) => item.key)).toEqual(["dates", "venue", "city"]);
    expect(summary.done).toBe(1);
  });

  it("is complete once every field and a ticket type exist", () => {
    const ready = { ...emptyExhibition, startDate: "2026-01-01", endDate: "2026-01-02", venue: "Hall", city: "Pune", description: "d", coverImageUrl: "x", refundPolicy: "r", category: "Technology", ticketTypes: [{ id: "t" }] } as unknown as Exhibition;
    const summary = summarizeChecklist(getExhibitionChecklist(ready));
    expect(summary.done).toBe(summary.total);
  });

  it("links fields to the Details tab and tickets to the Tickets tab", () => {
    const items = getExhibitionChecklist(emptyExhibition);
    expect(items.find((item) => item.key === "cover")?.to).toBe("/organizer/exhibitions/x1/details#field-cover");
    expect(items.find((item) => item.key === "tickets")?.to).toBe("/organizer/exhibitions/x1/tickets");
  });
});

describe("getEventChecklist", () => {
  it("treats whitespace as missing and points each field at the edit screen", () => {
    const items = getEventChecklist({ id: "e1", title: " ", startDate: "2026-01-01", endDate: null, venue: "Hall", city: "Pune" });
    const summary = summarizeChecklist(items);
    expect(summary.missingRequired.map((item) => item.key)).toEqual(["title", "dates"]);
    expect(items[0].to).toBe("/organizer/events/e1/edit#field-title");
  });

  it("counts a category from either the id or the loaded relation", () => {
    const base = { id: "e1", title: "T", startDate: null, endDate: null, venue: null, city: null };
    expect(getEventChecklist({ ...base, category: { id: "c" } }).find((item) => item.key === "category")?.done).toBe(true);
    expect(getEventChecklist(base).find((item) => item.key === "category")?.done).toBe(false);
  });
});

describe("payment account item", () => {
  const event = { id: "e1", title: "T", startDate: "2026-01-01", endDate: "2026-01-02", venue: "Hall", city: "Pune" };
  const paidExhibition = { ...emptyExhibition, ticketTypes: [{ id: "t1", price: "0" }, { id: "t2", price: "499.00" }] } as unknown as Exhibition;
  const freeExhibition = { ...emptyExhibition, ticketTypes: [{ id: "t1", price: 0 }] } as unknown as Exhibition;

  it("is a recommended item linking to the payment account when paid tickets can't be bought", () => {
    const item = getEventChecklist(event, { hasPaidTickets: true, canTakePaidOrders: false }).find((i) => i.key === "payment-account");
    expect(item).toMatchObject({ label: "Payment account connected", done: false, required: false, to: PAYMENT_ACCOUNT_PATH });
    expect(item?.hint).toBe("Paid tickets can't be bought until you connect your payment account");
    expect(PAYMENT_ACCOUNT_PATH).toBe("/organizer/settings#field-payment-account");
    const summary = summarizeChecklist(getEventChecklist(event, { hasPaidTickets: true, canTakePaidOrders: false }));
    expect(summary.missingRequired).toEqual([]);
    expect(summary.missingRecommended.map((i) => i.key)).toContain("payment-account");
  });

  it("is done once the organizer can take paid orders", () => {
    expect(getEventChecklist(event, { hasPaidTickets: true, canTakePaidOrders: true }).find((i) => i.key === "payment-account")?.done).toBe(true);
  });

  it("is left out with only free tickets, or while the status is unknown", () => {
    expect(getEventChecklist(event, { hasPaidTickets: false, canTakePaidOrders: false }).some((i) => i.key === "payment-account")).toBe(false);
    expect(getEventChecklist(event, { hasPaidTickets: true, canTakePaidOrders: undefined }).some((i) => i.key === "payment-account")).toBe(false);
    expect(getEventChecklist(event).some((i) => i.key === "payment-account")).toBe(false);
  });

  it("looks at an exhibition's own ticket prices", () => {
    expect(getExhibitionChecklist(paidExhibition, false).find((i) => i.key === "payment-account")?.done).toBe(false);
    expect(getExhibitionChecklist(freeExhibition, false).some((i) => i.key === "payment-account")).toBe(false);
    expect(getExhibitionChecklist(paidExhibition).some((i) => i.key === "payment-account")).toBe(false);
  });
});
