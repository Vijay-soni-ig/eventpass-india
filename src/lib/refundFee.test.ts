import { describe, expect, it } from "vitest";
import { refundFeeNote } from "./refundFee";

describe("refundFeeNote", () => {
  it("names the fee when ExhibitTix collected the payment", () => {
    expect(refundFeeNote({ amount: "1000", gatewayFeeAmount: "23.6", collectedForOrganizerId: "org" })).toContain("₹23.60");
  });
  it("says nothing for the organizer's own gateway or a payment without a fee", () => {
    expect(refundFeeNote({ amount: 1000, gatewayFeeAmount: 23.6, collectedForOrganizerId: null })).toBeNull();
    expect(refundFeeNote({ amount: 1000, gatewayFeeAmount: 0, collectedForOrganizerId: "org" })).toBeNull();
  });
});
