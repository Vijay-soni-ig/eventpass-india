import { describe, expect, it } from "vitest";
import { eventSearchPath } from "./eventSearch";

describe("eventSearchPath", () => {
  it("opens the full list for an empty box", () => {
    expect(eventSearchPath("  ", null)).toBe("/events");
  });
  it("searches for the trimmed words, in the visitor's city", () => {
    expect(eventSearchPath("  fashion expo ", null)).toBe("/events?q=fashion+expo");
    expect(eventSearchPath("food", "Delhi")).toBe("/events?q=food&city=Delhi");
    expect(eventSearchPath("", "Mumbai")).toBe("/events?city=Mumbai");
  });
  it("keeps the filters already chosen on the events list, and starts at the first page", () => {
    expect(eventSearchPath("food", "Delhi", "?price=free&page=3&search=old")).toBe("/events?price=free&q=food");
    expect(eventSearchPath("", "Delhi", "?q=food&city=Surat")).toBe("/events?city=Surat");
  });
});
