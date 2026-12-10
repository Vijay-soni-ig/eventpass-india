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
import { useOrganizerExhibitorsOverview, type OrganizerExhibitorRow } from "@/hooks/organizer/useOrganizerExhibitorsOverview";
import { useReviewApplication } from "@/hooks/organizer/useExhibitionExhibitors";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { pageOf } from "@/lib/paging";
import {
  STAGE_OF_STATUS,
  exhibitorNextStep,
  matchesExhibitorFilters,
  sortExhibitorRows,
  stallCodes,
  type ExhibitorStage,
} from "@/lib/exhibitorList";
import { toast } from "sonner";
import { RejectApplicationDialog } from "@/components/organizer/exhibitions/RejectApplicationDialog";

const STAGE_TILES: { value: ExhibitorStage; label: string; tone: string }[] = [
  { value: "all", label: "All", tone: "text-foreground" },
  { value: "review", label: "Needs review", tone: "text-warning-ink" },
  { value: "approved", label: "Approved", tone: "text-primary" },
  { value: "payment", label: "Awaiting payment", tone: "text-warning-ink" },
  { value: "confirmed", label: "Confirmed", tone: "text-success-ink" },
  { value: "closed", label: "Rejected or cancelled", tone: "text-muted-foreground" },
];

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

const applicationsPath = (row: OrganizerExhibitorRow) => `/organizer/exhibitions/${row.exhibitionId}/applications`;

