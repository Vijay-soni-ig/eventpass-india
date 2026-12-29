import { Check, ChevronDown, Star, ThumbsDown } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/useAuth";
import { useEventInterestState, useToggleEventInterest, type InterestChoice } from "@/hooks/useEventInterest";

const SAID: Record<InterestChoice, { label: string; icon: typeof Star }> = {
  GOING: { label: "Going", icon: Check },
  INTERESTED: { label: "Interested", icon: Star },
  NOT_FOR_ME: { label: "Not for me", icon: ThumbsDown },
};

/**
 * One tap says "I'm interested". Once answered, the same button opens the other answers: going, interested, not for
 * me, or none. Signed-out visitors are sent to sign in and come straight back.
 */
export function InterestedButton({ eventId, returnTo, className = "" }: { eventId: string; returnTo: string; className?: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data: state } = useEventInterestState(eventId, !!user);
  const { choose, remove } = useToggleEventInterest(eventId);
  const pending = choose.isPending || remove.isPending;
  const choice = user ? state?.choice ?? null : null;
  const failed = { onError: () => toast.error("Couldn't save your answer. Please try again.") };

  if (!choice) {
    return (
      <Button
        type="button"
        variant="outline"
        className={`gap-2 ${className}`}
        disabled={pending}
        aria-label="I'm interested in this event"
        onClick={() => {
          if (user) return choose.mutate("INTERESTED", failed);
          toast.error("Please sign in to show your interest");
          navigate(`/auth?redirect=${encodeURIComponent(returnTo)}`);
        }}
      >
        <Star className="h-4 w-4" aria-hidden="true" /> I'm interested
      </Button>
    );
  }

  const { label, icon: Icon } = SAID[choice];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="secondary" className="gap-2" disabled={pending} aria-label={`Your answer: ${label}. Change it`}>
          <Icon className={`h-4 w-4 ${choice === "INTERESTED" ? "fill-current text-warning" : ""}`} aria-hidden="true" />
          {label}
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {(Object.keys(SAID) as InterestChoice[]).filter((other) => other !== choice).map((other) => {
          const OtherIcon = SAID[other].icon;
          return (
            <DropdownMenuItem key={other} className="min-h-11 gap-2" onSelect={() => choose.mutate(other, failed)}>
              <OtherIcon className="h-4 w-4" aria-hidden="true" /> {SAID[other].label}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuItem className="min-h-11" onSelect={() => remove.mutate(undefined, failed)}>Remove my answer</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
