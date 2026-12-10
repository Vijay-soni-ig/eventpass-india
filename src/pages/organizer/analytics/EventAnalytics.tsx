import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useState } from "react";
import { BarChart3, CheckCircle2, ClipboardList, Ticket, Users } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/ui/stat-card";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { api, ApiError } from "@/lib/apiClient";
import { Link } from "react-router-dom";
import { useEvents } from "@/hooks/useEvents";
import { sourceLabel } from "@/lib/trafficSource";

interface Analytics {
  event: { id: string; title: string; status: string; startDate: string | null; endDate: string | null; timezone: string };
  registrations: { total: number; confirmed: number; pending: number; cancelled: number };
  tickets: { total: number; active: number; used: number; cancelled: number; refunded: number; checkInRate: number };
  checkIns: { total: number };
  orders: { paid: number; refunded: number; grossPaid: number; refundedAmount: number; netTicketRevenue: number };
  ticketTypes: Array<{ id: string; name: string; capacity: number; price: number; status: string }>;
  salesBySource?: Array<{ source: string | null; orders: number; tickets: number; revenue: number | null }>;
}

export default function EventAnalytics() {
  const { data, isLoading: eventsLoading, isError: eventsError, refetch: refetchEvents } = useEvents({ page: 1, limit: 100 });
  const events = data?.events ?? [];
  const [eventId, setEventId] = useState("");
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  // 409: the Analytics module is off for this event. That is a setting to change, not a failure.
  const [moduleOff, setModuleOff] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    if (!eventId && events.length) setEventId(events[0].id);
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
        <EmptyState icon={BarChart3} title="Analytics is turned off for this event" description="Turn on the Analytics module in the event settings to see registrations, tickets and sales here." action={<Button asChild variant="outline"><Link to={`/organizer/events/${eventId}/edit`}>Open event settings</Link></Button>} />
      ) : error || !analytics ? (
        <ErrorState title="Couldn't load event analytics" description="Please try again." onRetry={() => setRetryKey((value) => value + 1)} />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard title="Registrations" value={analytics.registrations.confirmed} icon={Users} />
            <StatCard title="Tickets issued" value={analytics.tickets.total} icon={Ticket} />
            <StatCard title="Check-ins" value={analytics.checkIns.total} icon={CheckCircle2} />
            <StatCard title="Check-in rate" value={`${analytics.tickets.checkInRate}%`} icon={BarChart3} />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <StatCard title="Gross ticket revenue" value={`₹${Number(analytics.orders.grossPaid).toLocaleString("en-IN")}`} icon={BarChart3} />
            <StatCard title="Refunded" value={`₹${Number(analytics.orders.refundedAmount).toLocaleString("en-IN")}`} icon={ClipboardList} />
            <StatCard title="Net ticket revenue" value={`₹${Number(analytics.orders.netTicketRevenue).toLocaleString("en-IN")}`} icon={BarChart3} />
          </div>
          <div className="bg-card border border-border rounded-xl overflow-hidden" data-testid="sales-by-source">
            <div className="p-4 border-b border-border"><h2 className="font-semibold">Where ticket sales came from</h2><p className="text-sm text-muted-foreground">Paid orders by the link the buyer followed. Add a source when you share the event to see it here.</p></div>
            {analytics.salesBySource?.length ? <div className="overflow-x-auto"><StackTable className="w-full"><thead className="bg-secondary/50"><tr><th className="text-left p-4 text-sm font-medium">Source</th><th className="text-left p-4 text-sm font-medium">Orders</th><th className="text-left p-4 text-sm font-medium">Tickets</th><th className="text-left p-4 text-sm font-medium">Revenue</th></tr></thead><tbody className="divide-y divide-border">{analytics.salesBySource.map((row) => <tr key={row.source ?? "direct"}><td className="p-4 font-medium">{sourceLabel(row.source)}</td><td className="p-4 text-muted-foreground">{row.orders}</td><td className="p-4 text-muted-foreground">{row.tickets}</td><td className="p-4">{row.revenue === null ? "—" : `₹${row.revenue.toLocaleString("en-IN")}`}</td></tr>)}</tbody></StackTable></div> : <p className="p-6 text-center text-muted-foreground">No paid orders yet.</p>}
          </div>
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-4 border-b border-border"><h2 className="font-semibold">Ticket types</h2></div>
            {analytics.ticketTypes.length ? <div className="overflow-x-auto"><StackTable className="w-full"><thead className="bg-secondary/50"><tr><th className="text-left p-4 text-sm font-medium">Ticket type</th><th className="text-left p-4 text-sm font-medium">Capacity</th><th className="text-left p-4 text-sm font-medium">Price</th><th className="text-left p-4 text-sm font-medium">Status</th></tr></thead><tbody className="divide-y divide-border">{analytics.ticketTypes.map((type) => <tr key={type.id}><td className="p-4 font-medium">{type.name}</td><td className="p-4 text-muted-foreground">{type.capacity}</td><td className="p-4">₹{type.price.toLocaleString("en-IN")}</td><td className="p-4 text-muted-foreground">{type.status}</td></tr>)}</tbody></StackTable></div> : <p className="p-6 text-center text-muted-foreground">No ticket types configured.</p>}
          </div>
        </>
      )}
    </div>
  );
}
