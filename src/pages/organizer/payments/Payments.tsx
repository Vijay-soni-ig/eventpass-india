import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, CreditCard, Download, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { ticketOrderLinesLabel } from "@/lib/ticketOrderLines";
import { formatDateTime } from "@/lib/dateFormat";
import { pageOf } from "@/lib/paging";
import { cn, formatCurrency } from "@/lib/utils";
import { PAYMENT_VIEWS, countPaymentViews, csvCell, paymentStatusMeta, paymentTotals, paymentView, type PaymentView } from "@/lib/paymentList";
import {
  useOrganizerPayments,
  type OrganizerPayment,
  type StallPaymentRow,
  type TicketPaymentRow,
  type EventTicketOrderPaymentRow,
} from "@/hooks/organizer/useOrganizerPayments";
import { RefundDialog } from "@/components/organizer/payments/RefundDialog";
import { DirectPaymentsAwaiting } from "@/components/organizer/payments/DirectPaymentsAwaiting";

const TYPE_LABEL = { order: "Ticket order", ticket: "Exhibition ticket", stall: "Stall" } as const;

type Row = {
  key: string;
  paymentId: string | null;
  type: keyof typeof TYPE_LABEL;
  who: string;
  eventKey: string;
  eventName: string;
  what: string;
  amount: string | number;
  refundedAmount: string | number;
  status: string;
  createdAt: string;
  reference: string;
  allowPartialRefund: boolean;
  canRefund: boolean;
};

/** What to quote when matching a payment with the bank or gateway: the provider's id, else ours. */
const referenceOf = (payment: OrganizerPayment | null, fallback: string) =>
  payment?.providerPaymentId ?? payment?.providerOrderId ?? (payment?.id ?? fallback).slice(0, 8).toUpperCase();

