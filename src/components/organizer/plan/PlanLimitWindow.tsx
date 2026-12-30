import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { LimitChoices } from "@/components/organizer/plan/LimitChoices";
import { usePlanCheckout } from "@/components/organizer/plan/usePlanCheckout";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLimitOffer, type LimitOffer } from "@/hooks/organizer/useSubscription";
import { PLAN_LIMIT_EVENT, type PlanLimitEvent } from "@/lib/planLimit";

const n = (value: number) => value.toLocaleString("en-IN");

function headline(ask: PlanLimitEvent, offer: LimitOffer | undefined): string {
  if (ask.needsStalls) return `Your ${offer?.planName ?? "current"} plan is for events without stalls`;
  if (!offer || offer.limit === null) return "Add more to your plan";
  const { currentUsage, limit, resource } = offer;
  // They asked for several at once, so "all used" would not be true.
  const tooMany = ask.needed !== undefined && currentUsage < limit;
  const things = { exhibition: "events", exhibitor: "exhibitors", visitor: "attendees", stall: "stalls", team_member: "team seats" }[resource];
  if (tooMany) return `This needs ${n(ask.needed!)} ${things}. Your plan has ${n(limit)}.`;
  if (currentUsage < limit) return `${n(currentUsage)} of ${n(limit)} ${things} used`;
  if (resource === "exhibition" && limit === 1) return "Your plan covers 1 event, and you have one";
  return `You have used all ${n(limit)} ${things}`;
}

function LimitWindow({ ask, onClose }: { ask: PlanLimitEvent; onClose: () => void }) {
  const [paid, setPaid] = useState(false);
  const { organizerId, resource, needed, eventId, needsStalls, message } = ask;
  const { data: offer, isLoading, isError, refetch } = useLimitOffer({ organizerId, resource, needed, eventId, needsStalls });
  const { buyAddOn, buyPlan, starting, paying, paymentWindow } = usePlanCheckout(organizerId, () => setPaid(true));

  return (
    <>
      <Dialog open={!paying} onOpenChange={(open) => !open && !paying && onClose()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{paid ? "Done, you have more room now" : isLoading ? "Checking your plan..." : headline(ask, offer)}</DialogTitle>
            <DialogDescription>
              {paid
                ? message ? "What you typed is still here. Save it again to finish." : "It works straight away."
                : message ? "Nothing was saved yet, and what you typed stays here. Choose how to go on." : "Choose how to add more."}
            </DialogDescription>
          </DialogHeader>
          {!paid && isError && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <p>{message ?? "Your options could not be loaded."}</p>
              <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
            </div>
          )}
          {!paid && offer && <LimitChoices offer={offer} starting={starting} onAddOn={buyAddOn} onPlan={buyPlan} />}
          {!paid && offer && resource === "exhibition" && !needsStalls && offer.currentUsage > 0 && <p className="text-sm text-muted-foreground">When an event is over, its place is free again.</p>}
          <DialogFooter className="gap-2 sm:justify-between">
            {!paid && offer?.canPurchase ? <Button asChild variant="link" className="px-0"><Link to="/organizer/plan?choose=any" onClick={onClose}>See all plans</Link></Button> : <span />}
            <Button variant={paid ? "default" : "outline"} onClick={onClose}>{paid ? "Go on" : "Not now"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {paymentWindow}
    </>
  );
}

/** On every organizer page: when a plan limit stops something, offers the way past it right there. */
export function PlanLimitWindow() {
  const [ask, setAsk] = useState<{ detail: PlanLimitEvent; key: number } | null>(null);
  useEffect(() => {
    const timers: number[] = [];
    const onLimit = (event: Event) => {
      const { detail } = event as CustomEvent<PlanLimitEvent>;
      setAsk({ detail, key: Date.now() });
      if (!detail.message) return;
      // The page that was refused shows the same sentence as a message. The window says it better, so that one goes.
      for (const wait of [50, 300]) {
        timers.push(window.setTimeout(() => {
          for (const item of toast.getToasts()) {
            if ("title" in item && (item.title === detail.message || item.description === detail.message)) toast.dismiss(item.id);
          }
        }, wait));
      }
    };
    window.addEventListener(PLAN_LIMIT_EVENT, onLimit);
    return () => {
      window.removeEventListener(PLAN_LIMIT_EVENT, onLimit);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);
  return ask && <LimitWindow key={ask.key} ask={ask.detail} onClose={() => setAsk(null)} />;
}
