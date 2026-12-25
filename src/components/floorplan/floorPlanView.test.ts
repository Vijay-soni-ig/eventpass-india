import { describe, expect, it } from "vitest";
import {
  DEFAULT_VIEW,
  MAX_COMPARE,
  canShowNameOnStall,
  featuresInUse,
  findStallByQuery,
  toggleFeature,
  distinctSizes,
  findStallByCode,
  isFiltered,
  stallMatchesFilters,
  stallTone,
  UNBOOKABLE_TONE,
  visitorTone,
  toggleCompare,
  type MapView,
} from "./floorPlanView";
import type { PublicStallSummary } from "@/hooks/usePublicExhibitions";

const stall = (over: Partial<PublicStallSummary> & { id: string }): PublicStallSummary => ({
  code: over.id.toUpperCase(),
  stallType: "standard",
  size: "3 x 3 m",
  price: 10000,
  status: "available",
  ...over,
});

const view = (over: Partial<MapView> = {}): MapView => ({ ...DEFAULT_VIEW, ...over });

describe("stallMatchesFilters", () => {
  it("matches everything by default", () => {
    expect(stallMatchesFilters(stall({ id: "a1" }), DEFAULT_VIEW)).toBe(true);
    expect(isFiltered(DEFAULT_VIEW)).toBe(false);
  });

  it("searches stall codes case-insensitively", () => {
    expect(stallMatchesFilters(stall({ id: "a12", code: "A-12" }), view({ query: "a-1" }))).toBe(true);
    expect(stallMatchesFilters(stall({ id: "b3", code: "B-3" }), view({ query: "a-1" }))).toBe(false);
    expect(stallMatchesFilters(stall({ id: "x", code: null }), view({ query: "a" }))).toBe(false);
    expect(isFiltered(view({ query: " a " }))).toBe(true);
    expect(isFiltered(view({ query: "   " }))).toBe(false);
  });

  it("filters by max price (inclusive)", () => {
    expect(stallMatchesFilters(stall({ id: "a", price: 15000 }), view({ maxPrice: 15000 }))).toBe(true);
    expect(stallMatchesFilters(stall({ id: "a", price: "15001" }), view({ maxPrice: 15000 }))).toBe(false);
    expect(stallMatchesFilters(stall({ id: "a", price: 1 }), view({ maxPrice: 0 }))).toBe(false);
  });

  it("filters by size, ignoring case and spacing", () => {
    expect(stallMatchesFilters(stall({ id: "a", size: "3 x 3 m" }), view({ size: "3  X 3 M" }))).toBe(true);
    expect(stallMatchesFilters(stall({ id: "a", size: "3 x 6 m" }), view({ size: "3 x 3 m" }))).toBe(false);
    expect(stallMatchesFilters(stall({ id: "a", size: null }), view({ size: "3 x 3 m" }))).toBe(false);
  });

  it("combines filters", () => {
    const v = view({ availableOnly: true, type: "corner", maxPrice: 20000 });
    expect(stallMatchesFilters(stall({ id: "a", stallType: "corner", price: 18000 }), v)).toBe(true);
    expect(stallMatchesFilters(stall({ id: "a", stallType: "corner", price: 18000, status: "sold" }), v)).toBe(false);
    expect(stallMatchesFilters(stall({ id: "a", stallType: "island", price: 18000 }), v)).toBe(false);
  });
});

describe("distinctSizes / findStallByCode", () => {
  it("lists each size once and skips blanks", () => {
    const sizes = distinctSizes([stall({ id: "a", size: "3 x 3 m" }), stall({ id: "b", size: "3  x 3 m" }), stall({ id: "c", size: "6 x 3 m" }), stall({ id: "d", size: " " }), stall({ id: "e", size: null })]);
    expect(sizes).toEqual(["3 x 3 m", "6 x 3 m"]);
  });

  it("finds a stall only on an exact code", () => {
    const list = [{ code: "A-1" }, { code: "A-12" }, { code: null }];
    expect(findStallByCode(list, " a-1 ")).toBe(list[0]);
    expect(findStallByCode(list, "A-")).toBeNull();
    expect(findStallByCode(list, "")).toBeNull();
  });
});

