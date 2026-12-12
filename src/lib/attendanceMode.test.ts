import { describe, expect, it } from "vitest";
import { eventPlaceLabel } from "./attendanceMode";

describe("eventPlaceLabel", () => {
  const fallback = "Venue to be announced";
  it("shows venue and city for an in-person event, as the cards always have", () => {
    expect(eventPlaceLabel({ attendanceMode: "IN_PERSON", venue: "Hall 4", city: "Pune" }, fallback)).toBe("Hall 4, Pune");
    expect(eventPlaceLabel({ venue: "Hall 4", city: null }, fallback)).toBe("Hall 4");
    expect(eventPlaceLabel({ venue: null, city: "Pune" }, fallback)).toBe("Venue to be announced, Pune");
    expect(eventPlaceLabel({ venue: null, city: null }, fallback)).toBe("Venue to be announced");
  });
  it("says Online for an online event, whatever place is left on it", () => {
    expect(eventPlaceLabel({ attendanceMode: "ONLINE", venue: "Hall 4", city: "Pune" }, fallback)).toBe("Online");
    expect(eventPlaceLabel({ attendanceMode: "ONLINE", venue: null, city: null }, fallback)).toBe("Online");
  });
  it("adds Also online to the place of a hybrid event", () => {
    expect(eventPlaceLabel({ attendanceMode: "HYBRID", venue: "Hall 4", city: "Pune" }, fallback)).toBe("Hall 4, Pune · Also online");
    expect(eventPlaceLabel({ attendanceMode: "HYBRID", venue: null, city: "Pune" }, fallback)).toBe("Pune · Also online");
    expect(eventPlaceLabel({ attendanceMode: "HYBRID", venue: null, city: null }, fallback)).toBe("Also online");
  });
});
