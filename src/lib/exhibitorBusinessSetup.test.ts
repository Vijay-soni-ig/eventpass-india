import { describe, expect, it } from "vitest";
import { businessSetupProgress } from "./exhibitorBusinessSetup";

describe("businessSetupProgress", () => {
  it("can reach 100% without bank verification, which does not exist yet", () => {
    expect(businessSetupProgress({ profileCompletion: 100, kycStatus: "verified", bankDetailsProvided: true, includeBank: true })).toEqual({ percent: 100, remaining: [] });
  });
  it("counts KYC and says what is left", () => {
    expect(businessSetupProgress({ profileCompletion: 100, kycStatus: "pending", bankDetailsProvided: false, includeBank: true })).toEqual({
      percent: 33,
      remaining: ["submit KYC", "add bank details"],
    });
    expect(businessSetupProgress({ profileCompletion: 50, kycStatus: "under_review", bankDetailsProvided: true, includeBank: true }).remaining).toEqual([
      "complete the company profile",
      "wait for KYC review",
    ]);
  });
  it("leaves bank details out for members who cannot manage them", () => {
    expect(businessSetupProgress({ profileCompletion: 100, kycStatus: "verified", bankDetailsProvided: false, includeBank: false })).toEqual({ percent: 100, remaining: [] });
  });
});
