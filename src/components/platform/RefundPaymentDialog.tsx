import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { ApiError } from "@/lib/apiClient";
import { formatCurrency } from "@/lib/utils";
import { useAdminRefundPayment, usePaymentTickets } from "@/hooks/platform/usePlatformMoney";

/** Super Admin refund of a ticket or stall payment when the organizer cannot or will not. Full amount unless a smaller one is typed. */
export function RefundPaymentDialog({ paymentId, amount, label, onClose }: { paymentId: string; amount: number; label: string; onClose: () => void }) {
  const refund = useAdminRefundPayment();
  const tickets = usePaymentTickets(paymentId);
  const refundable = (tickets.data ?? []).filter((t) => t.status === "ACTIVE");
  const [ticketId, setTicketId] = useState("");
  const [partial, setPartial] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // One key per dialog open: a double click replays the same refund instead of starting a second one.
  const idempotencyKey = useMemo(() => `${paymentId}-${crypto.randomUUID()}`, [paymentId]);

  const submit = () => {
    const value = partial.trim() === "" ? undefined : Number(partial);
    if (ticketId && value !== undefined) {
      setError("Refunding one ticket returns that ticket's price. Leave the amount empty.");
      return;
    }
    if (value !== undefined && (!Number.isFinite(value) || value <= 0 || value > amount)) {
      setError(`Enter an amount between 1 and ${amount}, or leave it empty to refund everything.`);
      return;
    }
    if (note.trim().length < 5) {
      setError("Say why this refund is being made (at least 5 characters).");
      return;
    }
    setError(null);
    refund.mutate(
      { paymentId, amount: value, reasonNote: note.trim(), idempotencyKey: ticketId ? `${idempotencyKey}-${ticketId}` : idempotencyKey, eventTicketId: ticketId || undefined },
      {
        onSuccess: () => { toast.success("Refund started. The customer is paid back once the gateway confirms it."); onClose(); },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : "The refund could not be started"),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Refund {label}?</DialogTitle>
          <DialogDescription>This returns money to the customer and can't be reversed. Paid {formatCurrency(amount)}.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {refundable.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="admin-refund-ticket">Which tickets</Label>
              <select id="admin-refund-ticket" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={ticketId} onChange={(e) => setTicketId(e.target.value)}>
                <option value="">The whole order</option>
                {refundable.map((t) => (
                  <option key={t.id} value={t.id}>{t.attendeeName} - {t.typeName}{t.seatLabel ? `, ${t.seatLabel}` : ""}</option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="admin-refund-amount">Amount to refund (optional)</Label>
            <Input id="admin-refund-amount" inputMode="decimal" value={partial} onChange={(e) => setPartial(e.target.value)} placeholder={`Full amount, ${formatCurrency(amount)}`} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-refund-note">Reason (recorded in the audit log)</Label>
            <Textarea id="admin-refund-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Why is the platform refunding this?" />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={submit} disabled={refund.isPending}>{refund.isPending ? "Refunding..." : "Refund"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
