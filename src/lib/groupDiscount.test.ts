import { describe, expect, it } from "vitest";
import { bestGroupTier, buildGroupTiers, groupDiscountAmount, groupDiscountLabel, nextGroupTier } from "./groupDiscount";

const tiers = [{ minQuantity: 5, percentOff: 10 }, { minQuantity: 10, percentOff: 15 }];

describe("group discounts on the checkout page", () => {
  it("picks the best tier the basket reaches and the next one to aim for", () => {
    expect(bestGroupTier(tiers, 4)).toBeNull();
    expect(nextGroupTier(tiers, 4)).toEqual(tiers[0]);
    expect(bestGroupTier(tiers, 7)).toEqual(tiers[0]);
    expect(nextGroupTier(tiers, 7)).toEqual(tiers[1]);
    expect(bestGroupTier(tiers, 12)).toEqual(tiers[1]);
    expect(nextGroupTier(tiers, 12)).toBeNull();
  });

  it("works out the money and a plain label", () => {
    expect(groupDiscountAmount(tiers[0], 2999)).toBe(299.9);
    expect(groupDiscountAmount(null, 2999)).toBe(0);
    expect(groupDiscountAmount(tiers[0], 0)).toBe(0);
    expect(groupDiscountLabel({ minQuantity: 5, percentOff: 12.5 })).toBe("Group discount (12.5% off 5+ tickets)");
  });
});

describe("the organizer's group discount form", () => {
  it("accepts sensible tiers and sorts them", () => {
    expect(buildGroupTiers([{ minQuantity: "10", percentOff: "15" }, { minQuantity: "5", percentOff: "10" }])).toEqual({ tiers });
    expect(buildGroupTiers([])).toEqual({ tiers: [] });
  });

  it("refuses what the server would refuse", () => {
    expect(buildGroupTiers([{ minQuantity: "1", percentOff: "10" }])).toHaveProperty("message");
    expect(buildGroupTiers([{ minQuantity: "5", percentOff: "95" }])).toHaveProperty("message");
    expect(buildGroupTiers([{ minQuantity: "5", percentOff: "10" }, { minQuantity: "5", percentOff: "20" }])).toEqual({ message: "Each group size can appear only once" });
    expect(buildGroupTiers([{ minQuantity: "5", percentOff: "20" }, { minQuantity: "10", percentOff: "10" }])).toEqual({ message: "A bigger group must get a bigger discount" });
  });
});
