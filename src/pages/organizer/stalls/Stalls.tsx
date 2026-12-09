import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Store, Search, Filter, Download, Grid3X3, Plus, Pencil, Trash2, PackagePlus, Layers, Lock } from "lucide-react";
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
import { useExhibitions, useDeleteStall } from "@/hooks/exhibitor/useExhibitions";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { StallFormDialog } from "@/components/organizer/stalls/StallFormDialog";
import { ExhibitionAddOnsDialog } from "@/components/organizer/stalls/ExhibitionAddOnsDialog";
import { HoldStallDialog } from "@/components/organizer/stalls/HoldStallDialog";
import { BulkDeleteDialog, BulkEditDialog, type BulkMode } from "@/components/organizer/stalls/BulkStallActions";
import { summarizeZones } from "@/lib/stallZones";
import type { Stall } from "@/types/exhibitor";

type StallRow = Stall & { exhibitionId: string; exhibitionName: string };

export default function Stalls() {
  const { data: exhibitions = [], isLoading, isError, refetch } = useExhibitions();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  // Lets the event workspace's "Manage this exhibition" links deep-link here
  // pre-filtered (e.g. /organizer/stalls?exhibitionId=X), without changing
  // how this page fetches or filters data otherwise.
  const [exhibitionFilter, setExhibitionFilter] = useState(searchParams.get("exhibitionId") ?? "all");
  const [statusFilter, setStatusFilter] = useState("all");
  const { user } = useAuth();
  // UI gating only; the API enforces stall:manage and stall lifecycle rules itself.
  const canManage = hasOrganizerPermission(user?.roles, "stall:manage");
  const [formOpen, setFormOpen] = useState(false);
  const [addOnsOpen, setAddOnsOpen] = useState(false);
  const [editingStall, setEditingStall] = useState<StallRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StallRow | null>(null);
  const [holdTarget, setHoldTarget] = useState<StallRow | null>(null);
  const deleteStall = useDeleteStall(deleteTarget?.exhibitionId ?? "");
  // Bulk selection: a request always covers one exhibition, so the first pick fixes which one.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<BulkMode | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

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

  const formatCurrency = (amount: number) => `₹${amount.toLocaleString()}`;

  const allStalls = useMemo(
    () =>
      exhibitions.flatMap((exhibition) =>
        (exhibition.stalls ?? []).map((stall) => ({ ...stall, exhibitionId: exhibition.id, exhibitionName: exhibition.name }))
      ),
    [exhibitions]
  );

  const filteredStalls = allStalls.filter((stall) => {
    if (exhibitionFilter !== "all" && stall.exhibitionId !== exhibitionFilter) return false;
    if (statusFilter !== "all" && stall.status !== statusFilter) return false;
    if (search && !(stall.code ?? stall.id).toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const stallStats = {
    total: allStalls.length,
    sold: allStalls.filter((s) => s.status === "sold").length,
    reserved: allStalls.filter((s) => s.status === "reserved").length,
    available: allStalls.filter((s) => s.status === "available").length,
  };

  const selectedStalls = allStalls.filter((s) => selected.has(s.id));
  const selectionExhibitionId = selectedStalls[0]?.exhibitionId;
  const filteredExhibitionIds = new Set(filteredStalls.map((s) => s.exhibitionId));
  const canSelectAll = filteredStalls.length > 0 && filteredExhibitionIds.size === 1;
  const allFilteredSelected = canSelectAll && filteredStalls.every((s) => selected.has(s.id));
  const toggleSelected = (stall: StallRow, checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(stall.id);
      else next.delete(stall.id);
      return next;
    });
  const selectMany = (ids: string[]) => setSelected(new Set(ids));
  const clearSelection = () => setSelected(new Set());

  const layoutExhibitionId = exhibitionFilter !== "all" ? exhibitionFilter : exhibitions[0]?.id;
  const layoutExhibitionName = exhibitions.find((e) => e.id === layoutExhibitionId)?.name ?? "Select an exhibition";
  const layoutStalls = allStalls.filter((s) => s.exhibitionId === layoutExhibitionId);
  const layoutZones = summarizeZones(layoutStalls);
  const zoneNames = layoutZones.map((z) => z.zone);

  const handleExport = () => {
    if (!filteredStalls.length) return;
    const escapeCsv = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const header = ["Stall ID", "Exhibition", "Type", "Zone", "Size", "Price", "Buyer", "Status"];
    const rows = filteredStalls.map((stall) => [stall.code ?? stall.id, stall.exhibitionName, stall.stallType, stall.zone ?? "", stall.size, Number(stall.price), stall.buyerName ?? "", stall.status]);
    const csv = [header, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `stalls-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredStalls.length} stall${filteredStalls.length === 1 ? "" : "s"}.`);
  };

  if (isLoading) return <LoadingState label="Loading stalls..." />;
  if (isError) return <ErrorState description="Couldn't load stalls." onRetry={() => refetch()} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stalls" description="Stall inventory and bookings across all exhibitions"
        actions={
          <>
            <div className="flex flex-wrap gap-3">
          {canManage && (
            <Button variant="outline" onClick={() => setAddOnsOpen(true)} disabled={!layoutExhibitionId}>
              <PackagePlus className="w-4 h-4 mr-2" />
              Booking add-ons
            </Button>
          )}
          {canManage && (
            <Button onClick={openAdd} disabled={exhibitions.length === 0}>
              <Plus className="w-4 h-4 mr-2" />
              Add stall
            </Button>
          )}
          <Button variant="outline" onClick={handleExport} disabled={filteredStalls.length === 0} title={filteredStalls.length === 0 ? "No stalls to export" : "Export filtered stalls"}>
            <Download className="w-4 h-4 mr-2" />
            Export
          </Button>
          <Button asChild disabled={!layoutExhibitionId}>
            <Link to={layoutExhibitionId ? `/organizer/exhibitions/${layoutExhibitionId}/floor-plan` : "/organizer/exhibitions"}>
              <Grid3X3 className="w-4 h-4 mr-2" />
              Manage layout
            </Link>
          </Button>
        </div>
          </>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-card border border-border rounded-xl p-4 text-center">
          <p className="text-2xl font-bold">{stallStats.total}</p>
          <p className="text-sm text-muted-foreground">Total Stalls</p>
        </div>
        <div className="bg-success/10 border border-success/30 rounded-xl p-4 text-center">
          <p className="text-2xl font-bold text-success-ink">{stallStats.sold}</p>
          <p className="text-sm text-muted-foreground">Sold</p>
        </div>
        <div className="bg-warning/10 border border-warning/30 rounded-xl p-4 text-center">
          <p className="text-2xl font-bold text-warning-ink">{stallStats.reserved}</p>
          <p className="text-sm text-muted-foreground">Reserved</p>
        </div>
        <div className="bg-primary/10 border border-primary/30 rounded-xl p-4 text-center">
          <p className="text-2xl font-bold text-primary">{stallStats.available}</p>
          <p className="text-sm text-muted-foreground">Available</p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            aria-label="Search stalls"
            placeholder="Search stalls..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select value={exhibitionFilter} onValueChange={setExhibitionFilter}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Exhibition">
            <Filter className="w-4 h-4 mr-2" />
            <SelectValue placeholder="Exhibition" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All exhibitions</SelectItem>
            {exhibitions.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-36" aria-label="Status">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All status</SelectItem>
            <SelectItem value="sold">Sold</SelectItem>
            <SelectItem value="reserved">Reserved</SelectItem>
            <SelectItem value="available">Available</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {canManage && layoutZones.length > 0 && (
        <div className="bg-card border border-border rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold flex items-center gap-2">
              <Layers className="w-5 h-5 text-primary" />
              Zones
            </h3>
            <p className="text-xs text-muted-foreground">Select a zone, then set its price in one go.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {layoutZones.map((z) => (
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

      {canManage && selectedStalls.length > 0 && selectionExhibitionId && (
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

      <div className="bg-card border border-border rounded-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold flex items-center gap-2">
            <Grid3X3 className="w-5 h-5 text-primary" />
            Stall Layout
          </h3>
          <p className="text-sm text-muted-foreground">{layoutExhibitionName}</p>
        </div>
        <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
          {layoutStalls.map((stall) => (
            <div
              key={stall.id}
              className={`aspect-square rounded-lg p-3 border-2 transition-all ${
                stall.status === "sold"
                  ? "bg-success/10 border-success/30"
                  : stall.status === "reserved"
                  ? "bg-warning/10 border-warning/30"
                  : "bg-card border-border hover:border-primary/50"
              }`}
            >
              <p className="font-mono font-bold text-sm">{stall.code ?? stall.id.slice(0, 6)}</p>
              <p className="text-xs text-muted-foreground mt-1">{stall.size}</p>
              {stall.buyerName && <p className="text-xs truncate mt-2 font-medium">{stall.buyerName}</p>}
            </div>
          ))}
          {layoutStalls.length === 0 && (
            <p className="col-span-full text-sm text-muted-foreground text-center py-6">No stalls configured.</p>
          )}
        </div>
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
        <StackTable className="w-full">
          <thead className="bg-secondary/50">
            <tr>
              {canManage && (
                <th className="w-10 p-4">
                  <Checkbox
                    aria-label="Select all stalls in this list"
                    checked={allFilteredSelected}
                    disabled={!canSelectAll}
                    title={canSelectAll ? "Select all listed stalls" : "Filter to one exhibition to select all"}
                    onCheckedChange={(checked) => (checked ? selectMany(filteredStalls.map((s) => s.id)) : clearSelection())}
                  />
                </th>
              )}
              <th className="text-left p-4 text-sm font-medium">Stall ID</th>
              <th className="text-left p-4 text-sm font-medium">Exhibition</th>
              <th className="text-left p-4 text-sm font-medium">Type</th>
              <th className="text-left p-4 text-sm font-medium">Zone</th>
              <th className="text-left p-4 text-sm font-medium">Size</th>
              <th className="text-left p-4 text-sm font-medium">Price</th>
              <th className="text-left p-4 text-sm font-medium">Buyer</th>
              <th className="text-left p-4 text-sm font-medium">Status</th>
              {canManage && <th className="text-right p-4 text-sm font-medium">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filteredStalls.map((stall) => (
              <tr key={stall.id} className="hover:bg-secondary/30">
                {canManage && (
                  <td className="p-4">
                    <Checkbox
                      aria-label={`Select stall ${stall.code ?? stall.id.slice(0, 6)}`}
                      checked={selected.has(stall.id)}
                      disabled={!!selectionExhibitionId && selectionExhibitionId !== stall.exhibitionId}
                      title={selectionExhibitionId && selectionExhibitionId !== stall.exhibitionId ? "Bulk actions cover one exhibition at a time" : undefined}
                      onCheckedChange={(checked) => toggleSelected(stall, checked === true)}
                    />
                  </td>
                )}
                <td className="p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded bg-primary/10 flex items-center justify-center">
                      <Store className="w-4 h-4 text-primary" />
                    </div>
                    <span className="font-mono font-medium">{stall.code ?? stall.id.slice(0, 6)}</span>
                  </div>
                </td>
                <td className="p-4 text-muted-foreground">{stall.exhibitionName}</td>
                <td className="p-4">{stall.stallType}</td>
                <td className="p-4 text-muted-foreground">{stall.zone || "—"}</td>
                <td className="p-4">{stall.size}</td>
                <td className="p-4 font-medium">{formatCurrency(Number(stall.price))}</td>
                <td className="p-4 text-muted-foreground">{stall.buyerName || "—"}</td>
                <td className="p-4">
                  <div className="flex flex-col items-start gap-1">
                    <StatusBadge status={stall.status} />
                    {stall.status === "available" && stall.holdActive && (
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
                        aria-label={`${stall.holdActive ? "Change or release hold on" : "Hold"} stall ${stall.code ?? stall.id.slice(0, 6)}`}
                        title={stall.status === "available" ? (stall.holdActive ? "Change or release the hold" : "Hold for an exhibitor") : "Only available stalls can be held"}
                        disabled={stall.status !== "available"}
                        onClick={() => setHoldTarget(stall)}
                      >
                        <Lock className={`w-4 h-4 ${stall.holdActive ? "text-warning-ink" : ""}`} />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={`Edit stall ${stall.code ?? stall.id.slice(0, 6)}`} onClick={() => openEdit(stall)}>
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete stall ${stall.code ?? stall.id.slice(0, 6)}`}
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
                <td colSpan={canManage ? 10 : 8} className="p-6 text-center text-muted-foreground">
                  {allStalls.length === 0 && canManage ? "No stalls yet. Use Add Stall to create your first one." : "No stalls found."}
                </td>
              </tr>
            )}
          </tbody>
        </StackTable>
      </div>

      {canManage && layoutExhibitionId && (
        <ExhibitionAddOnsDialog
          open={addOnsOpen}
          onOpenChange={setAddOnsOpen}
          exhibitionId={layoutExhibitionId}
          exhibitionName={layoutExhibitionName}
        />
      )}

      <StallFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        exhibitions={exhibitions}
        defaultExhibitionId={layoutExhibitionId}
        stall={editingStall}
        zones={zoneNames}
      />

      <HoldStallDialog stall={holdTarget} onClose={() => setHoldTarget(null)} />

      <BulkEditDialog
        mode={bulkMode}
        onClose={() => setBulkMode(null)}
        exhibitionId={selectionExhibitionId ?? ""}
        stallIds={selectedStalls.map((s) => s.id)}
        zones={zoneNames}
        onDone={clearSelection}
      />
      <BulkDeleteDialog
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        exhibitionId={selectionExhibitionId ?? ""}
        stallIds={selectedStalls.map((s) => s.id)}
        onDone={clearSelection}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && !deleteStall.isPending && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete stall {deleteTarget?.code ?? deleteTarget?.id.slice(0, 6)}?</AlertDialogTitle>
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
