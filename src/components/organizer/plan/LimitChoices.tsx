import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { addOnText } from "@/components/organizer/plan/usePlanCheckout";
import type { AddOnKind, LimitOffer, PlanQuote } from "@/hooks/organizer/useSubscription";
import { formatShortDate } from "@/lib/dateFormat";
import { formatInr } from "@/lib/planCatalogue";

const count = (n: number | null) => (n === null ? "unlimited" : n.toLocaleString("en-IN"));

function planGives(offer: LimitOffer): string {
  const p = offer.plan!;
  return [
    p.stallLimit === 0 ? null : `${count(p.stallLimit)} stalls`,
    `${count(p.attendeePerEventLimit)} attendees`,
    `${count(p.teamMemberLimit)} team seats`,
  ].filter(Boolean).join(", ");
}

function Choice({ title, detail, price, before, action }: { title: string; detail: string; price: number; before?: number; action: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4">
      <div className="min-w-0 flex-1 basis-40">
        <p className="font-semibold">{title}</p>
        <p className="text-sm text-muted-foreground">{detail}</p>
        <p className="mt-1 text-sm font-semibold">{price === 0 ? "Free" : formatInr(price)}{before !== undefined && before > price && <s className="ml-2 font-normal text-muted-foreground">{formatInr(before)}</s>}</p>
      </div>
      {action}
    </li>
  );
}

/** The ways past one limit: a little more, or a bigger plan. Someone who can't pay is told who can. */
export function LimitChoices({ offer, starting, onAddOn, onPlan }: {
  offer: LimitOffer;
  starting: boolean;
  onAddOn: (body: { kind: AddOnKind; packs: number; eventId?: string }) => void;
  onPlan: (code: PlanQuote["code"]) => void;
}) {
  const { addOn, plan, event } = offer;
  // One filled button: the one that costs less.
  const planFirst = plan !== null && (!addOn || plan.amount < addOn.amount);
  if (!offer.canPurchase) {
    return <p className="text-sm">Only the account owner can buy more. {offer.askNames.length > 0 ? `Ask ${offer.askNames.join(" or ")}.` : "Ask them to open Plan & billing."}</p>;
  }
  if (!addOn && !plan) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">This is more than the plans in the app allow. We can set up a plan for you.</p>
        <Button asChild><Link to="/organizer-demo">Talk to us</Link></Button>
      </div>
    );
  }
  const add = addOn && (
        <Choice key="add-on"
          title={`Add ${addOnText(addOn.kind, addOn.quantity)}`}
          detail={addOn.kind === "ATTENDEES" ? `For ${event?.title ?? "this event"}` : `${addOn.kind === "STALLS" ? "Room for as many exhibitors too" : "On your plan"}${addOn.validUntil ? `, until ${formatShortDate(addOn.validUntil)}` : ""}`}
          price={addOn.amount}
          action={<Button variant={planFirst ? "outline" : "default"} disabled={starting} onClick={() => onAddOn({ kind: addOn.kind, packs: addOn.packs, ...(addOn.kind === "ATTENDEES" && event ? { eventId: event.id } : {}) })}>Add {addOnText(addOn.kind, addOn.quantity)}</Button>}
        />
      );
  const move = plan && (
        <Choice key="plan"
          title={`Move to ${plan.name}`}
          detail={planGives(offer)}
          price={plan.amount}
          before={plan.listPrice}
          action={<Button variant={planFirst ? "default" : "outline"} disabled={starting} onClick={() => onPlan(plan.code)}>Move to {plan.name}</Button>}
        />
      );
  return <ul className="space-y-3">{planFirst ? [move, add] : [add, move]}</ul>;
}
