import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarPlus, Check, MapPin, Calendar, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/apiClient";
import { downloadEventIcs, googleCalendarUrl } from "@/lib/calendar";
import { formatEventDays, mapsSearchUrl } from "@/lib/eventDates";
import type { EventTicketRow } from "@/lib/myTickets";
import { formatPlace } from "@/lib/place";
import { linesFromTickets, ticketOrderLinesLabel } from "@/lib/ticketOrderLines";

interface Props {
  orderId: string;
  isFree: boolean;
  event: { id: string; title: string; startDate: string | null; endDate: string | null; venue: string | null; city: string | null };
  visitDate?: string | null;
}

const MAX_POLLS = 15;

/**
 * Shown once the server has verified the order. Tickets are issued server-side when the
 * payment is confirmed, so poll briefly until they appear; the QR shown here is fetched from
 * the server, never generated in the browser.
 */
export function OrderConfirmation({ orderId, isFree, event, visitDate }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const polls = useRef(0);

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
  const firstActive = tickets.find((ticket) => ticket.status === "ACTIVE");

  const qrQuery = useQuery({
    queryKey: ["event-ticket-qr", firstActive?.id],
    queryFn: () => api.get<{ qrImage: string; ticketCode: string }>(`/api/event-tickets/${firstActive!.id}/qr`),
    enabled: Boolean(firstActive),
    retry: 1,
  });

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
    url: `${window.location.origin}/event/${event.id}`,
  };
  const googleUrl = googleCalendarUrl(calendarEvent);
  const stillIssuing = tickets.length === 0 && polls.current < MAX_POLLS;

  return (
    <div className="py-6 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-success/15">
        <Check className="h-7 w-7 text-success-ink" aria-hidden="true" />
      </div>
      <h2 ref={headingRef} tabIndex={-1} className="mt-4 text-2xl font-semibold outline-none">
        {tickets.length > 1 ? `${tickets.length} tickets confirmed` : "Ticket confirmed"}
      </h2>
      <p className="mt-2 text-muted-foreground">
        {isFree ? "You're on the list." : "Payment received and verified."} Show the QR code at the entrance.
      </p>

      <div className="mx-auto mt-6 max-w-md rounded-xl border border-border p-5 text-left">
        <p className="font-semibold">{event.title}</p>
        {tickets.length > 0 && <p className="mt-1 text-sm">{ticketOrderLinesLabel(linesFromTickets(tickets))}</p>}
        <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />{formatEventDays(start, end)}</p>
        {location && <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />{location}</p>}

        <div className="mt-4 flex flex-col items-center rounded-lg border-2 border-dashed border-border bg-white p-3" aria-live="polite">
          {qrQuery.data?.qrImage ? (
            <>
              <img src={qrQuery.data.qrImage} alt={`QR code for ${event.title}, ticket ${qrQuery.data.ticketCode}`} className="h-48 w-48" />
              <p className="mt-1 font-mono text-xs text-muted-foreground">{qrQuery.data.ticketCode}</p>
            </>
          ) : stillIssuing || qrQuery.isLoading ? (
            <p role="status" className="py-16 text-sm text-muted-foreground">Preparing your QR code…</p>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">Your QR code will be in My tickets in a moment.</p>
          )}
        </div>
        {tickets.length > 1 && <p className="mt-2 text-center text-xs text-muted-foreground">Each attendee's QR code is in My tickets.</p>}
      </div>

      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {/* Until the ticket is there the button opens the list, and says so. */}
        <Button asChild>{firstActive ? <Link to={`/my-tickets/event/${firstActive.id}`}>View my ticket</Link> : <Link to="/my-tickets">Go to My tickets</Link>}</Button>
        {start && <Button type="button" variant="outline" onClick={() => downloadEventIcs(calendarEvent)}><CalendarPlus className="mr-2 h-4 w-4" aria-hidden="true" />Add to calendar</Button>}
        {googleUrl && <Button asChild variant="ghost"><a href={googleUrl} target="_blank" rel="noopener noreferrer">Google Calendar</a></Button>}
        {location && <Button asChild variant="ghost"><a href={mapsSearchUrl(location)} target="_blank" rel="noopener noreferrer"><Navigation className="mr-2 h-4 w-4" aria-hidden="true" />Directions</a></Button>}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Order reference <span className="font-mono">{orderId.slice(0, 8).toUpperCase()}</span></p>
    </div>
  );
}
