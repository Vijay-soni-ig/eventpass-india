import { describe, expect, it } from "vitest";
import { entriesIn, roomsOf, sameRoom, stageProgramme } from "./stageSchedule";

const entry = (title: string, date: string, startTime: string, endTime: string, room: string | null = "Main Stage") => ({ id: title, title, date, startTime, endTime, room, description: null });
const entries = [
  entry("Opening", "2027-03-13", "10:00 AM", "11:00 AM"),
  entry("Panel", "2027-03-13", "11:30 AM", "12:15 PM"),
  entry("Demo", "2027-03-13", "2:00 PM", "3:00 PM"),
  entry("Awards", "2027-03-14", "5:00 PM", "6:00 PM"),
  entry("Workshop", "2027-03-13", "10:00 AM", "4:00 PM", "Room 2"),
  entry("Doors", "2027-03-13", "9:00 AM", "10:00 AM", null),
];
const main = entriesIn(entries, "main-stage ");
const at = (day: number, hour: number, minute = 0) => Date.UTC(2027, 2, day, hour, minute) - 5.5 * 3_600_000; // India
const titles = (list: Array<{ title: string }>) => list.map((e) => e.title);

describe("a stage and its room", () => {
  it("match by name, however it was typed; no name matches nothing", () => {
    expect(sameRoom("Main Stage", " main-stage")).toBe(true);
    expect(sameRoom("मुख्य मंच", "मुख्य  मंच")).toBe(true);
    expect(sameRoom("Stage 1", "Stage 2")).toBe(false);
    expect(sameRoom("Room 1.2", "Room 12")).toBe(false);
    expect(sameRoom(null, "")).toBe(false);
    expect(titles(main)).toEqual(["Opening", "Panel", "Demo", "Awards"]);
  });

  it("lists each room once", () => {
    expect(roomsOf([...entries, { room: "main stage" }, { room: " " }])).toEqual(["Main Stage", "Room 2"]);
  });
});

describe("stageProgramme", () => {
  it("says what is on now, what is next and what follows that day", () => {
    const p = stageProgramme(main, at(13, 10, 30), "Asia/Kolkata");
    expect([titles(p.now), p.next?.title, titles(p.later), p.nextDay]).toEqual([["Opening"], "Panel", ["Demo"], null]);
  });

  it("between sessions nothing is on now", () => {
    const p = stageProgramme(main, at(13, 11, 15), "Asia/Kolkata");
    expect([titles(p.now), p.next?.title]).toEqual([[], "Panel"]);
  });

  it("after the day's last session the next one is on another day; after the last there is none", () => {
    const evening = stageProgramme(main, at(13, 20), "Asia/Kolkata");
    expect([evening.next?.title, evening.nextDay, evening.later]).toEqual(["Awards", "2027-03-14", []]);
    expect(stageProgramme(main, at(15, 9), "Asia/Kolkata")).toEqual({ now: [], next: null, later: [], nextDay: null });
  });
});
