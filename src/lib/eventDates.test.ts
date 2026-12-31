import { afterEach, describe, expect, it, vi } from "vitest";
import { daysToVisit, formatVisitDay, visitDateRange } from "./eventDates";

describe("visitDateRange", () => {
  it("starts on the first event day for a future event, not today", () => {
    expect(visitDateRange("2027-02-10T00:00:00.000Z", "2027-02-12T00:00:00.000Z", "2026-12-04")).toEqual({ min: "2027-02-10", max: "2027-02-12" });
  });
  it("starts today once the event has begun", () => {
    expect(visitDateRange("2026-12-01", "2026-12-06", "2026-12-04")).toEqual({ min: "2026-12-04", max: "2026-12-06" });
  });
  it("returns date-only values the date input accepts", () => {
    const range = visitDateRange(null, "2027-02-12T00:00:00.000Z", "2026-12-04");
    expect(range.max).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(range.min).toBe("2026-12-04");
  });
});

describe("daysToVisit", () => {
  it("lists every day of a short event, and only those still to come once it has begun", () => {
    expect(daysToVisit("2027-02-10T00:00:00.000Z", "2027-02-12T00:00:00.000Z", "2026-12-04")).toEqual(["2027-02-10", "2027-02-11", "2027-02-12"]);
    expect(daysToVisit("2027-02-10", "2027-02-12", "2027-02-11")).toEqual(["2027-02-11", "2027-02-12"]);
    expect(daysToVisit("2027-02-10", null, "2026-12-04")).toEqual(["2027-02-10"]);
  });
  it("offers no buttons for an undated, a finished or a long event", () => {
    expect(daysToVisit(null, null)).toEqual([]);
    expect(daysToVisit("2027-02-10", "2027-02-12", "2027-02-13")).toEqual([]);
    expect(daysToVisit("2027-02-01", "2027-02-11", "2026-12-04")).toEqual([]);
    expect(daysToVisit("2027-02-01", "2027-02-10", "2026-12-04")).toHaveLength(10);
  });
  it("names the day", () => expect(formatVisitDay("2027-02-13")).toMatch(/^Sat, 13 Feb$/));
});

describe("the day in India", () => {
  afterEach(() => vi.useRealTimers());

  it("does not offer yesterday between midnight and 5:30 am in India", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T18:35:00Z")); // 1 Jan 2027, 12:05 am in India
    expect(daysToVisit("2026-12-31", "2027-01-02")).toEqual(["2027-01-01", "2027-01-02"]);
  });
});
