import { describe, expect, it } from "vitest";
import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";
import type { StallInsight } from "@/components/floorplan/walk/stallInsights";
import { DEFAULT_WISH, findStalls, finderCandidates, offeredPriorities, whyNothingFits, type FinderWish } from "./rankStalls";

const plan = { id: "p", name: "Hall A", objects: [] } as unknown as PublicFloorPlan;
const candidate = (code: string, stall: Partial<PublicStallSummary>, insight: Partial<StallInsight> | null = {}) => ({
  plan,
  stall: { id: code, code, stallType: "standard", size: "3 x 3 m", price: 10000, status: "available", features: [], ...stall } as PublicStallSummary,
  insight: insight && ({ percentile: 50, band: "good", toEntrance: null, toStage: null, toFood: null, toRestroom: null, neighbours: [], ...insight } as StallInsight),
});
const wish = (over: Partial<FinderWish>): FinderWish => ({ ...DEFAULT_WISH, ...over });
const codes = (picks: Array<{ stall: PublicStallSummary }>) => picks.map((p) => p.stall.code);

describe("findStalls", () => {
  it("suggests at most three stalls, the best first, and says why", () => {
    const all = [candidate("A-1", {}, { percentile: 20 }), candidate("A-2", {}, { percentile: 95 }), candidate("A-3", {}, { percentile: 80 }), candidate("A-4", {}, { percentile: 60 })];
    const picks = findStalls(all, wish({}));
    expect(codes(picks)).toEqual(["A-2", "A-3", "A-4"]);
    expect(picks[0].reasons).toEqual(["More passing visitors than 95% of stalls in its hall"]);
  });

  it("never goes over budget, and treats sizes written differently as the same", () => {
    const all = [candidate("A-1", { price: 30000 }, { percentile: 99 }), candidate("A-2", { price: "18000", size: "3 x  3 M" }), candidate("A-3", { size: "6 x 3 m" })];
    const picks = findStalls(all, wish({ maxPrice: 20000, size: "3 x 3 m" }));
    expect(codes(picks)).toEqual(["A-2"]);
    expect(picks[0].reasons).toContain("₹2,000 under your budget");
  });

  it("requires every facility asked for", () => {
    const all = [candidate("A-1", { features: ["power"] }), candidate("A-2", { features: ["power", "water"] })];
    expect(codes(findStalls(all, wish({ features: ["power", "water"] })))).toEqual(["A-2"]);
  });

  it("weighs the priorities together and names what a stall does less well", () => {
    const all = [
      candidate("near", {}, { percentile: 10, toFood: 10 }),
      candidate("both", {}, { percentile: 90, toFood: 30 }),
      candidate("busy", {}, { percentile: 100, toFood: 110 }),
    ];
    const picks = findStalls(all, wish({ priorities: ["busy", "food"] }));
    expect(codes(picks)).toEqual(["both", "near", "busy"]);
    expect(picks[0]).toMatchObject({ reasons: ["More passing visitors than 90% of stalls in its hall", "30 m from food"], drawbacks: [] });
    expect(picks[2].drawbacks).toEqual(["Further from food: 110 m"]);
  });

  it("gives a tie to the cheaper stall, then the lower number", () => {
    const all = [candidate("A-10", {}), candidate("A-9", {}), candidate("A-20", { price: 9000 })];
    expect(codes(findStalls(all, wish({})))).toEqual(["A-20", "A-9", "A-10"]);
  });

  it("does not claim anything about a place it knows nothing of", () => {
    const [pick] = findStalls([candidate("A-1", {}, null)], wish({ priorities: ["busy", "food"] }));
    expect(pick).toMatchObject({ reasons: [], drawbacks: [] });
  });

  it("mentions a stall the organizer is holding for this exhibitor", () => {
    expect(findStalls([candidate("A-1", { heldForYou: true })], wish({}))[0].reasons[0]).toBe("The organizer is holding it for you");
  });
});

describe("what is offered", () => {
  it("leaves out places the plans do not have and choices that make no difference", () => {
    expect(offeredPriorities([candidate("A-1", {}, { toFood: 20 }), candidate("A-2", {})])).toEqual(["busy", "food"]);
    expect(offeredPriorities([candidate("A-1", { stallType: "corner" }, null), candidate("A-2", { price: 1 }, null)])).toEqual(["price", "corner"]);
  });

  it("only considers stalls that are free", () => {
    const objects = [{ stall: candidate("A-1", { status: "sold" }).stall }, { stall: candidate("A-2", {}).stall }];
    const insights = [candidate("x", {}, { percentile: 1 }).insight!, candidate("y", {}, { percentile: 2 }).insight!];
    const found = finderCandidates({ ...plan, objects } as unknown as PublicFloorPlan, insights);
    expect(found.map((c) => [c.stall.code, c.insight?.percentile])).toEqual([["A-2", 2]]);
  });
});

describe("whyNothingFits", () => {
  it("names the price that would fit", () => {
    expect(whyNothingFits([candidate("A-1", { price: 25000 })], wish({ maxPrice: 1000 }))).toContain("₹25,000");
  });
  it("tells a full hall from a wish that is too narrow", () => {
    expect(whyNothingFits([], wish({}))).toBe("No stalls are free right now.");
    expect(whyNothingFits([candidate("A-1", {})], wish({ features: ["power"] }))).toContain("fewer facilities");
    expect(whyNothingFits([candidate("A-1", {})], wish({ size: "9 x 9 m" }))).toContain("another size");
  });
});
