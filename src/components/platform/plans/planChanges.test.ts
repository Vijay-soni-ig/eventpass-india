import { describe, expect, it } from "vitest";
import type { CataloguePlan } from "@/hooks/platform/usePlatformAdmin";
import { planChanges } from "./planChanges";

const plan: CataloguePlan = {
  id: "plan-starter", code: "starter", name: "Starter", description: null, billingInterval: "custom", price: 14999, currency: "INR", active: true,
  eventLimit: 1, visitorLimit: 3000, exhibitorLimit: 150, stallLimit: 150, teamMemberLimit: 5, attendeePerEventLimit: 3000, subscriberCount: 2, alwaysOn: true,
  exhibitions: true, websiteTagline: "Regular exhibitions", websitePoints: ["Everything in Basic"], websiteSupport: "Email", recommended: false, aiHelp: null,
};

describe("planChanges", () => {
  it("sends and says nothing when nothing changed", () => {
    expect(planChanges(plan, { price: 14999, websitePoints: ["Everything in Basic"], stallLimit: 150 }, "Growth")).toEqual({ patch: {}, sentences: [] });
  });

  it("says what a new price does", () => {
    expect(planChanges(plan, { price: 12999 }, null)).toEqual({ patch: { price: 12999 }, sentences: ["Price goes from ₹14,999 to ₹12,999. New purchases only. Organizers who already paid keep what they bought."] });
  });

  it("warns that limits reach the organizers on the plan", () => {
    const { patch, sentences } = planChanges(plan, { stallLimit: null, name: "Pro", recommended: true }, "Growth");
    expect(patch).toEqual({ stallLimit: null, name: "Pro", recommended: true });
    expect(sentences).toEqual([
      "Stalls go from 150 to Unlimited.",
      "2 organizers on this plan get the new limits straight away. Nothing they already have is removed.",
      "The name changes from “Starter” to “Pro” everywhere.",
      "This becomes the recommended plan instead of Growth.",
    ]);
  });
});
