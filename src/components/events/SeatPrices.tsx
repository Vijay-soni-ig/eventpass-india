import { Button } from "@/components/ui/button";
import { ApproxPrice } from "@/components/ui/approx-price";
import { TicketWaitlistButton } from "@/components/events/TicketWaitlistButton";
import { ticketPrice } from "@/lib/eventTicketBasket";
import type { SeatTier } from "@/lib/seatTiers";

/** What the hall map needs to know about a ticket type that is sold by seat. */
export interface SeatedTicket {
  id: string;
  name: string;
  description?: string | null;
  accessZones?: string[];
  price: number | string;
  currency: string;
  lowStock?: boolean;
  soldOut: boolean;
}

/** The prices of a hall with the colour each has on the map. With several prices, a press shows only the seats of one. */
export default function SeatPrices({ tickets, tiers, free, onSale, only, onOnly, returnTo, onView, className = "grid grid-cols-2 gap-2" }: {
  tickets: SeatedTicket[];
  tiers: Map<string, SeatTier>;
  /** Free seats of each ticket type, by its id. */
  free: Map<string, number>;
  onSale: (ticket: SeatedTicket) => boolean;
  /** The one ticket type shown on the map, or null for all. */
  only: string | null;
  onOnly: (ticketTypeId: string | null) => void;
  /** Where the waiting list brings a visitor back to after signing in; no waiting list without it. */
  returnTo?: string;
  /** Shows the stage as seen from the seats of this price; no link without it, or when it is undefined for a price. */
  onView?: (ticketTypeId: string) => (() => void) | undefined;
  /** How the prices are laid out. */
  className?: string;
}) {
  return (
    <div className="space-y-1.5">
      <ul aria-label="Seat prices" className={className}>
      {tickets.map((ticket) => {
        const left = free.get(ticket.id) ?? 0;
        const canBuy = onSale(ticket) && !ticket.soldOut;
        const line = (
          <span className="flex w-full items-start gap-2.5 text-left">
            <span className={`mt-0.5 h-4 w-4 shrink-0 rounded border-2 ${canBuy && left > 0 ? tiers.get(ticket.id)?.dot : "border-transparent bg-muted-foreground/25"}`} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{ticket.name}</span>
              <span className="block text-sm font-semibold">{ticketPrice(Number(ticket.price), ticket.currency)}</span>
              <span className="block text-xs font-normal text-muted-foreground">
                {!onSale(ticket) ? "Paid tickets aren't on sale yet" : ticket.soldOut ? "Sold out" : left === 0 ? "No free seats right now" : `${left} seat${left === 1 ? "" : "s"} left`}
                {ticket.lowStock && canBuy && left > 0 && <span className="ml-2 whitespace-nowrap rounded-full bg-warning/15 px-2 py-0.5 font-medium text-warning-ink">Filling fast</span>}
              </span>
            </span>
          </span>
        );
        const pressed = only === ticket.id;
        return (
          <li key={ticket.id} className={`rounded-lg border ${pressed ? "border-primary ring-2 ring-primary/20" : ""}`}>
            {tickets.length > 1 && canBuy
              ? <button type="button" aria-pressed={pressed} onClick={() => onOnly(pressed ? null : ticket.id)} className="block min-h-11 w-full rounded-lg px-3 py-2.5 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{line}<span className="sr-only">. {pressed ? "Shown alone on the map" : "Show only these seats"}</span></button>
              : <div className="px-3 py-2.5">{line}</div>}
            {ticket.currency === "INR" && <ApproxPrice inr={Number(ticket.price)} className="block px-3 pb-2 pl-7" />}
            {ticket.description && <p className="px-3 pb-2.5 pl-10 text-xs text-muted-foreground">{ticket.description}</p>}
            {ticket.accessZones && ticket.accessZones.length > 0 && <p className="px-3 pb-2.5 pl-10 text-xs text-muted-foreground">Works in: {ticket.accessZones.join(", ")}</p>}
            {onView?.(ticket.id) && <Button type="button" variant="link" size="sm" className="-mt-1 ml-7 min-h-11 px-3 md:h-8 md:min-h-0" onClick={onView(ticket.id)}>See the view<span className="sr-only"> from {ticket.name}</span></Button>}
            {returnTo && ticket.soldOut && onSale(ticket) && <TicketWaitlistButton ticketTypeId={ticket.id} returnTo={returnTo} />}
          </li>
        );
      })}
    </ul>
    {tickets.length > 1 && <p className="text-xs text-muted-foreground">{only ? "The map shows one price. Press it again to see all seats." : "Press a price to see only those seats."}</p>}
    </div>
  );
}
