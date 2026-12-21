import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Mail } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { api } from "@/lib/apiClient";
import { downloadCsv, toCsv } from "@/lib/csv";
import { fetchAllPages } from "@/lib/fetchAllPages";
import { formatShortDate } from "@/lib/dateFormat";

type Signup = { id: string; email: string; name: string | null; role: string; city: string | null; organization: string | null; source: string; createdAt: string };
interface Page { items: Signup[]; total: number; page: number; limit: number; countsByRole: Record<string, number> }

const LIMIT = 50;

/** Super Admin: people who asked for early access on the coming-soon page. */
export default function PlatformEarlyAccess() {
  const [role, setRole] = useState("all");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const roleParam = role === "all" ? "" : `&role=${role}`;
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["platform-early-access", role, page],
    queryFn: () => api.get<Page>(`/api/platform/early-access?page=${page}&limit=${LIMIT}${roleParam}`),
  });
  const total = data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / LIMIT));

  const handleExport = async () => {
    setExporting(true);
    try {
      const { items } = await fetchAllPages<Signup>(async (p) => {
        const res = await api.get<Page>(`/api/platform/early-access?page=${p}&limit=200${roleParam}`);
        return { items: res.items, total: res.total };
      }, 25);
      downloadCsv(`early-access-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(items, [
        { key: "email", label: "Email" }, { key: "name", label: "Name" }, { key: "role", label: "Role" }, { key: "city", label: "City" },
        { key: "organization", label: "Organization" }, { key: "source", label: "Source" }, { key: "createdAt", label: "Signed up" },
      ]));
      toast.success(`Exported ${items.length.toLocaleString("en-IN")} signups`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't export signups");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Early access" />
      <PageHeader
        title="Early access signups"
        description="People who asked to hear first when ExhibitTix opens."
        actions={<Button variant="outline" onClick={handleExport} disabled={exporting || total === 0}><Download className="mr-2 h-4 w-4" aria-hidden="true" />{exporting ? "Exporting..." : "Export CSV"}</Button>}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Select value={role} onValueChange={(v) => { setRole(v); setPage(1); }}>
          <SelectTrigger className="w-44" aria-label="Role"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            <SelectItem value="organizer">Organizers</SelectItem>
            <SelectItem value="exhibitor">Exhibitors</SelectItem>
            <SelectItem value="visitor">Visitors</SelectItem>
          </SelectContent>
        </Select>
        {data && <p className="text-sm text-muted-foreground">{Object.entries(data.countsByRole).map(([r, n]) => `${n} ${r}${n === 1 ? "" : "s"}`).join(" · ") || "No signups yet"}</p>}
      </div>
      {isLoading ? (
        <LoadingState label="Loading signups..." />
      ) : isError || !data ? (
        <ErrorState description="Couldn't load signups." onRetry={() => refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Mail} title="No signups yet" description="They appear here when someone uses the coming-soon form." />
      ) : (
        <ul className="bg-card border border-border rounded-xl divide-y divide-border">
          {data.items.map((s) => (
            <li key={s.id} className="p-4 text-sm space-y-0.5">
              <p className="font-medium break-all">{s.name ? `${s.name} · ` : ""}{s.email}</p>
              <p className="text-xs text-muted-foreground capitalize">{s.role}{s.organization ? ` · ${s.organization}` : ""}{s.city ? ` · ${s.city}` : ""} · {formatShortDate(s.createdAt)}</p>
            </li>
          ))}
        </ul>
      )}
      {!isLoading && !isError && total > LIMIT && (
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
