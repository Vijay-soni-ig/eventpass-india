import { describe, expect, it } from "vitest";
import { countPaymentViews, csvCell, paymentStatusMeta, paymentTotals } from "./paymentList";

const rows = [
  { status: "paid", amount: "1000", refundedAmount: "0" },
  { status: "partially_refunded", amount: 500, refundedAmount: 200 },
  { status: "refunded", amount: 300, refundedAmount: 300 },
  { status: "created", amount: 999, refundedAmount: 0 },
  { status: "failed", amount: 50, refundedAmount: 0 },
];

describe("paymentList", () => {
  it("counts payments by what happened to them", () => {
    expect(countPaymentViews(rows)).toEqual({ all: 5, paid: 1, refunded: 2, not_completed: 2 });
  });

  it("totals only money that was actually taken", () => {
    expect(paymentTotals(rows)).toEqual({ received: 1800, refunded: 500, net: 1300 });
  });

  it("names statuses from the payer's side and keeps CSV cells safe", () => {
    expect(paymentStatusMeta("created").label).toBe("Not paid");
    expect(paymentStatusMeta("partially_refunded").label).toBe("Part refunded");
    expect(csvCell("=SUM(A1)")).toBe(`"'=SUM(A1)"`);
    expect(csvCell('He said "hi"')).toBe(`"He said ""hi"""`);
  });
});
