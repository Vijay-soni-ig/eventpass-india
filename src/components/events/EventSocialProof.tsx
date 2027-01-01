import type { ReactNode } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useEventInterestState } from "@/hooks/useEventInterest";
import { interestedCountLabel } from "@/lib/socialProof";
import { InterestedButton } from "@/components/events/InterestedButton";
import { SaveButton } from "@/components/SaveButton";

/**
 * The hero's action row: one tap to say you're interested, the private save, and any other actions the page
 * passes (share, add to calendar). Under it, one quiet line: the countdown and how many others are interested,
 * the count only once someone is. Reads the live count once the visitor has toggled, otherwise the page's.
 */
export function EventSocialProof({ eventId, interestedCount, linkedExhibitionId, returnTo, actions, lead, buttonClassName }: {
  eventId: string;
  interestedCount: number;
  linkedExhibitionId: string | null;
  returnTo: string;
  /** More buttons after Interested and Save. */
  actions?: ReactNode;
  /** Shown first on the line under the buttons, such as the countdown. */
  lead?: ReactNode;
  /** Extra classes for Interested and Save before they are pressed, such as the outline style for a dark surface. */
  buttonClassName?: string;
}) {
  const { user } = useAuth();
  const { data: state } = useEventInterestState(eventId, !!user);
  const count = state?.interestedCount ?? interestedCount;
  const label = interestedCountLabel(count, 1);
  return (
    <div data-testid="event-social-proof">
      <div className="flex flex-wrap items-center gap-2">
        <InterestedButton eventId={eventId} returnTo={returnTo} className={buttonClassName} />
        {linkedExhibitionId && <SaveButton exhibitionId={linkedExhibitionId} returnTo={returnTo} outline className={buttonClassName} />}
        {actions}
      </div>
      {(lead || label) && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {lead}
          {/* The countdown shows nothing once the event is on, and then the dot has nothing to separate. */}
          {lead && label && <span aria-hidden="true" className="first:hidden">·</span>}
          {label && <span data-testid="event-interested-count">{label}</span>}
        </p>
      )}
    </div>
  );
}
