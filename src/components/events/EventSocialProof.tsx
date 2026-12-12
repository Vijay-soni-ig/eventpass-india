import { Heart, Star, Users } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useEventInterestState } from "@/hooks/useEventInterest";
import { followerCountLabel, interestedCountLabel } from "@/lib/socialProof";
import { InterestedButton } from "@/components/events/InterestedButton";
import { SaveButton } from "@/components/SaveButton";

/**
 * The strip under an event's title: one tap to say you're interested, how many others are ("290+ interested"),
 * and the private save. Reads the live count once the visitor has toggled, otherwise the one from the page.
 */
export function EventSocialProof({ eventId, interestedCount, followerCount, linkedExhibitionId, returnTo }: {
  eventId: string;
  interestedCount: number;
  followerCount?: number;
  linkedExhibitionId: string | null;
  returnTo: string;
}) {
  const { user } = useAuth();
  const { data: state } = useEventInterestState(eventId, !!user);
  const count = state?.interestedCount ?? interestedCount;
  const label = interestedCountLabel(count, 1);
  const followers = followerCountLabel(followerCount);
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3" data-testid="event-social-proof">
      <InterestedButton eventId={eventId} returnTo={returnTo} />
      {linkedExhibitionId && <SaveButton exhibitionId={linkedExhibitionId} returnTo={returnTo} quiet />}
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <li className="flex items-center gap-1.5" data-testid="event-interested-count">
          <Star className="h-4 w-4 text-warning" aria-hidden="true" />
          <span className="font-medium text-foreground">{label ?? "Be the first to show interest"}</span>
        </li>
        {followers && (
          <li className="flex items-center gap-1.5"><Users className="h-4 w-4" aria-hidden="true" />{followers}</li>
        )}
      </ul>
    </div>
  );
}
