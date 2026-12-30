import { StackTable } from "@/components/ui/stack-table";
import { PhoneList } from "@/components/ui/phone-list";
import { useIsMobile } from "@/hooks/use-mobile";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Search, Users, ArrowRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils";
import { usePlatformVisitorsPage } from "@/hooks/platform/usePlatformAdmin";
import { formatShortDate } from "@/lib/dateFormat";

export default function PlatformVisitors() {
  const phone = useIsMobile();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [suspended, setSuspended] = useState<string>("all");
  const [page, setPage] = useState(1);
  const pageSize = 25;
  // Search after a short pause in typing, not on every key.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => setPage(1), [search, suspended]);
  const { data, isLoading, isError, refetch } = usePlatformVisitorsPage({
    search: search || undefined,
    suspended: suspended !== "all" ? suspended === "true" : undefined,
    page,
    pageSize,
  });
  const visitors = data?.visitors ?? [];
  const total = data?.total ?? 0;
  const currentPage = data?.page ?? 1;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <PageHeader title="Visitors" description="Everyone who has bought at least one ticket" />

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input aria-label="Search visitors by name, email or phone" placeholder="Search by name, email or phone..." className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </div>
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
      </div>

      {isLoading ? (
        <LoadingState label="Loading visitors..." />
      ) : isError ? (
        <ErrorState description="Couldn't load visitors." onRetry={() => refetch()} />
      ) : visitors.length === 0 ? (
        <EmptyState icon={Users} title="No visitors found" />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          {phone ? (
            <PhoneList label="Visitors" items={visitors.map((v) => ({
              key: v.id,
              to: `/platform/visitors/${v.id}`,
              title: v.fullName ?? "No name given",
              aside: v.suspended ? <StatusBadge status="suspended" /> : undefined,
              about: v.email,
              facts: [`${v.ticketsCount} ${v.ticketsCount === 1 ? "ticket" : "tickets"}`, `${formatCurrency(v.totalSpent)} spent`, v.lastPurchase && `last on ${formatShortDate(v.lastPurchase)}`],
            }))} />
          ) : (
            <StackTable className="w-full">
              <thead className="bg-secondary/50">
                <tr>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Name</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Email</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Tickets</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Events</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Check-ins</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Total Spent</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Last Purchase</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Status</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Joined</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visitors.map((v) => (
                  <tr key={v.id} className="hover:bg-secondary/30 transition-colors">
                    <td className="p-3">
                      <Link to={`/platform/visitors/${v.id}`} className="font-medium hover:text-primary">
                        {v.fullName ?? "—"}
                      </Link>
                    </td>
                    <td className="p-3 text-muted-foreground">{v.email}</td>
                    <td className="p-3 text-muted-foreground">{v.ticketsCount}</td>
                    <td className="p-3 text-muted-foreground">{v.exhibitionsCount}</td>
                    <td className="p-3 text-muted-foreground">{v.checkInsCount}</td>
                    <td className="p-3 font-medium">{formatCurrency(v.totalSpent)}</td>
                    <td className="p-3 text-muted-foreground">{v.lastPurchase ? formatShortDate(v.lastPurchase) : "—"}</td>
                    <td className="p-3">
                      <StatusBadge status={v.suspended ? "suspended" : "active"} />
                    </td>
                    <td className="p-3 text-muted-foreground">{formatShortDate(v.createdAt)}</td>
                    <td className="p-3">
                      <Button asChild size="sm" variant="outline">
                        <Link to={`/platform/visitors/${v.id}`}>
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
              Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, total)} of {total.toLocaleString("en-IN")} visitors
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
