import { describe, expect, it } from "vitest";
import { campaignDelivery, campaignStatus } from "./campaignStatus";

const base = { recipientCount: 0, sentCount: 0, failedCount: 0 };

describe("campaignStatus", () => {
  it("reads a queued campaign as sending until every message has a result", () => {
    expect(campaignStatus({ ...base, status: "QUEUED", recipientCount: 5, sentCount: 2 }).label).toBe("Sending");
    expect(campaignStatus({ ...base, status: "QUEUED", recipientCount: 5, sentCount: 4, failedCount: 1 }).label).toBe("Sent");
    expect(campaignStatus({ ...base, status: "DRAFT" }).label).toBe("Draft");
    expect(campaignStatus({ ...base, status: "CANCELLED" }).label).toBe("Discarded");
  });
});

describe("campaignDelivery", () => {
  it("summarises delivery, leaving out zero parts", () => {
    expect(campaignDelivery({ ...base, status: "QUEUED", recipientCount: 16, sentCount: 12, failedCount: 1 })).toBe("12 sent · 1 failed · 3 waiting of 16");
    expect(campaignDelivery({ ...base, status: "QUEUED", recipientCount: 2, sentCount: 2 })).toBe("2 sent of 2");
    expect(campaignDelivery({ ...base, status: "DRAFT" })).toBeNull();
  });
});
