import { useState } from "react";
import { Loader2, Printer, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { counterTicketsPdf, useUndoSale, type CounterSale, type CounterTicket } from "@/hooks/organizer/useCounterSales";
import { ApiError } from "@/lib/apiClient";
import { printBadgePdf } from "@/lib/badgePrint";
import { guestReasonLabel, payMethodLabel } from "@/lib/counterSale";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/money";

const TICKET_STATUS: Record<CounterTicket["status"], { badge: string; label: string }> = {
  ACTIVE: { badge: "active", label: "Valid" },
  USED: { badge: "checked_in", label: "Inside" },
  CANCELLED: { badge: "cancelled", label: "Undone" },
  REFUNDED: { badge: "refunded", label: "Refunded" },
};

const errorText = (error: unknown, fallback: string) => (error instanceof ApiError ? error.message : fallback);

/** One sale: who has it, how it was paid, its QR codes, and printing and undoing it. */
export default function SaleView({ sale, actions }: { sale: CounterSale; actions?: React.ReactNode }) {
  const undo = useUndoSale(sale.eventId);
  const confirm = useConfirm();
  const [printing, setPrinting] = useState(false);
  const live = sale.tickets.filter((ticket) => ticket.status === "ACTIVE");
  const money = (amount: number) => formatMoney(amount, { currency: sale.currency });
  const each = sale.kind === "SALE";

  const print = async () => {
    setPrinting(true);
    try { await printBadgePdf(counterTicketsPdf(sale.id)); }
    catch (error) { toast.error(errorText(error, "Couldn't make the tickets. Please try again.")); }
    finally { setPrinting(false); }
  };

  const takeBack = async (ticket?: CounterTicket) => {
    const what = ticket ? `this ticket${ticket.seatLabel ? ` (${ticket.seatLabel})` : ""}` : live.length === 1 ? "this ticket" : `all ${live.length} tickets`;
    const ok = await confirm({
      title: `Undo ${what}?`,
      description: `${each ? "Hand the money back to the buyer yourself; ExhibitTix never had it. " : ""}The QR code stops working at the door and ${ticket?.seatLabel || (!ticket && live.some((one) => one.seatLabel)) ? "the seat is free again" : "the place is free again"}. ${sale.attendeeEmail ? `We tell ${sale.attendeeEmail}.` : "There is no email address, so tell the person yourself."}`,
      confirmLabel: ticket || live.length === 1 ? "Undo ticket" : "Undo sale",
      cancelLabel: "Keep it",
      destructive: true,
    });
    if (!ok) return;
    try {
      const { returned } = await undo.mutateAsync({ saleId: sale.id, ticketId: ticket?.id });
      toast.success(returned > 0 ? `Undone. Give ${money(returned)} back to the buyer.` : "Undone.");
    } catch (error) { toast.error(errorText(error, "Couldn't undo it. Please try again.")); }
  };

  const facts: Array<[string, string]> = [
    ["For", [sale.attendeeName, sale.attendeePhone, sale.attendeeEmail].filter(Boolean).join(" · ")],
    each ? ["Paid", `${money(sale.total)} · ${payMethodLabel(sale.method)}${sale.reference ? ` · ${sale.reference}` : ""}`] : ["Free", guestReasonLabel(sale.guestReason)],
    ...(sale.returned > 0 ? [["Given back", money(sale.returned)] as [string, string]] : []),
    ...(sale.visitDate ? [["Day", formatShortDate(sale.visitDate)] as [string, string]] : []),
    ["Order", `${sale.orderRef} · ${formatDateTime(sale.soldAt)}${sale.soldBy ? ` · ${sale.soldBy}` : ""}`],
    ...(sale.note ? [["Note", sale.note] as [string, string]] : []),
  ];

  return (
    <div className="space-y-4">
      <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
        {facts.map(([name, value]) => <div key={name} className="contents"><dt className="text-muted-foreground">{name}</dt><dd className="min-w-0 break-words font-medium max-sm:mb-1">{value}</dd></div>)}
      </dl>
      <div className="flex flex-wrap gap-2">
        {live.length > 0 && <Button type="button" variant={actions ? "outline" : "default"} onClick={() => void print()} disabled={printing}>{printing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Printer className="mr-2 h-4 w-4" aria-hidden="true" />}Print {live.length === 1 ? "ticket" : `${live.length} tickets`}</Button>}
        {actions}
        {sale.canUndo && live.length > 0 && live.length === sale.tickets.filter((ticket) => ticket.status !== "CANCELLED" && ticket.status !== "REFUNDED").length && (
          <Button type="button" variant="outline" onClick={() => void takeBack()} disabled={undo.isPending}><Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />Undo {live.length === 1 ? "ticket" : `all ${live.length}`}</Button>
        )}
      </div>
      {live.length > 0 && <p className="text-sm text-muted-foreground">{sale.attendeeEmail ? `The tickets are on their way to ${sale.attendeeEmail}. ` : ""}The buyer can also take a photo of the QR code: that is enough at the door.</p>}
      <ul aria-label="Tickets" className="grid gap-3 sm:grid-cols-2">
        {sale.tickets.map((ticket) => (
          <li key={ticket.id} className="flex gap-3 rounded-lg border p-3">
            {ticket.qrImage && <img src={ticket.qrImage} width={112} height={112} alt={`QR code of ticket ${ticket.code}${ticket.seatLabel ? `, ${ticket.seatLabel}` : ""}`} className="h-28 w-28 shrink-0 rounded bg-white" loading="lazy" />}
            <div className="min-w-0 space-y-1 text-sm">
              <p className="font-medium">{ticket.seatLabel ?? ticket.typeName}</p>
              {ticket.seatLabel && <p className="text-xs text-muted-foreground">{ticket.typeName}</p>}
              <p className="break-all font-mono text-xs text-muted-foreground">{ticket.code}</p>
              <StatusBadge status={TICKET_STATUS[ticket.status].badge} label={TICKET_STATUS[ticket.status].label} />
              {sale.canUndo && ticket.status === "ACTIVE" && sale.tickets.length > 1 && (
                <div><Button type="button" size="sm" variant="link" className="h-8 px-0" disabled={undo.isPending} aria-label={`Undo this ticket, ${ticket.seatLabel ?? ticket.code}`} onClick={() => void takeBack(ticket)}>Undo this ticket</Button></div>
              )}
            </div>
          </li>
        ))}
      </ul>
      {!sale.canUndo && live.length > 0 && <p className="text-xs text-muted-foreground">A sale can be undone for 30 minutes by the person who made it. After that, ask someone who manages payments.</p>}
    </div>
  );
}
