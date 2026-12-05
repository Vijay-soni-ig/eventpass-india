import { describe, expect, it } from "vitest";
import { buildEventIcs, googleCalendarUrl } from "./calendar";

const event = { id: "evt-1", title: "Tech Expo, Ahmedabad; 2026", venue: "Hall A", city: "Ahmedabad", startDate: "2026-12-12T00:00:00.000Z", endDate: "2026-12-14T00:00:00.000Z", url: "https://exhibittix.com/event/evt-1" };

describe("calendar", () => {
  it("builds an all-day entry covering every day of the event", () => {
    const ics = buildEventIcs(event, new Date("2026-12-01T00:00:00Z"))!;
    expect(ics).toContain("DTSTART;VALUE=DATE:20261212");
    // DTEND is exclusive, so a 12-14 Dec event ends on the 15th.
    expect(ics).toContain("DTEND;VALUE=DATE:20261215");
    expect(ics).toContain("SUMMARY:Tech Expo\\, Ahmedabad\\; 2026");
    expect(ics).toContain("LOCATION:Hall A\\, Ahmedabad");
  });

  it("builds a timed entry in the event's timezone when a start time is set", () => {
    const ics = buildEventIcs({ ...event, endDate: null, startTime: "10:00", endTime: "18:30" })!;
    expect(ics).toContain("DTSTART;TZID=Asia/Kolkata:20261212T100000");
    expect(ics).toContain("DTEND;TZID=Asia/Kolkata:20261212T183000");
    expect(ics).not.toContain("VALUE=DATE");
  });

  it("handles single-day events and missing dates", () => {
    expect(buildEventIcs({ ...event, endDate: null })).toContain("DTEND;VALUE=DATE:20261213");
    expect(buildEventIcs({ ...event, startDate: null })).toBeNull();
    expect(googleCalendarUrl({ ...event, startDate: null })).toBeNull();
  });

  it("links to Google Calendar with the same dates", () => {
    const url = new URL(googleCalendarUrl(event)!);
    expect(url.searchParams.get("dates")).toBe("20261212/20261215");
    expect(url.searchParams.get("location")).toBe("Hall A, Ahmedabad");
  });
});

import { formatEventDays } from "./eventDates";
describe("formatEventDays", () => {
  it("formats date-only values in Indian order without shifting the day", () => {
    expect(formatEventDays("2026-12-12T00:00:00.000Z")).toBe("Sat, 12 Dec 2026");
    expect(formatEventDays("2026-12-12T00:00:00.000Z", "2026-12-14T00:00:00.000Z")).toBe("Sat, 12 Dec – Mon, 14 Dec 2026");
    expect(formatEventDays(null)).toBe("Date to be announced");
  });
});
