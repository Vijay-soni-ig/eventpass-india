import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useMemo, useState } from "react";
import { BarChart3, CheckCircle2, ClipboardList, Ticket, Users } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/ui/stat-card";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { api, ApiError } from "@/lib/apiClient";
import { Link, useSearchParams } from "react-router-dom";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatCurrency } from "@/lib/utils";
import { useAllEvents } from "@/hooks/useEvents";
import { sourceLabel } from "@/lib/trafficSource";

interface Analytics {
  event: { id: string; title: string; status: string; startDate: string | null; endDate: string | null; timezone: string };
  registrations: { total: number; confirmed: number; pending: number; cancelled: number };
  tickets: { total: number; active: number; used: number; cancelled: number; refunded: number; checkInRate: number; /** Valid tickets nobody used; null until the event is over. */ noShows?: number | null };
  checkIns: { total: number };
  orders: { paid: number; refunded: number; grossPaid: number; refundedAmount: number; netTicketRevenue: number };
  ticketTypes: Array<{ id: string; name: string; capacity: number; price: number | null; status: string; sold?: number; held?: number; revenue?: number | null }>;
  salesBySource?: Array<{ source: string | null; orders: number; tickets: number; revenue: number | null }>;
  /** Paid tickets per day over the last 30 days, in the event's timezone. */
  salesTrend?: Array<{ date: string; orders: number; tickets: number }>;
}

const TYPE_STATUS: Record<string, { badge: string; label: string }> = {
  ACTIVE: { badge: "active", label: "On sale" },
  INACTIVE: { badge: "inactive", label: "Turned off" },
  ARCHIVED: { badge: "closed", label: "Archived" },
};

const money = (value: number | string | null | undefined) => (value === null || value === undefined ? "—" : formatCurrency(Number(value)));

