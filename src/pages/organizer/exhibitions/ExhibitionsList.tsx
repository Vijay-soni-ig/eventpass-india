import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Archive, Calendar, Copy, Edit3, Repeat, MapPin, MoreHorizontal, Plus, RotateCcw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { EventTypeTabs } from "@/components/organizer/EventTypeTabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { StatusBadge } from "@/components/ui/status-badge";
import { Progress } from "@/components/ui/progress";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { RepeatExhibitionDialog } from "@/components/organizer/RepeatExhibitionDialog";
import {
  useArchiveExhibition,
  useDeleteExhibition,
  useDuplicateExhibition,
  useExhibitionList,
  useRestoreExhibition,
} from "@/hooks/exhibitor/useExhibitions";
import { useAuth } from "@/hooks/useAuth";
import { ApiError } from "@/lib/apiClient";
import { hasOrganizerPermission } from "@/lib/permissions";
import { cn, formatCurrency } from "@/lib/utils";
import {
  EXHIBITION_LIST_PAGE_SIZE,
  EXHIBITION_SORTS,
  visibleViews,
  emptyListMessage,
  exhibitionDates,
  exhibitionPlace,
  isExhibitionListSort,
  isExhibitionListView,
  type ExhibitionListRow,
  type ExhibitionListSort,
  type ExhibitionListView,
} from "@/lib/exhibitionList";

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

