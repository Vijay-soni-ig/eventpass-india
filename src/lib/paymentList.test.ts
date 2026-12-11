import { describe, expect, it } from "vitest";
import { canOfferRefund, paymentQuery, paymentStatusMeta, type PaymentRow } from "./paymentList";

const row = (over: Partial<PaymentRow> = {}): PaymentRow => ({
  key: "order-1", type: "order", paymentId: "pay-1", who: "Asha", eventKey: "event:e1", eventName: "Expo", what: "Adult × 2",
  amount: "1000", refundedAmount: "0", status: "paid", createdAt: "2026-12-01T00:00:00Z", reference: "PAY1",
  allowPartialRefund: false, canRefund: true, ...over,
});

describe("paymentQuery", () => {
  it("leaves defaults out", () => {
    expect(paymentQuery({ event: "all", view: "all", search: "  " })).toBe("");
    expect(paymentQuery({ event: "all", view: "all", search: "", page: 1 })).toBe("");
  });
  it("carries event, view, search and page", () => {
    expect(paymentQuery({ event: "exhibition:x1", view: "refunded", search: " asha ", page: 3 })).toBe("?event=exhibition%3Ax1&view=refunded&search=asha&page=3");
  });
});

describe("canOfferRefund", () => {
  it("offers a paid or part-refunded payment with money left", () => {
    expect(canOfferRefund(row())).toBe(true);
    expect(canOfferRefund(row({ status: "partially_refunded", refundedAmount: "400" }))).toBe(true);
  });
  it("does not offer used, unpaid, fully refunded or free ones", () => {
    expect(canOfferRefund(row({ canRefund: false }))).toBe(false);
    expect(canOfferRefund(row({ status: "pending" }))).toBe(false);
    expect(canOfferRefund(row({ status: "partially_refunded", refundedAmount: "1000" }))).toBe(false);
    expect(canOfferRefund(row({ amount: 0 }))).toBe(false);
    expect(canOfferRefund(row({ paymentId: null }))).toBe(false);
  });
});

describe("paymentStatusMeta", () => {
  it("names known statuses and falls back for unknown ones", () => {
    expect(paymentStatusMeta("partially_refunded").label).toBe("Part refunded");
    expect(paymentStatusMeta("on_hold").label).toBe("on hold");
  });
});
