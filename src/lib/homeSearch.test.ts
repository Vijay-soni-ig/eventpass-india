import { describe, expect, it } from "vitest";
import { homeSearchPath } from "./homeSearch";

describe("homeSearchPath", () => {
  it("goes to the plain listing when nothing is typed", () => {
    expect(homeSearchPath("  ", null)).toBe("/events");
  });
  it("puts the typed words in q and trims them", () => {
    expect(homeSearchPath("  fashion expo ", null)).toBe("/events?q=fashion+expo");
  });
  it("adds the chosen city, with or without words", () => {
    expect(homeSearchPath("food", "Delhi")).toBe("/events?q=food&city=Delhi");
    expect(homeSearchPath("", "Mumbai")).toBe("/events?city=Mumbai");
  });
});
