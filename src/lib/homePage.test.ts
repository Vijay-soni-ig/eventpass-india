import { describe, expect, it } from "vitest";
import type { Exhibition } from "@/types/exhibitor";
import { comingEvents, eventDayLabel, eventsWhen, firstUsefulFilter, tileColour, whenListPath } from "./homePage";

const event = (name: string, startDate: string | null, endDate: string | null = startDate) => ({ name, startDate, endDate }) as Exhibition;
const names = (list: Exhibition[]) => list.map((e) => e.name);
// Friday 1 January 2027, midday here.
const now = new Date(2027, 0, 1, 12);

describe("home page", () => {
  it("writes the stored day, whatever the visitor's time zone", () => {
    expect(eventDayLabel("2027-01-09T00:00:00.000Z")).toBe("Sat, 9 Jan");
    expect(eventDayLabel(null)).toBe("Date to be announced");
  });

  it("keeps an event until its last day is over, soonest first", () => {
    const list = [event("later", "2027-02-01"), event("over", "2026-12-30"), event("running", "2026-12-28", "2027-01-01"), event("no date", null)];
    expect(names(comingEvents(list, now))).toEqual(["running", "later"]);
  });

  it("puts a week-long event in the weekend too", () => {
    const list = [event("long", "2026-12-28", "2027-01-05"), event("monday", "2027-01-04")];
    expect(names(eventsWhen(list, "weekend", now))).toEqual(["long"]);
  });

  it("opens on the weekend, or on the first wider range that has something", () => {
    expect(firstUsefulFilter([event("sat", "2027-01-02")], now)).toBe("weekend");
    expect(firstUsefulFilter([event("month", "2027-01-28")], now)).toBe("month");
    expect(firstUsefulFilter([event("far", "2027-06-01")], now)).toBe("all");
    expect(firstUsefulFilter([], now)).toBe("all");
  });

  it("links to the same range on the events page", () => {
    expect(whenListPath("all", null, now)).toBe("/events");
    expect(whenListPath("all", "Pune", now)).toBe("/events?city=Pune");
    expect(whenListPath("weekend", "Pune", now)).toMatch(/^\/events\?city=Pune&dateFrom=2027-01-0\d&dateTo=2027-01-03$/);
  });

  it("starts the colours again on a long list", () => {
    expect(tileColour(6)).toBe(tileColour(0));
  });
});
