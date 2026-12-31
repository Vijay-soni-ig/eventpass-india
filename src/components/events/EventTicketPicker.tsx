import { useRef } from "react";
import { Link } from "react-router-dom";
import { Minus, Plus, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApproxPrice } from "@/components/ui/approx-price";
import type { PublicEventTicketType } from "@/hooks/usePublicEvents";
import { maxPerOrderNow, type Basket } from "@/lib/ticketOrderLines";
import { formatPercent, groupDiscountLabel, nextGroupTier, type GroupDiscountTier } from "@/lib/groupDiscount";
import { basketSummary, checkoutPath, ticketPrice } from "@/lib/eventTicketBasket";
import { TicketWaitlistButton } from "@/components/events/TicketWaitlistButton";

/**
 * Pick tickets on the event page: how many of each type, a running total with the group discount, then on
 * to checkout with the choice. Seated types are only listed: their seats are picked on the hall map; so is anything not on sale.
 */
export function EventTicketPicker({ eventId, tickets, groupDiscounts, paidNotOnSale, basket, onChange, summaryClassName }: {
  eventId: string;
  tickets: PublicEventTicketType[];
  groupDiscounts?: GroupDiscountTier[];
  paidNotOnSale: boolean;
  basket: Basket;
  onChange: (basket: Basket) => void;
  /** Classes for the order summary under the list, such as hiding it where the page shows it elsewhere. */
  summaryClassName?: string;
}) {
  const summary = basketSummary(basket, tickets, groupDiscounts);
  const nextTier = nextGroupTier(groupDiscounts, summary.quantity);
  const moreButtons = useRef(new Map<string, HTMLButtonElement>());
  const setCount = (ticket: PublicEventTicketType, count: number) => onChange({ ...basket, [ticket.id]: Math.max(0, Math.min(count, maxPerOrderNow(ticket))) });

  return (
    <div className="space-y-4">
      <ul className="divide-y">
        {tickets.map((ticket) => {
          const count = basket[ticket.id] ?? 0;
          const max = maxPerOrderNow(ticket);
          const notOnSale = paidNotOnSale && Number(ticket.price) > 0;
          const seated = Boolean(ticket.seated);
          const pickable = !ticket.soldOut && !notOnSale && !seated && max > 0;
          return (
            <li key={ticket.id} className="py-3 first:pt-0 sm:py-4 last:pb-0">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p id={`picker-ticket-${ticket.id}`} className="break-words font-semibold">{ticket.name}</p>
                  {ticket.allDays && <p className="mt-0.5 text-sm text-muted-foreground">All days, one entry each day</p>}
                  {ticket.description && <p className="mt-0.5 break-words text-sm text-muted-foreground">{ticket.description}</p>}
                  {/* Only what changes a decision: nothing is said while there are plenty. */}
                  {notOnSale ? <p className="mt-1 text-sm text-muted-foreground">Paid tickets aren't on sale yet</p>
                    : ticket.soldOut ? <p className="mt-1 text-sm text-muted-foreground">Sold out</p>
                    : ticket.remaining <= 10 ? <p className="mt-1 text-sm font-medium text-warning-ink">Only {ticket.remaining} left</p>
                    : ticket.lowStock ? <p className="mt-1 text-sm font-medium text-warning-ink">Filling fast</p> : null}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center sm:gap-4">
                  <p className="whitespace-nowrap font-semibold">{ticketPrice(Number(ticket.price), ticket.currency)}{ticket.currency === "INR" && <ApproxPrice inr={Number(ticket.price)} />}</p>
                  {pickable && (
                    <div className="flex items-center gap-2">
                      {/* The ticket type is in the description, so the buttons read "Fewer tickets, General Entry". */}
                      {count > 0 && <Button variant="outline" size="icon" aria-label="Fewer tickets" aria-describedby={`picker-ticket-${ticket.id}`} onClick={() => { setCount(ticket, count - 1); if (count === 1) moreButtons.current.get(ticket.id)?.focus(); }}><Minus className="h-4 w-4" /></Button>}
                      <span className={count > 0 ? "w-6 text-center font-semibold" : "sr-only"} aria-live="polite">{count}</span>
                      {/* "Add" becomes the plus button in place, so the keyboard stays on it. */}
                      <Button
                        key="more"
                        ref={(element) => { if (element) moreButtons.current.set(ticket.id, element); else moreButtons.current.delete(ticket.id); }}
                        variant="outline"
                        size={count > 0 ? "icon" : "default"}
                        aria-label={count > 0 ? "More tickets" : undefined}
                        aria-describedby={`picker-ticket-${ticket.id}`}
                        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        aria-disabled={count >= max || undefined}
                        onClick={() => { if (count < max) setCount(ticket, count + 1); }}
                      >
                        {count > 0 ? <Plus className="h-4 w-4" /> : "Add"}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
              {pickable && count >= max && <p role="status" className="mt-2 text-right text-xs text-muted-foreground">Maximum {max} per order</p>}
              {ticket.soldOut && !notOnSale && <TicketWaitlistButton ticketTypeId={ticket.id} returnTo={`/event/${eventId}`} />}
            </li>
          );
        })}
      </ul>

      {(groupDiscounts?.length ?? 0) > 0 && (
        <p className="rounded-lg border border-success/30 bg-success/5 p-3 text-sm" data-testid="picker-group-hint" aria-live="polite">
          {nextTier
            ? <>Add {nextTier.minQuantity - summary.quantity} more ticket{nextTier.minQuantity - summary.quantity === 1 ? "" : "s"} to save {formatPercent(nextTier.percentOff)}.{summary.tier ? ` You already save ${formatPercent(summary.tier.percentOff)}.` : ""}</>
            : summary.tier ? <>You save {formatPercent(summary.tier.percentOff)} for buying {summary.tier.minQuantity} or more tickets.</> : null}
          <span className="mt-1 block text-xs text-muted-foreground">Group discounts: {groupDiscounts!.map((tier) => `${tier.minQuantity}+ tickets ${formatPercent(tier.percentOff)} off`).join(" · ")}. Not combined with promo codes.</span>
        </p>
      )}

      {summary.quantity > 0 && <div className={summaryClassName}><TicketOrderSummary eventId={eventId} tickets={tickets} groupDiscounts={groupDiscounts} basket={basket} /></div>}
    </div>
  );
}

/**
 * What's picked so far: a line per ticket type, the group discount, the total and the way on to checkout.
 * Under the ticket list on phones; in the booking card beside the page on wide screens.
 */
export function TicketOrderSummary({ eventId, tickets, groupDiscounts, basket, title = "Your order", className = "rounded-xl bg-muted/50 p-4" }: {
  eventId: string;
  tickets: PublicEventTicketType[];
  groupDiscounts?: GroupDiscountTier[];
  basket: Basket;
  title?: string;
  className?: string;
}) {
  const summary = basketSummary(basket, tickets, groupDiscounts);
  const currency = tickets[0]?.currency ?? "INR";
  if (summary.quantity === 0) return null;
  return (
    <div className={`space-y-2 ${className}`} data-testid="picker-summary">
      <h3 className="text-sm font-semibold">{title}</h3>
      {summary.lines.map(({ ticket, quantity }) => (
        <div key={ticket.id} className="flex justify-between gap-3 text-sm"><span><span className="font-medium">{ticket.name}</span> × {quantity}</span><span>{ticketPrice(Number(ticket.price) * quantity, ticket.currency)}{ticket.currency === "INR" && <ApproxPrice inr={Number(ticket.price) * quantity} />}</span></div>
      ))}
      {summary.tier && summary.discount > 0 && <div className="flex justify-between gap-3 text-sm text-success-ink"><span>{groupDiscountLabel(summary.tier)}</span><span>−{ticketPrice(summary.discount, currency)}</span></div>}
      <div className="flex justify-between gap-3 border-t pt-2 font-semibold"><span>Total</span><span>{ticketPrice(summary.total, currency)}{currency === "INR" && <ApproxPrice inr={summary.total} />}</span></div>
      <p className="text-xs text-muted-foreground">Any fees are shown at checkout before you pay.</p>
      <Button asChild className="mt-2 w-full gap-2" size="lg"><Link to={checkoutPath(eventId, basket)}><Ticket className="h-4 w-4" aria-hidden="true" />Continue to checkout</Link></Button>
    </div>
  );
}
