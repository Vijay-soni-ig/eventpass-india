import { describe, expect, it } from "vitest";
import { bookedStallsMissing, floorPlanView, listCodes, stallsOnMap } from "./floorPlanPage";

describe("floorPlanView", () => {
  it("opens the view in the URL when the hall can show it", () => {
    expect(floorPlanView("preview", false)).toBe("preview");
    expect(floorPlanView("live", true)).toBe("live");
  });

  it("falls back to the editor for Live without a published plan, and for anything unknown", () => {
    expect(floorPlanView("live", false)).toBe("editor");
    expect(floorPlanView(null, true)).toBe("editor");
    expect(floorPlanView("nonsense", true)).toBe("editor");
  });
});

describe("bookedStallsMissing", () => {
  const stalls = [
    { id: "1", code: "A-10", status: "sold" as const },
    { id: "2", code: "A-2", status: "reserved" as const },
    { id: "3", code: "A-3", status: "available" as const },
    { id: "4", code: "A-4", status: "sold" as const },
    { id: "5", code: null, status: "sold" as const },
  ];

  it("lists reserved and sold stalls on the live plan that the draft no longer places", () => {
    const live = new Set(["1", "2", "3", "4"]);
    const draft = new Set(["4"]);
    expect(bookedStallsMissing(stalls, live, draft)).toEqual(["A-2", "A-10"]);
  });

  it("ignores free stalls and booked stalls that were never on the live plan", () => {
    expect(bookedStallsMissing(stalls, new Set(["3"]), new Set())).toEqual([]);
    expect(bookedStallsMissing(stalls, new Set(), new Set())).toEqual([]);
  });

  it("names a stall without a code", () => {
    expect(bookedStallsMissing(stalls, new Set(["5"]), new Set())).toEqual(["without a code"]);
  });
});

describe("listCodes", () => {
  it("lists up to five codes, then says how many more", () => {
    expect(listCodes(["A", "B"])).toBe("A, B");
    expect(listCodes(["1", "2", "3", "4", "5", "6", "7"])).toBe("1, 2, 3, 4, 5 and 2 more");
  });
});

describe("stallsOnMap", () => {
  it("keeps only the stalls placed on the map", () => {
    expect(stallsOnMap([{ id: "a" }, { id: "b" }], new Set(["b"]))).toEqual([{ id: "b" }]);
  });
});
