import { Star } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useEventInterestState, useToggleEventInterest } from "@/hooks/useEventInterest";

/**
 * "Interested": a one-tap signal that tells other visitors the event is worth a look. Signed-out visitors are sent
 * to sign in and come straight back. `compact` is the icon-and-word version for the phone's bottom bar.
 */
export function InterestedButton({ eventId, returnTo, compact = false }: { eventId: string; returnTo: string; compact?: boolean }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data: state } = useEventInterestState(eventId, !!user);
  const { add, remove } = useToggleEventInterest(eventId);
  const pending = add.isPending || remove.isPending;
  const interested = !!user && !!state?.interested;

  const onClick = () => {
    if (!user) {
      toast.error("Please sign in to show your interest");
      navigate(`/auth?redirect=${encodeURIComponent(returnTo)}`);
      return;
    }
    const mutation = interested ? remove : add;
    mutation.mutate(undefined, { onError: () => toast.error("Couldn't update your interest. Please try again.") });
  };

  return (
    <Button
      type="button"
      variant={interested ? "secondary" : "outline"}
      size={compact ? "lg" : "default"}
      className={compact ? "shrink-0 gap-1.5 px-3" : "gap-2"}
      onClick={onClick}
      disabled={pending}
      aria-pressed={interested}
      aria-label={interested ? "Remove your interest in this event" : "I'm interested in this event"}
    >
      <Star className={`h-4 w-4 ${interested ? "fill-current text-warning" : ""}`} aria-hidden="true" />
      {interested ? "Interested" : compact ? "Interested" : "I'm interested"}
    </Button>
  );
}
