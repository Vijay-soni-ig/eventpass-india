import { StackTable } from "@/components/ui/stack-table";
import { PhoneList } from "@/components/ui/phone-list";
import { useIsMobile } from "@/hooks/use-mobile";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Banknote, ChevronLeft, ChevronRight, CreditCard, Download, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ReportLimitsNote } from "@/components/organizer/ReportLimitsNote";
import { withReportLimits } from "@/lib/reportPeriod";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import { cn, formatCurrency } from "@/lib/utils";
import { pageBounds, visitorEventFromParams } from "@/lib/visitorList";
import { PAYMENT_TYPE_LABEL, PAYMENT_VIEWS, canOfferRefund, paymentQuery, paymentStatusMeta, type PaymentRow, type PaymentView } from "@/lib/paymentList";
import { PAYMENT_LIMITS, useOrganizerPaymentsOverview } from "@/hooks/organizer/useOrganizerPayments";
import { RefundDialog } from "@/components/organizer/payments/RefundDialog";
import { DirectPaymentsAwaiting } from "@/components/organizer/payments/DirectPaymentsAwaiting";
import { PaymentDisputesAwaiting } from "@/components/organizer/payments/PaymentDisputesAwaiting";
import { RefundRequestsAwaiting } from "@/components/organizer/payments/RefundRequestsAwaiting";
import { PayoutsPanel } from "@/components/organizer/PayoutsPanel";

/**
 * Every payment taken for the organizer's events: ticket orders, older
 * exhibition ticket bookings and stall bookings, one page at a time. Filters,
 * counts, money totals and the export all come from the server.
 */
