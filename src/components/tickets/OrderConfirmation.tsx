import { useEffect, useRef, useState } from "react";
import { siteOrigin } from "@/lib/nativeApp";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Check, MapPin, Calendar, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/apiClient";
import { AddToCalendarMenu } from "@/components/tickets/AddToCalendarMenu";
import { formatEventDays, mapsSearchUrl } from "@/lib/eventDates";
import type { EventTicketRow } from "@/lib/myTickets";
import { formatDateTime } from "@/lib/dateFormat";
import { formatPlace } from "@/lib/place";
import { linesFromTickets, ticketOrderLinesLabel } from "@/lib/ticketOrderLines";

interface Props {
  orderId: string;
  isFree: boolean;
  event: { id: string; title: string; startDate: string | null; endDate: string | null; venue: string | null; city: string | null };
  visitDate?: string | null;
}

const MAX_POLLS = 15;
/** Codes shown before "Show all": a family's order fits, a 100-ticket one does not load them all at once. */
const CODES_SHOWN_FIRST = 6;

/** One ticket's QR code. Shares its cache with the ticket page and My tickets. */
function TicketCode({ ticket, eventTitle, position, count }: { ticket: EventTicketRow; eventTitle: string; position: number; count: number }) {
  const qrQuery = useQuery({
    queryKey: ["event-ticket-qr", ticket.id],
    queryFn: () => api.get<{ qrImage: string; ticketCode: string }>(`/api/event-tickets/${ticket.id}/qr`),
    retry: 1,
  });
  return (
    <div className="flex flex-col items-center rounded-lg border-2 border-dashed border-border bg-card p-3">
      {count > 1 && (
        <p className="mb-2 text-center text-sm">
          <span className="font-semibold">Ticket {position} of {count}</span>
          <span className="block text-muted-foreground">{ticket.ticketTypeName}{ticket.seatLabel ? ` · ${ticket.seatLabel}` : ""}</span>
        </p>
      )}
      {qrQuery.data?.qrImage ? (
        <>
          <img src={qrQuery.data.qrImage} alt={`QR code for ${eventTitle}, ticket ${qrQuery.data.ticketCode}`} className="h-52 w-52 rounded-lg bg-white p-2" />
          <p className="mt-1 font-mono text-xs text-muted-foreground">{qrQuery.data.ticketCode}</p>
        </>
      ) : qrQuery.isLoading ? (
        <p role="status" className="py-16 text-sm text-muted-foreground">Preparing your QR code…</p>
      ) : (
        <p className="py-10 text-center text-sm text-muted-foreground">Your QR code will be in My tickets in a moment.</p>
      )}
      {/* The ticket's own page has its PDF and "Send to someone". One ticket has the main button for this. */}
      {count > 1 && (
        <Button asChild variant="link" size="sm">
          <Link to={`/my-tickets/event/${ticket.id}`} aria-label={`Open ticket ${position} of ${count}`}>Open ticket</Link>
        </Button>
      )}
    </div>
  );
}

/**
 * Shown once the server has verified the order. Tickets are issued server-side when the
 * payment is confirmed, so poll briefly until they appear. Every ticket has its own QR code and
 * lets one person in, so an order for several shows them all; each is fetched from the server,
 * never generated in the browser.
 */
