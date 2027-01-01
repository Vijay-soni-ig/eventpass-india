import { useEffect, useMemo, useState } from "react";
import { DirectPaymentOrders } from "@/components/tickets/DirectPaymentOrders";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Ticket, Calendar, MailCheck, MapPin, QrCode, Route } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AccountPageHeading, VisitorAccountLayout } from "@/components/account/VisitorAccountLayout";
import { api } from "@/lib/apiClient";
import { startEmailConfirmation } from "@/lib/emailConfirmation";
import { MyRegistrations } from "@/components/registrations/MyRegistrations";
import { MY_TICKET_BADGE, isForToday, sortMyTickets, ticketShowsQr, todayInIndia, type EventTicketRow, type MyTicket, type MyTicketBucket } from "@/lib/myTickets";
import { formatDateTime } from "@/lib/dateFormat";
import { formatPlace } from "@/lib/place";
import { getPublicEventPath } from "@/lib/publicUrls";

const TABS: { key: MyTicketBucket; label: string; empty: string }[] = [
  { key: "upcoming", label: "Upcoming", empty: "No upcoming tickets. Tickets you buy appear here with their QR codes." },
  { key: "past", label: "Past", empty: "Tickets for events that have ended appear here." },
  { key: "cancelled", label: "Cancelled", empty: "Cancelled, refunded and failed orders appear here." },
];

function formatDay(value: string | null) {
  if (!value) return "Date to be announced";
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** The ticket's QR code. Shares its cache with the ticket page. */
function TicketQr({ ticket, large }: { ticket: MyTicket; large: boolean }) {
  const eventQr = useQuery({
    queryKey: ["event-ticket-qr", ticket.id],
    queryFn: () => api.get<{ qrImage: string; ticketCode: string }>("/api/event-tickets/" + ticket.id + "/qr"),
    retry: false,
  });
  const image = eventQr.data?.qrImage;
  if (!image) return <QrCode className="h-10 w-10 text-muted-foreground" aria-hidden="true" />;
  // On the day the code is scanned straight from this list, so it is named for screen readers then.
  return large
    ? <img src={image} alt={`QR code for ${ticket.title}, ref ${ticket.reference}`} className="h-full w-full object-contain" />
    : <img src={image} alt="" aria-hidden="true" className="h-16 w-16" />;
}

function TicketRow({ ticket, today, routeStops = 0 }: { ticket: MyTicket; today: boolean; /** Stops on the visitor's saved route for this event. */ routeStops?: number }) {
  const badge = MY_TICKET_BADGE[ticket.status];
  const showQr = ticketShowsQr(ticket) && !ticket.codeOpensAt;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col sm:flex-row">
        {ticket.coverImageUrl && (
          <div className="shrink-0 sm:w-40">
            <img src={ticket.coverImageUrl} alt="" aria-hidden="true" className="h-24 w-full object-cover sm:h-full" />
          </div>
        )}
        <CardContent className="flex-1 p-5">
          <div className="flex justify-between gap-4 sm:items-start">
            <div className="min-w-0 flex-1">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <StatusBadge status={badge.status} label={badge.label} />
                {today && <StatusBadge status="live" label="Today" />}
              </div>
              <h2 className="mb-1 line-clamp-2 font-display text-lg font-semibold">{ticket.title}</h2>
              <div className="space-y-1 text-sm text-muted-foreground">
                <p className="flex items-center gap-2"><Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{formatDay(ticket.date)}</p>
                {(ticket.venue || ticket.city) && (
                  <p className="flex items-center gap-2"><MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="line-clamp-2">{formatPlace(ticket.venue, ticket.city)}</span></p>
                )}
                <p className="flex items-center gap-2"><Ticket className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{ticket.ticketName}{ticket.quantity > 1 ? ` × ${ticket.quantity}` : ""}</p>
                {routeStops > 0 && ticket.bucket === "upcoming" && (
                  <p className="flex items-center gap-2">
                    <Route className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <Link to={`${getPublicEventPath(ticket.eventId)}#hall-map`} className="text-primary hover:underline" aria-label={`My route for ${ticket.title}, ${routeStops} ${routeStops === 1 ? "stop" : "stops"}`}>
                      My route · {routeStops} {routeStops === 1 ? "stop" : "stops"}
                    </Link>
                  </p>
                )}
              </div>
            </div>
            {showQr && !today && (
              <div className="hidden h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-border bg-white sm:flex">
                <TicketQr ticket={ticket} large={false} />
              </div>
            )}
          </div>
          {today && (
            <div className="mt-4 flex flex-col items-center gap-2 rounded-xl border border-border bg-muted/40 p-4">
              {ticket.codeOpensAt ? <p className="py-4 text-center text-sm">Your QR code appears here <span className="block font-semibold">{formatDateTime(ticket.codeOpensAt)}</span></p> : <div className="flex h-48 w-48 items-center justify-center overflow-hidden rounded-lg bg-white p-2">
                <TicketQr ticket={ticket} large />
              </div>}
              {!ticket.codeOpensAt && <p className="text-center text-xs text-muted-foreground">Show this QR code at the entrance{ticket.quantity > 1 ? ` for all ${ticket.quantity} tickets` : ""}.</p>}
            </div>
          )}
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="font-mono text-xs text-muted-foreground">Ref {ticket.reference}</span>
            <Button asChild>
              <Link to={ticket.href} aria-label={`${showQr ? "Show ticket" : "View ticket"} for ${ticket.title}`}>{showQr ? "Show ticket" : "View ticket"}</Link>
            </Button>
          </div>
        </CardContent>
      </div>
    </Card>
  );
}

function TicketRowSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div className="space-y-3 p-5">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="ml-auto h-9 w-24" />
      </div>
    </div>
  );
}

export default function MyTickets() {
  const [tab, setTab] = useState<MyTicketBucket>("upcoming");
  const eventTicketsQuery = useQuery({
    queryKey: ["event-tickets", "mine"],
    queryFn: () => api.get<{ tickets: EventTicketRow[]; hiddenUntilEmailConfirmed?: number }>("/api/event-tickets/mine"),
  });

  // Private page: must not be indexed.
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  const today = todayInIndia();
  const tickets = useMemo(
    () => sortMyTickets(eventTicketsQuery.data?.tickets ?? [], today),
    [eventTicketsQuery.data, today],
  );
  const { isLoading, isError } = eventTicketsQuery;
  /** Sold at a counter or passed on by someone, so they wait until the address is confirmed. */
  const hidden = eventTicketsQuery.data?.hiddenUntilEmailConfirmed ?? 0;
  // Saved "My route"s, so a ticket can link to the visitor's walk through the hall. Optional: a failure shows nothing.
  const routesQuery = useQuery({
    queryKey: ["exhibition-routes", "mine"],
    queryFn: () => api.get<{ routes: Array<{ eventId: string; stops: number }> }>("/api/exhibition-routes/mine").then((r) => r.routes),
    retry: false,
  });
  const routeStops = useMemo(() => new Map((routesQuery.data ?? []).map((route) => [route.eventId, route.stops])), [routesQuery.data]);

  return (
    <VisitorAccountLayout>
        <AccountPageHeading title="My tickets" description="Every ticket you've bought, with its QR code for entry." />

        <MyRegistrations />

        <DirectPaymentOrders />

        {isError ? (
          <ErrorState
            title="Couldn't load your tickets"
            description="Your tickets are safe. Please try again."
            onRetry={() => { void eventTicketsQuery.refetch(); }}
          />
        ) : isLoading ? (
          <div className="space-y-4">{Array.from({ length: 3 }).map((_, i) => <TicketRowSkeleton key={i} />)}</div>
        ) : tickets.length === 0 && hidden > 0 ? (
          <EmptyState
            icon={MailCheck}
            title={hidden === 1 ? "A ticket is waiting for you" : `${hidden} tickets are waiting for you`}
            description={`Confirm your email address to see ${hidden === 1 ? "it" : "them"} here.`}
            action={<Button onClick={startEmailConfirmation}>Confirm my email</Button>}
          />
        ) : tickets.length === 0 ? (
          <EmptyState
            icon={Ticket}
            title="No tickets yet"
            description="When you book an event, your ticket and its QR code appear here."
            action={<Button asChild><Link to="/events">Find events</Link></Button>}
          />
        ) : (
          <>
          {hidden > 0 && (
            <Alert variant="info" className="mb-6">
              <MailCheck className="h-4 w-4" aria-hidden="true" />
              <AlertDescription className="space-y-3">
                <p>{hidden === 1 ? "One more ticket is" : `${hidden} more tickets are`} waiting for you. Confirm your email address to see {hidden === 1 ? "it" : "them"} here.</p>
                <Button size="sm" variant="outline" onClick={startEmailConfirmation}>Confirm my email</Button>
              </AlertDescription>
            </Alert>
          )}
          <Tabs value={tab} onValueChange={(value) => setTab(value as MyTicketBucket)}>
            <TabsList className="mb-6 flex h-auto w-full justify-start overflow-x-auto sm:w-auto">
              {TABS.map((t) => {
                const count = tickets.filter((ticket) => ticket.bucket === t.key).length;
                return <TabsTrigger key={t.key} value={t.key}>{t.label}{count > 0 && <span className="ml-1.5 text-xs text-muted-foreground">({count})</span>}</TabsTrigger>;
              })}
            </TabsList>
            {TABS.map((t) => {
              const inTab = tickets.filter((ticket) => ticket.bucket === t.key);
              return (
                <TabsContent key={t.key} value={t.key} className="mt-0">
                  {inTab.length === 0 ? (
                    <EmptyState icon={Ticket} title={`No ${t.label.toLowerCase()} tickets`} description={t.empty} />
                  ) : (
                    <div className="space-y-4">{inTab.map((ticket) => <TicketRow key={ticket.key} ticket={ticket} today={isForToday(ticket, today)} routeStops={routeStops.get(ticket.eventId)} />)}</div>
                  )}
                </TabsContent>
              );
            })}
          </Tabs>
          </>
        )}
    </VisitorAccountLayout>
  );
}