/** Thirty small bars of tickets sold per day, with the numbers available to screen readers. */
function SalesTrend({ trend }: { trend: NonNullable<Analytics["salesTrend"]> }) {
  const total = trend.reduce((sum, day) => sum + day.tickets, 0);
  const max = Math.max(1, ...trend.map((day) => day.tickets));
  const best = trend.reduce((top, day) => (day.tickets > top.tickets ? day : top), trend[0]);
  const label = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <h2 className="font-semibold">Tickets sold, last 30 days</h2>
      <p className="text-sm text-muted-foreground">
        {total === 0 ? "No paid tickets in the last 30 days." : `${total} ticket${total === 1 ? "" : "s"} sold · best day ${label(best.date)} (${best.tickets})`}
      </p>
      <div className="mt-4 flex h-28 items-end gap-1" role="img" aria-label={`Tickets sold per day over the last 30 days, ${total} in total`}>
        {trend.map((day) => (
          <div key={day.date} className="flex h-full flex-1 flex-col justify-end" title={`${label(day.date)}: ${day.tickets} ticket${day.tickets === 1 ? "" : "s"}`}>
            <div className="rounded-t bg-primary/70" style={{ height: day.tickets ? `${Math.max(6, (day.tickets / max) * 100)}%` : "2px" }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted-foreground"><span>{label(trend[0].date)}</span><span>{label(trend[trend.length - 1].date)}</span></div>
    </div>
  );
}

export default function EventAnalytics() {
  const { data, isLoading: eventsLoading, isError: eventsError, refetch: refetchEvents } = useAllEvents();
  const events = useMemo(() => data?.events ?? [], [data]);
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("eventId");
  const [eventId, setEventIdState] = useState(requested ?? "");
  // Keep an explicit choice in the link; the automatic first event leaves the URL alone.
  const setEventId = (id: string) => {
    setEventIdState(id);
    setSearchParams((current) => { current.set("eventId", id); return current; }, { replace: true });
  };
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  // 409: the Analytics module is off for this event. That is a setting to change, not a failure.
  const [moduleOff, setModuleOff] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    if (events.length && !events.some((event) => event.id === eventId)) setEventIdState(events[0].id);
  }, [events, eventId]);

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    setModuleOff(false);
    api.get<Analytics>(`/api/organizer/event-analytics/${eventId}`)
      .then((value) => { if (!cancelled) setAnalytics(value); })
      .catch((err) => { if (cancelled) return; if (err instanceof ApiError && err.status === 409) setModuleOff(true); else setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [eventId, retryKey]);

  if (eventsLoading) return <LoadingState label="Loading events..." />;
  if (eventsError) return <ErrorState title="Couldn't load events" description="Please try again." onRetry={() => refetchEvents()} />;
  if (!events.length) return <EmptyState icon={BarChart3} title="No events yet" description="Create and publish an event to see event analytics." />;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Event analytics" description="Registration, ticket, check-in and ticket-revenue performance for your events."
        actions={
          <>
            <Select value={eventId} onValueChange={setEventId}>
          <SelectTrigger aria-label="Event" className="w-full sm:w-72"><SelectValue placeholder="Select event" /></SelectTrigger>
          <SelectContent>{events.map((event) => <SelectItem key={event.id} value={event.id}>{event.title}</SelectItem>)}</SelectContent>
        </Select>
          </>
        }
      />
      {loading ? <LoadingState label="Loading event analytics..." /> : moduleOff ? (
        <EmptyState icon={BarChart3} title="Analytics is turned off for this event" description="Turn on Analytics in the event settings to see registrations, tickets and sales here." action={<Button asChild variant="outline"><Link to={`/organizer/events/${eventId}/edit`}>Open event settings</Link></Button>} />
      ) : error || !analytics ? (
        <ErrorState title="Couldn't load event analytics" description="Please try again." onRetry={() => setRetryKey((value) => value + 1)} />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard title="Confirmed registrations" value={analytics.registrations.confirmed} change={analytics.registrations.pending ? `${analytics.registrations.pending} waiting for approval` : undefined} icon={Users} />
            <StatCard title="Tickets issued" value={analytics.tickets.total} icon={Ticket} />
            <StatCard title="Check-ins" value={analytics.checkIns.total} icon={CheckCircle2} />
            <StatCard title="Check-in rate" value={`${Math.round(analytics.tickets.checkInRate)}%`} icon={BarChart3} />
            {typeof analytics.tickets.noShows === "number" && <StatCard title="No-shows" value={analytics.tickets.noShows} change="Valid tickets nobody used" icon={Ticket} />}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <StatCard title="Gross ticket revenue" value={money(analytics.orders.grossPaid)} icon={BarChart3} />
            <StatCard title="Refunded" value={money(analytics.orders.refundedAmount)} icon={ClipboardList} />
            <StatCard title="Net ticket revenue" value={money(analytics.orders.netTicketRevenue)} icon={BarChart3} />
          </div>
          {analytics.salesTrend && analytics.salesTrend.length > 0 && <SalesTrend trend={analytics.salesTrend} />}
          <div className="bg-card border border-border rounded-xl overflow-hidden" data-testid="sales-by-source">
            <div className="p-4 border-b border-border"><h2 className="font-semibold">Where ticket sales came from</h2><p className="text-sm text-muted-foreground">Paid orders by the link the buyer followed. Add a source when you share the event to see it here.</p></div>
            {analytics.salesBySource?.length ? <div className="overflow-x-auto"><StackTable className="w-full"><thead className="bg-secondary/50"><tr><th className="text-left p-4 text-sm font-medium">Source</th><th className="text-left p-4 text-sm font-medium">Orders</th><th className="text-left p-4 text-sm font-medium">Tickets</th><th className="text-left p-4 text-sm font-medium">Revenue</th></tr></thead><tbody className="divide-y divide-border">{analytics.salesBySource.map((row) => <tr key={row.source ?? "direct"}><td className="p-4 font-medium">{sourceLabel(row.source)}</td><td className="p-4 text-muted-foreground">{row.orders}</td><td className="p-4 text-muted-foreground">{row.tickets}</td><td className="p-4">{money(row.revenue)}</td></tr>)}</tbody></StackTable></div> : <p className="p-6 text-center text-muted-foreground">No paid orders yet.</p>}
          </div>
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-4 border-b border-border"><h2 className="font-semibold">Ticket types</h2></div>
            {analytics.ticketTypes.length ? <div className="overflow-x-auto"><StackTable className="w-full"><thead className="bg-secondary/50"><tr><th className="text-left p-4 text-sm font-medium">Ticket type</th><th className="text-left p-4 text-sm font-medium">Price</th><th className="text-left p-4 text-sm font-medium">Sold</th>{analytics.ticketTypes.some((type) => typeof type.revenue === "number") && <th className="text-right p-4 text-sm font-medium">Revenue</th>}<th className="text-left p-4 text-sm font-medium">Status</th></tr></thead><tbody className="divide-y divide-border">{analytics.ticketTypes.map((type) => {
              const sold = type.sold ?? 0;
              const percent = type.capacity > 0 ? Math.min(100, (sold / type.capacity) * 100) : 0;
              const status = TYPE_STATUS[type.status] ?? { badge: "inactive", label: type.status };
              return (
                <tr key={type.id}>
                  <td className="p-4 font-medium">{type.name}</td>
                  <td className="p-4">{type.price === null ? "—" : type.price === 0 ? "Free" : formatCurrency(type.price)}</td>
                  <td className="p-4">
                    <p className="text-sm"><span className="font-medium">{sold}</span><span className="text-muted-foreground"> / {type.capacity}</span></p>
                    <Progress value={percent} className="mt-1 h-2 w-24" aria-label={`${type.name}: ${Math.round(percent)}% sold`} />
                    {(type.held ?? 0) > 0 && <p className="mt-1 text-xs text-muted-foreground">{type.held} held in carts</p>}
                  </td>
                  {analytics.ticketTypes.some((t) => typeof t.revenue === "number") && <td className="p-4 text-right">{money(type.revenue)}</td>}
                  <td className="p-4"><StatusBadge status={status.badge} label={status.label} /></td>
                </tr>
              );
            })}</tbody></StackTable></div> : <p className="p-6 text-center text-muted-foreground">No ticket types configured.</p>}
          </div>
        </>
      )}
    </div>
  );
}
