import { lazy, Suspense, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Armchair, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadBoundary } from "@/components/LoadBoundary";
import SeatCanvas from "@/components/events/SeatCanvas";
import SeatPrices, { type SeatedTicket } from "@/components/events/SeatPrices";
import { usePublicSeats } from "@/hooks/usePublicSeats";
import { ticketPrice } from "@/lib/eventTicketBasket";
import { placeSeats, seatAriaLabel, sectionBoxes, type PlacedSeat } from "@/lib/seatMap";
import { seatTiers } from "@/lib/seatTiers";

const SeatViewDialog = lazy(() => import("@/components/events/SeatViewDialog"));

/** The hall on the event page: where the seats and prices are, and the stage as seen from any of them, before signing in or paying. */
export default function HallCard({ eventId, tickets, paidNotOnSale }: { eventId: string; tickets: SeatedTicket[]; paidNotOnSale: boolean }) {
  const { data } = usePublicSeats(eventId);
  const navigate = useNavigate();
  const [picked, setPicked] = useState<string | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const placed = useMemo(() => placeSeats(data?.seats ?? [], data?.layout), [data]);
  const tiers = useMemo(() => seatTiers(tickets), [tickets]);
  const byId = useMemo(() => new Map(tickets.map((ticket) => [ticket.id, ticket])), [tickets]);
  /** One seat to look from for each section: a free one near its middle when there is one. */
  const lookouts = useMemo(() => sectionBoxes(placed).map((box) => {
    const seats = placed.filter((seat) => seat.section === box.section && seat.ticketTypeId === box.ticketTypeId);
    const clear = seats.filter((seat) => !seat.limitedView);
    const x = (box.minX + box.maxX) / 2;
    const y = (box.minY + box.maxY) / 2;
    const nearest = (list: PlacedSeat[]) => list.reduce<PlacedSeat | null>((best, seat) => (!best || Math.hypot(seat.px - x, seat.py - y) < Math.hypot(best.px - x, best.py - y) ? seat : best), null);
    return { ...box, seat: nearest(clear.filter((seat) => seat.state === "available")) ?? nearest(clear) ?? nearest(seats)! };
  }), [placed]);
  const free = useMemo(() => {
    const counts = new Map<string, number>();
    for (const seat of placed) if (seat.state === "available") counts.set(seat.ticketTypeId, (counts.get(seat.ticketTypeId) ?? 0) + 1);
    return counts;
  }, [placed]);

  // Without a map the tickets above still lead to the seats, so nothing is said about it.
  if (!data || placed.length === 0) return null;

  const onSale = (ticket: SeatedTicket) => !paidNotOnSale || Number(ticket.price) === 0;
  const buyable = (seat: PlacedSeat) => { const ticket = byId.get(seat.ticketTypeId); return !!ticket && onSale(ticket) && !ticket.soldOut && seat.state === "available"; };
  const priceOf = (typeId: string) => { const ticket = byId.get(typeId); return ticket ? ticketPrice(Number(ticket.price), ticket.currency) : ""; };
  const shown = (seat: PlacedSeat) => only === null || only === seat.ticketTypeId;
  const seat = placed.find((candidate) => candidate.id === picked) ?? null;
  const canView = data.layout.seatViewEnabled;
  const checkout = `/event/${eventId}/tickets`;
  /** A companion seat is only sold with its wheelchair seat, so its link brings both. */
  const checkoutWith = (one: PlacedSeat) => `${checkout}?seats=${one.companionOf ?? one.id}`;

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Hall and seats</CardTitle>
        <p className="text-sm text-muted-foreground">{canView ? "Press a seat to see its price and the view of the stage from it." : "Press a seat to see its price."}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <SeatPrices tickets={tickets} tiers={tiers} free={free} onSale={onSale} only={only} onOnly={setOnly} />
        <SeatCanvas
          seats={placed}
          layout={data.layout}
          ariaLabel="Hall and prices. The arrow keys go from seat to seat."
          heightClass="h-80 md:h-[26rem]"
          seatClass={(one) => (one.id === picked ? "fill-primary stroke-primary" : buyable(one) && shown(one) ? `${tiers.get(one.ticketTypeId)?.seat} hover:stroke-foreground` : "fill-muted-foreground/25 stroke-transparent")}
          textClass={(one) => (one.id === picked ? "fill-primary-foreground" : buyable(one) && shown(one) ? "fill-foreground" : "fill-muted-foreground")}
          seatLabel={(one) => `${seatAriaLabel(one, false)}, ${byId.get(one.ticketTypeId)?.name ?? ""}, ${priceOf(one.ticketTypeId)}`}
          sectionNote={(section) => priceOf(section.ticketTypeId)}
          isPressed={(one) => one.id === picked}
          onSeatClick={(one) => setPicked(one.id === picked ? null : one.id)}
        />

        <div role="status" className="empty:hidden">
          {seat && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{seat.section}, row {seat.row}, seat {seat.number}</p>
                <p className="text-muted-foreground">{byId.get(seat.ticketTypeId)?.name} · {priceOf(seat.ticketTypeId)}{buyable(seat) ? "" : seat.state === "available" ? " · not on sale yet" : " · taken"}{seat.accessible ? " · wheelchair accessible" : ""}{seat.companionOf ? " · companion seat, sold with the wheelchair seat beside it" : ""}</p>
                {seat.limitedView && <p className="font-medium text-warning-ink">Limited view of the stage</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {canView && <Button type="button" variant="outline" onClick={() => setViewing(seat.id)}><Eye className="mr-2 h-4 w-4" aria-hidden="true" />See the view</Button>}
                {buyable(seat) && <Button asChild><Link to={checkoutWith(seat)}><Armchair className="mr-2 h-4 w-4" aria-hidden="true" />Choose this seat</Link></Button>}
              </div>
            </div>
          )}
        </div>

        {canView && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">The view from each section</h3>
            <ul className="flex flex-wrap gap-2">
              {lookouts.map(({ key, section, ticketTypeId, seat: from }) => (
                <li key={key}><Button type="button" variant="outline" size="sm" className="min-h-11 md:min-h-0" onClick={() => { setPicked(from.id); setViewing(from.id); }}><Eye className="mr-2 h-4 w-4" aria-hidden="true" />{section}<span className="ml-1 font-normal text-muted-foreground">{priceOf(ticketTypeId)}</span></Button></li>
              ))}
            </ul>
          </div>
        )}
        {placed.some(buyable) && <Button asChild variant={seat && buyable(seat) ? "outline" : "default"}><Link to={checkout}>Choose seats and buy</Link></Button>}

        {viewing && (
          <LoadBoundary fallback={<p role="alert" className="text-sm text-destructive">The view couldn't be loaded. Check your connection and reload the page.</p>}>
            <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading the view...</p>}>
              <SeatViewDialog
                seats={placed} layout={data.layout} seatIds={[viewing]} onClose={() => setViewing(null)}
                choice={{ label: (one) => (buyable(one) ? `Choose this seat, ${priceOf(one.ticketTypeId)}` : null), onChoose: (one) => navigate(checkoutWith(one)) }}
              />
            </Suspense>
          </LoadBoundary>
        )}
      </CardContent>
    </Card>
  );
}
