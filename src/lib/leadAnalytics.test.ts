import { describe, expect, it } from "vitest";
import { combineLeadAnalytics, type LeadTotals } from "./leadAnalytics";

const exhibition: LeadTotals = { totalLeads: 90, newLeads: 40, contactedLeads: 20, convertedLeads: 9, lostLeads: 3, conversionRate: 0.1, followUpsDue: 5, visitorsInteractedWith: 80 };
const event: LeadTotals = { totalLeads: 10, newLeads: 4, contactedLeads: 2, convertedLeads: 5, lostLeads: 0, conversionRate: 0.5, followUpsDue: 1, visitorsInteractedWith: 10 };

describe("combineLeadAnalytics", () => {
  it("adds the counts and works out the rate from the combined counts", () => {
    expect(combineLeadAnalytics(exhibition, event)).toEqual({
      totalLeads: 100, newLeads: 44, contactedLeads: 22, convertedLeads: 14, lostLeads: 3, conversionRate: 0.14, followUpsDue: 6, visitorsInteractedWith: 90,
    });
  });

  it("uses whichever part has loaded", () => {
    expect(combineLeadAnalytics(undefined, event)).toEqual(event);
    expect(combineLeadAnalytics(exhibition, null)).toEqual(exhibition);
  });

  it("is undefined until something loads, and a zero rate with no leads", () => {
    expect(combineLeadAnalytics(undefined, undefined)).toBeUndefined();
    expect(combineLeadAnalytics({ ...event, totalLeads: 0, convertedLeads: 0 })?.conversionRate).toBe(0);
  });
});
