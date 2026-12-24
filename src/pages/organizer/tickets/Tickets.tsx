import { SectionTabs } from "@/components/organizer/SectionTabs";
import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Ticket, Search, Download, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useOrganizerTicketTypes } from "@/hooks/organizer/useOrganizerTicketTypes";
import { pageOf } from "@/lib/paging";
import { cn } from "@/lib/utils";
import { visitorEventFromParams } from "@/lib/visitorList";
import {
  SALE_STATUS,
  addTicketsPath,
  TICKET_TYPE_VIEWS,
  countTicketTypeViews,
  formatMoney,
  matchesTicketTypeFilters,
  ticketTypeEventValue,
  ticketTypeTotals,
  type TicketTypeView,
} from "@/lib/ticketTypeList";

/** Every ticket type across the organizer's events, with what has sold. Types are edited on each event's Tickets tab. */
export default function Tickets() {
  const { data, isLoading, isError, refetch } = useOrganizerTicketTypes();
  const [searchParams, setSearchParams] = useSearchParams();
  const event = visitorEventFromParams(searchParams);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<TicketTypeView>("all");
  const [page, setPage] = useState(1);

  useEffect(() => setPage(1), [event, search, view]);

  const rows = useMemo(() => data?.ticketTypes ?? [], [data]);
  const addPath = addTicketsPath(event);
  const eventRows = useMemo(() => rows.filter((row) => event === "all" || ticketTypeEventValue(row) === event), [rows, event]);
  const filteredRows = useMemo(
    () => eventRows.filter((row) => matchesTicketTypeFilters(row, { event: "all", search, view })),
    [eventRows, search, view]
  );
  const counts = useMemo(() => countTicketTypeViews(eventRows), [eventRows]);
  const totals = useMemo(() => ticketTypeTotals(eventRows), [eventRows]);
  const pageData = pageOf(filteredRows, page);
  const showRevenue = data?.showRevenue ?? false;
  const showEventColumn = event === "all";

  const setEvent = (value: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete("exhibitionId");
    if (value === "all") next.delete("event");
    else next.set("event", value);
    setSearchParams(next, { replace: true });
  };

  const handleExport = () => {
    if (!filteredRows.length) return;
    const escapeCsv = (value: unknown) => {
      const text = String(value ?? "");
      return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
    };
    const header = ["Ticket type", "Event", "Price", "Sold", "Held", "Capacity", "Status", ...(showRevenue ? ["Revenue"] : [])];
    const lines = filteredRows.map((row) => [
      row.name,
      row.eventName,
      row.price.toFixed(2),
      row.sold,
      row.held,
      row.capacity,
      SALE_STATUS[row.status].label,
      ...(showRevenue ? [row.revenue === null ? "" : row.revenue.toFixed(2)] : []),
    ]);
    const csv = [header, ...lines].map((line) => line.map(escapeCsv).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `ticket-types-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredRows.length} ticket type${filteredRows.length === 1 ? "" : "s"}.`);
  };

  return (
    <div className="space-y-6">
      <SectionTabs group="attendees" />
      <PageHeader
        title="Tickets"
        description="Ticket types and sales across all your events and exhibitions"
        actions={
          <>
            <Button variant="outline" onClick={handleExport} disabled={filteredRows.length === 0} title={filteredRows.length === 0 ? "No ticket types to export" : "Export the ticket types in this list"}>
              <Download className="w-4 h-4 mr-2" />
              Export
            </Button>
            {addPath && (
              <Button asChild>
                <Link to={addPath}>
                  <Plus className="w-4 h-4 mr-2" />
                  Add tickets
                </Link>
              </Button>
            )}
          </>
        }
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search ticket types by name or event" placeholder="Search by ticket or event..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={event} onValueChange={setEvent}>
          <SelectTrigger aria-label="Filter by event" className="sm:w-72">
            <SelectValue placeholder="All events" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All events</SelectItem>
            {(data?.events ?? []).map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.name}
                {option.kind === "exhibition" ? " (exhibition)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <LoadingState label="Loading tickets..." />
      ) : isError || !data ? (
        <ErrorState description="Couldn't load ticket sales." onRetry={() => refetch()} />
      ) : (
        <>
          <div>
            <div role="group" aria-label="Filter by sale status" className="count-row grid grid-cols-2 gap-3 lg:grid-cols-4">
              {TICKET_TYPE_VIEWS.map((tile) => (
                <button
                  key={tile.value}
                  type="button"
                  aria-pressed={view === tile.value}
                  onClick={() => setView(tile.value)}
                  className={cn(
                    "rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:border-primary/50",
                    view === tile.value ? "border-primary ring-1 ring-primary" : "border-border"
                  )}
                >
                  <span className={cn("block text-xl font-bold", tile.tone)}>{counts[tile.value]}</span>
                  <span className="block text-sm text-muted-foreground">{tile.label}</span>
                </button>
              ))}
            </div>
            {eventRows.length > 0 && (
              <p className="mt-2 text-sm text-muted-foreground">
                {totals.sold.toLocaleString("en-IN")} ticket{totals.sold === 1 ? "" : "s"} sold
                {showRevenue && totals.revenue !== null ? ` · ${formatMoney(totals.revenue)} revenue after discounts and refunds` : ""}
              </p>
            )}
          </div>

          {filteredRows.length === 0 ? (
            <EmptyState
              icon={Ticket}
              title={rows.length === 0 ? "No ticket types yet" : "No ticket types match your filters"}
              description={
                addPath ? "Add the tickets visitors can book for this event."
                  : (data.events ?? []).length === 0 ? "Create an event first, then add its tickets."
                  : rows.length === 0 ? "Pick an event above to add its tickets." : undefined
              }
              action={
                addPath ? (
                  <Button asChild><Link to={addPath}><Plus className="w-4 h-4 mr-2" />Add tickets</Link></Button>
                ) : (data.events ?? []).length === 0 ? (
                  <Button asChild><Link to="/organizer/events/new"><Plus className="w-4 h-4 mr-2" />Create an event</Link></Button>
                ) : undefined
              }
            />
          ) : (
            <div className="bg-card border border-border rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <StackTable className="w-full">
                  <thead className="bg-secondary/50">
                    <tr>
                      <th className="text-left p-4 text-sm font-medium">Ticket type</th>
                      {showEventColumn && <th className="text-left p-4 text-sm font-medium">Event</th>}
                      <th className="text-left p-4 text-sm font-medium">Price</th>
                      <th className="text-left p-4 text-sm font-medium">Sold</th>
                      <th className="text-left p-4 text-sm font-medium">Status</th>
                      {showRevenue && <th className="text-right p-4 text-sm font-medium">Revenue</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pageData.items.map((row) => {
                      const status = SALE_STATUS[row.status];
                      const percent = row.capacity > 0 ? Math.min(100, (row.sold / row.capacity) * 100) : 0;
                      return (
                        <tr key={row.key} className="hover:bg-secondary/30">
                          <td className="p-4">
                            <Link to={row.managePath} className="font-medium text-primary hover:underline">
                              {row.name}
                            </Link>
                            {row.taxPercent > 0 && <p className="text-xs text-muted-foreground">{row.taxPercent}% tax</p>}
                          </td>
                          {showEventColumn && <td className="p-4 text-muted-foreground">{row.eventName}</td>}
                          <td className="p-4 whitespace-nowrap">{row.price === 0 ? "Free" : formatMoney(row.price, row.currency)}</td>
                          <td className="p-4">
                            <p className="text-sm">
                              <span className="font-medium">{row.sold}</span>
                              <span className="text-muted-foreground"> / {row.capacity} sold</span>
                            </p>
                            <Progress value={percent} className="mt-1 h-2 w-28" aria-label={`${row.name}: ${Math.round(percent)}% sold`} />
                            <p className="mt-1 text-xs text-muted-foreground">
                              {row.remaining} left{row.held > 0 ? ` · ${row.held} held in carts` : ""}
                            </p>
                          </td>
                          <td className="p-4">
                            <StatusBadge status={status.badge} label={status.label} />
                          </td>
                          {showRevenue && (
                            <td className="p-4 text-right font-medium whitespace-nowrap">
                              {row.revenue === null ? "—" : formatMoney(row.revenue, row.currency)}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </StackTable>
              </div>
              <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-muted-foreground" aria-live="polite">
                  Showing {pageData.from}–{pageData.to} of {filteredRows.length} ticket types · Page {pageData.page} of {pageData.totalPages}
                </span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={pageData.page <= 1} onClick={() => setPage(pageData.page - 1)}>
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </Button>
                  <Button size="sm" variant="outline" disabled={pageData.page >= pageData.totalPages} onClick={() => setPage(pageData.page + 1)}>
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
