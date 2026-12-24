import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Building2, Search, Check, X, Download, ChevronLeft, ChevronRight, Grid3X3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useOrganizerExhibitorsOverview } from "@/hooks/organizer/useOrganizerExhibitorsOverview";
import { useReviewApplication } from "@/hooks/organizer/useExhibitionExhibitors";
import { useReviewEventApplication } from "@/hooks/exhibitor/useEventExhibitorParticipations";
import { downloadCsv, toCsv } from "@/lib/csv";
import { visitorEventFromParams } from "@/lib/visitorList";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { pageOf } from "@/lib/paging";
import {
  EXHIBITOR_CSV_COLUMNS,
  STATUS_LABEL,
  STAGE_TILES,
  STATUS_TONE,
  countExhibitorStages,
  exhibitorApplicationPath,
  exhibitorCsvRows,
  exhibitorEventValue,
  exhibitorNextStep,
  matchesExhibitorFilters,
  sortExhibitorRows,
  stallCodes,
  type ExhibitorListRow,
  type ExhibitorStage,
} from "@/lib/exhibitorList";
import { toast } from "sonner";
import { RejectApplicationDialog } from "@/components/organizer/exhibitions/RejectApplicationDialog";
import { businessDisplayName } from "@/lib/exhibitorBusinessName";


const formatDate = (value: string) =>
  new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

interface Permissions {
  canManage: boolean;
  canManageEvents: boolean;
  canManageStalls: boolean;
}

/** Approve or reject through the right endpoint: an exhibition's applications or another event's. */
function useReview(row: ExhibitorListRow) {
  const exhibition = useReviewApplication(row.kind === "exhibition" ? row.parentId : undefined);
  const event = useReviewEventApplication(row.kind === "event" ? row.parentId : undefined);
  const decide = (approve: boolean, reviewNote: string | undefined, handlers: { onSuccess: () => void; onError: (error: unknown) => void }) => {
    if (row.kind === "exhibition") {
      exhibition.mutate({ participantId: row.id, status: approve ? "approved" : "rejected", reviewNote }, handlers);
    } else {
      event.mutate({ participationId: row.id, status: approve ? "CONFIRMED" : "REJECTED", reviewNote: reviewNote?.trim() || undefined }, handlers);
    }
  };
  return { decide, isPending: exhibition.isPending || event.isPending };
}

// Approve/reject a new application without leaving the page; anything more
// detailed stays on the event's own Applications tab, which each row links to.
function NextStep({ row, permissions }: { row: ExhibitorListRow; permissions: Permissions }) {
  const review = useReview(row);
  const [rejecting, setRejecting] = useState(false);
  const step = exhibitorNextStep(row);
  const name = row.business?.companyName ?? "this exhibitor";
  const canReview = row.kind === "exhibition" ? permissions.canManage : permissions.canManageEvents;

  if (step === "review" && canReview) {
    return (
      <div className="flex flex-wrap gap-2 sm:flex-nowrap sm:justify-end">
        <RejectApplicationDialog
          businessName={rejecting ? name : null}
          pending={review.isPending}
          consequence={row.kind === "event" ? "They will be told their application was not approved, and they will not exhibit at this event." : undefined}
          onCancel={() => setRejecting(false)}
          onConfirm={(reviewNote) => review.decide(false, reviewNote, {
            onSuccess: () => { setRejecting(false); toast.success("Exhibitor application rejected"); },
            onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to reject application"),
          })}
        />
        <Button
          size="sm"
          variant="outline"
          aria-label={`Approve ${name}`}
          disabled={review.isPending}
          onClick={() => review.decide(true, undefined, {
            onSuccess: () => toast.success(row.kind === "event" ? "Exhibitor confirmed" : "Exhibitor application approved"),
            onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to approve application"),
          })}
        >
          <Check className="w-4 h-4 mr-1" />
          Approve
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          aria-label={`Reject ${name}`}
          disabled={review.isPending}
          onClick={() => setRejecting(true)}
        >
          <X className="w-4 h-4 mr-1" />
          Reject
        </Button>
      </div>
    );
  }
  if (step === "assign_stall" && permissions.canManageStalls && row.kind === "exhibition") {
    return (
      <div className="flex justify-end">
        <Button size="sm" variant="outline" asChild>
          <Link to={`/organizer/exhibitions/${row.parentId}/floor-plan`} aria-label={`Assign a stall to ${name}`}>
            <Grid3X3 className="w-4 h-4 mr-1" />
            Assign stall
          </Link>
        </Button>
      </div>
    );
  }
  if (step === "awaiting_payment") {
    return <p className="text-right text-sm text-muted-foreground">Waiting for the exhibitor to pay</p>;
  }
  return null;
}

