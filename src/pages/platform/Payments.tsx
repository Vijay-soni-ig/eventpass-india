import { PhoneFilters } from "@/components/ui/phone-filters";
import { StackTable } from "@/components/ui/stack-table";
import { PhoneList } from "@/components/ui/phone-list";
import { useIsMobile } from "@/hooks/use-mobile";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useState } from "react";
import { CreditCard, Download, Search } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toCsv, downloadCsv } from "@/lib/csv";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { RefundPaymentDialog } from "@/components/platform/RefundPaymentDialog";
import { usePlatformPaymentsPage, fetchAllPlatformPayments } from "@/hooks/platform/usePlatformAdmin";
import { formatShortDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/money";

const KIND_LABEL: Record<string, string> = { ticket: "Tickets", stall: "Stall", plan: "Plan", banner: "Banner" };

interface Row {
  id: string;
  amount: string | number;
  currency: string;
  provider: string | null;
  status: string;
  createdAt: string;
  /** What it paid for: tickets (either checkout), a stall, a plan or a banner. Set by the server. */
  kind: "ticket" | "stall" | "plan" | "banner" | null;
  forName: string | null;
}

/** "partially_refunded" reads as "Partially refunded". */
const statusText = (status: string) => { const words = status.replace(/_/g, " "); return words.charAt(0).toUpperCase() + words.slice(1); };

const PAGE_SIZE = 25;
const statusOptions = ["created", "pending", "paid", "failed", "cancelled", "refunded", "partially_refunded"];

export default function PlatformPayments() {
  const phone = useIsMobile();
  const [status, setStatus] = useState<string>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [refunding, setRefunding] = useState<{ paymentId: string; amount: number; label: string } | null>(null);
  const [exporting, setExporting] = useState(false);

  // Debounce typing so each keystroke doesn't hit the API.
  useEffect(() => {
    const handle = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 300);
    return () => clearTimeout(handle);
  }, [searchInput]);

  const filters = {
    status: status !== "all" ? status : undefined,
    search: search || undefined,
    from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
    to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
  };
  const { data, isLoading, isError, refetch, isFetching } = usePlatformPaymentsPage<Row>({ ...filters, page, pageSize: PAGE_SIZE });
  const payments = data?.payments ?? [];
  const total = data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtersActive = Boolean(filters.status || filters.search || from || to);

  const refundButton = (p: Row) =>
    (p.kind === "ticket" || p.kind === "stall") && (p.status === "paid" || p.status === "partially_refunded") && Number(p.amount) > 0 ? (
      <Button size="sm" variant="outline" className="text-destructive" aria-label={`Refund payment for ${p.forName ?? "this booking"}`} onClick={() => setRefunding({ paymentId: p.id, amount: Number(p.amount), label: p.forName ?? "this payment" })}>
        Refund
      </Button>
    ) : null;

  const handleExport = async () => {
    setExporting(true);
    try {
      const rows = await fetchAllPlatformPayments<Row>(filters);
      const csv = toCsv(
        rows.map((p) => ({
          id: p.id,
          exhibition: p.forName ?? "",
          type: p.kind ? KIND_LABEL[p.kind] : "",
          amount: Number(p.amount),
          currency: p.currency,
          provider: p.provider ?? "",
          status: p.status,
          createdAt: p.createdAt,
        })),
        [
          { key: "id", label: "Payment ID" },
          { key: "exhibition", label: "For" },
          { key: "type", label: "Type" },
          { key: "amount", label: "Amount" },
          { key: "currency", label: "Currency" },
          { key: "provider", label: "Provider" },
          { key: "status", label: "Status" },
          { key: "createdAt", label: "Created at" },
        ],
      );
      downloadCsv(`payments-${new Date().toISOString().slice(0, 10)}.csv`, csv);
      toast.success(`Exported ${rows.length.toLocaleString("en-IN")} payments`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't export payments");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Payments" description="Every payment on the platform" />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
      <div className="relative flex-1">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search by event, organizer, payment ID or gateway reference"
          aria-label="Search payments"
          className="pl-9"
        />
      </div>
      <PhoneFilters active={!!from || !!to || status !== "all"}>
      <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} aria-label="From date" className="lg:w-40" />
      <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} aria-label="To date" className="lg:w-40" />
      <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}>
        <SelectTrigger className="w-full sm:w-48" aria-label="Status">
          <SelectValue placeholder="Status" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All status</SelectItem>
          {statusOptions.map((s) => (
            <SelectItem key={s} value={s}>
              {statusText(s)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="outline" onClick={handleExport} disabled={exporting || total === 0}>
        <Download className="mr-2 h-4 w-4" aria-hidden="true" />{exporting ? "Exporting..." : "Export CSV"}
      </Button>
      </PhoneFilters>
      </div>

      {isLoading ? (
        <LoadingState label="Loading payments..." />
      ) : isError ? (
        <ErrorState description="Couldn't load payments." onRetry={() => refetch()} />
      ) : payments.length === 0 ? (
        <EmptyState icon={CreditCard} title={filtersActive ? "No payments match these filters" : "No payments found"} />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          {phone ? (
            <PhoneList label="Payments" items={payments.map((p) => ({
              key: p.id,
              title: p.forName ?? "Payment",
              aside: formatMoney(p.amount, { currency: p.currency }),
              about: p.kind ? KIND_LABEL[p.kind] : undefined,
              facts: [formatShortDate(p.createdAt), statusText(p.status)],
              action: refundButton(p),
            }))} />
          ) : (
            <StackTable className="w-full">
              <thead className="bg-secondary/50">
                <tr>
                  <th className="text-left p-4 text-sm font-medium">For</th>
                  <th className="text-left p-4 text-sm font-medium">Type</th>
                  <th className="text-left p-4 text-sm font-medium">Amount</th>
                  <th className="text-left p-4 text-sm font-medium">Provider</th>
                  <th className="text-left p-4 text-sm font-medium">Status</th>
                  <th className="text-left p-4 text-sm font-medium">Date</th>
                  <th className="text-left p-4 text-sm font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {payments.map((p) => (
                  <tr key={p.id} className="hover:bg-secondary/30">
                    <td className="p-4 font-medium">
                      {p.forName ?? "—"}
                    </td>
                    <td className="p-4 text-muted-foreground">{p.kind ? KIND_LABEL[p.kind] : "—"}</td>
                    <td className="p-4">
                      {formatMoney(p.amount, { currency: p.currency })}
                    </td>
                    <td className="p-4 text-muted-foreground capitalize">{p.provider ?? "—"}</td>
                    <td className="p-4">
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="p-4 text-muted-foreground">{formatShortDate(p.createdAt)}</td>
                    <td className="p-4">
                      {refundButton(p)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          )}
        </div>
      )}

      {!isLoading && !isError && total > 0 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span aria-live="polite">
            Showing {(page - 1) * PAGE_SIZE + 1}-{Math.min(page * PAGE_SIZE, total)} of {total.toLocaleString("en-IN")}
            {isFetching ? " (updating...)" : ""}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}
      {refunding && <RefundPaymentDialog {...refunding} onClose={() => setRefunding(null)} />}
    </div>
  );
}
