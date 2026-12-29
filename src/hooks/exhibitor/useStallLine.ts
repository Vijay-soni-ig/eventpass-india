import type { Participation } from "@/hooks/exhibitor/useParticipations";
import { useSaleLine } from "@/hooks/useSaleLine";
import { mustWait } from "@/lib/saleLine";

/** The waiting line for stalls of an exhibition that opened booking at a set time. The map stays open to look at. */
export function useStallLine(participation: Participation, canBook: boolean) {
  const chooses = participation.status === "approved" || participation.status === "stall_reserved" || participation.status === "payment_pending";
  const line = useSaleLine("stalls", participation.id, canBook && chooses && Boolean(participation.exhibition?.stallBookingOpensAt));
  const reason = line.loading ? "Looking for your place in the line."
    : !mustWait(line.line) ? null
      : line.line.state === "missed" ? "Your turn is over. Join the line again to reserve a stall."
        : line.line.state === "waiting" && !line.line.opensAt ? "You can reserve a stall when it's your turn." : "You can reserve a stall when booking opens.";
  return { ...line, reason, timezone: participation.exhibition?.timezone };
}
export type StallLine = ReturnType<typeof useStallLine>;
