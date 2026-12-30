import { PhoneFilters } from "@/components/ui/phone-filters";
import { StackTable } from "@/components/ui/stack-table";
import { PhoneList } from "@/components/ui/phone-list";
import { useIsMobile } from "@/hooks/use-mobile";
import { PageHeader } from "@/components/ui/page-header";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Search, Landmark, ArrowRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { exportOrganizersCsv } from "@/lib/platformExports";
import { usePlatformOrganizersPage, type PlatformOrganizerFilters } from "@/hooks/platform/usePlatformAdmin";
import { formatShortDate } from "@/lib/dateFormat";

export default function PlatformOrganizers() {
  const phone = useIsMobile();
  const [search, setSearch] = useState("");
  const [suspended, setSuspended] = useState<string>("all");
  const [kycStatus, setKycStatus] = useState<string>("all");
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const filters: PlatformOrganizerFilters = {
    search: search || undefined,
    suspended: suspended !== "all" ? suspended === "true" : undefined,
    kycStatus: kycStatus !== "all" ? (kycStatus as "pending" | "verified") : undefined,
    page,
    limit: pageSize,
  };
  const { data, isLoading, isError, refetch } = usePlatformOrganizersPage(filters);
  const [exporting, setExporting] = useState(false);
  const handleExport = async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (filters.search) params.set("search", filters.search);
      if (filters.suspended !== undefined) params.set("suspended", String(filters.suspended));
      if (filters.kycStatus) params.set("kycStatus", filters.kycStatus);
      toast.success(`Exported ${(await exportOrganizersCsv(params)).toLocaleString("en-IN")} organizers`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't export organizers");
    } finally {
      setExporting(false);
    }
  };
  const organizers = data?.organizers ?? [];
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));

  return (
    <div className="space-y-6">
      <PageHeader title="Organizers" description="Every organizer on the platform" actions={<Button variant="outline" onClick={handleExport} disabled={exporting || (data?.total ?? 0) === 0}><Download className="mr-2 h-4 w-4" aria-hidden="true" />{exporting ? "Exporting..." : "Export CSV"}</Button>} />

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input aria-label="Search organizers" placeholder="Search organizers..." className="pl-9" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <PhoneFilters active={suspended !== "all" || kycStatus !== "all"}>
          <Select value={suspended} onValueChange={(value) => { setSuspended(value); setPage(1); }}>
            <SelectTrigger aria-label="Filter by status" className="w-40">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All status</SelectItem>
              <SelectItem value="false">Active</SelectItem>
              <SelectItem value="true">Suspended</SelectItem>
            </SelectContent>
          </Select>
          <Select value={kycStatus} onValueChange={(value) => { setKycStatus(value); setPage(1); }}>
            <SelectTrigger aria-label="Filter by KYC status" className="w-40">
              <SelectValue placeholder="KYC" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All KYC</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="verified">Verified</SelectItem>
            </SelectContent>
          </Select>
        </PhoneFilters>
      </div>

      {isLoading ? (
        <LoadingState label="Loading organizers..." />
      ) : isError ? (
        <ErrorState description="Couldn't load organizers." onRetry={() => refetch()} />
      ) : organizers.length === 0 ? (
        <EmptyState icon={Landmark} title="No organizers found" />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          {phone ? (
            <PhoneList label="Organizers" items={organizers.map((o) => ({
              key: o.id,
              to: `/platform/organizers/${o.id}`,
              title: o.name,
              aside: o.suspended ? <StatusBadge status="suspended" /> : o.kycStatus !== "verified" ? <StatusBadge status={o.kycStatus} label="KYC pending" /> : undefined,
              about: o.contact?.email ? (o.contact.name ?? o.contact.email) : undefined,
              facts: [o.subscription?.planName, `${o._count.exhibitions} ${o._count.exhibitions === 1 ? "event" : "events"}`, `${formatCurrency(Number(o.ticketRevenue ?? 0) + Number(o.stallRevenue ?? 0))} sold`],
            }))} />
          ) : (
            <StackTable className="w-full">
              <thead className="bg-secondary/50">
                <tr>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Organizer</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Primary Contact</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Events</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Exhibitors</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Visitors</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Plan</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Ticket Revenue</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Stall Revenue</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">KYC</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Status</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Joined</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {organizers.map((o) => (
                  <tr key={o.id} className="hover:bg-secondary/30 transition-colors">
                    <td className="p-3">
                      <Link to={`/platform/organizers/${o.id}`} className="font-medium hover:text-primary">
                        {o.name}
                      </Link>
                    </td>
                    <td className="p-3 text-muted-foreground">
                      {o.contact?.email ? (
                        <div>
                          <p className="text-sm">{o.contact.name ?? "—"}</p>
                          <p className="text-xs">{o.contact.email}</p>
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="p-3 text-muted-foreground">{o._count.exhibitions}</td>
                    <td className="p-3 text-muted-foreground">{o.exhibitorsCount ?? 0}</td>
                    <td className="p-3 text-muted-foreground">{o.visitorsCount ?? 0}</td>
                    <td className="p-3 text-muted-foreground">{o.subscription ? o.subscription.planName : "—"}</td>
                    <td className="p-3 font-medium">{formatCurrency(o.ticketRevenue ?? 0)}</td>
                    <td className="p-3 font-medium">{formatCurrency(o.stallRevenue ?? 0)}</td>
                    <td className="p-3">
                      <StatusBadge status={o.kycStatus} />
                    </td>
                    <td className="p-3">
                      <StatusBadge status={o.suspended ? "suspended" : "active"} />
                    </td>
                    <td className="p-3 text-muted-foreground">{formatShortDate(o.createdAt)}</td>
                    <td className="p-3">
                      <Button asChild size="sm" variant="outline">
                        <Link to={`/platform/organizers/${o.id}`}>
                          View <ArrowRight className="w-3 h-3 ml-1" />
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          )}
        </div>
      )}
      {!isLoading && !isError && (data?.total ?? 0) > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, data?.total ?? 0)} of {data?.total ?? 0} organizers
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</Button>
            <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}
