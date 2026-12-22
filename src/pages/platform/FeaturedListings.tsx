import { useState } from "react";
import { Link } from "react-router-dom";
import { Star } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { RefundFeaturedDialog } from "@/components/platform/RefundFeaturedDialog";
import { usePlatformFeaturedListings, type FeaturedKindFilter, type FeaturedListingFilter, type PlatformFeaturedListing } from "@/hooks/platform/useFeaturedListings";
import { formatCurrency } from "@/lib/utils";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";
import { featuredListingState } from "@/lib/featuredListingState";

const STATUSES: Array<{ value: FeaturedListingFilter; label: string }> = [
  { value: "all", label: "Any status" },
  { value: "active", label: "Running" },
  { value: "awaiting_payment", label: "Waiting for payment" },
  { value: "not_started", label: "Paid, not started" },
  { value: "ended", label: "Ended" },
  { value: "unpaid", label: "Not paid" },
  { value: "refunded", label: "Refunded" },
];

function dates(l: PlatformFeaturedListing): string {
  const parts = [l.paidAt ? `Paid ${formatDateTime(l.paidAt)}` : `Started ${formatDateTime(l.createdAt)}`];
  if (l.startsAt && l.endsAt) parts.push(`${formatShortDate(l.startsAt)} to ${formatShortDate(l.endsAt)}`);
  if (l.status === "AWAITING_PAYMENT" && l.payBy) parts.push(`pay by ${formatDateTime(l.payBy)}`);
  if (l.refundedAt) parts.push(`refunded ${formatDateTime(l.refundedAt)}`);
  return parts.join(" · ");
}

/** Platform admin: every paid Featured spot (events and exhibitors), with a full refund. */
export default function PlatformFeaturedListings() {
  const [status, setStatus] = useState<FeaturedListingFilter>("all");
  const [kind, setKind] = useState<FeaturedKindFilter>("all");
  const [page, setPage] = useState(1);
  const [refunding, setRefunding] = useState<PlatformFeaturedListing | null>(null);
  const { data, isLoading, isError, refetch, isFetching } = usePlatformFeaturedListings({ status, kind, page });
  const listings = data?.listings ?? [];
  const total = data?.total ?? 0;
  const pageSize = data?.pageSize ?? 25;
  const lastPage = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Featured listings" />
      <PageHeader title="Featured listings" description="Events and exhibitors that paid to show first, with refunds." />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="featured-status" className="text-xs">Status</Label>
            <Select value={status} onValueChange={(v) => { setStatus(v as FeaturedListingFilter); setPage(1); }}>
              <SelectTrigger id="featured-status" className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>{STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="featured-kind" className="text-xs">Type</Label>
            <Select value={kind} onValueChange={(v) => { setKind(v as FeaturedKindFilter); setPage(1); }}>
              <SelectTrigger id="featured-kind" className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Events and exhibitors</SelectItem>
                <SelectItem value="event">Events only</SelectItem>
                <SelectItem value="exhibitor">Exhibitors only</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        {data && <p className="text-sm text-muted-foreground" aria-live="polite">{data.showing} showing now · {formatCurrency(data.collected)} collected</p>}
      </div>

      {data && data.unstarted > 0 && status !== "not_started" && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-warning/10 px-3 py-2 text-sm text-warning-ink">
          <span>{data.unstarted === 1 ? "1 paid listing never started" : `${data.unstarted} paid listings never started`}. The refund starts by itself; check that it went through.</span>
          <Button size="sm" variant="outline" onClick={() => { setStatus("not_started"); setKind("all"); setPage(1); }}>Show</Button>
        </div>
      )}

      {isLoading ? (
        <LoadingState label="Loading Featured listings..." />
      ) : isError ? (
        <ErrorState description="Couldn't load the Featured listings." onRetry={() => refetch()} />
      ) : listings.length === 0 ? (
        <EmptyState icon={Star} title="No Featured listings" description={status === "all" && kind === "all" ? "Nobody has bought a Featured spot yet." : "Nothing matches these filters."} />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {listings.map((l) => {
            const state = featuredListingState(l);
            const name = l.kind === "event" ? l.eventTitle ?? "Event" : l.organizerName ?? "Exhibitor";
            const ownerPath = l.kind === "event" ? `/platform/organizers/${l.organizerId}` : `/platform/exhibitors/${l.exhibitorBusinessId}`;
            return (
              <li key={l.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-4">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-medium">{name}</span>
                    <Badge variant={state.variant}>{state.label}</Badge>
                    {l.lastRefundFailed && <span className="text-xs text-destructive">The last refund failed. Try again.</span>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {l.kind === "event" ? "Event by " : "Exhibitor "}
                    <Link to={ownerPath} className="font-medium text-foreground hover:underline">{l.organizerName ?? "View"}</Link>
                    {" · "}{l.days} days · {formatCurrency(l.amount)}
                  </p>
                  <p className="text-xs text-muted-foreground">{dates(l)}</p>
                </div>
                {l.canRefund && (
                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRefunding(l)} aria-label={`Refund ${name}`}>Refund</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!isLoading && !isError && total > pageSize && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span aria-live="polite">Showing {(page - 1) * pageSize + 1}-{Math.min(page * pageSize, total)} of {total.toLocaleString("en-IN")}{isFetching ? " (updating...)" : ""}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= lastPage} onClick={() => setPage((n) => n + 1)}>Next</Button>
          </div>
        </div>
      )}

      {refunding && <RefundFeaturedDialog listing={refunding} onClose={() => setRefunding(null)} />}
    </div>
  );
}
