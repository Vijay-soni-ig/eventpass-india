import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useSelectStall, type Participation } from "@/hooks/exhibitor/useParticipations";
import { holdsUnpaidStall } from "@/lib/exhibitorBookings";

/**
 * Reserving a stall from the map or the list. An exhibitor who holds one that is not paid for changes it: the server
 * gives the old stall back only once the new one is theirs.
 */
export function useReserveStall(participation: Participation, onReserved: (participationId: string) => void) {
  const queryClient = useQueryClient();
  const selectStall = useSelectStall();
  const holds = holdsUnpaidStall(participation);
  const current = holds ? participation.stalls?.[0] ?? null : null;
  const currentCode = current ? current.code ?? current.id.slice(0, 6) : null;

  return {
    reserving: selectStall.isPending,
    /** The stall they give up by reserving another one. */
    current,
    labels: {
      action: holds ? "Switch to this stall" : "Reserve this stall",
      busy: holds ? "Switching..." : "Reserving...",
      note: holds
        ? `Stall ${currentCode ?? "you hold"} is released once this one is yours. We hold it for 1 hour while you review and pay.`
        : "We hold it for 1 hour while you review and pay.",
    },
    reserve: (stallId: string) =>
      selectStall.mutate(
        { id: participation.id, stallId, change: holds },
        {
          // The booking opens next with the stall and the time left; on a phone a toast would cover its button.
          onSuccess: () => onReserved(participation.id),
          onError: (err) => {
            toast.error(err instanceof Error ? err.message : "Failed to reserve stall");
            // Their turn may be over: show where they are in the line now.
            void queryClient.invalidateQueries({ queryKey: ["sale-line", "stalls", participation.id] });
          },
        },
      ),
  };
}
