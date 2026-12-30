import { describe, expect, it } from "vitest";
import { commissionLabel, commissionShort, feePayerText, hasCommission, type LiveCommission } from "@/lib/commission";

const percent = (feePercent: number, paidBy: LiveCommission["paidBy"] = "organizer"): LiveCommission => ({ feeType: "percentage", feePercent, feeFixedAmount: null, paidBy });

describe("commission wording", () => {
  it("reads as the 0% promise while ExhibitTix takes nothing", () => {
    expect(hasCommission(null)).toBe(false);
    expect(commissionShort(null)).toBe("0%");
    expect(commissionLabel(undefined)).toBe("0% commission");
  });

  it("describes a percentage, a fixed fee and both", () => {
    expect(commissionShort(percent(3.5))).toBe("3.5%");
    expect(commissionShort(percent(2))).toBe("2%");
    expect(commissionShort({ feeType: "fixed", feePercent: null, feeFixedAmount: 5, paidBy: "organizer" })).toBe("₹5 per order");
    expect(commissionShort({ feeType: "percentage_plus_fixed", feePercent: 3.5, feeFixedAmount: 5, paidBy: "organizer" })).toBe("3.5% + ₹5");
    expect(commissionLabel(percent(3.5))).toBe("3.5% platform fee");
  });

  it("says who pays", () => {
    expect(feePayerText(percent(3, "attendee"))).toBe("added at checkout and paid by the buyer");
    expect(feePayerText(percent(3, "organizer"))).toBe("taken from your payout");
  });
});
