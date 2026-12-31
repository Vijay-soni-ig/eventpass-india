import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Archive, Building2, CalendarDays, ChevronDown, ChevronUp, MapPin, Pencil, Plus, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission, memberCan } from "@/lib/permissions";
import { api } from "@/lib/apiClient";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatShortDate } from "@/lib/dateFormat";
import { VENUE_PAGE_SIZE, archiveVenueWarning, venueListQuery, venuePlace, venueUsageText, type VenueUsage } from "@/lib/venueList";
import { VenueDetail } from "./VenueDetail";
import { VenueForm, emptyVenueForm, validateVenueForm, venuePayload, type VenueFormValues } from "@/components/venue/VenueForm";

type Venue = { id: string; name: string; code: string | null; description: string | null; address: string | null; city: string | null; state: string | null; country: string; postalCode: string | null; latitude: number | null; longitude: number | null; status: string; usage?: VenueUsage };
type VenueListResponse = { venues: Venue[]; total?: number; page?: number; pageSize?: number; counts?: { active: number; archived: number } };
type Tab = "active" | "archived";

const toForm = (v: Venue): VenueFormValues => ({
  name: v.name, code: v.code ?? "", description: v.description ?? "", address: v.address ?? "", city: v.city ?? "", state: v.state ?? "",
  country: v.country || "India", postalCode: v.postalCode ?? "", latitude: v.latitude != null ? String(v.latitude) : "", longitude: v.longitude != null ? String(v.longitude) : "", organizerId: "",
});

