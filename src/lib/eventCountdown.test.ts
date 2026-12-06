import { describe, expect, it } from "vitest";
import { eventPhase, splitCountdown, zonedInstant } from "./eventCountdown";

describe("zonedInstant", () => {
  it("reads the wall clock in the event's timezone (IST is UTC+5:30)", () => {
    expect(zonedInstant("2026-12-12T00:00:00.000Z", "10:00", "Asia/Kolkata")).toBe(Date.UTC(2026, 11, 12, 4, 30));
    expect(zonedInstant("2026-12-12", null, "Asia/Kolkata")).toBe(Date.UTC(2026, 11, 11, 18, 30));
  });
  it("defaults to Asia/Kolkata and survives DST zones and bad names", () => {
    expect(zonedInstant("2026-12-12", "10:00", null)).toBe(Date.UTC(2026, 11, 12, 4, 30));
    expect(zonedInstant("2026-07-01", "09:00", "America/New_York")).toBe(Date.UTC(2026, 6, 1, 13, 0));
    expect(zonedInstant("2026-01-01", "09:00", "America/New_York")).toBe(Date.UTC(2026, 0, 1, 14, 0));
    expect(zonedInstant("2026-12-12", "10:00", "Not/AZone")).toBe(Date.UTC(2026, 11, 12, 4, 30));
  });
  it("returns null without a usable date", () => {
    expect(zonedInstant(null, null)).toBeNull();
    expect(zonedInstant("soon", null)).toBeNull();
  });
});

describe("eventPhase", () => {
  const event = { startDate: "2026-12-12", endDate: "2026-12-13", startTime: "10:00", endTime: "18:00", timezone: "Asia/Kolkata" };
  const start = Date.UTC(2026, 11, 12, 4, 30);
  it("counts down before the start", () => {
    expect(eventPhase(event, start - 90_000)).toEqual({ kind: "upcoming", startsInMs: 90_000 });
  });
  it("is live from the start until the end time on the last day", () => {
    expect(eventPhase(event, start)).toEqual({ kind: "live" });
    expect(eventPhase(event, Date.UTC(2026, 11, 13, 12, 29))).toEqual({ kind: "live" });
    expect(eventPhase(event, Date.UTC(2026, 11, 13, 12, 31))).toEqual({ kind: "ended" });
  });
  it("without an end time, runs to the end of the last day", () => {
    const allDay = { startDate: "2026-12-12", endDate: "2026-12-12" };
    expect(eventPhase(allDay, Date.UTC(2026, 11, 12, 18, 0))).toEqual({ kind: "live" });
    expect(eventPhase(allDay, Date.UTC(2026, 11, 12, 18, 31))).toEqual({ kind: "ended" });
  });
  it("is unknown without a start date", () => {
    expect(eventPhase({}, 0)).toEqual({ kind: "unknown" });
  });
});

describe("splitCountdown", () => {
  it("splits into days, hours, minutes, seconds", () => {
    expect(splitCountdown(((3 * 24 + 4) * 3600 + 12 * 60 + 9) * 1000)).toEqual({ days: 3, hours: 4, minutes: 12, seconds: 9 });
    expect(splitCountdown(-5)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 });
  });
});
