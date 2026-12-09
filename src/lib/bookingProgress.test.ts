import { describe, expect, it } from "vitest";
import { bookingStepIndex } from "./bookingProgress";

describe("bookingStepIndex", () => {
  it("places each live status on the booking path", () => {
    expect(bookingStepIndex("applied")).toBe(0);
    expect(bookingStepIndex("approved")).toBe(1);
    expect(bookingStepIndex("stall_reserved")).toBe(2);
    expect(bookingStepIndex("payment_pending")).toBe(3);
    expect(bookingStepIndex("confirmed")).toBe(4);
  });

  it("has no step for bookings that left the path", () => {
    expect(bookingStepIndex("rejected")).toBeNull();
    expect(bookingStepIndex("cancelled")).toBeNull();
  });
});
