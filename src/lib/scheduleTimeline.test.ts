import { describe, expect, it } from "vitest";
import { initialDay, scheduleTimeline, todayIn } from "./scheduleTimeline";

const entry = (id: string, date: string, startTime: string | null, endTime: string | null = null) => ({ id, date, startTime, endTime, title: id, description: null });
// 13 Mar 2027 11:45 in India = 06:15 UTC.
const now = Date.UTC(2027, 2, 13, 6, 15);
const entries = [
  entry("keynote", "2027-03-13", "10:00", "11:00"),
  entry("talk", "2027-03-13", "11:30", "12:15"),
  entry("lunch", "2027-03-13", "12:15"),
  entry("workshop", "2027-03-13", "14:00", "16:00"),
  entry("day2", "2027-03-14", "10:00", "11:00"),
];

describe("scheduleTimeline", () => {
  it("groups by day and marks done, on now, up next and later on the event's clock", () => {
    const days = scheduleTimeline(entries, now, "Asia/Kolkata");
    expect(days.map((d) => d.key)).toEqual(["2027-03-13", "2027-03-14"]);
    expect(days[0].entries.map((e) => [e.id, e.state])).toEqual([["keynote", "done"], ["talk", "now"], ["lunch", "next"], ["workshop", "later"]]);
    expect(days[1].entries[0].state).toBe("later");
  });

  it("an entry with no end lasts until the next one starts", () => {
    const at = Date.UTC(2027, 2, 13, 7, 30); // 13:00 in India: lunch runs until the workshop at 14:00
    const states = scheduleTimeline(entries, at, "Asia/Kolkata")[0].entries.map((e) => e.state);
    expect(states).toEqual(["done", "done", "now", "next"]);
  });

  it("everything is done after the event, and later before it with the first up next", () => {
    expect(scheduleTimeline(entries, Date.UTC(2027, 2, 20), "Asia/Kolkata").flatMap((d) => d.entries.map((e) => e.state)).every((s) => s === "done")).toBe(true);
    const before = scheduleTimeline(entries, Date.UTC(2027, 0, 1), "Asia/Kolkata").flatMap((d) => d.entries.map((e) => e.state));
    expect(before[0]).toBe("next");
    expect(before.slice(1).every((s) => s === "later")).toBe(true);
  });
});

describe("initialDay and todayIn", () => {
  it("opens on today, else the next day with entries, else the first", () => {
    const days = scheduleTimeline(entries, now, "Asia/Kolkata");
    expect(initialDay(days, "2027-03-14")).toBe("2027-03-14");
    expect(initialDay(days, "2027-03-01")).toBe("2027-03-13");
    expect(initialDay(days, "2027-04-01")).toBe("2027-03-13");
  });

  it("reads today on the event's wall clock, with a safe fallback", () => {
    expect(todayIn(Date.UTC(2027, 2, 13, 20, 0), "Asia/Kolkata")).toBe("2027-03-14");
    expect(todayIn(Date.UTC(2027, 2, 13, 20, 0), "Not/AZone")).toBe("2027-03-14");
  });
});
