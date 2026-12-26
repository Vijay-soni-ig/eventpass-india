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
    expect(picks[2].drawbacks).toEqual(["110 m from food"]);
  });

  it("gives a tie to the cheaper stall, then the lower number", () => {
    const all = [candidate("A-10", {}), candidate("A-9", {}), candidate("A-20", { price: 9000 })];
    expect(codes(findStalls(all, wish({})))).toEqual(["A-20", "A-9", "A-10"]);
  });

  it("says so when it does not know something that was asked for", () => {
    const [unknown] = findStalls([candidate("A-1", {}, null)], wish({ priorities: ["busy", "food"] }));
    expect(unknown).toMatchObject({ reasons: [], drawbacks: ["Passing visitors not known", "Distance to food not known"] });
    const [none] = findStalls([candidate("A-1", {})], wish({ priorities: ["food"] }));
    expect(none).toMatchObject({ reasons: [], drawbacks: ["No food area marked in its hall"] });
  });

  it("compares prices by their order, so one extreme price does not change what is called low", () => {
    const priced = (...prices: number[]) => prices.map((price, i) => candidate(`A-${i + 1}`, { price }));
    const cheapest = findStalls(priced(40000, 45000, 50000, 60000, 900000), wish({ priorities: ["price"] }));
    expect(cheapest.map((p) => p.reasons)).toEqual([["The lowest price that fits"], ["One of the lower prices"], []]);
    const second = findStalls(priced(1000, 50000, 52000, 54000, 56000), wish({ priorities: ["price"] }))[1];
    expect(second).toMatchObject({ reasons: ["One of the lower prices"], drawbacks: [] });
    expect(findStalls(priced(5000, 5000), wish({ priorities: ["price"] }))[0].reasons).toEqual([]);
  });

  it("only ticks what is good in itself", () => {
    const [quiet] = findStalls([candidate("A-1", {}, { percentile: 47, toFood: 240 })], wish({ priorities: ["busy", "food"] }));
    expect(quiet).toMatchObject({ reasons: [], drawbacks: ["Average spot: more passing visitors than 47% of stalls in its hall", "240 m from food"] });
    expect(findStalls([candidate("A-1", {}, { percentile: 0 })], wish({}))[0].drawbacks).toEqual(["One of the quietest spots in its hall"]);
  });

  it("mentions a stall the organizer is holding for this exhibitor", () => {
    expect(findStalls([candidate("A-1", { heldForYou: true })], wish({}))[0].reasons[0]).toBe("The organizer is holding it for you");
  });
});

/** A hall with these stalls, A-1 and on, each busier than the one before. */
function hall(first: Partial<PublicStallSummary>, second?: Partial<PublicStallSummary>, assumedEntrance = false) {
  const all = [first, ...(second ? [second] : [])].map((over, i) => candidate(`A-${i + 1}`, over, { percentile: (i + 1) * 10, toEntrance: 20 }));
  const objects = all.map(({ stall }) => ({ stall }));
  const facts = { stalls: new Map(all.map((c) => [c.stall.id, c.insight as StallInsight])), assumedEntrance, measured: true };
  return { found: finderCandidates({ ...plan, objects } as unknown as PublicFloorPlan, facts) };
}

describe("what is offered", () => {
  it("leaves out places the plans do not have and choices that make no difference", () => {
    expect(offeredPriorities([candidate("A-1", {}, { toFood: 20 }), candidate("A-2", {})])).toEqual(["busy", "food"]);
    expect(offeredPriorities([candidate("A-1", { stallType: "corner" }, null), candidate("A-2", { price: 1 }, null)])).toEqual(["price", "corner"]);
  });

  it("only considers stalls that are free", () => {
    const { found } = hall({ status: "sold" }, {});
    expect(found.map((c) => [c.stall.code, c.insight?.percentile])).toEqual([["A-2", 20]]);
  });

  it("does not take an assumed entrance, or a hall of one stall, for more than it is", () => {
    expect(offeredPriorities(hall({}, {}).found)).toEqual(["busy", "entrance"]);
    expect(offeredPriorities(hall({}, {}, true).found)).toEqual(["busy"]);
    expect(hall({}).found[0].insight?.percentile).toBeNull();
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
