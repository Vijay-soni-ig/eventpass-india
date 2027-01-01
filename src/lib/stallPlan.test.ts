import { describe, expect, it } from "vitest";
import { evenShares, missedRuleForExhibitor, nextPart, planDay, planPartName, scheduleSummary, suggestDates, tooLateForPlan, type StallSchedule } from "./stallPlan";

const schedule = (over: Partial<StallSchedule> = {}): StallSchedule => ({
  id: "s", stallId: "x", status: "ACTIVE", total: 1000, paid: 300, due: 700, missedRule: "KEEP", graceDays: 7, releasedAt: null,
  instalments: [
    { id: "a", number: 0, amount: 300, dueOn: "2027-01-01", status: "PAID", paidAt: null, paymentId: "p", missed: false, payBy: null },
    { id: "b", number: 1, amount: 700, dueOn: "2027-02-01", status: "DUE", paidAt: null, paymentId: null, missed: false, payBy: null },
  ],
  ...over,
});

describe("stall payment plan words", () => {
  it("names parts and days", () => {
    expect(planPartName(0)).toBe("Deposit");
    expect(planPartName(1)).toBe("Payment 2");
    expect(planDay("2027-02-01")).toBe("1 Feb 2027");
  });
  it("knows when a plan can no longer be set up", () => {
    expect(tooLateForPlan("2027-01-02", "2027-01-01")).toBe(false);
    expect(tooLateForPlan("2027-01-01", "2027-01-01")).toBe(true);
    expect(tooLateForPlan("2026-12-31", "2027-01-01")).toBe(true);
    expect(tooLateForPlan(null, "2027-01-01")).toBe(false);
  });
  it("says what a missed payment costs", () => {
    expect(missedRuleForExhibitor({ missedRule: "KEEP", graceDays: 7 }, 300)).toContain("stays yours");
    expect(missedRuleForExhibitor({ missedRule: "RELEASE_KEEP_DEPOSIT", graceDays: 7 }, 300)).toContain("deposit of ₹300 is not refunded");
    expect(missedRuleForExhibitor({ missedRule: "RELEASE_REFUND_ALL", graceDays: 7 }, 300)).toContain("Everything you paid is refunded");
  });
  it("finds the next part and sums a plan up", () => {
    expect(nextPart(schedule())?.id).toBe("b");
    expect(nextPart(schedule({ status: "RELEASED" }))).toBeUndefined();
    expect(scheduleSummary(schedule())).toEqual({ text: "Next ₹700 by 1 Feb 2027", tone: "ok" });
    expect(scheduleSummary(schedule({ status: "COMPLETED" })).tone).toBe("done");
  });
});

describe("a plan to start from", () => {
  it("always adds up to 100%", () => {
    for (let count = 1; count <= 5; count += 1) expect(30 + evenShares(30, count).reduce((sum, value) => sum + value, 0)).toBe(100);
  });
  it("spreads dates before the event, leaving the late days free", () => {
    const dates = suggestDates("2027-01-01", "2027-03-01", 3, 7);
    expect(dates[2]).toBe("2027-02-21");
    expect([...dates].sort()).toEqual(dates);
    expect(dates[0] > "2027-01-01").toBe(true);
  });
  it("suggests nothing when there is no room", () => {
    expect(suggestDates("2027-01-01", "2027-01-05", 2, 7)).toEqual(["", ""]);
    expect(suggestDates("2027-01-01", null, 1, 7)).toEqual([""]);
  });
});
