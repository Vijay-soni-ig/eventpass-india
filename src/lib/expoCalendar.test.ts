import { describe, expect, it } from "vitest";
import type { ExpoCalendarEntry } from "@/hooks/useExpoCalendar";
import { expoDates, expoFilterOptions, exposByMonth, filterExpos } from "./expoCalendar";

const entry = (over: Partial<ExpoCalendarEntry>): ExpoCalendarEntry => ({ kind: "listing", id: over.name ?? "x", path: "/", name: "Expo", startDate: "2027-02-20", endDate: "2027-02-22", venue: null, city: "Surat", category: null, ...over });

describe("expo calendar", () => {
  it("writes dates in words, whatever the reader's timezone", () => {
    expect(expoDates("2027-02-20", "2027-02-22")).toBe("20–22 Feb 2027");
    expect(expoDates("2027-02-20", "2027-02-20")).toBe("20 Feb 2027");
    expect(expoDates("2027-02-27", "2027-03-01")).toBe("27 Feb – 1 Mar 2027");
  });

  it("puts an expo that already started under this month", () => {
    const months = exposByMonth([entry({ name: "running", startDate: "2027-01-30" }), entry({ name: "next", startDate: "2027-03-05" })], "2027-02-01");
    expect(months.map((m) => [m.label, m.entries.map((e) => e.name)])).toEqual([["February 2027", ["running"]], ["March 2027", ["next"]]]);
  });

  it("filters by words, city and industry", () => {
    const list = [entry({ name: "SITEX", category: { name: "Textile", slug: "textile" } }), entry({ name: "Agri Asia", city: "Gandhinagar" })];
    expect(filterExpos(list, { search: "gandhi", city: "", category: "" }).map((e) => e.name)).toEqual(["Agri Asia"]);
    expect(filterExpos(list, { search: "", city: "surat", category: "textile" }).map((e) => e.name)).toEqual(["SITEX"]);
    expect(filterExpos(list, { search: "sitex", city: "Gandhinagar", category: "" })).toEqual([]);
  });

  it("offers each city once, however it was typed", () => {
    expect(expoFilterOptions([entry({ city: "Surat" }), entry({ city: "surat " }), entry({ city: null })]).cities).toEqual(["Surat"]);
  });
});