describe("toggleCompare", () => {
  it("adds, removes and caps the comparison", () => {
    let ids: string[] = [];
    ids = toggleCompare(ids, "a");
    ids = toggleCompare(ids, "b");
    ids = toggleCompare(ids, "c");
    expect(ids).toEqual(["a", "b", "c"]);
    expect(MAX_COMPARE).toBe(3);
    expect(toggleCompare(ids, "d")).toEqual(["a", "b", "c"]);
    expect(toggleCompare(ids, "b")).toEqual(["a", "c"]);
  });
});

describe("type and zone colouring", () => {
  const s = (id: string, over: Partial<PublicStallSummary> = {}) => stall({ id, ...over });

  it("lists zones once, case-insensitively and sorted", async () => {
    const { distinctZones } = await import("./floorPlanView");
    expect(distinctZones([s("a", { zone: "Hall B" }), s("b", { zone: "hall b " }), s("c", { zone: "Entrance" }), s("d", { zone: null }), s("e")])).toEqual(["Entrance", "Hall B"]);
  });

  it("gives each zone its own colour and cycles lighter after the palette", async () => {
    const { zoneColour } = await import("./floorPlanView");
    const zones = ["A", "B", "C", "D", "E", "F", "G"];
    const first = zoneColour("A", zones);
    const second = zoneColour("B", zones);
    expect(first?.solid).not.toBe(second?.solid);
    // The seventh zone reuses the first colour with a lighter fill.
    expect(zoneColour("G", zones)?.solid).toBe(first?.solid);
    expect(zoneColour("G", zones)?.fill).not.toBe(first?.fill);
    expect(zoneColour("", zones)).toBeNull();
    expect(zoneColour("Unknown", zones)).toBeNull();
  });

  it("greys out stalls that can no longer be booked in every colouring", async () => {
    const { stallVisual } = await import("./floorPlanView");
    const sold = s("x", { status: "sold", zone: "A" });
    expect(stallVisual(sold, view({ mode: "type" }), null, ["A"])?.className).toContain("bg-muted");
    expect(stallVisual(sold, view({ mode: "zone" }), null, ["A"])?.className).toContain("bg-muted");
    expect(stallVisual(s("y"), view({ mode: "status" }), null, [])).toBeNull();
    expect(stallVisual(s("y", { stallType: "corner" }), view({ mode: "type" }), null, [])?.style?.borderColor).toBe("hsl(var(--success))");
  });

  it("builds a legend for the colouring in use", async () => {
    const { categoryLegend } = await import("./floorPlanView");
    const stalls = [s("a", { stallType: "premium", zone: "North" }), s("b", { stallType: "island", zone: null })];
    expect(categoryLegend("type", stalls).map((i) => i.label)).toEqual(["Premium", "Island"]);
    expect(categoryLegend("zone", stalls).map((i) => i.label)).toEqual(["North", "No zone"]);
  });
});

describe("canShowNameOnStall", () => {
  it("prints the name only on boxes big enough and only when there is a name", () => {
    expect(canShowNameOnStall(100, 60, "Acme Ltd")).toBe(true);
    expect(canShowNameOnStall(40, 60, "Acme Ltd")).toBe(false);
    expect(canShowNameOnStall(100, 20, "Acme Ltd")).toBe(false);
    expect(canShowNameOnStall(100, 60, "  ")).toBe(false);
    expect(canShowNameOnStall(100, 60, null)).toBe(false);
  });
});