// Approve/reject a new application without leaving the page; anything more
// detailed stays on the exhibition's own Applications tab, which each row links to.
function NextStep({ row, canManage, canManageStalls }: { row: OrganizerExhibitorRow; canManage: boolean; canManageStalls: boolean }) {
  const reviewApplication = useReviewApplication(row.exhibitionId);
  const [rejecting, setRejecting] = useState(false);
  const step = exhibitorNextStep(row);
  const name = row.business?.companyName ?? "this exhibitor";

  if (step === "review" && canManage) {
    return (
      <div className="flex justify-end gap-2">
        <RejectApplicationDialog
          businessName={rejecting ? name : null}
          pending={reviewApplication.isPending}
          onCancel={() => setRejecting(false)}
          onConfirm={(reviewNote) => reviewApplication.mutate(
            { participantId: row.id, status: "rejected", reviewNote },
            {
              onSuccess: () => { setRejecting(false); toast.success("Exhibitor application rejected"); },
              onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to reject application"),
            },
          )}
        />
        <Button
          size="sm"
          variant="outline"
          aria-label={`Approve ${name}`}
          disabled={reviewApplication.isPending}
          onClick={() => reviewApplication.mutate(
            { participantId: row.id, status: "approved" },
            {
              onSuccess: () => toast.success("Exhibitor application approved"),
              onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to approve application"),
            },
          )}
        >
          <Check className="w-4 h-4 mr-1" />
          Approve
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          aria-label={`Reject ${name}`}
          disabled={reviewApplication.isPending}
          onClick={() => setRejecting(true)}
        >
          <X className="w-4 h-4 mr-1" />
          Reject
        </Button>
      </div>
    );
  }
  if (step === "assign_stall" && canManageStalls) {
    return (
      <div className="flex justify-end">
        <Button size="sm" variant="outline" asChild>
          <Link to={`/organizer/exhibitions/${row.exhibitionId}/floor-plan`} aria-label={`Assign a stall to ${name}`}>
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

export default function OrganizerExhibitors() {
  const { user } = useAuth();
  const canManage = hasOrganizerPermission(user?.roles, "exhibitionExhibitor:manage");
  const canManageStalls = hasOrganizerPermission(user?.roles, "stall:manage");
  const { rows, exhibitions, isLoading, isError, refetch } = useOrganizerExhibitorsOverview();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [exhibitionFilter, setExhibitionFilter] = useState(searchParams.get("exhibitionId") ?? "all");
  const [stage, setStage] = useState<ExhibitorStage>("all");
  const [page, setPage] = useState(1);

  useEffect(() => setPage(1), [search, exhibitionFilter, stage]);

  const exhibitionRows = useMemo(
    () => rows.filter((row) => exhibitionFilter === "all" || row.exhibitionId === exhibitionFilter),
    [rows, exhibitionFilter]
  );
  const filteredRows = useMemo(
    () => sortExhibitorRows(exhibitionRows.filter((row) => matchesExhibitorFilters(row, search, stage))),
    [exhibitionRows, search, stage]
  );
  const counts = useMemo(() => {
    const result: Record<ExhibitorStage, number> = { all: exhibitionRows.length, review: 0, approved: 0, payment: 0, confirmed: 0, closed: 0 };
    for (const row of exhibitionRows) result[STAGE_OF_STATUS[row.status]] += 1;
    return result;
  }, [exhibitionRows]);
  const pageData = pageOf(filteredRows, page);
  const showExhibitionColumn = exhibitionFilter === "all";

  const handleExport = () => {
    if (!filteredRows.length) return;
    const escapeCsv = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const header = ["Business", "Exhibition", "Status", "Stalls", "Applied on"];
    const lines = filteredRows.map((row) => [
      row.business?.companyName ?? "",
      row.exhibitionName,
      row.status.replace(/_/g, " "),
      row.stalls.map((s) => s.code ?? "").filter(Boolean).join(" "),
      row.createdAt.slice(0, 10),
    ]);
    const csv = [header, ...lines].map((line) => line.map(escapeCsv).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `exhibitors-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredRows.length} exhibitor${filteredRows.length === 1 ? "" : "s"}.`);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Exhibitors"
        description="Applications and participation across every exhibition you organize"
        actions={
          <Button variant="outline" onClick={handleExport} disabled={filteredRows.length === 0} title={filteredRows.length === 0 ? "No exhibitors to export" : "Export the exhibitors in this list"}>
            <Download className="w-4 h-4 mr-2" />
            Export
          </Button>
        }
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search exhibitors by business or stall" placeholder="Search by business or stall..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={exhibitionFilter} onValueChange={setExhibitionFilter}>
          <SelectTrigger aria-label="Filter by exhibition" className="sm:w-64">
            <SelectValue placeholder="All exhibitions" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All exhibitions</SelectItem>
            {exhibitions.map((ex) => (
              <SelectItem key={ex.id} value={ex.id}>{ex.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <LoadingState label="Loading exhibitors..." />
      ) : isError ? (
        <ErrorState description="Couldn't load exhibitors." onRetry={() => refetch()} />
      ) : (
        <>
          <div role="group" aria-label="Filter by status" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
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
              title={rows.length === 0 ? "No exhibitor applications yet" : "No exhibitors match your filters"}
              description={rows.length === 0 ? "Applications will appear here once exhibitors apply to your exhibitions." : undefined}
            />
          ) : (
            <div className="bg-card border border-border rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <StackTable className="w-full">
                  <thead className="bg-secondary/50">
                    <tr>
                      <th className="text-left p-4 text-sm font-medium">Business</th>
                      {showExhibitionColumn && <th className="text-left p-4 text-sm font-medium">Exhibition</th>}
                      <th className="text-left p-4 text-sm font-medium">Status</th>
                      <th className="text-left p-4 text-sm font-medium">Stalls</th>
                      <th className="text-left p-4 text-sm font-medium">Applied on</th>
                      <th className="text-right p-4 text-sm font-medium">Next step</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pageData.items.map((row) => (
                      <tr key={row.id} className="hover:bg-secondary/30">
                        <td className="p-4 font-medium">
                          <Link to={applicationsPath(row)} className="text-primary hover:underline">
                            {row.business?.companyName ?? "Unnamed business"}
                          </Link>
                        </td>
                        {showExhibitionColumn && <td className="p-4 text-muted-foreground">{row.exhibitionName}</td>}
                        <td className="p-4">
                          <StatusBadge status={row.status} />
                        </td>
                        <td className="p-4 font-mono text-sm">{stallCodes(row)}</td>
                        <td className="p-4 text-muted-foreground whitespace-nowrap">{formatDate(row.createdAt)}</td>
                        <td className="p-4">
                          <NextStep row={row} canManage={canManage} canManageStalls={canManageStalls} />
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
