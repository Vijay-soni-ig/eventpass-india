import { useMemo, useState } from "react";
import { Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { ApiError } from "@/lib/apiClient";
import { formatCurrency } from "@/lib/utils";
import { formatShortDate, formatDateTime } from "@/lib/dateFormat";
import {
  usePlatformPlanPurchases,
  useRefundPlanPurchase,
  useMockCompletePlanRefund,
  type PlatformPlanPurchase,
} from "@/hooks/platform/usePlatformAdmin";

const REASONS = [
  { value: "CUSTOMER_REQUEST", label: "Organizer asked for it" },
  { value: "DUPLICATE_PAYMENT", label: "Paid twice" },
  { value: "ADMINISTRATIVE", label: "Our decision" },
  { value: "OTHER", label: "Other" },
];

const OFFER_LABEL: Record<string, string> = {
  founding_first_growth_free: "Founding: first Growth event free",
  founding_half_price: "Founding: 50% off",
  launch_annual: "Launch annual price",
};

function RefundPlanDialog({ purchase, organizerId, onClose }: { purchase: PlatformPlanPurchase; organizerId: string; onClose: () => void }) {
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

/** Super Admin: an organizer's plan purchases, with a full refund action. */
export function PlanPurchasesCard({ organizerId }: { organizerId: string }) {
  const { data, isLoading, isError, refetch } = usePlatformPlanPurchases(organizerId);
  const mockComplete = useMockCompletePlanRefund(organizerId);
  const [refunding, setRefunding] = useState<PlatformPlanPurchase | null>(null);
  const purchases = data?.purchases ?? [];

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3">
      <p className="text-sm font-medium">Plan purchases</p>
      {isLoading ? (
        <p className="text-sm text-muted-foreground" role="status">
          Loading purchases…
        </p>
      ) : isError ? (
        <div className="text-sm text-destructive flex items-center gap-2">
          Purchases could not be loaded.
          <Button size="sm" variant="outline" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : purchases.length === 0 ? (
        <EmptyState icon={Receipt} title="No plan purchases" description="This organizer hasn't bought a plan in the app." />
      ) : (
        <ul className="divide-y divide-border">
          {purchases.map((p) => {
            const openRefund = p.refunds.find((r) => r.status === "PROCESSING" || r.status === "REQUESTED");
            const lastFailed = !openRefund && p.refunds[0]?.status === "FAILED" ? p.refunds[0] : null;
            return (
              <li key={p.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-sm">{p.planName}</span>
                    <StatusBadge status={p.status} />
                    {openRefund && <span className="text-xs text-warning-ink">Refund waiting for gateway</span>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {formatCurrency(p.amount)} paid
                    {p.listPrice !== p.amount && ` (list ${formatCurrency(p.listPrice)})`}
                    {p.offerCode && ` · ${OFFER_LABEL[p.offerCode] ?? p.offerCode}`}
                    {p.referralCreditAmount > 0 && ` · ${formatCurrency(p.referralCreditAmount)} referral credit`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {p.paidAt ? `Paid ${formatDateTime(p.paidAt)}` : `Started ${formatDateTime(p.createdAt)}`}
                    {p.periodEnd && p.status === "paid" && ` · covers until ${formatShortDate(p.periodEnd)}`}
                    {p.refundedAt && ` · refunded ${formatDateTime(p.refundedAt)}`}
                  </p>
                  {lastFailed && <p className="text-xs text-destructive">Last refund failed: {lastFailed.failureReason ?? "gateway refused it"}</p>}
                </div>
                <div className="flex gap-2 flex-wrap">
                  {p.canRefund && (
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRefunding(p)}>
                      Refund
                    </Button>
                  )}
                  {openRefund && import.meta.env.DEV && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={mockComplete.isPending}
                        onClick={() => mockComplete.mutate({ purchaseId: p.id, refundId: openRefund.id, outcome: "success" })}
                      >
                        Simulate gateway success
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        disabled={mockComplete.isPending}
                        onClick={() => mockComplete.mutate({ purchaseId: p.id, refundId: openRefund.id, outcome: "failure" })}
                      >
                        Simulate failure
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {refunding && <RefundPlanDialog purchase={refunding} organizerId={organizerId} onClose={() => setRefunding(null)} />}
    </div>
  );
}