export function OrderConfirmation({ orderId, isFree, event, visitDate }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const polls = useRef(0);
  const [showAll, setShowAll] = useState(false);

  // Move focus to the result so keyboard and screen-reader users land on it.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const ticketsQuery = useQuery({
    queryKey: ["event-tickets", "mine", "order", orderId],
    queryFn: async () => {
      polls.current += 1;
      const response = await api.get<{ tickets: EventTicketRow[] }>("/api/event-tickets/mine");
      return response.tickets.filter((ticket) => ticket.orderId === orderId);
    },
    refetchInterval: (query) => ((query.state.data?.length ?? 0) > 0 || polls.current >= MAX_POLLS ? false : 2000),
  });
  const tickets = ticketsQuery.data ?? [];
  const active = tickets.filter((ticket) => ticket.status === "ACTIVE");
  // Kept back by the organizer until closer to the event, for every ticket of the order alike.
  const codeOpensAt = active[0]?.entryCodeOpensAt ?? null;
  const shown = showAll ? active : active.slice(0, CODES_SHOWN_FIRST);

  const start = visitDate ?? event.startDate;
  const end = visitDate ?? event.endDate;
  const location = formatPlace(event.venue, event.city);
  const calendarEvent = {
    id: `order-${orderId}`,
    title: event.title,
    venue: event.venue,
    city: event.city,
    startDate: start,
    endDate: end,
    url: `${siteOrigin()}/event/${event.id}`,
  };
  const stillIssuing = tickets.length === 0 && polls.current < MAX_POLLS;

  // Paid, but the server has not issued a ticket after waiting. Never tell the buyer it is confirmed then.
  if (!isFree && !ticketsQuery.isLoading && tickets.length === 0 && !stillIssuing) {
    return (
      <div className="py-6 text-center" role="alert">
        <h2 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">We could not issue your ticket yet</h2>
        <p className="mt-2 text-muted-foreground">Your payment went through, but your ticket is not ready. If it does not appear in My tickets soon, the money is returned to you. Contact support with the order reference below and we will sort it out.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button asChild><Link to="/my-tickets">Go to My tickets</Link></Button>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">Order reference <span className="font-mono">{orderId.slice(0, 8).toUpperCase()}</span></p>
      </div>
    );
  }

  return (
    <div className="py-6 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-success/15">
        <Check className="h-7 w-7 text-success-ink" aria-hidden="true" />
      </div>
      <h2 ref={headingRef} tabIndex={-1} className="mt-4 text-2xl font-semibold outline-none">
        {tickets.length > 1 ? `${tickets.length} tickets confirmed` : "Ticket confirmed"}
      </h2>
      <p className="mt-2 text-muted-foreground">
        {isFree ? "You're on the list." : "Payment received."} {codeOpensAt ? `Your QR ${active.length > 1 ? "codes appear" : "code appears"} in My tickets on ${formatDateTime(codeOpensAt)}.` : active.length > 1 ? "Each person needs their own QR code at the entrance." : "Show the QR code at the entrance."}
      </p>

      <div className="mx-auto mt-6 max-w-md rounded-xl border border-border p-5 text-left">
        <p className="font-semibold">{event.title}</p>
        {tickets.length > 0 && <p className="mt-1 text-sm">{ticketOrderLinesLabel(linesFromTickets(tickets))}</p>}
        <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />{formatEventDays(start, end)}</p>
        {location && <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />{location}</p>}

        {!codeOpensAt && <div className="mt-4 space-y-4" aria-live="polite">
          {active.length > 0 ? (
            shown.map((ticket, index) => <TicketCode key={ticket.id} ticket={ticket} eventTitle={event.title} position={index + 1} count={active.length} />)
          ) : (
            <div className="flex flex-col items-center rounded-lg border-2 border-dashed border-border bg-card p-3">
              {stillIssuing ? (
                <p role="status" className="py-16 text-sm text-muted-foreground">Preparing your QR code…</p>
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">Your QR code will be in My tickets in a moment.</p>
              )}
            </div>
          )}
        </div>}
        {!codeOpensAt && shown.length < active.length && (
          <Button type="button" variant="outline" className="mt-4 w-full" onClick={() => setShowAll(true)}>Show all {active.length} QR codes</Button>
        )}
        {!codeOpensAt && active.length > 1 && <p className="mt-2 text-center text-xs text-muted-foreground">These QR codes are also in My tickets.</p>}
      </div>

      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {/* Until the ticket is there the button opens the list, and says so. */}
        <Button asChild>{active.length === 1 ? <Link to={`/my-tickets/event/${active[0].id}`}>View my ticket</Link> : <Link to="/my-tickets">Go to My tickets</Link>}</Button>
        <AddToCalendarMenu event={calendarEvent} />
        {location && <Button asChild variant="outline"><a href={mapsSearchUrl(location)} target="_blank" rel="noopener noreferrer"><Navigation className="mr-2 h-4 w-4" aria-hidden="true" />Directions</a></Button>}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Order reference <span className="font-mono">{orderId.slice(0, 8).toUpperCase()}</span></p>
    </div>
  );
}
