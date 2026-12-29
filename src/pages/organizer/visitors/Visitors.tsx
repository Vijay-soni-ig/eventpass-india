import { SectionTabs } from "@/components/organizer/SectionTabs";
import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Users, Search, Download, ChevronLeft, ChevronRight, Loader2, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ReportLimitsNote } from "@/components/organizer/ReportLimitsNote";
import { withReportLimits } from "@/lib/reportPeriod";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useOrganizerVisitors, VISITOR_LIMITS } from "@/hooks/organizer/useVisitors";
import { useQueryClient } from "@tanstack/react-query";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";
import {
  VISITOR_STATUS,
  VISITOR_VIEWS,
  attendanceRate,
  pageBounds,
  visitorEventFromParams,
  visitorEventPath,
  visitorQuery,
  type VisitorRow,
  type VisitorView,
} from "@/lib/visitorList";
import { formatMoney } from "@/lib/money";

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Everyone holding a ticket to the organizer's events, conferences and exhibitions alike. */
export default function OrganizerVisitors() {
  const [searchParams, setSearchParams] = useSearchParams();
  const event = visitorEventFromParams(searchParams);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<VisitorView>("all");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const { user } = useAuth();
  const canRefund = hasOrganizerPermission(user?.roles, "payment:manage");
  const canEdit = hasOrganizerPermission(user?.roles, "event:update");
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<VisitorRow | null>(null);
  const [newName, setNewName] = useState("");
  const [savingName, setSavingName] = useState(false);
  const confirm = useConfirm();
  const queryClient = useQueryClient();

  // Search once typing pauses, not on every key.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => setPage(1), [event, search, view, searchParams]);

  const { data, isLoading, isError, isFetching, refetch } = useOrganizerVisitors({ event, view, search, page }, searchParams);

  const setEvent = (value: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete("exhibitionId");
    if (value === "all") next.delete("event");
    else next.set("event", value);
    setSearchParams(next, { replace: true });
  };

  /** Return one ticket's money: its share of what the order paid. The others in the order stay valid. */
  const resendTicket = async (row: VisitorRow) => {
    setResendingId(row.id);
    try {
      await api.post(`/api/bookings/visitors/tickets/${row.id}/resend`);
      toast.success("Ticket emailed to its holder.");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Couldn't send this ticket");
    } finally {
      setResendingId(null);
    }
  };

  const saveName = async () => {
    if (!renaming) return;
    setSavingName(true);
    try {
      await api.patch(`/api/bookings/visitors/tickets/${renaming.id}/holder`, { attendeeName: newName.trim() });
      toast.success("Name updated.");
      setRenaming(null);
      void queryClient.invalidateQueries({ queryKey: ["organizer-visitors"] });
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Couldn't change the name");
    } finally {
      setSavingName(false);
    }
  };

  const refundTicket = async (row: VisitorRow) => {
    if (!row.paymentId) return;
    const ok = await confirm({
      title: `Refund ${row.name || "this"}'s ticket?`,
      description: "Their share of what the order paid goes back to the buyer, and this ticket stops working. Other tickets in the same order stay valid.",
      confirmLabel: "Refund ticket",
      cancelLabel: "Keep it",
      destructive: true,
    });
    if (!ok) return;
    setRefundingId(row.id);
    try {
      const result = await api.post<{ refund: { amount: string | number; status: string } }>(`/api/organizer/payments/${row.paymentId}/refund`, {
        eventTicketId: row.id,
        reason: "CUSTOMER_REQUEST",
        // One key per attempt: a retry after a failed refund must start a new one.
        idempotencyKey: `ticket-refund-${row.id}-${crypto.randomUUID()}`,
      });
      toast.success(`Refund of ${formatMoney(Number(result.refund.amount))} started. The ticket stops working once it completes.`);
      void queryClient.invalidateQueries({ queryKey: ["organizer-visitors"] });
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Couldn't refund this ticket");
    } finally {
      setRefundingId(null);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await api.download(`/api/bookings/visitors/export${withReportLimits(visitorQuery({ event, view, search }), searchParams, VISITOR_LIMITS)}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `visitors-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${data?.total ?? 0} visitor${data?.total === 1 ? "" : "s"}.`);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Unable to export visitors");
    } finally {
      setExporting(false);
    }
  };

  const events = data?.events ?? [];
  const counts = data?.counts;
  const total = data?.total ?? 0;
  const rate = counts ? attendanceRate(counts) : null;
  const bounds = pageBounds(data?.page ?? 1, data?.pageSize ?? 25, total);
  const showEventColumn = event === "all";
  const nothingYet = counts?.all === 0 && event === "all" && !search;

  return (
    <div className="space-y-6">
      <SectionTabs group="attendees" />
      <PageHeader
        title="Visitors"
        description="Everyone holding a ticket to your events and exhibitions"
        actions={
          <Button variant="outline" onClick={handleExport} disabled={exporting || total === 0} title={total === 0 ? "No visitors to export" : "Export the visitors in this list"}>
            <Download className="w-4 h-4 mr-2" />
            {exporting ? "Exporting..." : "Export"}
          </Button>
        }
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Search visitors by name, email, phone or ticket code"
            placeholder="Search by name, email, phone or ticket code..."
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
            {events.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.name}
                {option.kind === "exhibition" ? " (exhibition)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <ReportLimitsNote what={searchParams.get("dates") === "arrived" ? "people who arrived" : "tickets bought"} />

      {isLoading ? (
        <LoadingState label="Loading visitors..." />
      ) : isError || !data || !counts ? (
        <ErrorState description="Could not load visitors." onRetry={() => refetch()} />
      ) : (
        <>
          <div>
            <div role="group" aria-label="Filter by check-in status" className="count-row grid grid-cols-2 gap-3 lg:grid-cols-4">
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
            {rate !== null && (
              <p className="mt-2 text-sm text-muted-foreground">
                Attendance: {rate}% of valid tickets checked in
              </p>
            )}
          </div>

          {total === 0 ? (
            <EmptyState
              icon={Users}
              title={nothingYet ? "No visitors yet" : "No visitors match your filters"}
              description={nothingYet ? "Once people buy tickets to your events, they'll appear here." : undefined}
            />
          ) : (
            <div className={cn("bg-card border border-border rounded-xl overflow-hidden", isFetching && "opacity-70")} aria-busy={isFetching}>
              <div className="overflow-x-auto">
                <StackTable className="w-full">
                  <thead className="bg-secondary/50">
                    <tr>
                      <th className="text-left p-4 text-sm font-medium">Visitor</th>
                      {showEventColumn && <th className="text-left p-4 text-sm font-medium">Event</th>}
                      <th className="text-left p-4 text-sm font-medium">Ticket</th>
                      <th className="text-left p-4 text-sm font-medium">Status</th>
                      <th className="text-left p-4 text-sm font-medium">Issued on</th>
                      {(canRefund || canEdit) && <th className="p-4"><span className="sr-only">Actions</span></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.visitors.map((row) => {
                      const status = VISITOR_STATUS[row.status];
                      const eventPath = visitorEventPath(row);
                      return (
                        <tr key={row.id} className="hover:bg-secondary/30">
                          <td className="p-4">
                            <p className="font-medium">{row.name || "Name not given"}</p>
                            <p className="text-sm text-muted-foreground break-all">
                              {[row.email, row.phone].filter(Boolean).join(" · ") || "No contact details"}
                            </p>
                          </td>
                          {showEventColumn && (
                            <td className="p-4">
                              {eventPath ? (
                                <Link to={eventPath} className="text-primary hover:underline">{row.eventName}</Link>
                              ) : (
                                row.eventName
                              )}
                            </td>
                          )}
                          <td className="p-4">
                            <p className="text-sm">
                              {row.ticketTypeName ?? "Ticket"}
                              {row.quantity > 1 ? ` × ${row.quantity}` : ""}
                            </p>
                            <p className="font-mono text-xs text-muted-foreground">{row.reference}</p>
                          </td>
                          <td className="p-4">
                            <StatusBadge status={status.badge} label={status.label} />
                            {row.checkedInAt && (
                              <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(row.checkedInAt)}</p>
                            )}
                          </td>
                          <td className="p-4 text-muted-foreground whitespace-nowrap">{formatDate(row.issuedAt)}</td>
                          {(canRefund || canEdit) && (
                            <td className="p-4 text-right">
                              {row.status === "active" && (canEdit || row.paymentId) && (
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button data-row-menu size="icon" variant="ghost" disabled={resendingId === row.id || refundingId === row.id} aria-label={`Actions for ${row.name || "this visitor"}`}>
                                      {resendingId === row.id || refundingId === row.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <MoreHorizontal className="h-4 w-4" aria-hidden="true" />}
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    {canEdit && <DropdownMenuItem onSelect={() => void resendTicket(row)}>Send the ticket again</DropdownMenuItem>}
                                    {canEdit && <DropdownMenuItem onSelect={() => { setRenaming(row); setNewName(row.name ?? ""); }}>Change the name</DropdownMenuItem>}
                                    {canRefund && row.paymentId && <DropdownMenuItem className="text-destructive-ink focus:text-destructive-ink" onSelect={() => void refundTicket(row)}>Refund</DropdownMenuItem>}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              )}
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
                  Showing {bounds.from}–{bounds.to} of {total} visitors · Page {data.page} of {bounds.totalPages}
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
      <Dialog open={!!renaming} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change the name on this ticket</DialogTitle>
            <DialogDescription>The QR code stays the same. Only an unused ticket can be changed.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="ticket-holder-name">Full name</Label>
            <Input id="ticket-holder-name" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={200} />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenaming(null)}>Keep as is</Button>
            <Button onClick={() => void saveName()} disabled={savingName || newName.trim().length < 2}>Save name</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
