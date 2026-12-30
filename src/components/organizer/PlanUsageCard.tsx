import { Link } from "react-router-dom";
import { UsageList } from "@/components/organizer/plan/UsageList";
import { Button } from "@/components/ui/button";
import { useOrganizerSubscriptions } from "@/hooks/organizer/useSubscription";
import { inApp } from "@/lib/nativeApp";
import { openPlanLimit } from "@/lib/planLimit";
import { mostUrgent, usageRows } from "@/lib/planUsage";

/** The plan at a glance on the dashboard. The server decides what is allowed; this only says it in time. */
export function PlanUsageCard() {
  const { data: subscriptions, isLoading, isError } = useOrganizerSubscriptions();
  if (isLoading) return null;
  if (isError) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4" data-testid="plan-card-unavailable">
        <p className="text-sm text-muted-foreground">We couldn't load your plan. Your role may not include billing access.</p>
        <Button asChild size="sm" variant="outline"><Link to="/organizer/plan">Open plan &amp; billing</Link></Button>
      </div>
    );
  }
  if (!subscriptions || subscriptions.length === 0) return null;

  // An organizer typically belongs to one organizer tenant, so the first with a real subscription.
  const entry = subscriptions.find((s) => s.subscription) ?? subscriptions[0];
  if (!entry.subscription) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4" data-testid="plan-card-none">
        <div>
          <p className="text-sm font-medium">No plan selected yet</p>
          <p className="text-xs text-muted-foreground">Pick a plan to see your limits and run events.</p>
        </div>
        <Button asChild size="sm"><Link to="/organizer/plan">Choose a plan</Link></Button>
      </div>
    );
  }

  const { plan, status } = entry.subscription;
  const rows = usageRows(entry);
  const urgent = mostUrgent(rows);
  const trialUsed = status === "trialing" && entry.trialConsumed;

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">{plan.name} plan {status === "trialing" && <span className="font-normal text-muted-foreground">(free first exhibition)</span>}</p>
          {trialUsed && <p className="text-xs text-muted-foreground">Your free first exhibition is used. Choose a plan for the next one.</p>}
        </div>
        <Button asChild size="sm" variant="outline"><Link to="/organizer/plan">Manage plan</Link></Button>
      </div>
      <UsageList rows={rows} />
      {urgent && !trialUsed && !inApp && (
        <Button size="sm" variant="outline" onClick={() => openPlanLimit({ organizerId: entry.organizer.id, resource: urgent.resource, eventId: urgent.event?.id })}>
          Add more {urgent.label.toLowerCase()}
        </Button>
      )}
    </div>
  );
}