describe("facility filter", () => {
  const stall = (id: string, features?: string[]) => ({ id, code: id, stallType: "standard", price: 100, status: "available", features }) as unknown as PublicStallSummary;
  it("requires every chosen facility", () => {
    const view = { ...DEFAULT_VIEW, features: ["power", "water"] };
    expect(stallMatchesFilters(stall("a", ["power", "water", "internet"]), view)).toBe(true);
    expect(stallMatchesFilters(stall("b", ["power"]), view)).toBe(false);
    expect(stallMatchesFilters(stall("c"), view)).toBe(false);
    expect(stallMatchesFilters(stall("d"), DEFAULT_VIEW)).toBe(true);
  });
  it("counts as a filter and offers only facilities in use", () => {
    expect(isFiltered({ ...DEFAULT_VIEW, features: ["power"] })).toBe(true);
    expect(featuresInUse([stall("a", ["water"]), stall("b", ["two_sides_open"])])).toEqual(["two_sides_open", "water"]);
    expect(toggleFeature(["power"], "water")).toEqual(["power", "water"]);
    expect(toggleFeature(["power", "water"], "power")).toEqual(["water"]);
  });
});

describe("find a company on the map", () => {
  const s = (code: string, name?: string) => ({ id: code, code, stallType: "standard", price: 1, status: "sold", exhibitor: name ? { name, logoUrl: null } : null }) as unknown as PublicStallSummary;
  const stalls = [s("A-1", "Acme Tools"), s("A-2", "Acme Foods"), s("B-1", "Zen Labs"), s("B-2")];
  it("matches the typed text against exhibitor names as well as codes", () => {
    expect(stallMatchesFilters(stalls[2], { ...DEFAULT_VIEW, query: "zen" })).toBe(true);
    expect(stallMatchesFilters(stalls[0], { ...DEFAULT_VIEW, query: "zen" })).toBe(false);
  });
  it("jumps to a code, or to a name only when exactly one company matches", () => {
    expect(findStallByQuery(stalls, "b-2")?.id).toBe("B-2");
    expect(findStallByQuery(stalls, "zen")?.id).toBe("B-1");
    expect(findStallByQuery(stalls, "acme")).toBeNull();
    expect(findStallByQuery(stalls, "z")).toBeNull();
  });
});

describe("stall colours for the 3D hall", () => {
  const s = (status: string, extra: Record<string, unknown> = {}) => ({ id: status, code: status, stallType: "premium", price: 100, status, zone: null, ...extra }) as unknown as PublicStallSummary;
  it("uses the status palette's tokens, greying sold stalls", () => {
    expect(stallTone(s("available"), DEFAULT_VIEW, null, [])).toMatchObject({ token: "--success", muted: false });
    expect(stallTone(s("reserved"), DEFAULT_VIEW, null, [])).toMatchObject({ token: "--warning", muted: false });
    expect(stallTone(s("sold"), DEFAULT_VIEW, null, [])).toMatchObject({ token: "--destructive", muted: true });
  });
  it("follows the price, type and zone colourings, greying stalls that can no longer be booked", () => {
    const range = { min: 100, max: 500 };
    expect(stallTone(s("available"), { ...DEFAULT_VIEW, mode: "price" }, range, [])).toEqual({ token: "--primary", alpha: 0.12, muted: false });
    expect(stallTone(s("sold"), { ...DEFAULT_VIEW, mode: "price" }, range, [])).toBe(UNBOOKABLE_TONE);
    expect(UNBOOKABLE_TONE).toEqual({ token: "--muted", alpha: 1, muted: true });
    expect(stallTone(s("available"), { ...DEFAULT_VIEW, mode: "type" }, range, [])).toMatchObject({ token: "--warning" });
    expect(stallTone(s("available", { zone: "B" }), { ...DEFAULT_VIEW, mode: "zone" }, range, ["A", "B"])).toMatchObject({ token: "--info" });
  });
  it("on the visitor's map shows who is where: occupied stalls in the primary tint, empty ones muted", () => {
    expect(visitorTone(s("sold", { exhibitor: { name: "Acme" } }))).toEqual({ token: "--primary", alpha: 0.1, muted: false });
    expect(visitorTone(s("available"))).toBe(UNBOOKABLE_TONE);
  });
});
