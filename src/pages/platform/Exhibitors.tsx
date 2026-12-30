import { PhoneFilters } from "@/components/ui/phone-filters";
import { StackTable } from "@/components/ui/stack-table";
import { PhoneList } from "@/components/ui/phone-list";
import { useIsMobile } from "@/hooks/use-mobile";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Search, Store, ArrowRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils";
import { usePlatformExhibitorsPage, type PlatformExhibitorFilters } from "@/hooks/platform/usePlatformAdmin";
import { formatShortDate } from "@/lib/dateFormat";

export default function PlatformExhibitors() {
  const phone = useIsMobile();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [kycStatus, setKycStatus] = useState<string>("all");
  const [suspended, setSuspended] = useState<string>("all");
  const [page, setPage] = useState(1);
  const pageSize = 25;
  // Search after a short pause in typing, not on every key.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => setPage(1), [search, kycStatus, suspended]);

  const filters: PlatformExhibitorFilters = {
    search: search || undefined,
    kycStatus: kycStatus !== "all" ? (kycStatus as "pending" | "verified") : undefined,
    suspended: suspended !== "all" ? suspended === "true" : undefined,
    page,
    pageSize,
  };
  const { data, isLoading, isError, refetch } = usePlatformExhibitorsPage(filters);
  const exhibitors = data?.exhibitors ?? [];
  const total = data?.total ?? 0;
  const currentPage = data?.page ?? 1;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <PageHeader title="Exhibitors" description="Every business that takes part in events" />

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input aria-label="Search exhibitors by business or email" placeholder="Search by business or email..." className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </div>
        <PhoneFilters active={suspended !== "all" || kycStatus !== "all"}>
          <Select value={kycStatus} onValueChange={setKycStatus}>
            <SelectTrigger aria-label="Filter by KYC status" className="w-40">
              <SelectValue placeholder="KYC" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All KYC</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="verified">Verified</SelectItem>
            </SelectContent>
          </Select>
          <Select value={suspended} onValueChange={setSuspended}>
            <SelectTrigger aria-label="Filter by status" className="w-40">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All status</SelectItem>
              <SelectItem value="false">Active</SelectItem>
              <SelectItem value="true">Suspended</SelectItem>
            </SelectContent>
          </Select>
        </PhoneFilters>
      </div>

      {isLoading ? (
        <LoadingState label="Loading exhibitors..." />
      ) : isError ? (
        <ErrorState description="Couldn't load exhibitors." onRetry={() => refetch()} />
      ) : exhibitors.length === 0 ? (
        <EmptyState icon={Store} title="No exhibitors match your filters" />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          {phone ? (
            <PhoneList label="Exhibitors" items={exhibitors.map((e) => ({
              key: e.id,
              to: `/platform/exhibitors/${e.id}`,
              title: e.companyName ?? "Unnamed business",
              aside: e.suspended ? <StatusBadge status="suspended" /> : e.kycStatus !== "verified" ? <StatusBadge status={e.kycStatus} label="KYC pending" /> : undefined,
              about: e.owner.fullName ?? e.owner.email,
              facts: [`${e.stallsBooked} ${e.stallsBooked === 1 ? "stall" : "stalls"}`, `${formatCurrency(e.totalPaid)} paid`, e.outstandingAmount > 0 && `${formatCurrency(e.outstandingAmount)} due`],
            }))} />
          ) : (
            <StackTable className="w-full">
              <thead className="bg-secondary/50">
                <tr>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Business</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Owner</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Category</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Participations</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Stalls</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Total Paid</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Outstanding</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">KYC</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Status</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Joined</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {exhibitors.map((e) => (
                  <tr key={e.id} className="hover:bg-secondary/30 transition-colors">
                    <td className="p-3">
                      <Link to={`/platform/exhibitors/${e.id}`} className="font-medium hover:text-primary">
                        {e.companyName ?? "Unnamed business"}
                      </Link>
                    </td>
                    <td className="p-3 text-muted-foreground">{e.owner.fullName ?? e.owner.email}</td>
                    <td className="p-3 text-muted-foreground">{e.businessType ?? "—"}</td>
                    <td className="p-3 text-muted-foreground">{e.participationsCount}</td>
                    <td className="p-3 text-muted-foreground">{e.stallsBooked}</td>
                    <td className="p-3 font-medium">{formatCurrency(e.totalPaid)}</td>
                    <td className="p-3 text-muted-foreground">{e.outstandingAmount > 0 ? formatCurrency(e.outstandingAmount) : "—"}</td>
                    <td className="p-3">
                      <StatusBadge status={e.kycStatus} />
                    </td>
                    <td className="p-3">
                      <StatusBadge status={e.suspended ? "suspended" : "active"} />
                    </td>
                    <td className="p-3 text-muted-foreground">{formatShortDate(e.createdAt)}</td>
                    <td className="p-3">
                      <Button asChild size="sm" variant="outline">
                        <Link to={`/platform/exhibitors/${e.id}`}>
                          View <ArrowRight className="w-3 h-3 ml-1" />
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          )}
          <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground" aria-live="polite">
              Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, total)} of {total.toLocaleString("en-IN")} exhibitors
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</Button>
              <span className="text-sm text-muted-foreground">Page {currentPage} of {totalPages}</span>
              <Button variant="outline" size="sm" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>Next</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
