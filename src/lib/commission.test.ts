import { describe, expect, it } from "vitest";
import { commissionLabel, commissionShort, estimatedFee, feePayerText, hasCommission, type LiveCommission } from "@/lib/commission";
import { EXAMPLE_EVENT, exampleSales, pricingExampleRows } from "@/lib/pricingExample";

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

  it("estimates the fee for the worked examples", () => {
    expect(estimatedFee(percent(2), 500000, 1000)).toBe(10000);
    expect(estimatedFee({ feeType: "percentage_plus_fixed", feePercent: 2, feeFixedAmount: 5, paidBy: "organizer" }, 500000, 1000)).toBe(15000);
  });
});

describe("the worked example follows the live commission", () => {
  it("is unchanged with no commission", () => {
    const rows = pricingExampleRows();
    expect(rows.at(-1)).toEqual({ label: "ExhibitTix Starter, 0% commission", fee: EXAMPLE_EVENT.starterPlanPrice, kept: exampleSales() - EXAMPLE_EVENT.starterPlanPrice });
  });

  it("uses today's plan price and adds an organizer-paid fee to what they pay", () => {
    const sales = exampleSales();
    const row = pricingExampleRows(EXAMPLE_EVENT, { starterPlanPrice: 15999, commission: percent(1) }).at(-1)!;
    expect(row.label).toBe("ExhibitTix Starter + 1% platform fee");
    expect(row.fee).toBe(15999 + Math.round(sales * 0.01));
    expect(row.kept).toBe(sales - row.fee);
  });

  it("leaves what the organizer keeps alone when buyers pay the fee", () => {
    const row = pricingExampleRows(EXAMPLE_EVENT, { commission: percent(1, "attendee") }).at(-1)!;
    expect(row.label).toBe("ExhibitTix Starter + 1% platform fee paid by buyers");
    expect(row.fee).toBe(EXAMPLE_EVENT.starterPlanPrice);
  });
});
