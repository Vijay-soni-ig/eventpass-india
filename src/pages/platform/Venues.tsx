import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { api } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";

interface Venue { id: string; name: string; city: string | null; state: string | null; address: string | null; status: string; createdAt: string; organizer: { id: string; name: string }; _count: { events: number } }
interface Page { venues: Venue[]; total: number; page: number; pageSize: number }

const LIMIT = 25;

/** Super Admin: every organizer's venues in one list (read-only; organizers edit their own). */
export default function PlatformVenues() {
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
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
      <PageHeader title="Venues" description="All venues organizers have added, with who owns them and how many events use them." />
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
            <li key={v.id} className="p-4 text-sm space-y-0.5">
              <p className="font-medium">{v.name} <span className="text-xs font-normal text-muted-foreground capitalize">({v.status})</span></p>
              <p className="text-xs text-muted-foreground">{[v.address, v.city, v.state].filter(Boolean).join(", ") || "No address"}</p>
              <p className="text-xs text-muted-foreground">{v.organizer.name} · {v._count.events} event{v._count.events === 1 ? "" : "s"} · added {formatShortDate(v.createdAt)}</p>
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
    </div>
  );
}
