import { describe, expect, it } from "vitest";
import { lifecycleConfirmCopy } from "./eventLifecycleConfirm";
import type { EventCancellationPreview, EventSummary } from "@/hooks/useEvents";

const summary = (overrides: Partial<EventSummary> = {}): EventSummary => ({
  tickets: { sold: 312, active: 300, used: 12, cancelled: 0, refunded: 4 },
  registrations: { confirmed: 40, pending: 2, cancelled: 1 },
  checkIns: 12,
  paidOrders: 150,
  money: { grossPaid: 190000, refundedAmount: 6000, net: 184000 },
  exhibition: { confirmedStallBookings: 14 },
  ...overrides,
});

const preview = (overrides: Partial<EventCancellationPreview> = {}): EventCancellationPreview => ({
  eventStatus: "PUBLISHED",
  canCancel: true,
  alreadyCancelled: false,
  refunds: { orders: 164, ticketOrders: 150, stallBookings: 14, totalAmount: 184000, currency: "INR" },
  notRefunded: { checkedIn: 3, free: 10 },
  notices: { attendees: 302, exhibitors: 14 },
  ...overrides,
});

describe("lifecycleConfirmCopy", () => {
  it("states how many orders are refunded, the total, and who is messaged, and requires the event name", () => {
    const copy = lifecycleConfirmCopy("CANCELLED", "Tech Expo", null, preview());
    expect(copy.destructive).toBe(true);
    expect(copy.typeToConfirm).toBe("Tech Expo");
    expect(copy.confirmLabel).toBe("Cancel event and refund");
    const text = copy.consequences.join(" ");
    expect(text).toContain("164 paid orders (including 14 stall bookings) will be refunded in full: ₹1,84,000 in total");
    expect(text).toContain("3 orders with a ticket already checked in are not refunded automatically");
    expect(text).toContain("302 ticket holders and registrants and 14 exhibitors get an in-app message and an email");
    expect(text).toContain("can't be published again");
    // The old copy said refunds and messages were manual. They are automatic now.
    expect(text).not.toContain("not issued automatically");
    expect(text).not.toContain("not messaged automatically");
  });

  it("says what the refunds cost the organizer only when ExhibitTix collected the money", () => {
    const refunds = { orders: 2, ticketOrders: 2, stallBookings: 0, totalAmount: 2000, currency: "INR" as const };
    const text = (feeAmount: number) => lifecycleConfirmCopy("CANCELLED", "X", null, preview({ refunds: { ...refunds, feeAmount } })).consequences.join(" ");
    expect(text(47)).toMatch(/₹47(\.00)? comes off your ExhibitTix balance/);
    expect(text(0)).not.toContain("ExhibitTix balance");
  });

  it("hides money when the member can't see payments", () => {
    const text = lifecycleConfirmCopy("CANCELLED", "X", null, preview({ refunds: { orders: 2, ticketOrders: 2, stallBookings: 0, totalAmount: null, currency: "INR" } })).consequences.join(" ");
    expect(text).not.toContain("₹");
    expect(text).toContain("2 paid orders will be refunded in full to the original payment method");
  });

  it("says so plainly when there is nothing to refund and nobody to tell", () => {
    const text = lifecycleConfirmCopy("CANCELLED", "X", null, preview({
      refunds: { orders: 0, ticketOrders: 0, stallBookings: 0, totalAmount: 0, currency: "INR" },
      notRefunded: { checkedIn: 0, free: 0 },
      notices: { attendees: 0, exhibitors: 0 },
    })).consequences.join(" ");
    expect(text).toContain("No paid orders to refund.");
    expect(text).toContain("nobody is messaged");
  });

  it("uses the singular for one person", () => {
    const text = lifecycleConfirmCopy("CANCELLED", "X", null, preview({ notices: { attendees: 1, exhibitors: 0 } })).consequences.join(" ");
    expect(text).toContain("1 ticket holder or registrant gets an in-app message");
  });

  it("still warns, and still promises the refund, when the counts could not be loaded", () => {
    const copy = lifecycleConfirmCopy("CANCELLED", "X", null, null);
    expect(copy.consequences[0]).toContain("couldn't load");
    expect(copy.consequences[0]).toContain("refunded in full");
  });

  it("pause and complete are not destructive and don't ask for typed confirmation", () => {
    for (const target of ["PAUSED", "COMPLETED"] as const) {
      const copy = lifecycleConfirmCopy(target, "X", summary());
      expect(copy.destructive).toBe(false);
      expect(copy.typeToConfirm).toBeUndefined();
    }
  });
});
