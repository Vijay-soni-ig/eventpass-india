import { describe, expect, it } from "vitest";
import { describeCancellation } from "./eventCancellationView";
import type { EventCancellationStatus } from "@/hooks/useEvents";

const status = (overrides: Partial<EventCancellationStatus> = {}): EventCancellationStatus => ({
  id: "c1",
  status: "COMPLETED",
  createdAt: "2026-12-03T10:00:00Z",
  completedAt: "2026-12-03T10:01:00Z",
  reason: null,
  noticesQueued: true,
  lastError: null,
  counts: { total: 10, queued: 0, pending: 0, refunded: 10, failed: 0, skipped: 0 },
  amounts: { queued: 0, pending: 0, refunded: 5000, failed: 0 },
  issues: [],
  canRetry: false,
  ...overrides,
});

describe("describeCancellation", () => {
  it("shows progress while refunds are still being requested", () => {
    const view = describeCancellation(status({ status: "RUNNING", counts: { total: 10, queued: 6, pending: 4, refunded: 0, failed: 0, skipped: 0 } }));
    expect(view.tone).toBe("progress");
    expect(view.detail).toContain("4 orders of 10 sent for refund");
    expect(view.percentDone).toBe(0);
  });

  it("waits for the provider when refunds are requested but unconfirmed", () => {
    const view = describeCancellation(status({ counts: { total: 3, queued: 0, pending: 2, refunded: 1, failed: 0, skipped: 0 }, amounts: { queued: 0, pending: 1000, refunded: 500, failed: 0 } }));
    expect(view.tone).toBe("waiting");
    expect(view.detail).toContain("2 refunds are waiting for the payment provider");
    expect(view.percentDone).toBe(33);
    expect(view.rows.find((row) => row.key === "pending")?.amount).toBe("₹1,000");
  });

  it("calls out failures first, even when others are pending", () => {
    const view = describeCancellation(status({ counts: { total: 4, queued: 0, pending: 1, refunded: 2, failed: 1, skipped: 0 }, canRetry: true }));
    expect(view.tone).toBe("attention");
    expect(view.headline).toBe("1 refund failed");
  });

  it("reports success with the refunded total, or no money when the member can't see payments", () => {
    expect(describeCancellation(status()).detail).toContain("10 orders refunded in full: ₹5,000");
    const hidden = describeCancellation(status({ amounts: null }));
    expect(hidden.detail).not.toContain("₹");
    expect(hidden.rows.every((row) => row.amount === null)).toBe(true);
  });

  it("counts skipped orders as settled and handles events with nothing to refund", () => {
    expect(describeCancellation(status({ counts: { total: 2, queued: 0, pending: 0, refunded: 1, failed: 0, skipped: 1 } })).percentDone).toBe(100);
    const empty = describeCancellation(status({ counts: { total: 0, queued: 0, pending: 0, refunded: 0, failed: 0, skipped: 0 } }));
    expect(empty.headline).toBe("No paid orders to refund");
    expect(empty.rows).toHaveLength(0);
  });
});
