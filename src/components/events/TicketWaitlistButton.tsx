import { useState } from "react";
import { BellRing } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/apiClient";

/**
 * "Tell me if one frees up" for a sold-out ticket type. Nothing is held for the person: they get one notice
 * when tickets free up and then book first come, first served. Signed-out visitors sign in and come back.
 */
export function TicketWaitlistButton({ ticketTypeId, returnTo }: { ticketTypeId: string; returnTo: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const key = ["ticket-waitlist", ticketTypeId];
  const state = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ onWaitlist: boolean }>(`/api/event-ticket-waitlist/${ticketTypeId}`),
    enabled: !!user,
  });
  const onList = !!user && !!state.data?.onWaitlist;

  const toggle = async () => {
    if (!user) {
      toast.error("Please sign in to join the waitlist");
      navigate(`/auth?redirect=${encodeURIComponent(returnTo)}`);
      return;
    }
    setBusy(true);
    try {
      if (onList) {
        await api.delete(`/api/event-ticket-waitlist/${ticketTypeId}`);
        toast.success("You are off the waitlist.");
      } else {
        await api.post("/api/event-ticket-waitlist", { eventTicketTypeId: ticketTypeId });
        toast.success("You are on the waitlist. We will tell you if a ticket frees up.");
      }
      await queryClient.invalidateQueries({ queryKey: key });
    } catch {
      toast.error("Couldn't update the waitlist. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
      <span className="text-xs text-muted-foreground">{onList ? "We will tell you if one frees up. Tickets are not held for you." : "Sold out. Get a notice if tickets free up."}</span>
      <Button type="button" size="sm" variant={onList ? "secondary" : "outline"} className="gap-2" onClick={() => void toggle()} disabled={busy} aria-pressed={onList}>
        <BellRing className="h-4 w-4" aria-hidden="true" />{onList ? "Leave waitlist" : "Join waitlist"}
      </Button>
    </div>
  );
}
