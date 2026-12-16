import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Archive, MapPin, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { useEvent } from "@/hooks/useEvents";
import { api } from "@/lib/apiClient";
import UniversalEventWorkspaceNav from "@/components/organizer/events/UniversalEventWorkspaceNav";
import { EventPageHeader } from "@/components/organizer/events/EventWorkspaceHeader";
import type { Building } from "@/pages/organizer/venues/Hierarchy";

type Scope = "venue" | "building" | "floor" | "zone" | "space";
type Allocation = { id: string; scopeType: Scope; label: string | null; buildingId: string | null; floorId: string | null; zoneId: string | null; spaceId: string | null; status: string };
type VenueTree = { id: string; name: string; city: string | null; buildings: Building[] };

const SCOPES: Array<{ value: Scope; label: string }> = [
  { value: "venue", label: "Whole venue" }, { value: "building", label: "A building" }, { value: "floor", label: "A floor" }, { value: "zone", label: "A zone" }, { value: "space", label: "A space" },
];

/** Which parts of the event's venue the event uses (a hall, a floor, the whole site). Feeds conflict checks and the venue map on the public page. */
export default function EventVenueAllocations() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const confirm = useConfirm();
  const { data: event, isLoading, isError, refetch } = useEvent(id);
  const canEdit = hasOrganizerPermission(user?.roles, "event:update");
  const venueId = event?.venueId ?? null;

  const [venue, setVenue] = useState<VenueTree | null>(null);
  const [allocations, setAllocations] = useState<Allocation[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState<Scope>("venue");
  const [target, setTarget] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id || !venueId) return;
    setFailed(false);
    try {
      const [v, a] = await Promise.all([
        api.get<{ venue: VenueTree }>(`/api/venues/${venueId}`),
        api.get<{ allocations: Allocation[] }>(`/api/events/${id}/venue-allocations`),
      ]);
      setVenue(v.venue);
      setAllocations(a.allocations);
    } catch { setFailed(true); }
  }, [id, venueId]);
  useEffect(() => { void load(); }, [load]);

  // Every place in the venue, by the name a person would recognise, for the chosen scope.
  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of venue?.buildings ?? []) {
      if (b.status === "archived") continue;
      m.set(b.id, b.name);
      for (const f of b.floors) {
        if (f.status === "archived") continue;
        m.set(f.id, `${b.name} / ${f.name}`);
        for (const z of f.zones) {
          m.set(z.id, `${b.name} / ${f.name} / ${z.name}`);
          for (const s of z.spaces) m.set(s.id, `${b.name} / ${f.name} / ${z.name} / ${s.name}`);
        }
      }
    }
    return m;
  }, [venue]);

  const options = useMemo(() => {
    const out: Array<{ value: string; label: string }> = [];
    for (const b of venue?.buildings ?? []) {
      if (b.status === "archived") continue;
      if (scope === "building") out.push({ value: b.id, label: b.name });
      for (const f of b.floors) {
        if (f.status === "archived") continue;
        if (scope === "floor") out.push({ value: f.id, label: names.get(f.id) ?? f.name });
        for (const z of f.zones) {
          if (scope === "zone") out.push({ value: z.id, label: names.get(z.id) ?? z.name });
          if (scope === "space") for (const s of z.spaces) out.push({ value: s.id, label: names.get(s.id) ?? s.name });
        }
      }
    }
    return out;
  }, [venue, scope, names]);

  const describe = (a: Allocation) => a.scopeType === "venue" ? "Whole venue" : names.get((a.buildingId ?? a.floorId ?? a.zoneId ?? a.spaceId) as string) ?? `A ${a.scopeType} that is no longer available`;

  const add = async () => {
    if (scope !== "venue" && !target) { toast.error(`Choose the ${scope}`); return; }
    setBusy(true);
    try {
      const key = { building: "buildingId", floor: "floorId", zone: "zoneId", space: "spaceId" }[scope as Exclude<Scope, "venue">];
      await api.post(`/api/events/${id}/venue-allocations`, { scopeType: scope, ...(scope !== "venue" ? { [key]: target } : {}), ...(label.trim() ? { label: label.trim() } : {}) });
      toast.success("Venue space added to the event");
      setTarget(""); setLabel("");
      await load();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not add the venue space"); }
    finally { setBusy(false); }
  };

  const remove = async (a: Allocation) => {
    if (!(await confirm({ title: `Remove ${describe(a)}?`, description: "The event no longer reserves this part of the venue. You can add it again later.", confirmLabel: "Remove", destructive: true }))) return;
    try { await api.delete(`/api/events/${id}/venue-allocations/${a.id}`); toast.success("Removed"); await load(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not remove it"); }
  };

  if (isLoading) return <LoadingState label="Loading event..." />;
  if (isError || !event) return <ErrorState title="Event not found" description="This event could not be loaded or you do not have access to it." onRetry={() => refetch()} />;

  return (
    <div className="space-y-6 animate-slide-up">
      <EventPageHeader event={event} section="Venue spaces" />
      <UniversalEventWorkspaceNav eventId={event.id} />
      <p className="text-sm text-muted-foreground">Choose which parts of the venue this event uses.</p>
      {!venueId ? (
        <EmptyState icon={MapPin} title="No saved venue yet" description="Pick one of your saved venues in the event settings, then come back to choose the halls, floors or spaces the event uses." action={<Button asChild variant="outline"><Link to={`/organizer/events/${event.id}/edit`}>Open event settings</Link></Button>} />
      ) : failed ? (
        <ErrorState title="Could not load the venue" description="The venue or its allocations could not be loaded. You may not have access to venues." onRetry={() => void load()} />
      ) : !venue || allocations === null ? (
        <LoadingState label="Loading venue..." />
      ) : (
        <>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><MapPin className="h-4 w-4" aria-hidden="true" />{venue.name}{venue.city ? `, ${venue.city}` : ""}</p>
          {canEdit && (
            <div className="rounded-xl border bg-card p-5">
              <h2 className="mb-3 font-semibold">Add a venue space</h2>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="alloc-scope">What part of the venue</Label>
                  <Select value={scope} onValueChange={(v) => { setScope(v as Scope); setTarget(""); }}>
                    <SelectTrigger id="alloc-scope"><SelectValue /></SelectTrigger>
                    <SelectContent>{SCOPES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                {scope !== "venue" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="alloc-target">Which {scope}</Label>
                    <SearchableSelect id="alloc-target" value={target} onValueChange={setTarget} options={options} placeholder={`Choose a ${scope}`} searchPlaceholder={`Search ${scope}s`} emptyText={`This venue has no ${scope} yet. Add it in Venues.`} />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="alloc-label">Note (optional)</Label>
                  <Input id="alloc-label" maxLength={160} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Main stage" />
                </div>
              </div>
              <div className="mt-4 flex justify-end"><Button disabled={busy} onClick={() => void add()}><Plus className="mr-2 h-4 w-4" />Add to event</Button></div>
            </div>
          )}
          {allocations.length === 0 ? (
            <EmptyState icon={MapPin} title="No venue spaces chosen" description="Add the hall, floor or whole venue this event takes over." />
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {allocations.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">{describe(a)}</p>
                    <p className="text-xs text-muted-foreground">{SCOPES.find((s) => s.value === a.scopeType)?.label}{a.label ? ` · ${a.label}` : ""}</p>
                  </div>
                  {canEdit && <Button variant="ghost" size="icon" aria-label={`Remove ${describe(a)}`} onClick={() => void remove(a)}><Archive className="h-4 w-4" /></Button>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
