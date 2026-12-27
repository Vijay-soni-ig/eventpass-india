import { describe, expect, it } from "vitest";
import { buildRazorpayCheckoutOptions } from "./razorpayCheckoutOptions";

describe("buildRazorpayCheckoutOptions", () => {
  const base = { publicKey: "rzp_test_x", providerOrderId: "order_1", amount: "1180.50", currency: "INR", onPaid: () => undefined };

  it("disables in-widget retry so every attempt gets its own order", () => {
    expect(buildRazorpayCheckoutOptions(base).retry).toEqual({ enabled: false });
  });

  it("sends the amount in paise, rounded, with the order and key", () => {
    const options = buildRazorpayCheckoutOptions(base);
    expect(options).toMatchObject({ key: "rzp_test_x", order_id: "order_1", currency: "INR", amount: 118050 });
    expect(buildRazorpayCheckoutOptions({ ...base, amount: 0.1 + 0.2 }).amount).toBe(30);
  });

  it("hands the widget's success response to the caller", () => {
    const seen: string[] = [];
    const options = buildRazorpayCheckoutOptions({ ...base, onPaid: (r) => void seen.push(r.razorpay_payment_id) });
    void options.handler({ razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: "s" });
    expect(seen).toEqual(["pay_1"]);
  });

  it("tells the caller when the payment window is closed without a payment", () => {
    let closed = 0;
    buildRazorpayCheckoutOptions({ ...base, onClosed: () => void (closed += 1) }).modal?.ondismiss();
    expect(closed).toBe(1);
  });
});
