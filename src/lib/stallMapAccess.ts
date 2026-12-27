import type { Participation } from "@/hooks/exhibitor/useParticipations";
import type { BookingBlock } from "@/lib/exhibitorKyc";
import { stallBookingClosedReason } from "@/lib/exhibitorBookings";

/** Why the map is browse-only for this participation, or null when the exhibitor can reserve now or change the stall they hold. */
export function readOnlyReason(participation: Participation, canManage: boolean, bookingBlock: BookingBlock | null): string | null {
  if (!canManage) return "Your role can look at the stall map but cannot reserve stalls.";
  if (bookingBlock) return `${bookingBlock.title}. ${bookingBlock.message}`;
  switch (participation.status) {
    case "approved":
    case "stall_reserved":
    case "payment_pending":
      return stallBookingClosedReason(participation.exhibition);
    case "applied":
      return "You can reserve a stall once the organizer approves your application.";
    case "stall_pending":
      return "Select a stall from My bookings to continue.";
    case "confirmed":
      return "Your booking is confirmed. Your stall is outlined on the map.";
    default:
      return "Stalls can't be reserved for this participation.";
  }
}
