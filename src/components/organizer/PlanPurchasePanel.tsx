import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, CreditCard, Gift, Link2, Share2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { inviteUrl, inviteWhatsAppUrl } from "@/lib/inviteLink";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import { api, ApiError } from "@/lib/apiClient";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import { PLAN_CATALOGUE, planInfo } from "@/lib/planCatalogue";
import { WRITTEN_LAUNCH_OFFERS, foundingOfferText, formatDeadline, withLivePlans, type LiveLaunchOffers } from "@/lib/livePlans";
import { usePublicPlans } from "@/hooks/usePublicPlans";
import { commissionShort, hasCommission } from "@/lib/commission";
import { useOrganizerPlanQuotes, type PlanQuote, type PlanOfferCode, type ReferralSummary } from "@/hooks/organizer/useSubscription";

// Whole rupees stay whole; a half price such as 7,499.50 keeps both decimals instead of "7,499.5".
const inr = (amount: number) => `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;

const PRICE_UNIT = (code: PlanQuote["code"]) => planInfo(code)?.cadence ?? "";

/** Offer badge text. The percent and date follow the live launch offers. */
function offerLabel(code: PlanOfferCode, offers: LiveLaunchOffers | undefined): string {
  const live = offers ?? WRITTEN_LAUNCH_OFFERS;
  if (code === "founding_first_growth_free") return "First Growth event free";
  if (code === "founding_half_price") return `Founding offer: ${live.founding?.discountPercent ?? WRITTEN_LAUNCH_OFFERS.founding!.discountPercent}% off`;
  return live.annual ? `Launch price until ${formatDeadline(live.annual.deadline)}` : "Launch price";
}

interface PurchaseResponse {
  purchase: { id: string; amount: number; planName: string };
  payment: Payment | null;
  order: PaymentOrder | null;
  activated: boolean;
}

/**
 * Buy a plan from inside the app. Prices and offers come from the server;
 * the plan only switches after the server verifies the payment (or at once
 * when an offer makes it free).
 */
export function PlanPurchasePanel({ organizerId }: { organizerId: string }) {
  const queryClient = useQueryClient();
  const quotes = useOrganizerPlanQuotes(organizerId);
  // Limits come from the plan rows (same as the Pricing page); the written list is the fallback.
  const { data: livePlans } = usePublicPlans();
  const catalogue = withLivePlans(PLAN_CATALOGUE, livePlans);
  const planSummary = (code: PlanQuote["code"]) => catalogue.find((p) => p.code === code)?.limits ?? "";
  const [checkout, setCheckout] = useState<{ payment: Payment; order: PaymentOrder; planName: string } | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["organizer-plan-quotes", organizerId] });
    queryClient.invalidateQueries({ queryKey: ["organizer-subscription-entitlement"] });
  };

  const buy = useMutation({
    mutationFn: (planCode: PlanQuote["code"]) => api.post<PurchaseResponse>(`/api/organizer/subscription/${organizerId}/purchase`, { planCode }),
    onSuccess: (result) => {
      if (result.activated) {
        toast.success(`${result.purchase.planName} is now active`);
        refresh();
        return;
      }
      if (result.payment && result.order) setCheckout({ payment: result.payment, order: result.order, planName: result.purchase.planName });
    },
    onError: (err) => toast.error("Could not start the purchase", { description: err instanceof Error ? err.message : "Please try again." }),
  });

  if (quotes.isLoading) return <p className="text-sm text-muted-foreground" role="status">Loading plans…</p>;
  if (quotes.isError || !quotes.data) {
    return (
      <div role="alert" className="space-y-1 text-sm text-destructive">
        <div className="flex flex-wrap items-center gap-3">
          Plans could not be loaded.
          <Button variant="outline" size="sm" onClick={() => quotes.refetch()}>Try again</Button>
        </div>
        {quotes.error instanceof ApiError && (
          <p className="text-xs text-muted-foreground">
            {quotes.error.status === 403
              ? "Your role does not include billing access."
              : quotes.error.status === 404 || quotes.error.status >= 500
                ? "The server could not return plans. If this keeps happening, the latest server update may not be installed yet."
                : quotes.error.message}
            {" "}(Error {quotes.error.status}{quotes.error.requestId ? `, ref ${quotes.error.requestId}` : ""})
          </p>
        )}
      </div>
    );
  }

  const { plans, founding, purchases, canPurchase, referral } = quotes.data;
  const lastPaid = purchases.find((p) => p.status === "paid");

  return (
    <section aria-labelledby="buy-plan-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="buy-plan-heading" className="flex items-center gap-2 text-lg font-semibold"><CreditCard className="h-5 w-5 text-primary" aria-hidden="true" />Upgrade your plan</h2>
          <p className="text-sm text-muted-foreground">{hasCommission(livePlans?.commission) ? `${commissionShort(livePlans?.commission)} platform fee on paid orders.` : "0% commission on every plan."} Ticket and stall money always goes straight to you, through your own Razorpay or UPI.</p>
        </div>
        {founding.isFoundingOrganizer ? (
          <Badge variant="secondary" className="gap-1"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" />Founding organizer #{founding.slotNumber}</Badge>
        ) : founding.slotsLeft > 0 ? (
          <Badge variant="secondary" className="gap-1"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" />{founding.slotsLeft} founding spots left</Badge>
        ) : null}
      </div>

      {founding.isFoundingOrganizer && founding.discountEndsAt && (
        <p className="text-sm text-muted-foreground">
          As a founding organizer you get {(livePlans?.launchOffers ?? WRITTEN_LAUNCH_OFFERS).founding?.discountPercent ?? WRITTEN_LAUNCH_OFFERS.founding!.discountPercent}% off Basic, Starter and Growth until {new Date(founding.discountEndsAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
          {founding.freeGrowthUsed || livePlans?.launchOffers?.founding?.firstGrowthFree === false ? "." : ", and your first Growth event is free."}
        </p>
      )}
      {!founding.isFoundingOrganizer && founding.slotsLeft > 0 && foundingOfferText(livePlans?.launchOffers, "organizers to buy a plan") && (
        <p className="text-sm text-muted-foreground">{foundingOfferText(livePlans?.launchOffers, "organizers to buy a plan")}</p>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.map((plan) => {
          const pending = buy.isPending && buy.variables === plan.code;
          return (
            <Card key={plan.code} className="flex flex-col">
              <CardHeader className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-base">{plan.name}</CardTitle>
                  {plan.offerCode && <Badge>{offerLabel(plan.offerCode, livePlans?.launchOffers)}</Badge>}
                </div>
                <CardDescription>{planSummary(plan.code)}</CardDescription>
              </CardHeader>
              <CardContent className="flex-1">
                <p className="text-2xl font-semibold">
                  {plan.amount === 0 ? "Free" : inr(plan.amount)}
                  <span className="ml-1 text-sm font-normal text-muted-foreground">{plan.amount === 0 ? "for your first event" : PRICE_UNIT(plan.code)}</span>
                </p>
                {plan.discountAmount > 0 && (
                  <p className="text-sm text-muted-foreground"><span className="line-through">{inr(plan.listPrice)}</span> list price</p>
                )}
                {plan.referralCreditAmount > 0 && (
                  <p className="text-sm text-success-ink">Includes {inr(plan.referralCreditAmount)} referral credit</p>
                )}
              </CardContent>
              <CardFooter className="flex-col items-stretch gap-2">
                {plan.purchasable ? (
                  <Button onClick={() => buy.mutate(plan.code)} disabled={!canPurchase || buy.isPending}>
                    {pending ? "Starting…" : plan.amount === 0 ? `Activate ${plan.name}` : `Buy ${plan.name}`}
                  </Button>
                ) : (
                  <p className="text-sm text-muted-foreground">{plan.blockedReason}</p>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>

      {!canPurchase && <p className="text-sm text-muted-foreground">Only the account owner can buy a plan.</p>}
      <p className="text-xs text-muted-foreground">
        Per-event and yearly plans cover 12 months; Events Monthly covers one month and can be renewed in its last week. Prices are shown without GST; ExhibitTix is not GST-registered yet. Your plan changes only after the payment is confirmed.
      </p>

      {lastPaid && (
        <p className="text-sm text-muted-foreground">
          Last purchase: {lastPaid.planName}, {lastPaid.amount === 0 ? "free" : inr(lastPaid.amount)}
          {lastPaid.periodEnd ? `, valid until ${new Date(lastPaid.periodEnd).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}.
          {" "}<Link className="font-medium text-primary underline-offset-2 hover:underline" to={`/organizer/plan/${organizerId}/purchases/${lastPaid.id}/invoice`}>View invoice</Link>
        </p>
      )}

      {referral && <ReferralCard organizerId={organizerId} referral={referral} canManage={canPurchase} onChanged={refresh} />}

      {checkout && (
        <PaymentGatewayDialog
          open
          payment={checkout.payment}
          order={checkout.order}
          onClose={() => { setCheckout(null); refresh(); }}
          onSettled={(status) => {
            if (status === "paid") toast.success(`${checkout.planName} is now active`);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function ReferralCard({ organizerId, referral, canManage, onChanged }: { organizerId: string; referral: ReferralSummary; canManage: boolean; onChanged: () => void }) {
  const [code, setCode] = useState("");
  const apply = useMutation({
    mutationFn: () => api.post<{ referredBy: string }>(`/api/organizer/subscription/${organizerId}/referral`, { code }),
    onSuccess: (result) => {
      toast.success(`Referral from ${result.referredBy} added`);
      setCode("");
      onChanged();
    },
    onError: (err) => toast.error("Could not add the code", { description: err instanceof Error ? err.message : "Please try again." }),
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(referral.code);
      toast.success("Referral code copied");
    } catch {
      toast.error("Could not copy. Select the code and copy it instead.");
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl(referral.code, window.location.origin));
      toast.success("Invite link copied");
    } catch {
      toast.error("Could not copy the link.");
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (code.trim() && !apply.isPending) apply.mutate();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Gift className="h-5 w-5 text-primary" aria-hidden="true" />Refer an organizer, get {inr(referral.rewardAmount)}</CardTitle>
        <CardDescription>
          Share your code. When an organizer who used it pays for their first plan, you get {inr(referral.rewardAmount)} off your next plan.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor={`referral-code-${organizerId}`}>Your referral code</Label>
          <div className="flex max-w-sm gap-2">
            <Input id={`referral-code-${organizerId}`} value={referral.code} readOnly className="font-mono tracking-widest" onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" variant="outline" size="icon" onClick={copy} aria-label="Copy referral code"><Copy className="h-4 w-4" aria-hidden="true" /></Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={copyLink}><Link2 className="mr-2 h-4 w-4" aria-hidden="true" />Copy invite link</Button>
            <Button asChild variant="outline" size="sm">
              <a href={inviteWhatsAppUrl(referral.code, window.location.origin)} target="_blank" rel="noreferrer">
                <Share2 className="mr-2 h-4 w-4" aria-hidden="true" />Share on WhatsApp<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </Button>
          </div>
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-muted-foreground">Organizers referred</dt><dd className="font-medium">{referral.organizersReferred}</dd></div>
          <div><dt className="text-muted-foreground">Credit available</dt><dd className="font-medium">{inr(referral.creditsAvailable)}</dd></div>
          <div><dt className="text-muted-foreground">Credit used</dt><dd className="font-medium">{inr(referral.creditsRedeemed)}</dd></div>
        </dl>
        {referral.referredBy && <p className="text-sm text-muted-foreground">You joined with a referral from {referral.referredBy}.</p>}
        {canManage && referral.canEnterCode && (
          <form onSubmit={onSubmit} className="flex max-w-sm flex-col gap-2">
            <Label htmlFor={`referral-enter-${organizerId}`}>Were you referred? Enter their code before your first paid plan.</Label>
            <div className="flex gap-2">
              <Input id={`referral-enter-${organizerId}`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD2345" autoComplete="off" spellCheck={false} maxLength={32} />
              <Button type="submit" variant="outline" disabled={!code.trim() || apply.isPending}>{apply.isPending ? "Adding…" : "Add"}</Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
