import { useState } from "react";
import { Link } from "react-router-dom";
import { TrendChart } from "@/components/ui/trend-chart";
import { TrendingUp } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrganizerTrends } from "@/hooks/organizer/useAnalytics";
import { formatCurrency, formatCurrencyCompact } from "@/lib/utils";

const RANGES = [7, 30, 90] as const;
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
              {showsMoney ? `${tickets.toLocaleString("en-IN")} ticket${tickets === 1 ? "" : "s"}` : total === 1 ? "ticket" : "tickets"} in the last {days} days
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
            <TrendChart
              key={showsMoney ? "money" : "tickets"}
              caption={`${showsMoney ? "Sales" : "Tickets issued"} by day, last ${days} days`}
              kind={showsMoney ? "area" : "columns"}
              height={224}
              labels={data!.days.map((day) => shortDate(day.date))}
              series={[showsMoney
                ? { name: "Sales", values: data!.days.map((day) => day.revenue ?? 0), format: formatCurrency }
                : { name: "Tickets", values: data!.days.map((day) => day.tickets) }]}
              also={showsMoney ? [{ name: "Tickets", values: data!.days.map((day) => day.tickets) }] : []}
              axisFormat={showsMoney ? formatCurrencyCompact : undefined}
            />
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
                    <span className="shrink-0 text-xs text-muted-foreground">{showsMoney ? formatCurrency(value) : `${value} ticket${value === 1 ? "" : "s"}`}</span>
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
