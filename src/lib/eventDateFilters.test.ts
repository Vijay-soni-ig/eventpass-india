import { describe, expect, it } from "vitest";
import { activePreset, localDateString, presetRange, toggleDatePreset } from "./eventDateFilters";

// Wednesday 10 June 2026, late evening: toISOString() in India would already say the 11th.
const WED = new Date(2026, 5, 10, 23, 30);
const SAT = new Date(2026, 5, 13, 9, 0);
const SUN = new Date(2026, 5, 14, 9, 0);

describe("localDateString", () => {
  it("uses the local calendar date, not UTC", () => {
    expect(localDateString(WED)).toBe("2026-06-10");
    expect(localDateString(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("presetRange", () => {
  it("today is just today", () => {
    expect(presetRange("today", WED)).toEqual({ dateFrom: "2026-06-10", dateTo: "2026-06-10" });
  });
  it("this weekend is the coming Saturday and Sunday", () => {
    expect(presetRange("weekend", WED)).toEqual({ dateFrom: "2026-06-13", dateTo: "2026-06-14" });
  });
  it("on Saturday the weekend has begun; on Sunday only today is left", () => {
    expect(presetRange("weekend", SAT)).toEqual({ dateFrom: "2026-06-13", dateTo: "2026-06-14" });
    expect(presetRange("weekend", SUN)).toEqual({ dateFrom: "2026-06-14", dateTo: "2026-06-14" });
  });
  it("next 7 days counts today as the first", () => {
    expect(presetRange("week", WED)).toEqual({ dateFrom: "2026-06-10", dateTo: "2026-06-16" });
  });
  it("this month runs to the last day, including a year end and a leap February", () => {
    expect(presetRange("month", WED)).toEqual({ dateFrom: "2026-06-10", dateTo: "2026-06-30" });
    expect(presetRange("month", new Date(2026, 11, 20))).toEqual({ dateFrom: "2026-12-20", dateTo: "2026-12-31" });
    expect(presetRange("month", new Date(2028, 1, 3))).toEqual({ dateFrom: "2028-02-03", dateTo: "2028-02-29" });
  });
  it("week crosses a month end", () => {
    expect(presetRange("week", new Date(2026, 5, 28))).toEqual({ dateFrom: "2026-06-28", dateTo: "2026-07-04" });
  });
});

describe("activePreset", () => {
  it("recognises a preset's exact dates and nothing else", () => {
    expect(activePreset("2026-06-13", "2026-06-14", WED)).toBe("weekend");
    expect(activePreset("2026-06-10", "2026-06-10", WED)).toBe("today");
    expect(activePreset("2026-06-10", "2026-06-11", WED)).toBeNull();
    expect(activePreset("", "", WED)).toBeNull();
    expect(activePreset("2026-06-10", "", WED)).toBeNull();
  });
});

describe("toggleDatePreset", () => {
  it("picks a range, then clears it on the second tap", () => {
    const now = new Date(2026, 11, 10, 12);
    const range = toggleDatePreset("weekend", "", "", now);
    expect(range).toEqual(presetRange("weekend", now));
    expect(toggleDatePreset("weekend", range.dateFrom, range.dateTo, now)).toEqual({ dateFrom: "", dateTo: "" });
  });
  it("switches to another preset when a different one is active", () => {
    const now = new Date(2026, 11, 10, 12);
    const today = presetRange("today", now);
    expect(toggleDatePreset("week", today.dateFrom, today.dateTo, now)).toEqual(presetRange("week", now));
  });
});
