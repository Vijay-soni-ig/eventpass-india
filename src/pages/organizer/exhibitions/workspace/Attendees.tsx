import { StackTable } from "@/components/ui/stack-table";
import { useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { ChevronLeft, ChevronRight, ExternalLink, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useOrganizerVisitors } from "@/hooks/organizer/useVisitors";
import { formatDateTime } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";
import { VISITOR_STATUS, VISITOR_VIEWS, attendanceRate, pageBounds, type VisitorView } from "@/lib/visitorList";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";

/**
 * Everyone holding a ticket to this exhibition: tickets bought through the event checkout and older bookings, from the
 * same list as the organizer's Visitors page (which adds export and refunds).
 */
export default function Attendees() {
  const { exhibition } = useOutletContext<EventWorkspaceContext>();
  const event = `exhibition:${exhibition.id}`;
  const [view, setView] = useState<VisitorView>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => setPage(1), [view, search]);

  const { data, isLoading, isError, isFetching, refetch } = useOrganizerVisitors({ event, view, search, page });
  const counts = data?.counts;
  const total = data?.total ?? 0;
  const bounds = pageBounds(data?.page ?? page, data?.pageSize ?? 25, total);
  const rate = counts ? attendanceRate(counts) : null;
  const visitorsLink = `/organizer/visitors?event=${encodeURIComponent(event)}`;

  if (isLoading) return <LoadingState label="Loading attendees..." />;
  if (isError || !data || !counts) return <ErrorState title="Couldn't load attendees" description="Check your connection and try again." onRetry={() => refetch()} />;

  // The counts follow the search, so only an empty list with no search means nobody has booked yet.
  const nothingYet = counts.all === 0 && !search;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          {rate !== null ? `Attendance: ${rate}% of valid tickets checked in.` : "Ticket holders appear here as soon as they book."}
        </p>
        <Button asChild variant="outline" size="sm">
          <Link to={visitorsLink}>
            <ExternalLink className="mr-2 h-4 w-4" />
            Export or refund in Visitors
          </Link>
        </Button>
      </div>

      <div role="group" aria-label="Filter by check-in status" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {VISITOR_VIEWS.map((tile) => (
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

      {!nothingYet && (
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search by name, email, phone or ticket code" aria-label="Search attendees" />
        </div>
      )}

      {total === 0 ? (
        <EmptyState
          icon={Users}
          title={nothingYet ? "No attendees yet" : "No attendees match"}
          description={nothingYet ? "Once visitors book tickets, they appear here." : "Try another search or status."}
        />
      ) : (
        <div className={cn("bg-card border border-border rounded-xl overflow-hidden", isFetching && "opacity-70")} aria-busy={isFetching}>
          <div className="overflow-x-auto">
            <StackTable className="w-full">
              <thead className="bg-secondary/50">
                <tr>
                  <th className="text-left p-4 text-sm font-medium">Attendee</th>
                  <th className="text-left p-4 text-sm font-medium">Ticket</th>
                  <th className="text-left p-4 text-sm font-medium">Check-in</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.visitors.map((row) => {
                  const status = VISITOR_STATUS[row.status];
                  return (
                    <tr key={`${row.source}-${row.id}`} className="hover:bg-secondary/30">
                      <td className="p-4">
                        <p className="font-medium">{row.name || "Name not given"}</p>
                        <p className="text-sm text-muted-foreground break-all">{[row.email, row.phone].filter(Boolean).join(" · ") || "No contact details"}</p>
                      </td>
                      <td className="p-4">
                        <p className="text-sm">
                          {row.ticketTypeName ?? "Ticket"}
                          {row.quantity > 1 ? ` × ${row.quantity}` : ""}
                        </p>
                        {row.seatLabel && <p className="text-sm">{row.seatLabel}</p>}
                        <p className="font-mono text-xs text-muted-foreground">{row.reference}</p>
                      </td>
                      <td className="p-4">
                        <StatusBadge status={status.badge} label={status.label} />
                        {row.checkedInAt && <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(row.checkedInAt)}</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </StackTable>
          </div>
          <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground" aria-live="polite">
              Showing {bounds.from}–{bounds.to} of {total} attendees · Page {data.page} of {bounds.totalPages}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={data.page <= 1 || isFetching} onClick={() => setPage(data.page - 1)}>
                <ChevronLeft className="h-4 w-4" />
                Previous
              </Button>
              <Button size="sm" variant="outline" disabled={data.page >= bounds.totalPages || isFetching} onClick={() => setPage(data.page + 1)}>
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