export default function VenueManagement() {
  const { user } = useAuth();
  const confirm = useConfirm();
  const canView = hasOrganizerPermission(user?.roles, "venue:view");
  const canManage = hasOrganizerPermission(user?.roles, "venue:manage");
  // Organizations this person can manage venues for; with more than one, the add form asks which.
  const organizers = useMemo(() => (user?.roles.organizer ?? []).filter((m) => memberCan(m, "venue:manage")), [user]);

  const [tab, setTab] = useState<Tab>("active");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<{ active: number; archived: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState<VenueFormValues>(emptyVenueForm());
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<VenueFormValues>(emptyVenueForm());
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await api.get<VenueListResponse>(`/api/venues?${venueListQuery({ tab, search, page })}`);
      setVenues(data.venues);
      setTotal(data.total ?? data.venues.length);
      setCounts(data.counts ?? null);
    } catch (error) {
      setLoadError(true);
      toast.error(error instanceof Error ? error.message : "Failed to load venues");
    } finally {
      setLoading(false);
    }
  }, [tab, search, page]);

  useEffect(() => { void load(); }, [load]);

  // Search once typing pauses, not on every key.
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // A page emptied by an archive or restore steps back instead of showing "nothing here".
  useEffect(() => {
    if (!loading && venues.length === 0 && page > 1) setPage((current) => current - 1);
  }, [loading, venues.length, page]);

  const shown = venues;
  const totalPages = Math.max(1, Math.ceil(total / VENUE_PAGE_SIZE));
  const changeTab = (next: Tab) => { setTab(next); setPage(1); setOpenId(null); setEditingId(null); };

  const startCreate = () => {
    setCreateForm(emptyVenueForm(organizers.length === 1 ? organizers[0].organizerId : ""));
    setCreateErrors({});
    setCreating(true);
  };

  const createVenue = async () => {
    const errors = validateVenueForm(createForm);
    if (organizers.length > 1 && !createForm.organizerId) errors.organizerId = "Choose an organization";
    setCreateErrors(errors);
    if (Object.keys(errors).length > 0) { toast.error(Object.values(errors)[0]); return; }
    setBusy(true);
    try {
      await api.post("/api/venues", venuePayload(createForm, false, organizers.length > 1));
      setCreating(false);
      toast.success("Venue created");
      if (tab !== "active") changeTab("active"); else await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to create venue");
    } finally {
      setBusy(false);
    }
  };

  const saveVenue = async (id: string) => {
    const errors = validateVenueForm(editForm);
    setEditErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    try {
      await api.patch(`/api/venues/${id}`, venuePayload(editForm, true));
      setEditingId(null);
      toast.success("Venue updated");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to update venue");
    } finally {
      setBusy(false);
    }
  };

  const archiveVenue = async (venue: Venue) => {
    if (!(await confirm({ title: `Archive ${venue.name}?`, description: archiveVenueWarning(venue.usage), confirmLabel: "Archive venue", destructive: true }))) return;
    try {
      await api.delete(`/api/venues/${venue.id}`);
      toast.success("Venue archived");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to archive venue");
    }
  };

  const restoreVenue = async (venue: Venue) => {
    if (!(await confirm({ title: `Restore ${venue.name}?`, description: "It comes back to the Active tab and to the venue picker on your event forms.", confirmLabel: "Restore venue" }))) return;
    try {
      await api.post(`/api/venues/${venue.id}/restore`, {});
      toast.success("Venue restored");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to restore venue");
    }
  };

  if (!canView) {
    return <EmptyState icon={Building2} title="Venue management access required" description="Your organizer role does not have permission to manage venues." />;
  }

  return (
    <div className="space-y-6 animate-slide-up">
      <PageHeader title="Venues" description="Manage reusable venues, buildings, floors, zones and spaces for your organization." />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg border p-1" role="tablist" aria-label="Venue status">
          {(["active", "archived"] as const).map((t) => (
            <Button key={t} role="tab" aria-selected={tab === t} variant={tab === t ? "secondary" : "ghost"} size="sm" onClick={() => changeTab(t)}>
              {t === "active" ? "Active" : "Archived"}{counts ? <span className="ml-1.5 text-muted-foreground">{counts[t]}</span> : null}
            </Button>
          ))}
        </div>
        <div className="flex flex-1 flex-wrap items-center justify-end gap-3">
          <div className="relative min-w-[12rem] flex-1 sm:max-w-xs">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input className="pl-9" aria-label="Search venues" placeholder="Search by name, code, city or address" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </div>
          {canManage ? <Button onClick={startCreate} disabled={creating}><Plus className="mr-2 h-4 w-4" />Add venue</Button> : <span className="text-sm text-muted-foreground">Read-only access</span>}
        </div>
      </div>

      {creating && (
        <div className="rounded-xl border bg-card p-5">
          <h2 className="mb-1 font-semibold">Add venue</h2>
          <p className="mb-4 text-sm text-muted-foreground">Enter the venue's full address. You can reuse it for every event you hold there.</p>
          <VenueForm idPrefix="venue" mode="create" value={createForm} onChange={setCreateForm} errors={createErrors} busy={busy} organizers={organizers} onSubmit={() => void createVenue()} onCancel={() => setCreating(false)} />
        </div>
      )}

      {loading ? <LoadingState label="Loading venues..." /> : loadError ? (
        <ErrorState title={"Could not load venues"} description="Venue data could not be loaded. Please try again." onRetry={() => void load()} />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={Building2}
          title={search ? "No venues match your search" : tab === "archived" ? "No archived venues" : "No venues yet"}
          description={search ? "Try a different name, code, city or address." : tab === "archived" ? "Venues you archive appear here, where you can restore them." : "Add a venue once and pick it for every event you hold there."}
          action={!search && tab === "active" && canManage && !creating ? <Button onClick={startCreate}><Plus className="mr-2 h-4 w-4" />Add your first venue</Button> : undefined}
        />
      ) : (
        <div className="space-y-4">
          {shown.map((venue) => (
            <section key={venue.id} className="rounded-xl border bg-card p-5" aria-label={venue.name}>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold">{venue.name}{venue.code ? <span className="ml-2 text-sm font-normal text-muted-foreground">{venue.code}</span> : null}</h2>
                    {venue.status === "inactive" && (
                      <>
                        <StatusBadge status="inactive" label="Inactive" />
                        <span className="text-xs text-muted-foreground">Not shown on public event pages</span>
                      </>
                    )}
                  </div>
                  <p className="mt-1 flex items-start gap-1 text-sm text-muted-foreground">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{venuePlace(venue)}</span>
                  </p>
                  {venue.address && <p className="mt-1 text-xs text-muted-foreground">{venue.address}{venue.postalCode ? ` · ${venue.postalCode}` : ""}</p>}
                  {venue.description && <p className="mt-1 text-xs text-muted-foreground">{venue.description}</p>}
                  {venue.usage && (
                    <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-sm">
                      <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                      <span className={venue.usage.events ? "" : "text-muted-foreground"}>{venueUsageText(venue.usage)}</span>
                      {venue.usage.next && (
                        <span className="text-muted-foreground">
                          · Next:{" "}
                          <Link to={`/organizer/events/${venue.usage.next.id}`} className="font-medium text-primary hover:underline">{venue.usage.next.title}</Link>
                          {venue.usage.next.startDate ? `, ${formatShortDate(venue.usage.next.startDate)}` : ""}
                        </span>
                      )}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {tab === "active" && (
                    <Button variant="outline" size="sm" aria-expanded={openId === venue.id} onClick={() => setOpenId(openId === venue.id ? null : venue.id)}>
                      {openId === venue.id ? <ChevronUp className="mr-1.5 h-4 w-4" /> : <ChevronDown className="mr-1.5 h-4 w-4" />}Manage spaces
                    </Button>
                  )}
                  {tab === "active" && canManage && <Button variant="ghost" size="icon" aria-label={`Edit ${venue.name}`} onClick={() => { setEditingId(venue.id); setEditForm(toForm(venue)); setEditErrors({}); }}><Pencil className="h-4 w-4" /></Button>}
                  {canManage && (tab === "active"
                    ? <Button variant="ghost" size="icon" aria-label={`Archive ${venue.name}`} onClick={() => void archiveVenue(venue)}><Archive className="h-4 w-4" /></Button>
                    : <Button variant="outline" size="sm" aria-label={`Restore ${venue.name}`} onClick={() => void restoreVenue(venue)}><RotateCcw className="mr-1.5 h-4 w-4" />Restore</Button>)}
                </div>
              </div>
              {editingId === venue.id && (
                <div className="mt-4">
                  <h3 className="mb-2 font-medium">Edit venue details</h3>
                  <VenueForm idPrefix={`venue-${venue.id}`} mode="edit" value={editForm} onChange={setEditForm} errors={editErrors} busy={busy} onSubmit={() => void saveVenue(venue.id)} onCancel={() => setEditingId(null)} />
                </div>
              )}
              {tab === "active" && openId === venue.id && <VenueDetail venueId={venue.id} canManage={canManage} />}
            </section>
          ))}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Showing {(page - 1) * VENUE_PAGE_SIZE + 1}–{Math.min(page * VENUE_PAGE_SIZE, total)} of {total} {total === 1 ? "venue" : "venues"} · Page {page} of {totalPages}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
              <Button variant="outline" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
