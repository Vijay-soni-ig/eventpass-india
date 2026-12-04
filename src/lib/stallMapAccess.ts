import type { Participation } from "@/hooks/exhibitor/useParticipations";
import type { BookingBlock } from "@/lib/exhibitorKyc";

/** Why the map is browse-only for this participation, or null when the exhibitor can reserve now. */
export function readOnlyReason(participation: Participation, canManage: boolean, bookingBlock: BookingBlock | null): string | null {
  if (!canManage) return "Your role can look at the stall map but cannot reserve stalls.";
  if (bookingBlock) return `${bookingBlock.title}. ${bookingBlock.message}`;
  switch (participation.status) {
    case "approved":
      return null;
    case "applied":
      return "You can reserve a stall once the organizer approves your application.";
    case "stall_pending":
      return "Select a stall from My participations to continue.";
    case "stall_reserved":
    case "payment_pending":
      return "You already hold a stall. Finish booking it from My participations, or let the hold lapse to pick another.";
    case "confirmed":
      return "Your booking is confirmed. Your stall is outlined on the map.";
    default:
      return "Stalls can't be reserved for this participation.";
  }
}
