import { describe, expect, it } from "vitest";
import { soldTotals } from "./bookingTotals";
import type { PaymentStatus } from "@/types/exhibitor";

const booking = (paymentStatus: PaymentStatus, quantity: number, amountPaid: string) => ({ paymentStatus, quantity, amountPaid });

describe("soldTotals", () => {
  it("counts only paid and partly refunded bookings", () => {
    const totals = soldTotals([
      booking("paid", 2, "598"),
      booking("created", 1, "299"),
      booking("failed", 1, "299"),
      booking("refunded", 1, "299"),
      booking("partially_refunded", 1, "299"),
    ]);
    expect(totals).toEqual({ quantity: 3, revenue: 897 });
  });
});
