import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search, Download, Grid3X3, Plus, Pencil, Trash2, PackagePlus, Layers, Lock, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { useExhibitions, useDeleteStall, useExhibitionStalls } from "@/hooks/exhibitor/useExhibitions";
import { downloadCsv, toCsv } from "@/lib/csv";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { StallFormDialog } from "@/components/organizer/stalls/StallFormDialog";
import { HoldStallDialog } from "@/components/organizer/stalls/HoldStallDialog";
import { BulkDeleteDialog, BulkEditDialog, type BulkMode } from "@/components/organizer/stalls/BulkStallActions";
import { summarizeZones } from "@/lib/stallZones";
import {
  defaultStallsExhibitionId,
  formatStallSize,
  formatStallType,
  isStallHeld,
  matchesStallFilters,
  pageOf,
  reservationNote,
  STALL_CSV_COLUMNS,
  stallCsvRows,
  type StallStatusFilter,
} from "@/lib/stallList";
import type { Stall } from "@/types/exhibitor";
import { formatMoney } from "@/lib/money";

type StallRow = Stall & { exhibitionId: string; exhibitionName: string };

const STATUS_TILES: { value: StallStatusFilter; label: string; tone: string }[] = [
  { value: "all", label: "Total", tone: "text-foreground" },
  { value: "available", label: "Available", tone: "text-primary" },
  { value: "held", label: "Held", tone: "text-warning-ink" },
  { value: "reserved", label: "Reserved", tone: "text-warning-ink" },
  { value: "sold", label: "Sold", tone: "text-success-ink" },
];

