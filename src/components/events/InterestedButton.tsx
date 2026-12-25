import { Star } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useEventInterestState, useToggleEventInterest } from "@/hooks/useEventInterest";

/**
 * "Interested": a one-tap signal that tells other visitors the event is worth a look. Signed-out visitors are sent
 * to sign in and come straight back.
 */
export function InterestedButton({ eventId, returnTo, className = "" }: { eventId: string; returnTo: string; className?: string }) {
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
      className={interested ? "gap-2" : `gap-2 ${className}`}
      onClick={onClick}
      disabled={pending}
      aria-pressed={interested}
      aria-label={interested ? "Remove your interest in this event" : "I'm interested in this event"}
    >
      <Star className={`h-4 w-4 ${interested ? "fill-current text-warning" : ""}`} aria-hidden="true" />
      {interested ? "Interested" : "I'm interested"}
    </Button>
  );
}