export default function ExhibitionsList() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canCreate = hasOrganizerPermission(user?.roles, "exhibition:create");
  const canUpdate = hasOrganizerPermission(user?.roles, "exhibition:update");
  const canDelete = hasOrganizerPermission(user?.roles, "exhibition:delete");
  const confirm = useConfirm();

  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get("view");
  const sortParam = searchParams.get("sort");
  const view: ExhibitionListView = isExhibitionListView(viewParam) ? viewParam : "all";
  const sort: ExhibitionListSort = isExhibitionListSort(sortParam) ? sortParam : "createdAt_desc";
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  // Search once typing pauses, not on every key.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const setParam = (key: "view" | "sort", value: string, fallback: string) => {
    const next = new URLSearchParams(searchParams);
    if (value === fallback) next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const { data, isLoading, isError, refetch } = useExhibitionList({
    view,
    search,
    sort,
    page,
    limit: EXHIBITION_LIST_PAGE_SIZE,
  });
  const deleteExhibition = useDeleteExhibition();
  const duplicateExhibition = useDuplicateExhibition();
  const [repeatRow, setRepeatRow] = useState<ExhibitionListRow | null>(null);
  const archiveExhibition = useArchiveExhibition();
  const restoreExhibition = useRestoreExhibition();

  const rows = data?.exhibitions ?? [];
  const total = data?.total ?? 0;
  const pageSize = data?.pageSize ?? EXHIBITION_LIST_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const busy = deleteExhibition.isPending || archiveExhibition.isPending || restoreExhibition.isPending || duplicateExhibition.isPending;

  // A page emptied by an archive or delete steps back instead of showing "nothing here".
  useEffect(() => {
    if (data && rows.length === 0 && page > 1) setPage((current) => current - 1);
  }, [data, rows.length, page]);

  const archive = (row: ExhibitionListRow) =>
    archiveExhibition.mutate(row.id, {
      onSuccess: () => toast.success("Exhibition archived"),
      onError: (error) => toast.error(errorMessage(error, "Couldn't archive the exhibition")),
    });

  const handleArchive = async (row: ExhibitionListRow) => {
    const ok = await confirm({
      title: `Archive “${row.name}”?`,
      description:
        "It leaves your exhibition list and its public page stops loading. Bookings, orders, payments and exhibitors are kept, and you can restore it from Archived.",
      confirmLabel: "Archive exhibition",
      destructive: true,
    });
    if (ok) archive(row);
  };

  const handleRestore = async (row: ExhibitionListRow) => {
    const ok = await confirm({
      title: `Restore “${row.name}”?`,
      description: "It comes back to your exhibition list. If it was live and public, visitors can see it again straight away.",
      confirmLabel: "Restore exhibition",
    });
    if (!ok) return;
    restoreExhibition.mutate(row.id, {
      onSuccess: () => toast.success("Exhibition restored"),
      onError: (error) => toast.error(errorMessage(error, "Couldn't restore the exhibition")),
    });
  };

  const handleDelete = async (row: ExhibitionListRow) => {
    const ok = await confirm({
      title: `Delete “${row.name}”?`,
      description:
        "It is removed for good, with its ticket types, stalls and floor plan. This can't be undone. An exhibition that has sold anything or has exhibitor applications can only be archived.",
      confirmLabel: "Delete exhibition",
      destructive: true,
    });
    if (!ok) return;
    deleteExhibition.mutate(row.id, {
      onSuccess: () => toast.success("Exhibition deleted"),
      onError: async (error) => {
        if (error instanceof ApiError && error.status === 409 && error.body?.canArchive) {
          const archiveInstead = await confirm({
            title: "Archive it instead?",
            description: error.message,
            confirmLabel: "Archive exhibition",
          });
          if (archiveInstead) archive(row);
          return;
        }
        toast.error(errorMessage(error, "Couldn't delete the exhibition"));
      },
    });
  };

  const handleDuplicate = (row: ExhibitionListRow) =>
    duplicateExhibition.mutate(row.id, {
      onSuccess: (copy) =>
        toast.success(`Copy created as a draft: “${copy.name}”`, {
          action: { label: "Open", onClick: () => navigate(`/organizer/exhibitions/${copy.id}/details`) },
        }),
      onError: (error) => toast.error(errorMessage(error, "Couldn't duplicate the exhibition")),
    });

  const empty = emptyListMessage(view, search.length > 0);
  const tiles = data ? visibleViews(data.counts, view) : [];

  return (
    <div className="space-y-6">
      <EventTypeTabs />
      <PageHeader
        title="Exhibitions"
        description="Every exhibition your organization runs, with what each has sold."
        actions={
          canCreate ? (
            <Button asChild>
              <Link to="/organizer/exhibitions/new">
                <Plus className="mr-2 h-4 w-4" />
                Create exhibition
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search exhibitions"
            className="pl-9"
            placeholder="Search by name, city or venue..."
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </div>
        <Select value={sort} onValueChange={(value) => setParam("sort", value, "createdAt_desc")}>
          <SelectTrigger aria-label="Sort exhibitions" className="w-full sm:w-44">
            <SelectValue placeholder="Sort" />
          </SelectTrigger>
          <SelectContent>
            {EXHIBITION_SORTS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <LoadingState label="Loading exhibitions..." centered />
      ) : isError || !data ? (
        <ErrorState centered description="Couldn't load your exhibitions." onRetry={() => refetch()} />
      ) : (
        <>
          <div
            role="group"
            aria-label="Filter by status"
            className={cn("count-row grid grid-cols-2 gap-3 sm:grid-cols-3", tiles.length > 6 ? "lg:grid-cols-7" : "lg:grid-cols-6")}
          >
            {tiles.map((tile) => (
              <button
                key={tile.value}
                type="button"
                aria-pressed={view === tile.value}
                onClick={() => setParam("view", tile.value, "all")}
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

          {rows.length === 0 ? (
            <EmptyState
              icon={Calendar}
              title={empty.title}
              description={empty.description}
              action={
                canCreate && view === "all" && !search ? (
                  <Button asChild>
                    <Link to="/organizer/exhibitions/new">Create your first exhibition</Link>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="grid gap-4">
                {rows.map((row) => (
                  <ExhibitionCard
                    key={row.id}
                    row={row}
                    showRevenue={data.showRevenue}
                    canCreate={canCreate}
                    canUpdate={canUpdate}
                    canDelete={canDelete}
                    busy={busy}
                    onArchive={() => handleArchive(row)}
                    onRestore={() => handleRestore(row)}
                    onDelete={() => handleDelete(row)}
                    onDuplicate={() => handleDuplicate(row)}
                    onRepeat={() => setRepeatRow(row)}
                  />
                ))}
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  Showing {from}–{Math.min(page * pageSize, total)} of {total} exhibitions · Page {page} of {totalPages}
                </p>
                <div className="flex gap-2">
                  <Button variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
                    Previous
                  </Button>
                  <Button variant="outline" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </>
      )}
      {repeatRow && (<RepeatExhibitionDialog key={repeatRow.id} exhibitionId={repeatRow.id} name={repeatRow.name} startDate={repeatRow.startDate ? repeatRow.startDate.slice(0, 10) : null} open onOpenChange={(open) => { if (!open) setRepeatRow(null); }} />)}
    </div>
  );
}

interface ExhibitionCardProps {
  row: ExhibitionListRow;
  showRevenue: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  busy: boolean;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onRepeat: () => void;
}

function ExhibitionCard({ row, showRevenue, canCreate, canUpdate, canDelete, busy, onArchive, onRestore, onDelete, onDuplicate, onRepeat }: ExhibitionCardProps) {
  const base = `/organizer/exhibitions/${row.id}`;
  const dates = exhibitionDates(row);
  const place = exhibitionPlace(row);
  const isDraft = row.status === "draft";
  // A cancelled exhibition is over: it can be opened, archived or duplicated, not edited.
  const editable = canUpdate && row.status !== "cancelled";
  const bookedShare = row.stalls.total > 0 ? (row.stalls.booked / row.stalls.total) * 100 : 0;
  const hasMenu = !row.archived && (canCreate || canDelete);

  return (
    <article className="rounded-xl border border-border bg-card p-5" aria-label={row.name}>
      <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-semibold">
              {row.archived ? (
                row.name
              ) : (
                <Link to={`${base}/overview`} className="hover:text-primary hover:underline">
                  {row.name}
                </Link>
              )}
            </h2>
            {row.archived ? <StatusBadge status="inactive" label="Archived" /> : <StatusBadge status={row.status} />}
            {row.category && <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-medium">{row.category}</span>}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {place && (
              <span className="flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" />
                {place}
              </span>
            )}
            {dates && <span>{dates}</span>}
            {!place && !dates && <span>No venue or dates yet</span>}
          </div>
          {isDraft && !row.archived && (
            row.missing.length === 0 ? (
              <p className="mt-2 text-xs font-medium text-success-ink">Ready to go live</p>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">Draft — still needs: {row.missing.join(", ")}</p>
            )
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4 xl:w-[34rem]">
          <div>
            <dt className="text-xs text-muted-foreground">Tickets sold</dt>
            <dd className="text-lg font-semibold">{row.ticketsSold.toLocaleString("en-IN")}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Stalls booked</dt>
            {row.stalls.total === 0 ? (
              <dd className="pt-1 text-sm text-muted-foreground">No stalls yet</dd>
            ) : (
              <dd>
                <span className="text-lg font-semibold">{row.stalls.booked}</span>
                <span className="text-sm text-muted-foreground"> / {row.stalls.total}</span>
                <Progress aria-label={`Stalls booked for ${row.name}`} value={bookedShare} className="mt-1 h-1.5" />
                {row.stalls.reserved > 0 && <span className="mt-1 block text-xs text-muted-foreground">{row.stalls.reserved} reserved</span>}
              </dd>
            )}
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Exhibitors</dt>
            <dd>
              <span className="text-lg font-semibold">{row.exhibitors.confirmed}</span>
              {row.exhibitors.toReview > 0 && !row.archived && (
                <Link to={`${base}/applications`} className="block text-xs font-medium text-primary hover:underline">
                  {row.exhibitors.toReview} to review
                </Link>
              )}
            </dd>
          </div>
          {showRevenue && (
            <div>
              <dt className="text-xs text-muted-foreground">Revenue</dt>
              <dd className="text-lg font-semibold">{row.revenue === null ? "—" : formatCurrency(Math.round(row.revenue))}</dd>
            </div>
          )}
        </dl>

        <div className="flex flex-wrap items-center gap-2">
          {row.archived ? (
            canDelete && (
              <Button variant="outline" size="sm" onClick={onRestore} disabled={busy}>
                <RotateCcw className="mr-2 h-4 w-4" />
                Restore
              </Button>
            )
          ) : (
            <>
              <Button variant="outline" size="sm" asChild>
                <Link to={`${base}/overview`}>Open</Link>
              </Button>
              {editable && (
                <Button variant={isDraft ? "default" : "outline"} size="sm" asChild>
                  <Link to={`${base}/details`}>
                    <Edit3 className="mr-2 h-4 w-4" />
                    {isDraft ? "Continue editing" : "Edit"}
                  </Link>
                </Button>
              )}
            </>
          )}
          {hasMenu && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`More actions for ${row.name}`} disabled={busy}>
                  <MoreHorizontal className="h-5 w-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canCreate && (
                  <DropdownMenuItem onClick={onDuplicate}>
                    <Copy className="mr-2 h-4 w-4" />
                    Duplicate
                  </DropdownMenuItem>
                )}
                {canCreate && row.eventId && (
                  <DropdownMenuItem onClick={onRepeat}>
                    <Repeat className="mr-2 h-4 w-4" />
                    Repeat on more dates
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <>
                    {canCreate && <DropdownMenuSeparator />}
                    <DropdownMenuItem onClick={onArchive}>
                      <Archive className="mr-2 h-4 w-4" />
                      Archive
                    </DropdownMenuItem>
                    <DropdownMenuItem className="text-destructive" onClick={onDelete}>
                      <Trash2 className="mr-2 h-4 w-4" />
                      Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    </article>
  );
}
