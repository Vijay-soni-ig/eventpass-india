import { describe, expect, it } from "vitest";
import { archiveVenueWarning, venueListQuery, venuePlace, venueUsageText } from "./venueList";

describe("venue list helpers", () => {
  it("asks for archived venues only on the Archived tab", () => {
    expect(venueListQuery({ tab: "active", search: "", page: 1 })).toBe("page=1&pageSize=25");
    expect(venueListQuery({ tab: "archived", search: " pune ", page: 2 })).toBe("page=2&pageSize=25&status=archived&q=pune");
  });

  it("writes the place from what is set", () => {
    expect(venuePlace({ city: "Ahmedabad", state: "Gujarat", country: "India" })).toBe("Ahmedabad, Gujarat, India");
    expect(venuePlace({ city: null, state: null, country: null })).toBe("Location not set");
  });

  it("says how the venue is used", () => {
    expect(venueUsageText({ events: 0, upcoming: 0, next: null })).toBe("Not used by any event yet");
    expect(venueUsageText({ events: 3, upcoming: 1, next: null })).toBe("Used by 3 events, 1 upcoming");
    expect(venueUsageText({ events: 1, upcoming: 0, next: null })).toBe("Used by 1 past event");
  });

  it("warns about upcoming events before archiving", () => {
    expect(archiveVenueWarning({ events: 2, upcoming: 0, next: null })).not.toContain("upcoming");
    expect(archiveVenueWarning({ events: 2, upcoming: 2, next: null })).toContain("2 upcoming events are held here");
    expect(archiveVenueWarning({ events: 1, upcoming: 1, next: null })).toContain("its public page stops showing");
  });
});
