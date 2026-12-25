import { describe, expect, it } from "vitest";
import { clockLabel, initialDay, mergeSchedule, parseClock, scheduleTimeline, todayIn } from "./scheduleTimeline";

const entry = (id: string, date: string, startTime: string | null, endTime: string | null = null) => ({ id, date, startTime, endTime, title: id, description: null });
// 13 Mar 2027 11:45 in India = 06:15 UTC.
const now = Date.UTC(2027, 2, 13, 6, 15);
// In the organizer's order, with times typed the way the editor suggests.
const entries = [
  entry("doors", "2027-03-13", "Morning"),
  entry("keynote", "2027-03-13", "10:00 AM", "11:00 AM"),
  entry("talk", "2027-03-13", "11:30 AM", "12:15 PM"),
  entry("lunch", "2027-03-13", "12:15 PM"),
  entry("workshop", "2027-03-13", "2 PM", "4:00 PM"),
  entry("day2", "2027-03-14T00:00:00.000Z", "10:00", "11:00"),
];

describe("parseClock", () => {
  it("reads 12 and 24 hour times, and nothing else", () => {
    expect(parseClock("10:00 AM")).toBe("10:00");
    expect(parseClock("6:00 PM")).toBe("18:00");
    expect(parseClock("12:15 pm")).toBe("12:15");
    expect(parseClock("12 AM")).toBe("00:00");
    expect(parseClock("9.30 a.m.")).toBe("09:30");
    expect(parseClock("18:30")).toBe("18:30");
    for (const bad of ["Morning", "10", "25:00", "13 PM", "10:75", "", null]) expect(parseClock(bad)).toBeNull();
  });
});

describe("scheduleTimeline", () => {
  it("keeps the organizer's order and marks done, on now, up next and later on the event's clock", () => {
    const days = scheduleTimeline(entries, now, "Asia/Kolkata");
    expect(days.map((d) => d.key)).toEqual(["2027-03-13", "2027-03-14"]);
    expect(days[0].entries.map((e) => [e.id, e.state])).toEqual([["doors", "later"], ["keynote", "done"], ["talk", "now"], ["lunch", "next"], ["workshop", "later"]]);
    expect(days[1].entries[0].state).toBe("later");
  });

  it("an entry with no end lasts until the next timed one starts", () => {
    const at = Date.UTC(2027, 2, 13, 7, 30); // 13:00 in India: lunch runs until the workshop at 2 PM
    expect(scheduleTimeline(entries, at, "Asia/Kolkata")[0].entries.map((e) => e.state)).toEqual(["later", "done", "done", "now", "next"]);
  });

  it("after the event everything is done, untimed entries included; before it the first timed entry is up next", () => {
    expect(scheduleTimeline(entries, Date.UTC(2027, 2, 20), "Asia/Kolkata").flatMap((d) => d.entries.map((e) => e.state)).every((s) => s === "done")).toBe(true);
    const before = scheduleTimeline(entries, Date.UTC(2027, 0, 1), "Asia/Kolkata")[0].entries.map((e) => e.state);
    expect(before).toEqual(["later", "next", "later", "later", "later"]);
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

describe("mergeSchedule", () => {
  const session = (id: string, date: string, startTime: string, endTime: string) => ({ id, title: id, description: null, date, startTime, endTime, room: "Hall A", speakers: [{ participant: { id: "p1", name: "Asha" } }] });

  it("interleaves sessions with day entries by time, untimed entries last", () => {
    const merged = mergeSchedule(
      [entry("doors", "2027-03-13", "Morning"), entry("keynote", "2027-03-13", "10:00 AM"), entry("lunch", "2027-03-13", "1:00 PM")],
      [session("panel", "2027-03-13T00:00:00.000Z", "11:30", "12:15"), session("early", "2027-03-12T00:00:00.000Z", "09:00", "10:00")],
    );
    expect(merged.map((e) => e.title)).toEqual(["early", "keynote", "panel", "lunch", "doors"]);
    expect(merged[2]).toMatchObject({ id: "session-panel", startTime: "11:30 AM", endTime: "12:15 PM", room: "Hall A", speakers: [{ id: "p1", name: "Asha" }] });
  });

  it("formats 24 hour session times as 12 hour labels", () => {
    expect(clockLabel("00:05")).toBe("12:05 AM");
    expect(clockLabel("12:00")).toBe("12:00 PM");
    expect(clockLabel("18:30")).toBe("6:30 PM");
  });
});
