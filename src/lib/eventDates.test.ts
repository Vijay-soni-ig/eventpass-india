import { describe, expect, it } from "vitest";
import { visitDateRange } from "./eventDates";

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