/** Every exhibition's stalls, or one exhibition's when shown as that exhibition's stall list. */
export default function Stalls({ exhibitionId: fixedExhibitionId }: { exhibitionId?: string }) {
  const { data: exhibitions = [], isLoading, isError, refetch } = useExhibitions();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StallStatusFilter>("all");
  const [page, setPage] = useState(1);
  const { user } = useAuth();
  // UI gating only; the API enforces stall:manage and stall lifecycle rules itself.
  const canManage = hasOrganizerPermission(user?.roles, "stall:manage");
  const [formOpen, setFormOpen] = useState(false);
  const [editingStall, setEditingStall] = useState<StallRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StallRow | null>(null);
  const [holdTarget, setHoldTarget] = useState<StallRow | null>(null);
  const deleteStall = useDeleteStall(deleteTarget?.exhibitionId ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<BulkMode | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  // The page always shows one exhibition: the one in the link (?exhibitionId=), else the next live one.
  const exhibitionId = fixedExhibitionId ?? defaultStallsExhibitionId(exhibitions, searchParams.get("exhibitionId"));
  const exhibition = exhibitions.find((e) => e.id === exhibitionId);
  const chooseExhibition = (id: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("exhibitionId", id);
    setSearchParams(next, { replace: true });
  };

  // A new exhibition, filter or search starts from the first page with nothing selected.
  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [exhibitionId, statusFilter, search]);

  // Read from the stalls endpoint, which releases expired reservations first and sorts by code.
  const stallsQuery = useExhibitionStalls(exhibition?.id);
  const stalls: StallRow[] = useMemo(
    () => (stallsQuery.data ?? []).map((stall) => ({ ...stall, exhibitionId: exhibition!.id, exhibitionName: exhibition!.name })),
    [stallsQuery.data, exhibition]
  );
  const filteredStalls = stalls.filter((stall) => matchesStallFilters(stall, search, statusFilter));
  const pageData = pageOf(filteredStalls, page);

  const counts: Record<StallStatusFilter, number> = {
    all: stalls.length,
    available: stalls.filter((s) => s.status === "available" && !isStallHeld(s)).length,
    held: stalls.filter(isStallHeld).length,
    reserved: stalls.filter((s) => s.status === "reserved").length,
    sold: stalls.filter((s) => s.status === "sold").length,
  };
  const zones = summarizeZones(stalls);
  const zoneNames = zones.map((z) => z.zone);
  const showZoneColumn = stalls.some((s) => s.zone);

  const selectedStalls = stalls.filter((s) => selected.has(s.id));
  const allFilteredSelected = filteredStalls.length > 0 && filteredStalls.every((s) => selected.has(s.id));
  const toggleSelected = (stall: StallRow, checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(stall.id);
      else next.delete(stall.id);
      return next;
    });
  const selectMany = (ids: string[]) => setSelected(new Set(ids));
  const clearSelection = () => setSelected(new Set());

  const openAdd = () => {
    setEditingStall(null);
    setFormOpen(true);
  };
  const openEdit = (stall: StallRow) => {
    setEditingStall(stall);
    setFormOpen(true);
  };
  const confirmDelete = () => {
    if (!deleteTarget || deleteStall.isPending) return;
    const label = deleteTarget.code ?? deleteTarget.id.slice(0, 6);
    deleteStall.mutate(deleteTarget.id, {
      onSuccess: () => {
        toast.success(`Stall ${label} deleted`);
        setDeleteTarget(null);
      },
      // The server refuses deletes that would lose booking history or alter a published floor plan; show its reason.
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : "Couldn't delete the stall");
        setDeleteTarget(null);
      },
    });
  };

  const formatCurrency = (amount: number) => formatMoney(amount);
  const stallLabel = (stall: StallRow) => stall.code ?? stall.id.slice(0, 6);

  const handleExport = () => {
    if (!filteredStalls.length || !exhibition) return;
    const slug = exhibition.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "exhibition";
    downloadCsv(
      `stalls-${slug}-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(stallCsvRows(filteredStalls, exhibition.name), [...STALL_CSV_COLUMNS])
    );
    toast.success(`Exported ${filteredStalls.length} stall${filteredStalls.length === 1 ? "" : "s"}.`);
  };

  if (isLoading || stallsQuery.isLoading) return <LoadingState label="Loading stalls..." />;
  if (isError || stallsQuery.isError) {
    return <ErrorState description="Couldn't load stalls." onRetry={() => { void refetch(); void stallsQuery.refetch(); }} />;
  }

  const columnCount = 7 + (canManage ? 2 : 0) + (showZoneColumn ? 1 : 0);

  return (
    <div className="space-y-6">
      {fixedExhibitionId ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Stall list</h2>
            <p className="text-sm text-muted-foreground">Prices, holds and bookings for this exhibition's stalls</p>
          </div>
          <div className="flex flex-wrap gap-3">
            {canManage && (
              <Button onClick={openAdd} disabled={!exhibition}>
                <Plus className="w-4 h-4 mr-2" />
                Add stall
              </Button>
            )}
            <Button variant="outline" onClick={handleExport} disabled={filteredStalls.length === 0} title={filteredStalls.length === 0 ? "No stalls to export" : "Export the stalls in this list"}>
              <Download className="w-4 h-4 mr-2" />
              Export
            </Button>
          </div>
        </div>
      ) : (
        <PageHeader
          title="Stalls"
          description="Stall inventory and bookings for one exhibition at a time"
          actions={
            <div className="flex flex-wrap gap-3">
              {canManage && (
                <Button onClick={openAdd} disabled={!exhibition}>
                  <Plus className="w-4 h-4 mr-2" />
                  Add stall
                </Button>
              )}
              <Button variant="outline" onClick={handleExport} disabled={filteredStalls.length === 0} title={filteredStalls.length === 0 ? "No stalls to export" : "Export the stalls in this list"}>
                <Download className="w-4 h-4 mr-2" />
                Export
              </Button>
              {exhibition && (
                <Button variant="outline" asChild>
                  <Link to={`/organizer/exhibitions/${exhibition.id}/floor-plan`}>
                    <Grid3X3 className="w-4 h-4 mr-2" />
                    Manage layout
                  </Link>
                </Button>
              )}
              {exhibition && canManage && (
                <Button variant="outline" asChild>
                  <Link to={`/organizer/exhibitions/${exhibition.id}/stalls#field-booking-add-ons`}>
                    <PackagePlus className="w-4 h-4 mr-2" />
                    Booking add-ons
                  </Link>
                </Button>
              )}
            </div>
          }
        />
      )}

      {exhibitions.length === 0 ? (
        <div className="bg-card border border-border rounded-xl p-8 text-center space-y-3">
          <p className="text-muted-foreground">Create an exhibition first, then add its stalls here.</p>
          <Button asChild>
            <Link to="/organizer/exhibitions/new">Create exhibition</Link>
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row gap-3">
            {!fixedExhibitionId && (
              <Select value={exhibitionId} onValueChange={chooseExhibition}>
                <SelectTrigger className="w-full sm:w-72" aria-label="Exhibition">
                  <SelectValue placeholder="Choose an exhibition" />
                </SelectTrigger>
                <SelectContent>
                  {exhibitions.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
              <Input
                aria-label="Search stalls"
                placeholder="Search by stall, zone, type or exhibitor..."
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div role="group" aria-label="Filter by status" className="count-row grid grid-cols-2 gap-3 sm:grid-cols-5">
            {STATUS_TILES.map((tile) => (
              <button
                key={tile.value}
                type="button"
                aria-pressed={statusFilter === tile.value}
                onClick={() => setStatusFilter(tile.value)}
                className={cn(
                  "rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:border-primary/50",
                  statusFilter === tile.value ? "border-primary ring-1 ring-primary" : "border-border"
                )}
              >
                <span className={cn("block text-xl font-bold", tile.tone)}>{counts[tile.value]}</span>
                <span className="block text-sm text-muted-foreground">{tile.label}</span>
              </button>
            ))}
          </div>

          {canManage && zones.length > 0 && (
            <div className="bg-card border border-border rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold flex items-center gap-2">
                  <Layers className="w-5 h-5 text-primary" aria-hidden="true" />
                  Zones
                </h3>
                <p className="text-xs text-muted-foreground">Select a zone, then set its price in one go.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {zones.map((z) => (
                  <Button
                    key={z.zone}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => selectMany(z.stallIds)}
                    aria-label={`Select the ${z.stallIds.length} stalls in zone ${z.zone}`}
                  >
                    <span className="font-medium">{z.zone}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {z.stallIds.length} · {z.min === z.max ? formatCurrency(z.min) : `${formatCurrency(z.min)}-${formatCurrency(z.max)}`}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
          )}

          {canManage && selectedStalls.length > 0 && exhibition && (
            <div role="region" aria-label="Bulk actions" className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-card p-3 shadow-md">
              <span className="mr-2 text-sm font-medium" aria-live="polite">
                {selectedStalls.length} selected
              </span>
              <Button size="sm" variant="outline" onClick={() => setBulkMode("price")}>Set price</Button>
              <Button size="sm" variant="outline" onClick={() => setBulkMode("percent")}>Change price %</Button>
              <Button size="sm" variant="outline" onClick={() => setBulkMode("type")}>Set type</Button>
              <Button size="sm" variant="outline" onClick={() => setBulkMode("zone")}>Set zone</Button>
              <Button size="sm" variant="outline" onClick={() => setBulkMode("size")}>Set size</Button>
              <Button size="sm" variant="outline" className="text-destructive" onClick={() => setBulkDeleteOpen(true)}>
                <Trash2 className="mr-1 h-4 w-4" />
                Delete
              </Button>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={clearSelection}>Clear selection</Button>
            </div>
          )}

          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <StackTable className="w-full">
                <thead className="bg-secondary/50">
                  <tr>
                    {canManage && (
                      <th className="w-10 p-4">
                        <Checkbox
                          aria-label={`Select all ${filteredStalls.length} stalls in this list`}
                          title="Select every stall in this list, on all pages"
                          checked={allFilteredSelected}
                          disabled={filteredStalls.length === 0}
                          onCheckedChange={(checked) => (checked ? selectMany(filteredStalls.map((s) => s.id)) : clearSelection())}
                        />
                      </th>
                    )}
                    <th className="text-left p-4 text-sm font-medium">Stall</th>
                    <th className="text-left p-4 text-sm font-medium">Type</th>
                    {showZoneColumn && <th className="text-left p-4 text-sm font-medium">Zone</th>}
                    <th className="text-left p-4 text-sm font-medium">Size</th>
                    <th className="text-left p-4 text-sm font-medium">Price</th>
                    <th className="text-left p-4 text-sm font-medium">Exhibitor</th>
                    <th className="text-left p-4 text-sm font-medium">Status</th>
                    {canManage && <th className="text-right p-4 text-sm font-medium">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pageData.items.map((stall) => (
                    <tr key={stall.id} className="hover:bg-secondary/30">
                      {canManage && (
                        <td className="w-10 p-4">
                          <Checkbox
                            aria-label={`Select stall ${stallLabel(stall)}`}
                            checked={selected.has(stall.id)}
                            onCheckedChange={(checked) => toggleSelected(stall, checked === true)}
                          />
                        </td>
                      )}
                      <td className="p-4 font-mono font-medium">{stallLabel(stall)}</td>
                      <td className="p-4">{formatStallType(stall.stallType)}</td>
                      {showZoneColumn && <td className="p-4 text-muted-foreground">{stall.zone || "—"}</td>}
                      <td className="p-4">{formatStallSize(stall.size)}</td>
                      <td className="p-4 font-medium">{formatCurrency(Number(stall.price))}</td>
                      <td className="p-4 text-muted-foreground">{stall.buyerName || "—"}</td>
                      <td className="p-4">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge status={stall.status} />
                          {reservationNote(stall) && <span className="text-xs text-muted-foreground">{reservationNote(stall)}</span>}
                          {isStallHeld(stall) && (
                            <span className="inline-flex items-center gap-1 text-xs text-warning-ink" title={stall.holdNote ?? undefined}>
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              Held for {stall.heldForName}
                            </span>
                          )}
                        </div>
                      </td>
                      {canManage && (
                        <td className="p-4">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`${stall.holdActive ? "Change or release hold on" : "Hold"} stall ${stallLabel(stall)}`}
                              title={stall.status === "available" ? (stall.holdActive ? "Change or release the hold" : "Hold for an exhibitor") : "Only available stalls can be held"}
                              disabled={stall.status !== "available"}
                              onClick={() => setHoldTarget(stall)}
                            >
                              <Lock className={`w-4 h-4 ${stall.holdActive ? "text-warning-ink" : ""}`} />
                            </Button>
                            <Button variant="ghost" size="icon" aria-label={`Edit stall ${stallLabel(stall)}`} title="Edit stall" onClick={() => openEdit(stall)}>
                              <Pencil className="w-4 h-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete stall ${stallLabel(stall)}`}
                              title={stall.status === "available" ? "Delete stall" : "Only available stalls can be deleted"}
                              disabled={stall.status !== "available"}
                              onClick={() => setDeleteTarget(stall)}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                  {filteredStalls.length === 0 && (
                    <tr>
                      <td colSpan={columnCount} className="p-6 text-center text-muted-foreground">
                        {stalls.length === 0
                          ? canManage
                            ? "This exhibition has no stalls yet. Use Add stall or Manage layout to create them."
                            : "This exhibition has no stalls yet."
                          : "No stalls match this search or filter."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </StackTable>
            </div>
            {filteredStalls.length > 0 && (
              <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-muted-foreground" aria-live="polite">
                  Showing {pageData.from}–{pageData.to} of {filteredStalls.length} stalls · Page {pageData.page} of {pageData.totalPages}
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
            )}
          </div>
        </>
      )}

      <StallFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        exhibitions={exhibitions}
        defaultExhibitionId={exhibitionId}
        stall={editingStall}
        zones={zoneNames}
      />

      <HoldStallDialog stall={holdTarget} onClose={() => setHoldTarget(null)} />

      <BulkEditDialog
        mode={bulkMode}
        onClose={() => setBulkMode(null)}
        exhibitionId={exhibitionId ?? ""}
        stallIds={selectedStalls.map((s) => s.id)}
        zones={zoneNames}
        onDone={clearSelection}
      />
      <BulkDeleteDialog
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        exhibitionId={exhibitionId ?? ""}
        stallIds={selectedStalls.map((s) => s.id)}
        onDone={clearSelection}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && !deleteStall.isPending && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete stall {deleteTarget ? stallLabel(deleteTarget) : ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the stall from {deleteTarget?.exhibitionName}. Stalls that have booking history or sit on a published
              floor plan can't be deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteStall.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteStall.isPending}
              onClick={(e) => {
                e.preventDefault();
                confirmDelete();
              }}
            >
              {deleteStall.isPending ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
