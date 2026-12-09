import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, Building2, ChevronDown, ChevronUp, MapPin, Pencil, Plus, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/hooks/useAuth";
import { can, hasOrganizerPermission } from "@/lib/permissions";
import { api } from "@/lib/apiClient";
import { VenueDetail } from "./VenueDetail";
import { VenueForm, emptyVenueForm, validateVenueForm, venuePayload, type VenueFormValues } from "@/components/venue/VenueForm";

type Venue = { id: string; name: string; code: string | null; description: string | null; address: string | null; city: string | null; state: string | null; country: string; postalCode: string | null; latitude: number | null; longitude: number | null; status: string };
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
  const organizers = useMemo(() => (user?.roles.organizer ?? []).filter((m) => can(m.role, "venue:manage")), [user]);

  const [tab, setTab] = useState<Tab>("active");
  const [search, setSearch] = useState("");
  const [venues, setVenues] = useState<Venue[]>([]);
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
      const data = await api.get<{ venues: Venue[] }>(`/api/venues?pageSize=100&status=${tab}`);
      setVenues(data.venues);
    } catch (error) {
      setLoadError(true);
      toast.error(error instanceof Error ? error.message : "Failed to load venues");
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return venues;
    return venues.filter((v) => [v.name, v.code, v.city, v.state, v.address].some((x) => x?.toLowerCase().includes(q)));
  }, [venues, search]);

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
      await api.post("/api/venues", venuePayload(createForm, false));
      setCreating(false);
      toast.success("Venue created");
      if (tab !== "active") setTab("active"); else await load();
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
    if (!(await confirm({ title: `Archive ${venue.name}?`, description: "It disappears from venue pickers. Events already linked to it keep their details. You can restore it from the Archived tab.", confirmLabel: "Archive venue", destructive: true }))) return;
    try {
      await api.delete(`/api/venues/${venue.id}`);
      toast.success("Venue archived");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to archive venue");
    }
  };

  const restoreVenue = async (venue: Venue) => {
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
            <Button key={t} role="tab" aria-selected={tab === t} variant={tab === t ? "secondary" : "ghost"} size="sm" onClick={() => setTab(t)}>{t === "active" ? "Active" : "Archived"}</Button>
          ))}
        </div>
        <div className="flex flex-1 items-center justify-end gap-3">
          <div className="relative w-full max-w-xs">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input className="pl-9" aria-label="Search venues" placeholder="Search by name, code or city" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {canManage ? <Button onClick={startCreate} disabled={creating}><Plus className="mr-2 h-4 w-4" />Add venue</Button> : <span className="text-sm text-muted-foreground">Read-only access</span>}
        </div>
      </div>

      {creating && (
        <div className="rounded-xl border bg-card p-5">
          <h2 className="mb-1 font-semibold">Add venue</h2>
          <p className="mb-4 text-sm text-muted-foreground">Enter the real venue address. City accepts any city, so the form is not limited to a preset city list.</p>
          <VenueForm idPrefix="venue" mode="create" value={createForm} onChange={setCreateForm} errors={createErrors} busy={busy} organizers={organizers} onSubmit={() => void createVenue()} onCancel={() => setCreating(false)} />
        </div>
      )}

      {loading ? <LoadingState label="Loading venues..." /> : loadError ? (
        <ErrorState title={"Could not load venues"} description="Venue data could not be loaded. Please try again." onRetry={() => void load()} />
      ) : shown.length === 0 ? (
        <EmptyState icon={Building2} title={search ? "No venues match your search" : tab === "archived" ? "No archived venues" : "No venues yet"} description={search ? "Try a different name, code or city." : tab === "archived" ? "Venues you archive appear here, where you can restore them." : "Create your first reusable venue."} />
      ) : (
        <div className="space-y-4">
          {shown.map((venue) => (
            <section key={venue.id} className="rounded-xl border bg-card p-5" aria-label={venue.name}>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold">{venue.name}{venue.code ? <span className="ml-2 text-sm font-normal text-muted-foreground">{venue.code}</span> : null}</h2>
                  <p className="mt-1 flex items-start gap-1 text-sm text-muted-foreground">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{venue.city || "Location not set"}{venue.state ? `, ${venue.state}` : ""}{venue.country ? `, ${venue.country}` : ""}</span>
                  </p>
                  {venue.address && <p className="mt-1 text-xs text-muted-foreground">{venue.address}{venue.postalCode ? ` · ${venue.postalCode}` : ""}</p>}
                  {venue.description && <p className="mt-1 text-xs text-muted-foreground">{venue.description}</p>}
                </div>
                <div className="flex items-center gap-1">
                  {tab === "active" && (
                    <Button variant="outline" size="sm" aria-expanded={openId === venue.id} onClick={() => setOpenId(openId === venue.id ? null : venue.id)}>
                      {openId === venue.id ? <ChevronUp className="mr-1.5 h-4 w-4" /> : <ChevronDown className="mr-1.5 h-4 w-4" />}Manage spaces
                    </Button>
                  )}
                  {tab === "active" && <Button variant="ghost" size="icon" disabled={!canManage} aria-label={`Edit ${venue.name}`} onClick={() => { setEditingId(venue.id); setEditForm(toForm(venue)); setEditErrors({}); }}><Pencil className="h-4 w-4" /></Button>}
                  {tab === "active"
                    ? <Button variant="ghost" size="icon" disabled={!canManage} aria-label={`Archive ${venue.name}`} onClick={() => void archiveVenue(venue)}><Archive className="h-4 w-4" /></Button>
                    : <Button variant="outline" size="sm" disabled={!canManage} aria-label={`Restore ${venue.name}`} onClick={() => void restoreVenue(venue)}><RotateCcw className="mr-1.5 h-4 w-4" />Restore</Button>}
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
        </div>
      )}
    </div>
  );
}