export default function OrganizerPayments() {
  const phone = useIsMobile();
  const { user } = useAuth();
  const canManage = hasOrganizerPermission(user?.roles, "payment:manage");
  const [searchParams, setSearchParams] = useSearchParams();
  const event = visitorEventFromParams(searchParams);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<PaymentView>("all");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [refundTarget, setRefundTarget] = useState<{ paymentId: string; allowPartialRefund: boolean } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => setPage(1), [search, event, view, searchParams]);

  const { data, isLoading, isError, refetch } = useOrganizerPaymentsOverview({ event, view, search, page }, searchParams);

  const setEvent = (value: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete("exhibitionId");
    if (value === "all") next.delete("event");
    else next.set("event", value);
    setSearchParams(next, { replace: true });
  };

  const total = data?.total ?? 0;
  const bounds = pageBounds(data?.page ?? 1, data?.pageSize ?? 25, total);
  const showEventColumn = event === "all";
  const nothingYet = data?.counts.all === 0 && event === "all";

  const refundAction = (row: PaymentRow) =>
    canManage && canOfferRefund(row) ? (
      <Button size="sm" variant="outline" onClick={() => setRefundTarget({ paymentId: row.paymentId!, allowPartialRefund: row.allowPartialRefund })}>
        Refund
      </Button>
    ) : canManage && !row.canRefund && Number(row.amount) > 0 && (row.status === "paid" || row.status === "partially_refunded") ? (
      <span className="text-xs text-muted-foreground">Some tickets used · refund others from Visitors</span>
    ) : null;

  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await api.download(`/api/organizer/payments/overview/export${withReportLimits(paymentQuery({ event, view, search }), searchParams, PAYMENT_LIMITS)}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `payments-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${total} payment${total === 1 ? "" : "s"}.`);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Failed to export payments");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        description="Ticket orders, exhibition tickets and stall payments across your events"
        actions={
          <>
            <Button asChild variant="outline"><Link to="/organizer/counter"><Banknote className="mr-2 h-4 w-4" aria-hidden="true" />Counter sales</Link></Button>
            <Button variant="outline" onClick={handleExport} disabled={exporting || total === 0} title={total === 0 ? "No payments to export" : "Export the payments in this list"}>
              <Download className="mr-2 h-4 w-4" />
              {exporting ? "Exporting..." : "Export"}
            </Button>
          </>
        }
      />

      <PayoutsPanel />

      <DirectPaymentsAwaiting canManage={canManage} />
      <PaymentDisputesAwaiting />
      <RefundRequestsAwaiting canManage={canManage} />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search payments by name, event, item or reference" placeholder="Search by name, event, item or reference..." className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </div>
        <Select value={event} onValueChange={setEvent}>
          <SelectTrigger aria-label="Filter by event" className="sm:w-72">
            <SelectValue placeholder="All events" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All events</SelectItem>
            {(data?.events ?? []).map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.name}
                {option.kind === "exhibition" ? " (exhibition)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <ReportLimitsNote what={searchParams.get("type") === "stall" ? "stall payments" : searchParams.get("type") === "order" ? "ticket payments" : "payments"} />

      {isLoading ? (
        <LoadingState label="Loading payments..." />
      ) : isError || !data ? (
        <ErrorState description="Could not load payments." onRetry={() => refetch()} />
      ) : (
        <>
          <div>
            <div role="group" aria-label="Filter by payment status" className="count-row grid grid-cols-2 gap-3 lg:grid-cols-4">
              {PAYMENT_VIEWS.map((tile) => (
                <button
                  key={tile.value}
                  type="button"
                  aria-pressed={view === tile.value}
                  onClick={() => setView(tile.value)}
                  className={cn(
                    "rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:border-primary/50",
                    view === tile.value ? "border-primary ring-1 ring-primary" : "border-border"
                  )}
                >
                  <span className={cn("block text-xl font-bold", tile.tone)}>{data.counts[tile.value]}</span>
                  <span className="block text-sm text-muted-foreground">{tile.label}</span>
                </button>
              ))}
            </div>
            {data.totals.received > 0 && (
              <p className="mt-2 text-sm text-muted-foreground">
                {formatCurrency(data.totals.received)} received · {formatCurrency(data.totals.refunded)} refunded · <span className="font-medium text-foreground">{formatCurrency(data.totals.net)} net</span>
              </p>
            )}
          </div>

          {total === 0 ? (
            <EmptyState
              icon={CreditCard}
              title={nothingYet ? "No payments yet" : "No payments match your filters"}
              description={nothingYet ? "Payments appear here once visitors buy tickets or exhibitors pay for stalls." : undefined}
            />
          ) : (
            <div className="rounded-xl border border-border bg-card overflow-hidden">
              <div className="overflow-x-auto">
                {phone ? (
                  <PhoneList label="Payments" items={data.payments.map((row) => {
                    const status = paymentStatusMeta(row.status);
                    const refunded = Number(row.refundedAmount);
                    return {
                      key: row.key,
                      title: row.who,
                      aside: Number(row.amount) > 0 ? formatCurrency(Number(row.amount)) : "Free",
                      about: showEventColumn ? `${row.what} · ${row.eventName}` : row.what,
                      facts: [formatDateTime(row.createdAt), status.label, refunded > 0 && `${formatCurrency(refunded)} refunded`],
                      action: refundAction(row),
                    };
                  })} />
                ) : (
                  <StackTable className="w-full text-sm">
                    <thead className="bg-secondary/50">
                      <tr className="text-left">
                        <th className="p-4 font-medium">Date</th>
                        <th className="p-4 font-medium">Who</th>
                        {showEventColumn && <th className="p-4 font-medium">Event</th>}
                        <th className="p-4 font-medium">What</th>
                        <th className="p-4 font-medium text-right">Amount</th>
                        <th className="p-4 font-medium">Status</th>
                        <th className="p-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.payments.map((row) => {
                        const status = paymentStatusMeta(row.status);
                        const refunded = Number(row.refundedAmount);
                        return (
                          <tr key={row.key} className="hover:bg-secondary/30">
                            <td className="p-4 whitespace-nowrap text-muted-foreground">{formatDateTime(row.createdAt)}</td>
                            <td className="p-4">
                              <p className="font-medium">{row.who}</p>
                              <p className="text-xs text-muted-foreground">{PAYMENT_TYPE_LABEL[row.type]} · <span className="font-mono">{row.reference}</span></p>
                            </td>
                            {showEventColumn && <td className="p-4 text-muted-foreground">{row.eventName}</td>}
                            <td className="p-4">{row.what}</td>
                            <td className="p-4 text-right whitespace-nowrap">
                              {Number(row.amount) > 0 ? formatCurrency(Number(row.amount)) : "Free"}
                              {refunded > 0 && <p className="text-xs text-muted-foreground">{formatCurrency(refunded)} refunded</p>}
                            </td>
                            <td className="p-4">
                              <StatusBadge status={status.badge} label={status.label} />
                            </td>
                            <td className="p-4 text-right">
                              {refundAction(row)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </StackTable>
                )}
              </div>
              <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-muted-foreground" aria-live="polite">
                  Showing {bounds.from}–{bounds.to} of {total} payments · Page {data.page} of {bounds.totalPages}
                </span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </Button>
                  <Button size="sm" variant="outline" disabled={data.page >= bounds.totalPages} onClick={() => setPage(data.page + 1)}>
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {refundTarget && (
        <RefundDialog
          paymentId={refundTarget.paymentId}
          allowPartialRefund={refundTarget.allowPartialRefund}
          onClose={() => setRefundTarget(null)}
        />
      )}
    </div>
  );
}
