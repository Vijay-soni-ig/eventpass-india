import { useEffect, useState } from "react";
import { ReceiptText, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/ui/loading-state";
import { StackTable } from "@/components/ui/stack-table";
import { StatusBadge } from "@/components/ui/status-badge";
import SaleView from "@/components/organizer/counter/SaleView";
import { useCounterBook, useCounterSale } from "@/hooks/organizer/useCounterSales";
import { guestReasonLabel, guestTickets, moneyByMethod, moneyBySeller, payMethodLabel, todayAt } from "@/lib/counterSale";
import { formatDateTime } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/money";
import { pageBounds } from "@/lib/visitorList";

/** Every sale and guest ticket of an event, with what should be in the cash box. */
export default function CounterBook({ eventId, timezone }: { eventId: string; timezone: string }) {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [day, setDay] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, isLoading, isError, refetch, isPlaceholderData } = useCounterBook(eventId, { page, q, day });
  const opened = useCounterSale(eventId, openId);
  useEffect(() => {
    const timer = window.setTimeout(() => { setQ(typed.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const chooseDay = (value: string) => { setDay(value); setPage(1); };
  const today = todayAt(timezone);

  if (isLoading) return <LoadingState label="Loading the sales..." />;
  if (isError || !data) return <ErrorState title="Couldn't load the sales" onRetry={() => void refetch()} />;
  const methods = moneyByMethod(data.totals);
  const sellers = moneyBySeller(data.totals);
  const guests = guestTickets(data.totals);
  const { totalPages, from, to } = pageBounds(data.page, data.pageSize, data.total);

  return (
    <div className="space-y-5">
      {!data.seeAll && <p className="text-sm text-muted-foreground">These are your own sales. People who may see payments see everyone's.</p>}
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-full sm:max-w-xs">
          <label htmlFor="book-search" className="text-sm font-medium">Find a sale</label>
          <Search className="absolute bottom-3 left-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Input id="book-search" type="search" className="mt-1.5 pl-9" placeholder="Name, seat, phone or order" value={typed} onChange={(event) => setTyped(event.target.value)} />
        </div>
        <div>
          <label htmlFor="book-day" className="text-sm font-medium">Day of the sale</label>
          <Input id="book-day" type="date" className="mt-1.5 w-44" value={day} max={today} onChange={(event) => chooseDay(event.target.value)} />
        </div>
        <Button type="button" variant={day === today ? "default" : "outline"} aria-pressed={day === today} onClick={() => chooseDay(day === today ? "" : today)}>Today</Button>
        {day && day !== today && <Button type="button" variant="ghost" onClick={() => chooseDay("")}>All days</Button>}
      </div>

      <dl aria-label={day ? "Totals of this day" : "Totals of all days"} className="count-row grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {methods.map((row) => (
          <div key={row.key} className="rounded-xl border bg-card p-4">
            <dt className="text-xs text-muted-foreground">{row.label}</dt>
            <dd className="mt-1 text-xl font-semibold">{formatMoney(row.inHand, { currency: row.currency })}</dd>
            <dd className="text-xs text-muted-foreground">{row.tickets} ticket{row.tickets === 1 ? "" : "s"}{row.returned > 0 ? `, ${formatMoney(row.returned, { currency: row.currency })} given back` : ""}</dd>
          </div>
        ))}
        {(guests > 0 || methods.length === 0) && <div className="rounded-xl border bg-card p-4"><dt className="text-xs text-muted-foreground">Guest tickets</dt><dd className="mt-1 text-xl font-semibold">{guests}</dd></div>}
      </dl>

      {data.seeAll && sellers.length > 1 && (
        <details className="rounded-xl border bg-card p-4">
          <summary className="cursor-pointer text-sm font-medium">What each person took</summary>
          <ul className="mt-3 divide-y text-sm">
            {sellers.map((row) => <li key={row.key} className="flex flex-wrap justify-between gap-2 py-2"><span>{row.label}</span><span className="font-medium">{formatMoney(row.inHand, { currency: row.currency })} · {row.tickets} ticket{row.tickets === 1 ? "" : "s"}</span></li>)}
          </ul>
        </details>
      )}

      {data.sales.length === 0 ? (
        <EmptyState icon={ReceiptText} title={q || day ? "No sale matches" : "No sales yet"} description={q || day ? "Try another name, seat or day." : "Tickets you sell or give at the counter appear here."} action={q || day ? <Button variant="outline" onClick={() => { setTyped(""); chooseDay(""); }}>Show all sales</Button> : undefined} />
      ) : (
        <div className={`overflow-x-auto rounded-xl border bg-card ${isPlaceholderData ? "opacity-60" : ""}`}>
          <StackTable className="w-full text-sm">
            <thead className="border-b text-left text-xs text-muted-foreground"><tr><th scope="col" className="p-3 font-medium">Buyer</th><th scope="col" className="p-3 font-medium">Tickets</th><th scope="col" className="p-3 font-medium">Paid</th><th scope="col" className="p-3 font-medium">Sold</th><th scope="col" className="p-3"><span className="sr-only">Open</span></th></tr></thead>
            <tbody className="divide-y">
              {data.sales.map((sale) => (
                <tr key={sale.id}>
                  <td className="p-3"><span className="font-medium">{sale.attendeeName}</span><span className="block text-xs text-muted-foreground">{sale.orderRef}</span></td>
                  <td className="p-3"><span>{sale.types}</span>{sale.seats && <span className="block max-w-xs truncate text-xs text-muted-foreground" title={sale.seats}>{sale.seats}</span>}</td>
                  <td className="p-3">
                    {sale.kind === "SALE" ? <span>{formatMoney(sale.total, { currency: sale.currency })} · {payMethodLabel(sale.method)}</span> : <span>Free · {guestReasonLabel(sale.guestReason)}</span>}
                    {sale.live < sale.quantity && <span className="ml-2"><StatusBadge status={sale.live === 0 ? "cancelled" : "partially_refunded"} label={sale.live === 0 ? "Undone" : `${sale.quantity - sale.live} of ${sale.quantity} undone`} /></span>}
                  </td>
                  <td className="p-3"><span className="whitespace-nowrap">{formatDateTime(sale.createdAt)}</span>{data.seeAll && sale.soldBy && <span className="block text-xs text-muted-foreground">{sale.soldBy}</span>}</td>
                  <td className="p-3 text-right"><Button type="button" size="sm" variant="outline" onClick={() => setOpenId(sale.id)} aria-label={`Open the sale to ${sale.attendeeName}, ${sale.orderRef}`}>Open</Button></td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </div>
      )}
      {totalPages > 1 && (
        <nav aria-label="Pages of sales" className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>{from} to {to} of {data.total}</span>
          <span className="flex gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</Button></span>
        </nav>
      )}

      <Dialog open={openId !== null} onOpenChange={(open) => { if (!open) setOpenId(null); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{opened.data?.kind === "GUEST" ? "Guest tickets" : "Counter sale"}</DialogTitle>
            <DialogDescription>Print the tickets again, or undo them.</DialogDescription>
          </DialogHeader>
          {opened.data ? <SaleView sale={opened.data} /> : opened.isError ? <ErrorState title="Couldn't load this sale" onRetry={() => void opened.refetch()} /> : <LoadingState />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
