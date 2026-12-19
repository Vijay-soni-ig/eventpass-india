import { describe, expect, it } from "vitest";
import { addTicketsPath, countTicketTypeViews, matchesTicketTypeFilters, ticketTypeEventValue, ticketTypeTotals, type OrganizerTicketTypeRow } from "./ticketTypeList";

const row = (overrides: Partial<OrganizerTicketTypeRow>): OrganizerTicketTypeRow => ({
  key: "event:t1",
  kind: "event",
  name: "Delegate",
  eventName: "Pune Summit",
  eventId: "e1",
  exhibitionId: null,
  price: 1000,
  currency: "INR",
  taxPercent: 0,
  capacity: 10,
  sold: 2,
  held: 0,
  remaining: 8,
  revenue: 2000,
  status: "on_sale",
  saleStartsAt: null,
  saleEndsAt: null,
  managePath: "/organizer/events/e1/tickets",
  ...overrides,
});

describe("ticketTypeEventValue", () => {
  it("matches the event picker's values", () => {
    expect(ticketTypeEventValue(row({}))).toBe("event:e1");
    expect(ticketTypeEventValue(row({ kind: "exhibition", eventId: null, exhibitionId: "x1" }))).toBe("exhibition:x1");
  });
});

describe("matchesTicketTypeFilters", () => {
  it("filters by event, tile and search over ticket and event names", () => {
    const delegate = row({});
    expect(matchesTicketTypeFilters(delegate, { event: "event:e1", search: "", view: "all" })).toBe(true);
    expect(matchesTicketTypeFilters(delegate, { event: "event:e2", search: "", view: "all" })).toBe(false);
    expect(matchesTicketTypeFilters(delegate, { event: "all", search: "pune", view: "all" })).toBe(true);
    expect(matchesTicketTypeFilters(delegate, { event: "all", search: "vip", view: "all" })).toBe(false);
    expect(matchesTicketTypeFilters(row({ status: "scheduled" }), { event: "all", search: "", view: "not_on_sale" })).toBe(true);
    expect(matchesTicketTypeFilters(row({ status: "sold_out" }), { event: "all", search: "", view: "on_sale" })).toBe(false);
  });
});

describe("countTicketTypeViews", () => {
  it("puts scheduled, ended and turned-off types under Not on sale", () => {
    const counts = countTicketTypeViews([row({}), row({ status: "sold_out" }), row({ status: "ended" }), row({ status: "off" }), row({ status: "scheduled" })]);
    expect(counts).toEqual({ all: 5, on_sale: 1, sold_out: 1, not_on_sale: 3 });
  });
});

describe("ticketTypeTotals", () => {
  it("adds sold tickets and only the revenue that may be shown", () => {
    expect(ticketTypeTotals([row({}), row({ sold: 3, revenue: 450.5 })])).toEqual({ sold: 5, revenue: 2450.5 });
    expect(ticketTypeTotals([row({ revenue: null })])).toEqual({ sold: 2, revenue: null });
  });
});

describe("addTicketsPath", () => {
  it("opens the picked event's or exhibition's Tickets tab, and nothing for all events", () => {
    expect(addTicketsPath("event:e1")).toBe("/organizer/events/e1/tickets");
    expect(addTicketsPath("exhibition:x1")).toBe("/organizer/exhibitions/x1/tickets");
    expect(addTicketsPath("all")).toBeNull();
  });
});