/** All exhibitors, or one exhibition's when it is shown as that exhibition's Exhibitors tab. */
export default function OrganizerExhibitors({ exhibitionId }: { exhibitionId?: string }) {
  const { user } = useAuth();
  const canManage = hasOrganizerPermission(user?.roles, "exhibitionExhibitor:manage");
  const canManageEvents = hasOrganizerPermission(user?.roles, "eventExhibitor:manage");
  const canManageStalls = hasOrganizerPermission(user?.roles, "stall:manage");
  const permissions = { canManage, canManageEvents, canManageStalls };
  const { rows, events, isLoading, isError, refetch } = useOrganizerExhibitorsOverview();
  const [searchParams, setSearchParams] = useSearchParams();
  // `?event=exhibition:<id>` or `?event=event:<id>`; older `?exhibitionId=` links still work.
  const eventFilter = exhibitionId ? `exhibition:${exhibitionId}` : visitorEventFromParams(searchParams);
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState<ExhibitorStage>("all");
  const [page, setPage] = useState(1);

  useEffect(() => setPage(1), [search, eventFilter, stage]);

  const setEventFilter = (value: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete("exhibitionId");
    if (value === "all") next.delete("event");
    else next.set("event", value);
    setSearchParams(next, { replace: true });
  };

  const eventRows = useMemo(
    () => rows.filter((row) => eventFilter === "all" || exhibitorEventValue(row) === eventFilter),
    [rows, eventFilter]
  );
  const filteredRows = useMemo(
    () => sortExhibitorRows(eventRows.filter((row) => matchesExhibitorFilters(row, search, stage))),
    [eventRows, search, stage]
  );
  const counts = useMemo(() => countExhibitorStages(eventRows), [eventRows]);
  const pageData = pageOf(filteredRows, page);
  const showEventColumn = eventFilter === "all";
  const hasStalls = eventRows.some((row) => row.kind === "exhibition");

  const handleExport = () => {
    if (!filteredRows.length) return;
    downloadCsv(`exhibitors-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(exhibitorCsvRows(filteredRows), [...EXHIBITOR_CSV_COLUMNS]));
    toast.success(`Exported ${filteredRows.length} exhibitor${filteredRows.length === 1 ? "" : "s"}.`);
  };

  return (
    <div className="space-y-6">
      {exhibitionId ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Exhibitors</h2>
            <p className="text-sm text-muted-foreground">Businesses that applied or booked a stall at this exhibition</p>
          </div>
          <Button variant="outline" onClick={handleExport} disabled={filteredRows.length === 0} title={filteredRows.length === 0 ? "No exhibitors to export" : "Export the exhibitors in this list"}>
          <Download className="w-4 h-4 mr-2" />
          Export
        </Button>
        </div>
      ) : (
      <PageHeader
        title="Exhibitors"
        description="Exhibitor applications and bookings across your exhibitions and events"
        actions={
          <Button variant="outline" onClick={handleExport} disabled={filteredRows.length === 0} title={filteredRows.length === 0 ? "No exhibitors to export" : "Export the exhibitors in this list"}>
            <Download className="w-4 h-4 mr-2" />
            Export
          </Button>
        }
      />
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search exhibitors by business or stall" placeholder="Search by business or stall..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {!exhibitionId && <Select value={eventFilter} onValueChange={setEventFilter}>
          <SelectTrigger aria-label="Filter by event" className="sm:w-64">
            <SelectValue placeholder="All events" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All exhibitions and events</SelectItem>
            {events.map((option) => (
              <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>}
      </div>

      {isLoading ? (
        <LoadingState label="Loading exhibitors..." />
      ) : isError ? (
        <ErrorState description="Couldn't load exhibitors." onRetry={() => refetch()} />
      ) : (
        <>
          <div role="group" aria-label="Filter by status" className="count-row grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {STAGE_TILES.map((tile) => (
              <button
                key={tile.value}
                type="button"
                aria-pressed={stage === tile.value}
                onClick={() => setStage(tile.value)}
                className={cn(
                  "rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:border-primary/50",
                  stage === tile.value ? "border-primary ring-1 ring-primary" : "border-border"
                )}
              >
                <span className={cn("block text-xl font-bold", tile.tone)}>{counts[tile.value]}</span>
                <span className="block text-sm text-muted-foreground">{tile.label}</span>
              </button>
            ))}
          </div>

          {filteredRows.length === 0 ? (
            <EmptyState
              icon={Building2}
              title={eventRows.length === 0 ? "No exhibitor applications yet" : "No exhibitors match your filters"}
              description={rows.length === 0 ? "Applications appear here once exhibitors apply to your exhibitions and events." : exhibitionId && eventRows.length === 0 ? "Exhibitors appear here once they apply to this exhibition." : "Try another search, status or event."}
            />
          ) : (
            <div className="bg-card border border-border rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <StackTable className="w-full">
                  <thead className="bg-secondary/50">
                    <tr>
                      <th className="text-left p-4 text-sm font-medium">Business</th>
                      {showEventColumn && <th className="text-left p-4 text-sm font-medium">Exhibition or event</th>}
                      <th className="text-left p-4 text-sm font-medium">Status</th>
                      {hasStalls && <th className="text-left p-4 text-sm font-medium">Stalls</th>}
                      <th className="text-left p-4 text-sm font-medium">Applied on</th>
                      <th className="text-right p-4 text-sm font-medium">Next step</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pageData.items.map((row) => (
                      <tr key={row.key} className="hover:bg-secondary/30">
                        <td className="p-4 font-medium">
                          <Link to={exhibitorApplicationPath(row)} className="text-primary hover:underline">
                            {businessDisplayName(row.business?.companyName)}
                          </Link>
                          {row.applicationNote && exhibitorNextStep(row) === "review" && (
                            <p className="mt-1 line-clamp-2 max-w-xs text-xs font-normal text-muted-foreground">“{row.applicationNote}”</p>
                          )}
                        </td>
                        {showEventColumn && (
                          <td className="p-4 text-muted-foreground">
                            {row.parentName}
                            {row.kind === "event" && <span className="block text-xs">Event</span>}
                          </td>
                        )}
                        <td className="p-4">
                          <StatusBadge status={STATUS_TONE[row.status]} label={STATUS_LABEL[row.status]} />
                          {row.reviewNote && (row.status === "rejected" || row.status === "REJECTED") && (
                            <p className="mt-1 line-clamp-2 max-w-xs text-xs text-muted-foreground">Reason: {row.reviewNote}</p>
                          )}
                        </td>
                        {hasStalls && <td className="p-4 font-mono text-sm">{stallCodes(row)}</td>}
                        <td className="p-4 text-muted-foreground whitespace-nowrap">{formatDate(row.createdAt)}</td>
                        <td className="p-4">
                          <NextStep row={row} permissions={permissions} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </StackTable>
              </div>
              <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-muted-foreground" aria-live="polite">
                  Showing {pageData.from}–{pageData.to} of {filteredRows.length} exhibitors · Page {pageData.page} of {pageData.totalPages}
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
