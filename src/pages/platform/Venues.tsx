import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MapPin } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";

interface Venue { id: string; name: string; city: string | null; state: string | null; address: string | null; status: string; createdAt: string; organizer: { id: string; name: string }; _count: { events: number } }
interface Page { venues: Venue[]; total: number; page: number; pageSize: number }

const LIMIT = 25;

function EditVenueDialog({ venue, onClose }: { venue: Venue; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ name: venue.name, address: venue.address ?? "", city: venue.city ?? "", state: venue.state ?? "", status: venue.status });
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () => api.patch(`/api/platform/venues/${venue.id}`, { name: form.name.trim(), address: form.address.trim() || null, city: form.city.trim() || null, state: form.state.trim() || null, status: form.status, reason: reason.trim() }),
    onSuccess: () => { toast.success("Venue updated."); queryClient.invalidateQueries({ queryKey: ["platform-venues"] }); onClose(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't update the venue"),
  });
  const field = (id: string, label: string, key: "name" | "address" | "city" | "state") => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Edit {venue.name}</DialogTitle>
          <DialogDescription>Owned by {venue.organizer.name}. Use this to fix a wrong detail or archive a duplicate. The change is recorded.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {field("ve-name", "Name", "name")}
          {field("ve-address", "Address", "address")}
          {field("ve-city", "City", "city")}
          {field("ve-state", "State", "state")}
          <div className="space-y-1.5">
            <Label htmlFor="ve-status">Status</Label>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger id="ve-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
                <SelectItem value="archived">Archived</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ve-reason">Reason</Label>
            <Input id="ve-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this being changed?" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || reason.trim().length < 5 || form.name.trim().length < 2}>{save.isPending ? "Saving..." : "Save changes"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Super Admin: every organizer's venues in one list, with a fix-or-archive edit. */
export default function PlatformVenues() {
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Venue | null>(null);
  const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
  if (status !== "all") params.set("status", status);
  if (search.trim()) params.set("search", search.trim());
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["platform-venues", status, search.trim(), page],
    queryFn: () => api.get<Page>(`/api/platform/venues?${params.toString()}`),
  });
  const lastPage = Math.max(1, Math.ceil((data?.total ?? 0) / LIMIT));

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Venues" />
      <PageHeader title="Venues" description="All venues organizers have added, with who owns them and how many events use them. Edit one to fix a wrong detail or archive a duplicate." />
      <div className="flex flex-wrap items-center gap-3">
        <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
          <SelectTrigger className="w-40" aria-label="Status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
            <SelectItem value="archived">Archived</SelectItem>
          </SelectContent>
        </Select>
        <Input className="w-64" aria-label="Search venues" placeholder="Name, city or address" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      {isLoading ? (
        <LoadingState label="Loading venues..." />
      ) : isError || !data ? (
        <ErrorState description="Couldn't load venues." onRetry={() => refetch()} />
      ) : data.venues.length === 0 ? (
        <EmptyState icon={MapPin} title="No venues found" description="Venues appear here when organizers add them." />
      ) : (
        <ul className="bg-card border border-border rounded-xl divide-y divide-border">
          {data.venues.map((v) => (
            <li key={v.id} className="p-4 text-sm flex items-start justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <p className="font-medium">{v.name} <span className="text-xs font-normal text-muted-foreground capitalize">({v.status})</span></p>
                <p className="text-xs text-muted-foreground">{[v.address, v.city, v.state].filter(Boolean).join(", ") || "No address"}</p>
                <p className="text-xs text-muted-foreground">{v.organizer.name} · {v._count.events} event{v._count.events === 1 ? "" : "s"} · added {formatShortDate(v.createdAt)}</p>
              </div>
              <Button size="sm" variant="outline" aria-label={`Edit ${v.name}`} onClick={() => setEditing(v)}>Edit</Button>
            </li>
          ))}
        </ul>
      )}
      {data && data.total > LIMIT && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span aria-live="polite">Page {page} of {lastPage}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}
      {editing && <EditVenueDialog venue={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
