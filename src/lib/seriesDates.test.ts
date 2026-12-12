import { describe, expect, it } from "vitest";
import { cleanSeriesRows, followingDates } from "./seriesDates";

describe("followingDates", () => {
  it("steps a week or a fortnight at a time", () => {
    expect(followingDates("2027-03-01", "weekly", 3)).toEqual(["2027-03-08", "2027-03-15", "2027-03-22"]);
    expect(followingDates("2027-03-01", "fortnightly", 2)).toEqual(["2027-03-15", "2027-03-29"]);
  });
  it("keeps the day of the month, using a short month's last day", () => {
    expect(followingDates("2027-01-31", "monthly", 3)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
  });
  it("gives nothing for a missing date and caps the count", () => {
    expect(followingDates("", "weekly", 3)).toEqual([]);
    expect(followingDates("2027-03-01", "weekly", 50)).toHaveLength(12);
  });
});

describe("cleanSeriesRows", () => {
  it("drops rows with no date and blank cities", () => {
    expect(cleanSeriesRows([{ startDate: "2027-04-01", city: " Mumbai " }, { startDate: "", city: "Pune" }, { startDate: "2027-05-01", city: " " }])).toEqual([
      { startDate: "2027-04-01", city: "Mumbai" },
      { startDate: "2027-05-01" },
    ]);
  });
});
