import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { ApiError } from "@/lib/apiClient";
import { formatCurrency } from "@/lib/utils";
import { useRefundPlanPurchase, type PlatformPlanPurchase } from "@/hooks/platform/usePlatformAdmin";

const REASONS = [
  { value: "CUSTOMER_REQUEST", label: "Organizer asked for it" },
  { value: "DUPLICATE_PAYMENT", label: "Paid twice" },
  { value: "ADMINISTRATIVE", label: "Our decision" },
  { value: "OTHER", label: "Other" },
];

export function RefundPlanDialog({ purchase, organizerId, onClose }: { purchase: PlatformPlanPurchase; organizerId: string; onClose: () => void }) {
  const refund = useRefundPlanPurchase(organizerId);
  const [reason, setReason] = useState("CUSTOMER_REQUEST");
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  // One key per dialog open: a double click replays the same refund instead of starting a second one.
  const idempotencyKey = useMemo(() => `admin-plan-${purchase.id}-${crypto.randomUUID()}`, [purchase.id]);

  const submit = () => {
    if (note.trim().length < 3) {
      setNoteError("Add a short note explaining the refund.");
      return;
    }
    refund.mutate(
      { purchaseId: purchase.id, reason, reasonNote: note.trim(), idempotencyKey },
      {
        onSuccess: (res) => {
          toast.success(
            res.purchase.status === "refunded"
              ? purchase.isAddOn ? "Refund confirmed. The add-on has been removed." : "Refund confirmed. The organizer is back on their previous plan."
              : purchase.isAddOn ? "Refund sent to the gateway. The add-on is removed once the gateway confirms it." : "Refund sent to the gateway. The plan is taken back once the gateway confirms it.",
          );
          onClose();
        },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : "The refund could not be started"),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Refund {purchase.planName} purchase?</DialogTitle>
          <DialogDescription>
            {purchase.isAddOn ? (
              <>{formatCurrency(purchase.amount)} goes back to the organizer in full. When the gateway confirms it, the extra limit from this add-on is removed. This can't be reversed.</>
            ) : (
              <>{formatCurrency(purchase.amount)} goes back to the organizer in full. When the gateway confirms it, the organizer moves back to
            Free (or to another paid plan they still hold), and any referral credit tied to this purchase is undone. This can't be reversed.</>
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="plan-refund-reason">Reason</Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger id="plan-refund-reason">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REASONS.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="plan-refund-note">Note for the audit log</Label>
            <Textarea
              id="plan-refund-note"
              rows={3}
              value={note}
              aria-invalid={noteError ? true : undefined}
              aria-describedby={noteError ? "plan-refund-note-error" : undefined}
              onChange={(e) => {
                setNote(e.target.value);
                if (noteError) setNoteError(null);
              }}
              placeholder="e.g. Asked within 7 days, event moved to next year"
            />
            {noteError && (
              <p id="plan-refund-note-error" className="text-xs text-destructive">
                {noteError}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep purchase
          </Button>
          <Button variant="destructive" onClick={submit} disabled={refund.isPending}>
            {refund.isPending ? "Refunding…" : `Refund ${formatCurrency(purchase.amount)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
