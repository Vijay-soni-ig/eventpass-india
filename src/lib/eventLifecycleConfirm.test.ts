import { describe, expect, it } from "vitest";
import { lifecycleConfirmCopy } from "./eventLifecycleConfirm";
import type { EventSummary } from "@/hooks/useEvents";

const summary = (overrides: Partial<EventSummary> = {}): EventSummary => ({
  tickets: { sold: 312, active: 300, used: 12, cancelled: 0, refunded: 4 },
  registrations: { confirmed: 40, pending: 2, cancelled: 1 },
  checkIns: 12,
  paidOrders: 150,
  money: { grossPaid: 190000, refundedAmount: 6000, net: 184000 },
  exhibition: { confirmedStallBookings: 14, paidVisitorTickets: 0 },
  ...overrides,
});

describe("lifecycleConfirmCopy", () => {
  it("names ticket holders, money and exhibitors before cancelling, and requires the event name", () => {
    const copy = lifecycleConfirmCopy("CANCELLED", "Tech Expo", summary());
    expect(copy.destructive).toBe(true);
    expect(copy.typeToConfirm).toBe("Tech Expo");
    const text = copy.consequences.join(" ");
    expect(text).toContain("300 ticket holders");
    expect(text).toContain("₹1,84,000");
    expect(text).toContain("14 paid stall bookings");
    // The server does not refund or notify on cancel, so the copy must not promise it.
    expect(text).toContain("not issued automatically");
    expect(text).toContain("not messaged automatically");
    expect(text).toContain("can't be published again");
  });

  it("hides money when the member can't see payments", () => {
    const text = lifecycleConfirmCopy("CANCELLED", "X", summary({ money: null })).consequences.join(" ");
    expect(text).not.toContain("₹");
  });

  it("still warns when the counts could not be loaded", () => {
    const copy = lifecycleConfirmCopy("CANCELLED", "X", null);
    expect(copy.consequences[0]).toContain("couldn't load");
  });

  it("pause and complete are not destructive and don't ask for typed confirmation", () => {
    for (const target of ["PAUSED", "COMPLETED"] as const) {
      const copy = lifecycleConfirmCopy(target, "X", summary());
      expect(copy.destructive).toBe(false);
      expect(copy.typeToConfirm).toBeUndefined();
    }
  });
});
