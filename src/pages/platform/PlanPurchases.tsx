import { useState } from "react";
import { Link } from "react-router-dom";
import { Receipt } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { RefundPlanDialog } from "@/components/platform/RefundPlanDialog";
import { formatCurrency } from "@/lib/utils";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";
import { useAllPlanPurchases, type PlatformPlanPurchase } from "@/hooks/platform/usePlatformAdmin";

const PAGE_SIZE = 25;
const ALL = "all";

/** Super Admin: every organizer's plan purchases and add-on packs in one list, with a full refund action. */
export default function PlatformPlanPurchases() {
  const [kind, setKind] = useState<string>(ALL);
  const [status, setStatus] = useState<string>(ALL);
  const [page, setPage] = useState(1);
  const [refunding, setRefunding] = useState<PlatformPlanPurchase | null>(null);

  const { data, isLoading, isError, refetch, isFetching } = useAllPlanPurchases({
    page,
    kind: kind === ALL ? undefined : (kind as "plan" | "add_on"),
    status: status === ALL ? undefined : status,
  });
  const purchases = data?.purchases ?? [];
  const total = data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const changeFilter = (set: (v: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Purchases" description="Every plan and add-on organizers have bought." />

      {data && (
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <StatCard title="Total received" value={formatCurrency(data.received)} />
          <StatCard title="Total refunded" value={formatCurrency(data.refunded)} />
        </div>
      )}

      <div className="flex flex-wrap gap-4">
        <div className="space-y-1.5">
          <Label className="text-xs">Type</Label>
          <Select value={kind} onValueChange={changeFilter(setKind)}>
            <SelectTrigger className="w-44" aria-label="Purchase type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Plans and add-ons</SelectItem>
              <SelectItem value="plan">Plans only</SelectItem>
              <SelectItem value="add_on">Add-ons only</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Status</Label>
          <Select value={status} onValueChange={changeFilter(setStatus)}>
            <SelectTrigger className="w-40" aria-label="Purchase status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any status</SelectItem>
              <SelectItem value="paid">Paid</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="refunded">Refunded</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <LoadingState label="Loading purchases..." />
      ) : isError ? (
        <ErrorState description="Couldn't load purchases." onRetry={() => refetch()} />
      ) : purchases.length === 0 ? (
        <EmptyState icon={Receipt} title="No purchases" description="Nothing matches these filters yet." />
      ) : (
        <ul className="bg-card border border-border rounded-xl divide-y divide-border">
          {purchases.map((p) => {
            const openRefund = p.refunds.find((r) => r.status === "PROCESSING" || r.status === "REQUESTED");
            return (
              <li key={p.id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-sm">{p.planName}</span>
                    <StatusBadge status={p.status} />
                    {openRefund && <span className="text-xs text-warning-ink">Refund on its way</span>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    <Link to={`/platform/organizers/${p.organizer.id}`} className="font-medium text-foreground hover:underline">{p.organizer.name}</Link>
                    {" · "}{formatCurrency(p.amount)}
                    {p.listPrice !== p.amount && ` (list ${formatCurrency(p.listPrice)})`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {p.paidAt ? `Paid ${formatDateTime(p.paidAt)}` : `Started ${formatDateTime(p.createdAt)}`}
                    {p.periodEnd && p.status === "paid" && ` · covers until ${formatShortDate(p.periodEnd)}`}
                    {p.refundedAt && ` · refunded ${formatDateTime(p.refundedAt)}`}
                  </p>
                </div>
                {p.canRefund && (
                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRefunding(p)} aria-label={`Refund ${p.planName} for ${p.organizer.name}`}>
                    Refund
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!isLoading && !isError && total > 0 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span aria-live="polite">
            Showing {(page - 1) * PAGE_SIZE + 1}-{Math.min(page * PAGE_SIZE, total)} of {total.toLocaleString("en-IN")}
            {isFetching ? " (updating...)" : ""}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= lastPage} onClick={() => setPage((n) => n + 1)}>Next</Button>
          </div>
        </div>
      )}

      {refunding && <RefundPlanDialog purchase={refunding} organizerId={refunding.organizer.id} onClose={() => setRefunding(null)} />}
    </div>
  );
}
