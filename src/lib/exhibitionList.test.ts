import { describe, expect, it } from "vitest";
import { emptyListMessage, exhibitionDates, exhibitionPlace, isExhibitionListView, visibleViews, type ExhibitionListView } from "./exhibitionList";

const counts = (cancelled: number): Record<ExhibitionListView, number> => ({
  all: 3, live: 1, draft: 1, paused: 0, completed: 1, cancelled, archived: 0,
});

describe("exhibition list helpers", () => {
  it("writes the dates as a range, one day, or nothing", () => {
    expect(exhibitionDates({ startDate: null, endDate: null })).toBeNull();
    expect(exhibitionDates({ startDate: "2027-03-12", endDate: "2027-03-12" })).not.toContain("–");
    expect(exhibitionDates({ startDate: "2027-03-12", endDate: "2027-03-14" })).toContain("–");
  });

  it("names the city once", () => {
    expect(exhibitionPlace({ venue: "Pragati Maidan", city: "Delhi" })).toBe("Pragati Maidan, Delhi");
    expect(exhibitionPlace({ venue: "HITEX, Hyderabad", city: "Hyderabad" })).toBe("HITEX, Hyderabad");
    expect(exhibitionPlace({ venue: null, city: "Pune" })).toBe("Pune");
    expect(exhibitionPlace({ venue: " ", city: null })).toBe("");
  });

  it("shows the cancelled tile only when there is a cancelled exhibition or it is chosen", () => {
    expect(visibleViews(counts(0), "all").map((v) => v.value)).not.toContain("cancelled");
    expect(visibleViews(counts(2), "all").map((v) => v.value)).toContain("cancelled");
    expect(visibleViews(counts(0), "cancelled").map((v) => v.value)).toContain("cancelled");
  });

  it("explains an empty list by what was asked for", () => {
    expect(emptyListMessage("all", true).title).toBe("No exhibitions match your search");
    expect(emptyListMessage("archived", false).title).toBe("No archived exhibitions");
    expect(emptyListMessage("draft", false).title).toBe("No draft exhibitions");
    expect(emptyListMessage("all", false).title).toBe("No exhibitions yet");
  });

  it("accepts only known views from the address", () => {
    expect(isExhibitionListView("live")).toBe(true);
    expect(isExhibitionListView("deleted")).toBe(false);
    expect(isExhibitionListView(null)).toBe(false);
  });
});
