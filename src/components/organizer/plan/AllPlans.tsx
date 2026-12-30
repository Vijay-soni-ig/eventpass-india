import { Link } from "react-router-dom";
import { PlanCard } from "@/components/pricing/PlanCard";
import { Button } from "@/components/ui/button";
import { usePublicPlans } from "@/hooks/usePublicPlans";
import type { FoundingStatus, PlanQuote, PlanQuotesResponse } from "@/hooks/organizer/useSubscription";
import { formatShortDate } from "@/lib/dateFormat";
import { formatDeadline, foundingOfferText, type LivePlansResponse } from "@/lib/livePlans";
import { formatInr, plansOnSale, WRITTEN_PLANS } from "@/lib/planCatalogue";

/** Why the price is lower than the list price. Null when it isn't. */
function priceNote(quote: PlanQuote, live: LivePlansResponse | undefined): string | null {
  const parts: string[] = [];
  if (quote.discountAmount > 0) {
    const why = quote.offerCode === "founding_first_growth_free" ? `your first ${quote.name} event is free`
      : quote.offerCode === "launch_annual" ? `launch price${live?.launchOffers?.annual ? ` until ${formatDeadline(live.launchOffers.annual.deadline)}` : ""}`
      : "launch offer";
    parts.push(`Normally ${formatInr(quote.listPrice)}, ${why}`);
  }
  if (quote.referralCreditAmount > 0) parts.push(`${formatInr(quote.referralCreditAmount)} referral credit taken off`);
  return parts.length > 0 ? `${parts.join(". ")}.` : null;
}

function foundingLine(founding: FoundingStatus, live: LivePlansResponse | undefined): string | null {
  if (!founding.isFoundingOrganizer) return founding.slotsLeft > 0 ? foundingOfferText(live?.launchOffers, plansOnSale(live), "organizers to buy a plan") : null;
  if (!founding.discountEndsAt || !live?.launchOffers?.founding) return null;
  return `You are launch organizer number ${founding.slotNumber}: ${live.launchOffers.founding.discountPercent}% off until ${formatShortDate(founding.discountEndsAt)}. The prices below include it.`;
}

/** Every plan this organizer can buy, in the website's own cards, at the price they would pay. */
export function AllPlans({ quotes, currentCode, chosen, starting, onBuy }: {
  quotes: PlanQuotesResponse;
  currentCode: string | undefined;
  /** The plan picked on the website: first in the list, with the filled button. */
  chosen: string | null;
  starting: boolean;
  onBuy: (code: PlanQuote["code"]) => void;
}) {
  const { data: live } = usePublicPlans();
  const known = [...(live?.plans ?? []), ...WRITTEN_PLANS];
  const offer = foundingLine(quotes.founding, live);
  const list = [...quotes.plans].sort((a, b) => Number(b.code === chosen) - Number(a.code === chosen));
  return (
    <div className="space-y-4">
      {offer && <p className="text-sm">{offer}</p>}
      <div className="grid gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-3">
        {list.map((quote) => {
          const plan = known.find((p) => p.code === quote.code);
          if (!plan) return null;
          const note = priceNote(quote, live);
          return (
            <PlanCard
              key={quote.code}
              plan={{ ...plan, name: quote.name, price: quote.amount }}
              highlighted={quote.code === chosen}
              badge={quote.code === chosen ? "Your choice" : quote.code === currentCode ? "Your plan now" : undefined}
              choice={note ? <p className="mt-2 text-sm text-success-ink">{note}</p> : undefined}
              action={!quote.purchasable ? <p className="text-sm text-muted-foreground">{quote.blockedReason}</p> : quotes.canPurchase ? (
                <Button className="w-full" variant={quote.code === chosen ? "default" : "outline"} disabled={starting} onClick={() => onBuy(quote.code)}>
                  {quote.amount === 0 ? `Start ${quote.name} free` : `Choose ${quote.name}`}
                </Button>
              ) : null}
            />
          );
        })}
      </div>
      <p className="text-sm text-muted-foreground">
        {!quotes.canPurchase && "Only the account owner can buy a plan. "}
        Your plan changes when the payment is confirmed, and nothing renews by itself.{" "}
        <Link to="/pricing" className="font-medium text-primary underline-offset-2 hover:underline">Compare the plans</Link>
        {" or "}
        <Link to="/organizer-demo" className="font-medium text-primary underline-offset-2 hover:underline">talk to us about Enterprise</Link>.
      </p>
    </div>
  );
}
