import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AllPlans } from "@/components/organizer/plan/AllPlans";
import { LimitChoices } from "@/components/organizer/plan/LimitChoices";
import { ReferralCard } from "@/components/organizer/plan/ReferralCard";
import { UsageList } from "@/components/organizer/plan/UsageList";
import { addOnText, usePlanCheckout } from "@/components/organizer/plan/usePlanCheckout";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { useLimitOffer, useOrganizerAddOns, useOrganizerPlanQuotes, useOrganizerSubscriptions, type AddOnPurchaseRecord, type OrganizerSubscriptionEntry, type PlanPurchaseRecord } from "@/hooks/organizer/useSubscription";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/lib/apiClient";
import { forgetChosenPlan } from "@/lib/chosenPlan";
import { formatShortDate } from "@/lib/dateFormat";
import { formatInr, isPlanCode, planCadence, planPrice } from "@/lib/planCatalogue";
import { mostUrgent, usageRows, type UsageRow } from "@/lib/planUsage";

const HEADER = { title: "Plan & billing", description: "What you have, what you have used and what you paid." };

function suggestionTitle(row: UsageRow): string {
  const full = row.limit !== null && row.used >= row.limit;
  const what = row.label.toLowerCase();
  if (row.event) return full ? `${row.event.title} is full` : `${row.event.title} is nearly full`;
  return full ? `You have used all ${row.limit!.toLocaleString("en-IN")} ${what}` : `Your ${what} are running out`;
}

/** The one thing to do about the limit that runs out first. */
function Suggestion({ organizerId, row }: { organizerId: string; row: UsageRow }) {
  const { data: offer } = useLimitOffer({ organizerId, resource: row.resource, eventId: row.event?.id });
  const { buyAddOn, buyPlan, starting, paymentWindow } = usePlanCheckout(organizerId);
  return (
    <section aria-labelledby="running-out" className="space-y-3 rounded-xl border border-warning/40 bg-warning/10 p-5">
      <h2 id="running-out" className="font-semibold">{suggestionTitle(row)}</h2>
      {offer && <div className="[&_li]:bg-card"><LimitChoices offer={offer} starting={starting} onAddOn={buyAddOn} onPlan={buyPlan} /></div>}
      {paymentWindow}
    </section>
  );
}

function PastPayments({ organizerId, plans, addOns }: { organizerId: string; plans: PlanPurchaseRecord[]; addOns: AddOnPurchaseRecord[] }) {
  const rows = [
    ...plans.map((p) => ({ id: p.id, what: p.planName, amount: p.amount, status: p.status as string, date: p.paidAt ?? p.createdAt, until: p.periodEnd, invoice: p.status === "paid" })),
    ...addOns.map((a) => ({ id: a.id, what: `${addOnText(a.kind, a.quantityAdded)}${a.event ? ` for ${a.event.title}` : ""}`, amount: a.amount, status: a.status as string, date: a.paidAt ?? a.createdAt, until: a.validUntil, invoice: false })),
  ].filter((r) => ["paid", "refunded", "pending"].includes(r.status)).sort((a, b) => b.date.localeCompare(a.date));
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Nothing paid yet.</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
          <div>
            <p className="font-medium">{r.what} {r.status !== "paid" && <StatusBadge status={r.status} label={r.status === "pending" ? "Not paid yet" : "Refunded"} />}</p>
            <p className="text-muted-foreground">{formatShortDate(r.date)}{r.status === "paid" && r.until ? `, valid until ${formatShortDate(r.until)}` : ""}</p>
          </div>
          <p className="flex items-center gap-4">
            <span className="font-medium">{r.amount === 0 ? "Free" : formatInr(r.amount)}</span>
            {r.invoice && <Link className="font-medium text-primary underline-offset-2 hover:underline" to={`/organizer/plan/${organizerId}/purchases/${r.id}/invoice`}>View invoice</Link>}
          </p>
        </li>
      ))}
    </ul>
  );
}