function toRows(
  bookings: StallPaymentRow[],
  ticketBookings: TicketPaymentRow[],
  eventTicketOrders: EventTicketOrderPaymentRow[],
): Row[] {
  const stallRows: Row[] = bookings.map((b) => ({
    key: `stall-${b.id}`,
    paymentId: b.payment?.id ?? null,
    type: "stall",
    who: b.exhibitionExhibitor?.business.companyName ?? "—",
    eventKey: `exhibition:${b.exhibition.id}`,
    eventName: b.exhibition.name,
    what: b.stall?.code ? `Stall ${b.stall.code}` : "Stall",
    amount: b.payment?.amount ?? b.amountPaid,
    refundedAmount: b.payment?.refundedAmount ?? 0,
    status: b.payment?.status ?? b.paymentStatus,
    createdAt: b.createdAt,
    reference: referenceOf(b.payment, b.id),
    allowPartialRefund: true,
    canRefund: true,
  }));
  const ticketRows: Row[] = ticketBookings.map((b) => ({
    key: `ticket-${b.id}`,
    paymentId: b.payment?.id ?? null,
    type: "ticket",
    who: b.attendeeName ?? b.attendeeEmail ?? "—",
    eventKey: `exhibition:${b.exhibition.id}`,
    eventName: b.exhibition.name,
    what: b.ticketType?.name ?? "Ticket",
    amount: b.payment?.amount ?? b.amountPaid,
    refundedAmount: b.payment?.refundedAmount ?? 0,
    status: b.payment?.status ?? b.paymentStatus,
    createdAt: b.createdAt,
    reference: referenceOf(b.payment, b.id),
    allowPartialRefund: true,
    // The server refuses to refund a checked-in ticket; don't offer it.
    canRefund: !b.checkInStatus,
  }));
  const eventTicketRows: Row[] = eventTicketOrders.map((order) => ({
    key: `order-${order.id}`,
    paymentId: order.payment?.id ?? order.paymentId,
    type: "order",
    who: order.reservations[0]?.attendeeName || order.reservations[0]?.attendeeEmail || "—",
    eventKey: order.event.exhibition ? `exhibition:${order.event.exhibition.id}` : `event:${order.event.id}`,
    eventName: order.event.exhibition?.name ?? order.event.title,
    what: (ticketOrderLinesLabel(order.reservations.map((line) => ({ name: line.eventTicketType.name, quantity: line.quantity }))) || `${order.quantity} tickets`)
      + (order.payment?.provider === "organizer_direct" ? " · paid to your UPI" : ""),
    amount: order.payment?.amount ?? order.totalAmount,
    refundedAmount: order.payment?.refundedAmount ?? 0,
    status: order.payment?.status ?? order.status.toLowerCase(),
    createdAt: order.createdAt,
    reference: referenceOf(order.payment, order.id),
    allowPartialRefund: false,
    canRefund: !order.tickets.some((ticket) => ticket.status === "USED"),
  }));
  return [...eventTicketRows, ...ticketRows, ...stallRows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export default function OrganizerPayments() {
  const { user } = useAuth();
  const canManage = hasOrganizerPermission(user?.roles, "payment:manage");
  const { data, isLoading, isError, refetch } = useOrganizerPayments();
  const [search, setSearch] = useState("");
  const [event, setEvent] = useState("all");
  const [view, setView] = useState<PaymentView>("all");
  const [page, setPage] = useState(1);
  const [refundTarget, setRefundTarget] = useState<{ paymentId: string; allowPartialRefund: boolean } | null>(null);

  useEffect(() => setPage(1), [search, event, view]);

  const rows = useMemo(
    () => (data ? toRows(data.bookings, data.ticketBookings, data.eventTicketOrders ?? []) : []),
    [data],
  );
  const events = useMemo(
    () => Array.from(new Map(rows.map((row) => [row.eventKey, row.eventName])).entries()).sort((a, b) => a[1].localeCompare(b[1])),
    [rows],
  );
  const eventRows = useMemo(() => rows.filter((row) => event === "all" || row.eventKey === event), [rows, event]);
  const filteredRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return eventRows.filter((row) => {
      if (view !== "all" && paymentView(row.status) !== view) return false;
      if (term && ![row.who, row.eventName, row.what, row.reference].some((value) => value.toLowerCase().includes(term))) return false;
      return true;
    });
  }, [eventRows, search, view]);
  const counts = useMemo(() => countPaymentViews(eventRows), [eventRows]);
  const totals = useMemo(() => paymentTotals(eventRows), [eventRows]);
  const pageData = pageOf(filteredRows, page);
  const showEventColumn = event === "all";

  const handleExport = () => {
    if (!filteredRows.length) return;
    const header = ["Date", "Type", "Who", "Event", "What", "Amount", "Refunded", "Status", "Reference"];
    const lines = filteredRows.map((row) => [
      new Date(row.createdAt).toISOString(),
      TYPE_LABEL[row.type],
      row.who,
      row.eventName,
      row.what,
      Number(row.amount).toFixed(2),
      Number(row.refundedAmount).toFixed(2),
      paymentStatusMeta(row.status).label,
      row.reference,
    ]);
    const csv = String.fromCharCode(0xfeff) + [header, ...lines].map((line) => line.map(csvCell).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `payments-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredRows.length} payment${filteredRows.length === 1 ? "" : "s"}.`);
  };

  if (isLoading) return <LoadingState label="Loading payments..." />;
  if (isError) return <ErrorState description="Could not load payments." onRetry={refetch} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        description="Ticket orders, exhibition tickets and stall payments across your events"
        actions={
          <Button variant="outline" onClick={handleExport} disabled={filteredRows.length === 0} title={filteredRows.length === 0 ? "No payments to export" : "Export the payments in this list"}>
            <Download className="mr-2 h-4 w-4" />
            Export
          </Button>
        }
      />

      <DirectPaymentsAwaiting canManage={canManage} />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search payments by name, event, item or reference" placeholder="Search by name, event, item or reference..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={event} onValueChange={setEvent}>
          <SelectTrigger aria-label="Filter by event" className="sm:w-72">
            <SelectValue placeholder="All events" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All events</SelectItem>
            {events.map(([key, name]) => (
              <SelectItem key={key} value={key}>{name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div>
        <div role="group" aria-label="Filter by payment status" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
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
              <span className={cn("block text-xl font-bold", tile.tone)}>{counts[tile.value]}</span>
              <span className="block text-sm text-muted-foreground">{tile.label}</span>
            </button>
          ))}
        </div>
        {totals.received > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            {formatCurrency(totals.received)} received · {formatCurrency(totals.refunded)} refunded · <span className="font-medium text-foreground">{formatCurrency(totals.net)} net</span>
          </p>
        )}
      </div>

      {filteredRows.length === 0 ? (
        <EmptyState
          icon={CreditCard}
          title={rows.length === 0 ? "No payments yet" : "No payments match your filters"}
          description={rows.length === 0 ? "Payments appear here once visitors buy tickets or exhibitors pay for stalls." : undefined}
        />
      ) : (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="overflow-x-auto">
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
                {pageData.items.map((row) => {
                  const status = paymentStatusMeta(row.status);
                  const refunded = Number(row.refundedAmount);
                  return (
                    <tr key={row.key} className="hover:bg-secondary/30">
                      <td className="p-4 whitespace-nowrap text-muted-foreground">{formatDateTime(row.createdAt)}</td>
                      <td className="p-4">
                        <p className="font-medium">{row.who}</p>
                        <p className="text-xs text-muted-foreground">{TYPE_LABEL[row.type]} · <span className="font-mono">{row.reference}</span></p>
                      </td>
                      {showEventColumn && <td className="p-4 text-muted-foreground">{row.eventName}</td>}
                      <td className="p-4">{row.what}</td>
                      <td className="p-4 text-right whitespace-nowrap">
                        {formatCurrency(Number(row.amount))}
                        {refunded > 0 && <p className="text-xs text-muted-foreground">{formatCurrency(refunded)} refunded</p>}
                      </td>
                      <td className="p-4">
                        <StatusBadge status={status.badge} label={status.label} />
                      </td>
                      <td className="p-4 text-right">
                        {canManage && row.canRefund && row.paymentId && Number(row.amount) > 0 && (row.status === "paid" || row.status === "partially_refunded") ? (
                          <Button size="sm" variant="outline" onClick={() => setRefundTarget({ paymentId: row.paymentId!, allowPartialRefund: row.allowPartialRefund })}>
                            Refund
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </StackTable>
          </div>
          <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground" aria-live="polite">
              Showing {pageData.from}–{pageData.to} of {filteredRows.length} payments · Page {pageData.page} of {pageData.totalPages}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={pageData.page <= 1} onClick={() => setPage(pageData.page - 1)}>
                <ChevronLeft className="h-4 w-4" />
                Previous
              </Button>
              <Button size="sm" variant="outline" disabled={pageData.page >= pageData.totalPages} onClick={() => setPage(pageData.page + 1)}>
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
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
