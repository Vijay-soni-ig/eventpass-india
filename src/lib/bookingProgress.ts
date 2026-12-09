import type { ParticipationStatus } from "@/hooks/exhibitor/useParticipations";

export const BOOKING_STEPS = ["Applied", "Approved", "Stall reserved", "Payment", "Confirmed"] as const;

/** Where a booking is on the way from application to a confirmed stall; null once it has left that path. */
export function bookingStepIndex(status: ParticipationStatus): number | null {
  switch (status) {
    case "applied": return 0;
    case "approved":
    case "stall_pending": return 1;
    case "stall_reserved": return 2;
    case "payment_pending": return 3;
    case "confirmed": return 4;
    default: return null; // rejected, cancelled
  }
}
