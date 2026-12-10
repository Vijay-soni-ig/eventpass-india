import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search, Download, Target, BarChart3, ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useOrganizerLeadsOverview } from "@/hooks/organizer/useOrganizerLeads";
import { api, ApiError } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";
import { pageBounds, visitorEventFromParams } from "@/lib/visitorList";
import { LEAD_VIEWS, leadDetailPath, leadQuery, leadStatusBadge, leadStatusLabel, type LeadView } from "@/lib/leadList";

/**
 * Every lead exhibitors captured at the organizer's events: leads from
 * exhibitions and from event lead capture, in one list. Read-only here;
 * exhibitors manage their own leads.
 */
export default function OrganizerLeads() {
  const [searchParams, setSearchParams] = useSearchParams();
  const event = visitorEventFromParams(searchParams);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<LeadView>("all");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => setPage(1), [event, search, view]);

  const { data, isLoading, isError, isFetching, refetch } = useOrganizerLeadsOverview({ event, view, search, page });

  const setEvent = (value: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete("exhibitionId");
    if (value === "all") next.delete("event");
    else next.set("event", value);
    setSearchParams(next, { replace: true });
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await api.download(`/api/organizer/leads/overview/export${leadQuery({ event, view, search })}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${data?.total ?? 0} lead${data?.total === 1 ? "" : "s"}.`);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Failed to export leads");
    } finally {
      setExporting(false);
    }
  };

  const total = data?.total ?? 0;
  const bounds = pageBounds(data?.page ?? 1, data?.pageSize ?? 25, total);
  const showEventColumn = event === "all";
  const nothingYet = data?.counts.all === 0 && event === "all" && !search;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leads"
        description="Leads exhibitors captured at your events and exhibitions"
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/organizer/leads/analytics">
                <BarChart3 className="w-4 h-4 mr-2" />
                View analytics
              </Link>
            </Button>
            <Button variant="outline" onClick={handleExport} disabled={exporting || total === 0} title={total === 0 ? "No leads to export" : "Export the leads in this list"}>
              <Download className="w-4 h-4 mr-2" />
              {exporting ? "Exporting..." : "Export CSV"}
            </Button>
          </>
        }
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Search leads by visitor, company or exhibitor"
            placeholder="Search by visitor, company or exhibitor..."
            className="pl-9"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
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
        <LoadingState label="Loading leads..." />
      ) : isError || !data ? (
        <ErrorState description="Could not load leads." onRetry={() => refetch()} />
      ) : (
        <>
          <div role="group" aria-label="Filter by lead status" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {LEAD_VIEWS.map((tile) => (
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
                <span className={cn("block text-xl font-bold", tile.tone)}>{data.counts[tile.value]}</span>
                <span className="block text-sm text-muted-foreground">{tile.label}</span>
              </button>
            ))}
          </div>

          {total === 0 ? (
            <EmptyState
              icon={Target}
              title={nothingYet ? "No leads yet" : "No leads match your filters"}
              description={nothingYet ? "Once exhibitors at your events start capturing leads, they'll appear here." : undefined}
            />
          ) : (
            <div className={cn("bg-card border border-border rounded-xl overflow-hidden", isFetching && "opacity-70")} aria-busy={isFetching}>
              <div className="overflow-x-auto">
                <StackTable className="w-full">
                  <thead className="bg-secondary/50">
                    <tr>
                      <th className="text-left p-4 text-sm font-medium">Visitor</th>
                      {showEventColumn && <th className="text-left p-4 text-sm font-medium">Event</th>}
                      <th className="text-left p-4 text-sm font-medium">Captured by</th>
                      <th className="text-left p-4 text-sm font-medium">Status</th>
                      <th className="text-left p-4 text-sm font-medium">Captured</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.leads.map((lead) => (
                      <tr key={`${lead.source}-${lead.id}`} className="hover:bg-secondary/30">
                        <td className="p-4">
                          <Link to={leadDetailPath(lead)} className="font-medium text-primary hover:underline">
                            {lead.name || "Unnamed visitor"}
                          </Link>
                          <p className="text-sm text-muted-foreground break-all">
                            {[lead.email, lead.phone].filter(Boolean).join(" · ") || "No contact details"}
                          </p>
                          {lead.company && <p className="text-xs text-muted-foreground">{lead.company}</p>}
                        </td>
                        {showEventColumn && <td className="p-4 text-muted-foreground">{lead.eventName}</td>}
                        <td className="p-4 text-muted-foreground">{lead.exhibitorName ?? "—"}</td>
                        <td className="p-4">
                          <StatusBadge status={leadStatusBadge(lead.status)} label={leadStatusLabel(lead.status)} />
                          {lead.priority === "high" && <p className="mt-1 text-xs text-warning-ink">High priority</p>}
                        </td>
                        <td className="p-4 text-muted-foreground whitespace-nowrap">{formatShortDate(lead.capturedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </StackTable>
              </div>
              <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-muted-foreground" aria-live="polite">
                  Showing {bounds.from}–{bounds.to} of {total} leads · Page {data.page} of {bounds.totalPages}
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
        </>
      )}
    </div>
  );
}
