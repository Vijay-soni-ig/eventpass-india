import { Link } from "react-router-dom";
import { AlertTriangle, Check, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import { missedRuleForExhibitor, nextPart, planDay, planPartName, type StallSchedule } from "@/lib/stallPlan";
import { cn } from "@/lib/utils";

/** A stall paid in parts: what is paid, what comes next and the button to pay it. */
export function StallPlanProgress({ participationId, plan, canPay, canSeeReceipts, paying, onPay }: {
  participationId: string;
  plan: StallSchedule;
  canPay: boolean;
  canSeeReceipts: boolean;
  paying: boolean;
  onPay: (instalmentId: string) => void;
}) {
  const next = nextPart(plan);
  const deposit = plan.instalments[0]?.amount ?? 0;

  if (plan.status === "RELEASED") {
    const refunded = plan.instalments.filter((part) => part.paymentId && (plan.missedRule === "RELEASE_REFUND_ALL" || part.number > 0)).reduce((sum, part) => sum + part.amount, 0);
    return (
      <p className="rounded-lg border border-warning/20 bg-warning/10 p-3 text-sm text-warning-ink">
        The stall was released because a payment was missed.
        {refunded > 0 && ` ${formatMoney(refunded)} goes back to you.`}
        {plan.missedRule === "RELEASE_KEEP_DEPOSIT" && ` The deposit of ${formatMoney(deposit)} is not refunded.`}
      </p>
    );
  }

  const list = (
    <ul className="space-y-2">
      {plan.instalments.map((part) => (
        <li key={part.id} className="flex items-start gap-2 text-sm">
          {part.status === "PAID"
            ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" aria-hidden="true" />
            : part.missed
              ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive-ink" aria-hidden="true" />
              : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <span className="min-w-0 flex-1">
            {planPartName(part.number)}
            <span className={cn("block text-xs", part.missed ? "text-destructive-ink" : "text-muted-foreground")}>
              {part.status === "PAID" ? "Paid" : part.status === "REFUNDED" ? "Refunded" : part.status === "CANCELLED" ? "Not due any more" : part.missed ? `Was due ${planDay(part.dueOn)}` : `Due ${planDay(part.dueOn)}`}
              {part.paymentId && canSeeReceipts && <> · <Link className="text-primary hover:underline" to={`/exhibitor-dashboard/participations/${participationId}/invoice?paymentId=${part.paymentId}`} aria-label={`Invoice for ${planPartName(part.number)}`}>Invoice</Link></>}
            </span>
          </span>
          <span className="tabular-nums">{formatMoney(part.amount)}</span>
        </li>
      ))}
    </ul>
  );

  if (!next) {
    return (
      <details className="rounded-lg border border-border p-3 text-sm">
        <summary className="cursor-pointer font-medium">{plan.status === "COMPLETED" ? `Paid in ${plan.instalments.length} parts` : "Payments"}</summary>
        <div className="mt-3">{list}</div>
      </details>
    );
  }

  return (
    <section aria-label="Payment plan" className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{formatMoney(plan.paid)} of {formatMoney(plan.total)} paid</p>
          <p className={cn("text-sm", next.missed ? "text-destructive-ink" : "text-muted-foreground")}>
            {next.missed
              ? next.payBy ? `Payment missed. Pay by ${planDay(next.payBy)} to keep your stall.` : "Payment missed. Please pay it now."
              : `Next: ${formatMoney(next.amount)} by ${planDay(next.dueOn)}`}
          </p>
        </div>
        {canPay && <Button className="h-11 w-full sm:h-9 sm:w-auto" size="sm" disabled={paying} onClick={() => onPay(next.id)}>{paying ? "Opening..." : `Pay ${formatMoney(next.amount)}`}</Button>}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((plan.paid / plan.total) * 100)}%` }} /></div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">All payments</summary>
        <div className="mt-3 space-y-3">
          {list}
          <p className="text-xs text-muted-foreground">{missedRuleForExhibitor(plan, deposit)}</p>
        </div>
      </details>
      <p className="text-xs text-muted-foreground">Your entry pass is ready when everything is paid.</p>
    </section>
  );
}
