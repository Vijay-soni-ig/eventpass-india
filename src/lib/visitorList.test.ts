import { describe, expect, it } from "vitest";
import { attendanceRate, pageBounds, visitorEventFromParams, visitorEventPath, visitorQuery } from "./visitorList";

describe("visitorEventFromParams", () => {
  it("reads ?event and keeps the old ?exhibitionId links working", () => {
    expect(visitorEventFromParams(new URLSearchParams("event=event:abc-1"))).toBe("event:abc-1");
    expect(visitorEventFromParams(new URLSearchParams("exhibitionId=seed-exhibition-1"))).toBe("exhibition:seed-exhibition-1");
    expect(visitorEventFromParams(new URLSearchParams(""))).toBe("all");
  });

  it("ignores values it does not understand", () => {
    expect(visitorEventFromParams(new URLSearchParams("event=drop table"))).toBe("all");
    expect(visitorEventFromParams(new URLSearchParams("exhibitionId=a/b"))).toBe("all");
  });
});

describe("visitorQuery", () => {
  it("only sends what narrows the list", () => {
    expect(visitorQuery({ event: "all", view: "all", search: "  " })).toBe("");
    expect(visitorQuery({ event: "event:e1", view: "checked_in", search: " Asha ", page: 3 })).toBe("?event=event%3Ae1&view=checked_in&search=Asha&page=3");
    expect(visitorQuery({ event: "all", view: "all", search: "", page: 1 })).toBe("");
  });
});

describe("attendanceRate", () => {
  it("counts only tickets that are still valid", () => {
    expect(attendanceRate({ all: 10, checked_in: 3, not_checked_in: 3, cancelled: 4 })).toBe(50);
    expect(attendanceRate({ all: 2, checked_in: 0, not_checked_in: 0, cancelled: 2 })).toBeNull();
  });
});

describe("visitorEventPath", () => {
  it("opens the exhibition workspace or the event page", () => {
    expect(visitorEventPath({ source: "booking", eventId: "e1", exhibitionId: "x1" })).toBe("/organizer/exhibitions/x1");
    expect(visitorEventPath({ source: "ticket", eventId: "e1", exhibitionId: null })).toBe("/organizer/events/e1");
  });
});

describe("pageBounds", () => {
  it("gives the range shown", () => {
    expect(pageBounds(2, 25, 27)).toEqual({ totalPages: 2, from: 26, to: 27 });
    expect(pageBounds(1, 25, 0)).toEqual({ totalPages: 1, from: 0, to: 0 });
  });
});
