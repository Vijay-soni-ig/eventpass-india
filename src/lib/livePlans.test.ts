import { describe, expect, it } from "vitest";
import { annualOfferText, foundingOfferText } from "@/lib/livePlans";
import { formatInr, limitsText, planCadence, planPrice, plansFor, plansOnSale, recommendedIn, WRITTEN_PLANS, type LivePlan } from "@/lib/planCatalogue";

const written = (code: string) => WRITTEN_PLANS.find((p) => p.code === code)!;
const live = (over: Partial<LivePlan> & { code: string }): LivePlan => ({ ...written(over.code), ...over });
const codes = (plans: LivePlan[]) => plans.map((p) => p.code);

describe("the plans on sale", () => {
  it("shows the written list only when nothing loaded", () => {
    expect(plansOnSale(undefined)).toEqual(WRITTEN_PLANS);
  });

  it("uses exactly what the server sends: a plan it leaves out is gone, and names and prices are the edited ones", () => {
    const shown = plansOnSale({ plans: [live({ code: "starter", name: "Pro", price: 12999 }), live({ code: "free" })] });
    expect(codes(shown)).toEqual(["free", "starter"]);
    expect(shown[1].name).toBe("Pro");
    expect(planPrice(shown[1])).toBe("₹12,999");
  });

  it("splits by what the organizer runs", () => {
    expect(codes(plansFor("exhibitions", WRITTEN_PLANS))).toEqual(["free", "basic", "starter", "growth", "growth_annual", "enterprise"]);
    expect(codes(plansFor("events", WRITTEN_PLANS))).toEqual(["free", "events_monthly", "events_yearly", "basic", "starter", "enterprise"]);
  });

  it("recommends the plan made for those events first", () => {
    expect(recommendedIn(plansFor("exhibitions", WRITTEN_PLANS), "exhibitions")).toBe("starter");
    expect(recommendedIn(plansFor("events", WRITTEN_PLANS), "events")).toBe("events_monthly");
    expect(recommendedIn(WRITTEN_PLANS.map((p) => ({ ...p, recommended: false })), "events")).toBeNull();
  });
});

describe("plan wording", () => {
  it("reads the limits from the numbers", () => {
    expect(limitsText(written("free"))).toBe("1 live event · 300 attendees · 20 stalls · 2 team seats");
    expect(limitsText(written("events_monthly"))).toBe("Unlimited events · 500 attendees each · 3 team seats");
    expect(limitsText(written("growth_annual"))).toBe("12 events a year · 10,000 attendees each · 500 stalls · 15 team seats");
    expect(limitsText(live({ code: "basic", attendeePerEventLimit: 1200, stallLimit: 1, teamMemberLimit: 1 }))).toBe("1 event · 1,200 attendees · 1 stall · 1 team seat");
  });

  it("prices in Indian grouping, keeps paise only when present, and quotes Enterprise as a start", () => {
    expect(formatInr(149000)).toBe("₹1,49,000");
    expect(formatInr(7499.5)).toBe("₹7,499.50");
    expect(planPrice(written("enterprise"))).toBe("From ₹3,00,000");
    expect(["free", "basic", "events_monthly", "events_yearly", "enterprise"].map((c) => planCadence(written(c)))).toEqual(["forever", "per event", "per month", "per year", "per year"]);
  });
});

describe("launch offer text", () => {
  const offers = { founding: { slotLimit: 30, discountPercent: 25, discountMonths: 12, firstGrowthFree: false }, annual: { price: 120000, deadline: "2027-06-30T18:29:59.999Z" } };

  it("promises nothing until the live offers load, or once they are off", () => {
    expect(foundingOfferText(undefined, WRITTEN_PLANS)).toBeNull();
    expect(annualOfferText(undefined, WRITTEN_PLANS)).toBeNull();
    expect(foundingOfferText({ founding: null, annual: null }, WRITTEN_PLANS)).toBeNull();
  });

  it("follows the live numbers and the plans' own names, without plans that are switched off", () => {
    expect(foundingOfferText(offers, WRITTEN_PLANS, "organizers to buy a plan")).toBe("The first 30 organizers to buy a plan get 25% off Basic, Starter and Growth for 12 months.");
    const renamed = [live({ code: "starter", name: "Pro" }), live({ code: "growth" })];
    expect(foundingOfferText({ ...offers, founding: { ...offers.founding, firstGrowthFree: true } }, renamed)).toBe("The first 30 organizers get their first Growth event free and 25% off Pro and Growth for 12 months.");
    expect(annualOfferText(offers, WRITTEN_PLANS)).toBe("Growth Annual is ₹1,20,000 for the first year if paid before 30 June 2027.");
    expect(annualOfferText(offers, renamed)).toBeNull();
  });
});
