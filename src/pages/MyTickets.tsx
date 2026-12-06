import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Ticket, Calendar, MapPin, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { useMyTicketBookings, useTicketQr } from "@/hooks/exhibitor/useBookings";
import { api } from "@/lib/apiClient";
import { MyRegistrations } from "@/components/registrations/MyRegistrations";
import { MY_TICKET_BADGE, mergeMyTickets, todayInIndia, type EventTicketRow, type MyTicket, type MyTicketBucket } from "@/lib/myTickets";

const TABS: { key: MyTicketBucket; label: string; empty: string }[] = [
  { key: "upcoming", label: "Upcoming", empty: "No upcoming tickets. Tickets you buy appear here with their QR codes." },
  { key: "past", label: "Past", empty: "Tickets for events that have ended, or that you've checked in with, appear here." },
  { key: "cancelled", label: "Cancelled and refunded", empty: "No cancelled, refunded or failed orders." },
];

function formatDay(value: string | null) {
  if (!value) return "Date to be announced";
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function ExhibitionQrThumb({ bookingId }: { bookingId: string }) {
  const { data } = useTicketQr(bookingId);
  return data?.qrImage ? (
    <img src={data.qrImage} alt="" aria-hidden="true" className="h-16 w-16" />
  ) : (
    <QrCode className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
  );
}

function TicketRow({ ticket }: { ticket: MyTicket }) {
  const badge = MY_TICKET_BADGE[ticket.status];
  const showQr = ticket.status === "active";
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col sm:flex-row">
        {ticket.coverImageUrl && (
          <div className="shrink-0 sm:w-40">
            <img src={ticket.coverImageUrl} alt="" aria-hidden="true" className="h-32 w-full object-cover sm:h-full" />
          </div>
        )}
        <CardContent className="flex-1 p-5">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div className="min-w-0 flex-1">
              <StatusBadge status={badge.status} label={badge.label} className="mb-2" />
              <h3 className="mb-1 truncate font-display text-lg font-semibold">{ticket.title}</h3>
              <div className="space-y-1 text-sm text-muted-foreground">
                <p className="flex items-center gap-2"><Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{formatDay(ticket.date)}</p>
                {(ticket.venue || ticket.city) && (
                  <p className="flex items-center gap-2"><MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="truncate">{[ticket.venue, ticket.city].filter(Boolean).join(", ")}</span></p>
                )}
                <p className="flex items-center gap-2"><Ticket className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{ticket.ticketName}{ticket.quantity > 1 ? ` × ${ticket.quantity}` : ""}</p>
              </div>
            </div>
            {showQr && (
              <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-border bg-white">
                {ticket.source === "exhibition" ? <ExhibitionQrThumb bookingId={ticket.id} /> : <QrCode className="h-10 w-10 text-foreground" aria-hidden="true" />}
              </div>
            )}
          </div>
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="font-mono text-xs text-muted-foreground">Ref {ticket.reference}</span>
            <Button asChild size="sm">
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
  const bookingsQuery = useMyTicketBookings();
  const eventTicketsQuery = useQuery({
    queryKey: ["event-tickets", "mine"],
    queryFn: () => api.get<{ tickets: EventTicketRow[] }>("/api/event-tickets/mine").then((r) => r.tickets),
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

  const tickets = useMemo(
    () => mergeMyTickets(eventTicketsQuery.data ?? [], bookingsQuery.data ?? [], todayInIndia()),
    [eventTicketsQuery.data, bookingsQuery.data],
  );
  const isLoading = bookingsQuery.isLoading || eventTicketsQuery.isLoading;
  const isError = bookingsQuery.isError || eventTicketsQuery.isError;

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto py-8">
        <div className="mb-6">
          <h1 className="mb-2 font-display text-3xl font-semibold">My tickets</h1>
          <p className="text-muted-foreground">Every ticket you've bought, with its QR code for entry.</p>
        </div>

        <MyRegistrations />

        {isError ? (
          <ErrorState
            title="Couldn't load your tickets"
            description="Your tickets are safe. Please try again."
            onRetry={() => { void bookingsQuery.refetch(); void eventTicketsQuery.refetch(); }}
          />
        ) : isLoading ? (
          <div className="space-y-4">{Array.from({ length: 3 }).map((_, i) => <TicketRowSkeleton key={i} />)}</div>
        ) : tickets.length === 0 ? (
          <EmptyState
            icon={Ticket}
            title="No tickets yet"
            description="When you book an event, your ticket and its QR code appear here."
            action={<Button asChild><Link to="/events">Find events</Link></Button>}
          />
        ) : (
          <Tabs value={tab} onValueChange={(value) => setTab(value as MyTicketBucket)}>
            <TabsList className="mb-6 flex h-auto w-full flex-wrap justify-start sm:w-auto">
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
                    <div className="space-y-4">{inTab.map((ticket) => <TicketRow key={ticket.key} ticket={ticket} />)}</div>
                  )}
                </TabsContent>
              );
            })}
          </Tabs>
        )}
      </main>
      <Footer />
    </div>
  );
}
