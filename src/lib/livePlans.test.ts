import { describe, expect, it } from "vitest";
import { PLAN_CATALOGUE, ADD_ONS } from "@/lib/planCatalogue";
import { addOnsFromRates, annualOfferText, foundingOfferText, formatInr, withLivePlans, type LivePlan, type LivePlansResponse } from "@/lib/livePlans";

const plan = (over: Partial<LivePlan> & { code: string }): LivePlan => ({
  name: over.code, price: 0, currency: "INR", billingInterval: "custom", eventLimit: 1, attendeePerEventLimit: 300, stallLimit: 20, teamMemberLimit: 2, ...over,
});

describe("withLivePlans", () => {
  it("returns the written list untouched when nothing loaded", () => {
    expect(withLivePlans(PLAN_CATALOGUE, undefined)).toBe(PLAN_CATALOGUE);
  });

  it("uses the live price and builds the limits line from the plan's limits", () => {
    const live: LivePlansResponse = { plans: [plan({ code: "basic", price: 5499, attendeePerEventLimit: 1200, stallLimit: 50, teamMemberLimit: 3 })], addOnRates: [] };
    const basic = withLivePlans(PLAN_CATALOGUE, live).find((p) => p.code === "basic")!;
    expect(basic.price).toBe("₹5,499");
    expect(basic.limits).toBe("1 event · 1,200 attendees · 50 stalls · 3 team seats");
    // A plan the server doesn't list keeps its written text.
    expect(withLivePlans(PLAN_CATALOGUE, live).find((p) => p.code === "starter")!.price).toBe("₹14,999");
  });

  it("reproduces the written limits when the live numbers match them", () => {
    const live: LivePlansResponse = {
      plans: [
        plan({ code: "free", price: 0 }),
        plan({ code: "events_monthly", price: 1999, eventLimit: null, attendeePerEventLimit: 500, stallLimit: 0, teamMemberLimit: 3 }),
        plan({ code: "growth_annual", price: 149000, eventLimit: 12, attendeePerEventLimit: 10000, stallLimit: 500, teamMemberLimit: 15 }),
      ],
      addOnRates: [],
    };
    const out = withLivePlans(PLAN_CATALOGUE, live);
    expect(out.find((p) => p.code === "free")!.limits).toBe("1 live event · 300 attendees · 20 stalls · 2 team seats");
    expect(out.find((p) => p.code === "events_monthly")!.limits).toBe("Unlimited events · 500 attendees each · 3 team seats");
    expect(out.find((p) => p.code === "growth_annual")!.price).toBe("₹1,49,000");
  });

  it("keeps a per-event plan at '1 event' even if its row allows more", () => {
    const live: LivePlansResponse = { plans: [plan({ code: "growth", price: 24999, eventLimit: 5, attendeePerEventLimit: 10000, stallLimit: 500, teamMemberLimit: 15 })], addOnRates: [] };
    expect(withLivePlans(PLAN_CATALOGUE, live).find((p) => p.code === "growth")!.limits).toBe("1 event · 10,000 attendees · 500 stalls · 15 team seats");
  });

  it("never overrides the quoted Enterprise price", () => {
    const live: LivePlansResponse = { plans: [plan({ code: "enterprise", price: 1 })], addOnRates: [] };
    expect(withLivePlans(PLAN_CATALOGUE, live).find((p) => p.code === "enterprise")!.price).toBe("From ₹3,00,000");
  });
});

describe("addOnsFromRates", () => {
  it("falls back to the written list with no rates", () => {
    expect(addOnsFromRates(undefined)).toBe(ADD_ONS);
    expect(addOnsFromRates({ plans: [], addOnRates: [] })).toBe(ADD_ONS);
  });

  it("builds lines from live rates and merges plans that share an offer", () => {
    const rate = (planCode: string, kind: "ATTENDEES" | "SEAT", packSize: number, price: number, maxTotal: number | null = null, maxPacks: number | null = null) => ({ planCode, kind, packSize, price, maxTotal, maxPacks });
    const live: LivePlansResponse = {
      plans: [plan({ code: "free", name: "Free" }), plan({ code: "events_monthly", name: "Events Monthly" }), plan({ code: "events_yearly", name: "Events Yearly" })],
      addOnRates: [
        rate("free", "ATTENDEES", 250, 1499, null, 1), rate("events_monthly", "ATTENDEES", 500, 1099, 2000), rate("events_yearly", "ATTENDEES", 500, 1099, 2000),
        rate("free", "SEAT", 1, 599), rate("events_monthly", "SEAT", 1, 599), rate("events_yearly", "SEAT", 1, 599),
      ],
    };
    const out = addOnsFromRates(live);
    expect(out.find((g) => g.name === "Extra attendees")!.prices).toEqual([["Free", "+250 for ₹1,499 (once)"], ["Events plans", "+500 for ₹1,099 (up to 2,000)"]]);
    expect(out.find((g) => g.name === "Extra team seat")!.prices).toEqual([["Any plan", "₹599 each"]]);
  });
});

describe("formatInr", () => {
  it("groups in the Indian style and keeps paise only when present", () => {
    expect(formatInr(149000)).toBe("₹1,49,000");
    expect(formatInr(7499.5)).toBe("₹7,499.50");
  });
});

describe("launch offer text", () => {
  it("reads as first written until the live offers load", () => {
    expect(foundingOfferText(undefined)).toBe("The first 50 founding organizers get their first Growth event free and 50% off Basic, Starter and Growth for 24 months.");
    expect(annualOfferText(undefined)).toBe("Growth Annual is ₹99,000 for the first year if paid before 31 March 2027.");
  });

  it("follows the live numbers, and drops what is switched off", () => {
    const offers = { founding: { slotLimit: 30, discountPercent: 25, discountMonths: 12, firstGrowthFree: false }, annual: { price: 120000, deadline: "2027-06-30T18:29:59.999Z" } };
    expect(foundingOfferText(offers, "organizers to buy a plan")).toBe("The first 30 organizers to buy a plan get 25% off Basic, Starter and Growth for 12 months.");
    expect(annualOfferText(offers)).toBe("Growth Annual is ₹1,20,000 for the first year if paid before 30 June 2027.");
    expect(foundingOfferText({ founding: null, annual: null })).toBeNull();
    expect(annualOfferText({ founding: null, annual: null })).toBeNull();
  });
});
