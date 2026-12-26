import { useState } from "react";
import { Link } from "react-router-dom";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { TrendingUp } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrganizerTrends } from "@/hooks/organizer/useAnalytics";
import { formatCurrency, formatCurrencyCompact } from "@/lib/utils";

const RANGES = [7, 30, 90] as const;
const PRIMARY = "hsl(var(--primary))";
const MUTED = "hsl(var(--muted-foreground))";
const shortDate = (d: string | number) => new Date(String(d)).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** Money (or tickets, for someone who may not see money) per day, with the busiest events beside it. */
export function SalesOverview() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const { data, isLoading, isError } = useOrganizerTrends(days);
  if (isError) return null;

  const showsMoney = data ? data.days.some((d) => d.revenue !== null) : true;
  const total = data ? data.days.reduce((sum, d) => sum + (showsMoney ? (d.revenue ?? 0) : d.tickets), 0) : 0;
  const tickets = data ? data.days.reduce((sum, d) => sum + d.tickets, 0) : 0;
  const hasAnything = data ? data.days.some((d) => d.tickets > 0 || (d.revenue ?? 0) > 0) : false;
  const topMax = data ? Math.max(...data.topEvents.map((e) => (showsMoney ? (e.revenue ?? 0) : e.tickets)), 1) : 1;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <section aria-labelledby="sales-overview-heading" className="rounded-xl border border-border bg-card p-4 sm:p-5 lg:col-span-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="sales-overview-heading" className="text-sm font-semibold">{showsMoney ? "Sales" : "Tickets issued"}</h2>
            <p className="mt-1 text-2xl font-semibold tracking-tight">{showsMoney ? formatCurrency(Math.round(total)) : total.toLocaleString("en-IN")}</p>
            <p className="text-xs text-muted-foreground">
              {showsMoney ? `${tickets.toLocaleString("en-IN")} tickets` : "tickets"} in the last {days} days
            </p>
          </div>
          <div className="flex gap-1 rounded-md bg-muted p-0.5" role="group" aria-label="Period">
            {RANGES.map((range) => (
              <button
                key={range}
                type="button"
                onClick={() => setDays(range)}
                aria-pressed={days === range}
                className={`min-h-11 rounded px-3 py-1 text-xs transition-colors md:min-h-0 md:px-2.5 ${days === range ? "bg-card font-medium shadow-sm" : "text-muted-foreground"}`}
              >
                {range} days
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          {isLoading ? <Skeleton className="h-56 w-full" /> : !hasAnything ? (
            <EmptyState icon={TrendingUp} title="No sales in this period" description="Ticket and stall sales will appear here as they come in." />
          ) : (
            <ResponsiveContainer width="100%" height={224}>
              {showsMoney ? (
                <AreaChart data={data!.days} margin={{ left: -8, right: 8, top: 4 }}>
                  <defs>
                    <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={PRIMARY} stopOpacity={0.28} />
                      <stop offset="95%" stopColor={PRIMARY} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke={MUTED} axisLine={false} tickLine={false} tickFormatter={shortDate} minTickGap={28} />
                  <YAxis tick={{ fontSize: 11 }} stroke={MUTED} axisLine={false} tickLine={false} width={64} tickFormatter={(v) => formatCurrencyCompact(Number(v))} />
                  <Tooltip
                    contentStyle={{ borderRadius: 8, border: "1px solid hsl(var(--border))", fontSize: 12, background: "hsl(var(--popover))", color: "hsl(var(--popover-foreground))" }}
                    labelFormatter={shortDate}
                    formatter={(value, _name, item) => [`${formatCurrency(Number(value))} · ${(item.payload as { tickets: number }).tickets} tickets`, "Sales"]}
                  />
                  <Area type="monotone" dataKey="revenue" stroke={PRIMARY} strokeWidth={2} fill="url(#salesFill)" />
                </AreaChart>
              ) : (
                <BarChart data={data!.days} margin={{ left: -16, right: 8, top: 4 }}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke={MUTED} axisLine={false} tickLine={false} tickFormatter={shortDate} minTickGap={28} />
                  <YAxis tick={{ fontSize: 11 }} stroke={MUTED} axisLine={false} tickLine={false} allowDecimals={false} width={40} />
                  <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid hsl(var(--border))", fontSize: 12, background: "hsl(var(--popover))", color: "hsl(var(--popover-foreground))" }} labelFormatter={shortDate} />
                  <Bar dataKey="tickets" fill={PRIMARY} radius={[3, 3, 0, 0]} name="Tickets" />
                </BarChart>
              )}
            </ResponsiveContainer>
          )}
        </div>
      </section>

      <section aria-labelledby="top-events-heading" className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <h2 id="top-events-heading" className="text-sm font-semibold">Top events</h2>
        <p className="text-xs text-muted-foreground">{showsMoney ? "By sales" : "By tickets"}, last {days} days</p>
        {isLoading ? (
          <div className="mt-4 space-y-3"><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-8" /></div>
        ) : !data || data.topEvents.length === 0 ? (
          <p className="mt-6 text-sm text-muted-foreground">No sales yet for any event.</p>
        ) : (
          <ul className="mt-4 space-y-4">
            {data.topEvents.map((event) => {
              const value = showsMoney ? (event.revenue ?? 0) : event.tickets;
              return (
                <li key={event.id}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <Link to={`/organizer/events/${event.id}`} className="min-w-0 truncate font-medium hover:underline">{event.title}</Link>
                    <span className="shrink-0 text-xs text-muted-foreground">{showsMoney ? formatCurrency(value) : `${value} tickets`}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(4, (value / topMax) * 100)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
