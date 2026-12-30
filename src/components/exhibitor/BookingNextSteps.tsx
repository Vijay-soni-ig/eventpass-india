import { Link } from "react-router-dom";
import { ArrowRight, Clock, CreditCard, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Participation } from "@/hooks/exhibitor/useParticipations";
import { bookingNextActions } from "@/lib/exhibitorBookings";
import type { ExhibitorKycWorkflowStatus } from "@/lib/exhibitorKyc";

const icons = { payment_pending: CreditCard, stall_reserved: Clock, approved: Store } as const;

/**
 * The exhibitor's bookings that are waiting on them, each linking straight to the step on
 * the bookings page. Renders nothing when there is nothing to do.
 */
export function BookingNextSteps({ participations, kycStatus }: { participations: Participation[]; kycStatus?: ExhibitorKycWorkflowStatus | null }) {
  const { actions, awaitingReview } = bookingNextActions(participations, undefined, kycStatus);
  if (actions.length === 0 && awaitingReview === 0) return null;

  return (
    <section aria-labelledby="booking-next-steps" className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <h2 id="booking-next-steps" className="text-base font-semibold">Next steps</h2>
      {actions.length > 0 ? (
        <ul className="mt-3 divide-y divide-border rounded-xl border border-border">
          {actions.map(({ participation, title, detail, action, to }) => {
            const Icon = icons[participation.status as keyof typeof icons] ?? Store;
            return (
              <li key={participation.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10">
                    <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{title}</p>
                    <p className="text-xs text-muted-foreground">{detail}</p>
                  </div>
                </div>
                <Button asChild size="sm" className="h-11 shrink-0 md:h-9">
                  <Link to={to ?? "/exhibitor-dashboard/participations"} state={to ? undefined : { continueBooking: participation.id }}>
                    {action} <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {awaitingReview > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {awaitingReview === 1 ? "1 application is" : `${awaitingReview} applications are`} waiting for the organizer's review.{" "}
          <Link to="/exhibitor-dashboard/participations" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline md:min-h-0">View bookings</Link>
        </p>
      )}
    </section>
  );
}
