import { Link } from "react-router-dom";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useOrganizerSubscriptions } from "@/hooks/organizer/useSubscription";
import { inApp } from "@/lib/nativeApp";
import { openPlanLimit } from "@/lib/planLimit";

/**
 * Said at the top of a create page, before someone fills in a long form the
 * server would then refuse. The server still makes the real decision.
 */
export function PlanFullNotice({ needsStalls }: { needsStalls?: boolean }) {
  const { data } = useOrganizerSubscriptions();
  const full = Boolean(data?.length) && data!.every((entry) => {
    const events = entry.usage.find((usage) => usage.resource === "exhibition");
    return entry.trialConsumed || (events?.limit != null && events.currentUsage >= events.limit);
  });
  if (!full) return null;
  const trialUsed = data!.every((entry) => entry.trialConsumed);
  return (
    <Alert data-testid="plan-full">
      <AlertTitle>{trialUsed ? "Your free first exhibition is used" : "Your plan has no events left"}</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>Choose a plan first, so what you fill in here can be saved.</p>
        {inApp || trialUsed
          ? <Button asChild size="sm" variant="outline"><Link to="/organizer/plan">See plans</Link></Button>
          : <Button size="sm" variant="outline" onClick={() => openPlanLimit({ organizerId: data![0].organizer.id, resource: "exhibition", needsStalls })}>Add an event</Button>}
      </AlertDescription>
    </Alert>
  );
}