function PlanPage({ entry }: { entry: OrganizerSubscriptionEntry }) {
  const organizerId = entry.organizer.id;
  const subscription = entry.subscription!;
  const { plan, status } = subscription;
  const queryClient = useQueryClient();
  const quotes = useOrganizerPlanQuotes(organizerId);
  const addOns = useOrganizerAddOns(organizerId);
  const { buyPlan, starting, paymentWindow } = usePlanCheckout(organizerId);

  // "?choose=starter" comes from the website's plan buttons: open the plans with that one first.
  const [params] = useSearchParams();
  const choose = params.get("choose");
  const chosen = choose && isPlanCode(choose) ? choose : null;
  useEffect(forgetChosenPlan, []);

  const ended = status === "cancelled" || status === "expired" || status === "inactive";
  const trialUsed = status === "trialing" && entry.trialConsumed;
  const enterprise = plan.code === "enterprise" && !ended;
  const rows = usageRows(entry);
  const urgent = ended || trialUsed ? null : mostUrgent(rows);
  const [open, setOpen] = useState<string[]>(choose || ended || trialUsed ? ["plans"] : []);

  return (
    <div className="w-full max-w-none space-y-5">
      <PageHeader {...HEADER} />

      <section aria-labelledby="your-plan" className="space-y-5 rounded-xl border border-border bg-card p-5">
        <div className="space-y-1">
          <h2 id="your-plan" className="flex flex-wrap items-center gap-2 font-display text-xl font-semibold">
            {plan.name}
            {status !== "active" && <StatusBadge status={status} label={status === "trialing" ? "Free first exhibition" : "Ended"} />}
          </h2>
          <p className="text-sm text-muted-foreground">
            {status === "trialing" ? "Free for your first exhibition" : enterprise ? "At the price agreed with you" : `${planPrice({ code: plan.code, price: Number(plan.price) })} ${planCadence({ code: plan.code, billingInterval: plan.billingInterval })}`}
            {subscription.currentPeriodEnd && !ended && plan.code !== "free" ? `, valid until ${formatShortDate(subscription.currentPeriodEnd)}` : ""}
          </p>
          {(ended || trialUsed) && <p className="pt-1 text-sm font-medium">{trialUsed ? "Your free first exhibition is used. Choose a plan to run your next event." : "This plan has ended. Choose a plan to run your next event."}</p>}
        </div>
        <UsageList rows={rows} />
      </section>

      {urgent && !chosen && <Suggestion organizerId={organizerId} row={urgent} />}

      {enterprise ? (
        <p className="text-sm text-muted-foreground">Want to change something in your plan? <Link to="/organizer-demo" className="font-medium text-primary underline-offset-2 hover:underline">Talk to us</Link>.</p>
      ) : null}

      {quotes.isLoading ? <LoadingState label="Loading plans..." /> : quotes.isError || !quotes.data ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          {quotes.error instanceof ApiError && quotes.error.status === 403 ? "Your role does not include billing." : "Plans could not be loaded."}
          <Button variant="outline" size="sm" onClick={() => void quotes.refetch()}>Try again</Button>
          {quotes.error instanceof ApiError && quotes.error.requestId && <span className="text-xs text-muted-foreground">Reference {quotes.error.requestId}</span>}
        </div>
      ) : (
        <Accordion type="multiple" value={open} onValueChange={setOpen} className="divide-y divide-border rounded-xl border border-border bg-card px-5 [&>*]:border-0">
          {!enterprise && (
            <AccordionItem value="plans">
              <AccordionTrigger>All plans</AccordionTrigger>
              <AccordionContent><AllPlans quotes={quotes.data} currentCode={ended ? undefined : plan.code} chosen={chosen} starting={starting} onBuy={buyPlan} /></AccordionContent>
            </AccordionItem>
          )}
          {quotes.data.referral && (
            <AccordionItem value="referral">
              <AccordionTrigger>Refer an organizer, get {formatInr(quotes.data.referral.rewardAmount)}</AccordionTrigger>
              <AccordionContent>
                <ReferralCard organizerId={organizerId} referral={quotes.data.referral} canManage={quotes.data.canPurchase} onChanged={() => void queryClient.invalidateQueries({ queryKey: ["organizer-plan-quotes"] })} />
              </AccordionContent>
            </AccordionItem>
          )}
          <AccordionItem value="payments">
            <AccordionTrigger>Past payments</AccordionTrigger>
            <AccordionContent><PastPayments organizerId={organizerId} plans={quotes.data.purchases} addOns={addOns.data?.purchases ?? []} /></AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      {paymentWindow}
    </div>
  );
}

export default function OrganizerPlanManagement() {
  const { data: entries, isLoading, isError, error, refetch } = useOrganizerSubscriptions();
  if (isLoading) return <LoadingState label="Loading your plan..." />;
  if (isError) {
    const noAccess = error instanceof ApiError && error.status === 403;
    return (
      <div className="w-full max-w-none space-y-5">
        <PageHeader {...HEADER} />
        <ErrorState title={noAccess ? "You can't see billing" : undefined} description={noAccess ? "Your role does not include billing. Ask the account owner." : "Your plan could not be loaded."} onRetry={noAccess ? undefined : () => void refetch()} />
      </div>
    );
  }
  const entry = entries?.find((item) => item.subscription) ?? entries?.[0];
  if (!entry?.subscription) {
    return (
      <div className="w-full max-w-none space-y-5">
        <PageHeader {...HEADER} />
        <p className="text-sm">Your account has no plan yet. <Link to="/organizer-demo" className="font-medium text-primary underline-offset-2 hover:underline">Talk to us</Link> and we will set it up.</p>
      </div>
    );
  }
  return <PlanPage entry={entry} />;
}
