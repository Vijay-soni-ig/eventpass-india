import { Button } from "@/components/ui/button";
import { useLimitOffer } from "@/hooks/organizer/useSubscription";
import { inApp } from "@/lib/nativeApp";
import { openPlanLimit } from "@/lib/planLimit";

/** On an event's ticket page, once 80% of the attendees its plan allows have a ticket. */
export function AttendeesRunningOut({ organizerId, eventId }: { organizerId: string | undefined; eventId: string | undefined }) {
  const { data } = useLimitOffer(organizerId && eventId ? { organizerId, eventId, resource: "visitor" } : null);
  if (!organizerId || !eventId || !data || data.limit === null || data.limit <= 0 || data.currentUsage < data.limit * 0.8) return null;
  const full = data.currentUsage >= data.limit;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
      <p>
        <span className="font-semibold">{full ? "This event is full." : "This event is nearly full."}</span>{" "}
        {data.currentUsage.toLocaleString("en-IN")} of the {data.limit.toLocaleString("en-IN")} attendees in your {data.planName} plan have a ticket.{full && " Nobody else can get one."}
      </p>
      {!inApp && <Button variant="outline" size="sm" onClick={() => openPlanLimit({ organizerId, eventId, resource: "visitor" })}>Add attendees</Button>}
    </div>
  );
}
