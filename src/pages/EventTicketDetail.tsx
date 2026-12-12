import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Calendar, CalendarPlus, Download, FileText, MapPin, Navigation, QrCode, Ticket } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { api } from "@/lib/apiClient";
import { downloadEventIcs, googleCalendarUrl } from "@/lib/calendar";
import { formatEventDays, mapsSearchUrl } from "@/lib/eventDates";
import { MY_TICKET_BADGE, fromEventTicket, todayInIndia, type EventTicketRow } from "@/lib/myTickets";
import { formatPlace } from "@/lib/place";
import { TicketHolderEditor } from "@/components/tickets/TicketHolderEditor";
import { TicketTransferDialog } from "@/components/tickets/TicketTransferDialog";

type TicketDetail = EventTicketRow & {
  eventDescription: string | null;
  attendeeEmail: string;
  orderStatus: string;
  orderTotalAmount: string | number;
  currency: string;
  refundPolicy: string | null;
};
type QrResponse = { qrImage: string; ticketCode: string };

export default function EventTicketDetail() {
  const { ticketId } = useParams();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["event-ticket", ticketId], queryFn: () => api.get<{ ticket: TicketDetail }>("/api/event-tickets/" + ticketId), enabled: !!ticketId });
  const { data: qr, isLoading: isQrLoading, isError: isQrError, refetch: refetchQr } = useQuery({ queryKey: ["event-ticket-qr", ticketId], queryFn: () => api.get<QrResponse>("/api/event-tickets/" + ticketId + "/qr"), enabled: !!ticketId && data?.ticket.status === "ACTIVE", retry: false });
  if (isLoading) return <><Header /><div className="container mx-auto max-w-2xl py-10"><Skeleton className="h-96 w-full" /></div><Footer /></>;
  if (isError || !data?.ticket) return <><Header /><div className="container mx-auto max-w-2xl py-10"><ErrorState title="Ticket unavailable" description="This ticket does not exist or is not available to you." onRetry={() => refetch()} /><div className="mt-4 text-center"><Link to="/my-tickets" className="inline-flex min-h-11 items-center text-sm text-primary hover:underline md:min-h-0">Back to My tickets</Link></div></div><Footer /></>;

  const t = data.ticket;
  const row = fromEventTicket(t, todayInIndia());
  const badge = MY_TICKET_BADGE[row.status];
  const when = formatEventDays(t.visitDate ?? t.eventStartDate, t.visitDate ?? t.eventEndDate);
  const location = formatPlace(t.venue, t.city);
  const calendarEvent = {
    id: t.id,
    title: t.eventTitle,
    venue: t.venue,
    city: t.city,
    startDate: t.visitDate ?? t.eventStartDate,
    endDate: t.visitDate ?? t.eventEndDate,
    url: `${window.location.origin}/my-tickets/event/${t.id}`,
  };
  const googleUrl = googleCalendarUrl(calendarEvent);
  const isUpcoming = row.bucket === "upcoming";

  return <div className="min-h-screen bg-background"><Header /><main className="container mx-auto max-w-2xl py-8">
    <Link to="/my-tickets" className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground print:hidden md:mb-6 md:min-h-0"><ArrowLeft className="h-4 w-4" />Back to My tickets</Link>
    <Card className="overflow-hidden">
      {t.coverImageUrl && <img src={t.coverImageUrl} alt="" aria-hidden="true" className="h-40 w-full object-cover print:hidden" />}
      <div className="border-b border-dashed border-border p-6 text-center">
        <StatusBadge status={badge.status} label={badge.label} />
        <div className="mx-auto mt-5 flex h-56 w-56 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-border bg-white">
          {t.status !== "ACTIVE" ? <QrCode className="h-20 w-20 text-muted-foreground" aria-hidden="true" /> : qr?.qrImage ? <img src={qr.qrImage} alt={"QR code for " + t.eventTitle + ", ticket " + t.ticketCode} className="h-full w-full object-contain" /> : isQrLoading ? <div role="status" className="px-4 text-sm text-muted-foreground">Loading QR code…</div> : <div className="flex flex-col items-center gap-3 px-4" role="alert"><p className="text-center text-sm text-muted-foreground">{isQrError ? "QR code couldn’t be loaded." : "QR code is unavailable."} Please try again.</p><Button type="button" variant="outline" size="sm" onClick={() => void refetchQr()}>Retry QR code</Button></div>}
        </div>
        {t.status === "ACTIVE" && <p className="mt-3 text-xs text-muted-foreground">Show this QR code at the event entrance. Save it before you go in case the venue has no signal.</p>}
        {t.status === "USED" && <p className="mt-3 text-xs text-muted-foreground">This ticket has been checked in.</p>}
        {(t.status === "CANCELLED" || t.status === "REFUNDED") && <p className="mt-3 text-xs text-muted-foreground">This ticket can no longer be used for entry.</p>}
      </div>
      <div className="space-y-5 p-6">
        <div><h1 className="font-display text-2xl font-semibold">{t.eventTitle}</h1><p className="text-muted-foreground">{t.ticketTypeName}</p></div>
        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <TicketHolderEditor ticketId={t.id} name={t.attendeeName} email={t.attendeeEmail} canEdit={t.status === "ACTIVE" && isUpcoming} />
          <div className="flex gap-2"><Calendar className="mt-0.5 h-4 w-4 text-primary" aria-hidden="true" /><div><p className="text-xs text-muted-foreground">{t.visitDate ? "Visit date" : "Date"}</p><p className="font-medium">{when}</p></div></div>
          <div className="flex gap-2 sm:col-span-2"><MapPin className="mt-0.5 h-4 w-4 text-primary" aria-hidden="true" /><div><p className="text-xs text-muted-foreground">Venue</p><p className="font-medium">{location || "To be announced"}</p></div></div>
          <div className="flex gap-2 sm:col-span-2"><Ticket className="mt-0.5 h-4 w-4 text-primary" aria-hidden="true" /><div><p className="text-xs text-muted-foreground">Ticket reference</p><p className="font-mono font-medium">{t.ticketCode}</p></div></div>
        </div>

        {isUpcoming && (
          <div className="flex flex-wrap gap-2 print:hidden">
            {t.status === "ACTIVE" && <TicketTransferDialog ticketId={t.id} eventTitle={t.eventTitle} />}
            {t.status === "ACTIVE" && <Button type="button" variant="outline" onClick={() => window.print()}><Download className="mr-2 h-4 w-4" aria-hidden="true" />Save or print ticket</Button>}
            {calendarEvent.startDate && <Button type="button" variant="outline" onClick={() => downloadEventIcs(calendarEvent)}><CalendarPlus className="mr-2 h-4 w-4" aria-hidden="true" />Add to calendar</Button>}
            {googleUrl && <Button asChild variant="ghost"><a href={googleUrl} target="_blank" rel="noopener noreferrer">Google Calendar</a></Button>}
            {location && <Button asChild variant="ghost"><a href={mapsSearchUrl(location)} target="_blank" rel="noopener noreferrer"><Navigation className="mr-2 h-4 w-4" aria-hidden="true" />Get directions</a></Button>}
          </div>
        )}

        {/* The invoice is wanted after the event too, so it is not tied to the upcoming-only actions. */}
        {Number(t.orderTotalAmount) > 0 && t.orderStatus !== "PAYMENT_PENDING" && (
          <div className="print:hidden">
            <Button asChild variant="outline"><Link to={`/my-tickets/orders/${t.orderId}/invoice`}><FileText className="mr-2 h-4 w-4" aria-hidden="true" />Invoice</Link></Button>
          </div>
        )}

        <div className="space-y-2 border-t border-border pt-5 text-sm print:hidden">
          <h2 className="font-semibold">Changes and refunds</h2>
          <p className="whitespace-pre-line text-muted-foreground">{t.refundPolicy?.trim() || "The organizer hasn't published a refund policy for this event. Contact us and we'll help you reach them."}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <Link to={`/event/${t.eventId}`} className="inline-flex min-h-11 items-center text-primary hover:underline md:min-h-0">Event details</Link>
            <Link to="/refund-policy" className="inline-flex min-h-11 items-center text-primary hover:underline md:min-h-0">ExhibitTix refund policy</Link>
            <Link to="/contact" className="inline-flex min-h-11 items-center text-primary hover:underline md:min-h-0">Contact support</Link>
          </div>
        </div>
      </div>
    </Card>
  </main><Footer /></div>;
}
