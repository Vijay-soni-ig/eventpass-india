import { describe, expect, it } from "vitest";
import { featuredListingState } from "./featuredListingState";

const base = { status: "ACTIVE" as const, paidAt: "2026-12-22T00:00:00Z", startsAt: "2026-12-22T00:00:00Z", showing: true, refundInProgress: false };

describe("featured listing state for admins", () => {
  it("tells a run on the site from one whose event is hidden", () => {
    expect(featuredListingState(base).label).toBe("Showing now");
    expect(featuredListingState({ ...base, showing: false }).label).toBe("Paid, hidden");
  });

  it("puts a refund on the way before everything but a finished one", () => {
    expect(featuredListingState({ ...base, refundInProgress: true }).label).toBe("Refund on the way");
    expect(featuredListingState({ ...base, status: "REFUNDED" }).label).toBe("Refunded");
  });

  it("separates paid but never started, ended, and never paid", () => {
    expect(featuredListingState({ ...base, status: "EXPIRED", startsAt: null, showing: false }).label).toBe("Paid, not started");
    expect(featuredListingState({ ...base, status: "EXPIRED", showing: false }).label).toBe("Ended");
    expect(featuredListingState({ ...base, status: "EXPIRED", paidAt: null, startsAt: null, showing: false }).label).toBe("Not paid");
    expect(featuredListingState({ ...base, status: "AWAITING_PAYMENT", paidAt: null, startsAt: null, showing: false }).label).toBe("Waiting for payment");
  });
});
