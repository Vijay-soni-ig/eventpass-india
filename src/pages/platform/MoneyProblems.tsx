import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApiError } from "@/lib/apiClient";
import { formatCurrency } from "@/lib/utils";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";
import { useDecideRefundRequest, usePlatformMoneyIssues, type MoneyIssues, type MoneyRefundRequest } from "@/hooks/platform/usePlatformMoney";

function Section({ title, count, hint, children }: { title: string; count: number; hint: string; children: React.ReactNode }) {
  if (count === 0) {
    return (
      <section className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3" aria-labelledby={`money-${title.replace(/\W+/g, "-")}`}>
        <h2 id={`money-${title.replace(/\W+/g, "-")}`} className="text-sm font-medium">{title}</h2>
        <p className="flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-success-ink" aria-hidden="true" />Nothing to do</p>
      </section>
    );
  }
  return (
    <section className="space-y-3" aria-labelledby={`money-${title.replace(/\W+/g, "-")}`}>
      <div>
        <h2 id={`money-${title.replace(/\W+/g, "-")}`} className="text-base font-semibold flex items-center gap-2">
          {title}
          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning-ink">{count}</span>
        </h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <ul className="bg-card border border-border rounded-xl divide-y divide-border">{children}</ul>
    </section>
  );
}

function DecideDialog({ request, decision, onClose }: { request: MoneyRefundRequest; decision: "APPROVE" | "DECLINE"; onClose: () => void }) {
  const decide = useDecideRefundRequest();
  const [note, setNote] = useState("");
  const approve = decision === "APPROVE";
  const submit = () => decide.mutate(
    { id: request.id, decision, note: note.trim() },
    {
      onSuccess: () => { toast.success(approve ? "Approved. The refund has started." : "Declined. The customer has been told."); onClose(); },
      onError: (err) => toast.error(err instanceof ApiError ? err.message : "Couldn't save the decision"),
    },
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{approve ? "Approve this refund?" : "Decline this request?"}</DialogTitle>
          <DialogDescription>
            {approve ? `${formatCurrency(request.amount)} goes back to ${request.requesterName ?? request.requesterEmail}. This can't be reversed.` : "The customer sees your note."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="decision-note">Note (shown to the customer, recorded in the audit log)</Label>
          <Textarea id="decision-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant={approve ? "default" : "destructive"} onClick={submit} disabled={note.trim().length < 5 || decide.isPending}>{approve ? "Approve refund" : "Decline"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Finding = MoneyIssues["reconciliation"]["findings"][number];

/** The same problem on many payments is one line, with the payments under Details. */
function groupFindings(findings: Finding[]) {
  const groups = new Map<string, { first: Finding; count: number; paymentIds: string[] }>();
  for (const finding of findings) {
    const key = `${finding.code}|${finding.message}`;
    const group = groups.get(key) ?? { first: finding, count: 0, paymentIds: [] };
    group.count += 1;
    if (finding.paymentId && !group.paymentIds.includes(finding.paymentId)) group.paymentIds.push(finding.paymentId);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Super Admin: every money problem that needs a person, in one place. */
export default function PlatformMoneyProblems() {
  const { data, isLoading, isError, refetch } = usePlatformMoneyIssues();
  const [deciding, setDeciding] = useState<{ request: MoneyRefundRequest; decision: "APPROVE" | "DECLINE" } | null>(null);

  return (
    <div className="space-y-6">
      <PageHeader title="Money problems" description="Everything about money that needs a person to look at it." />

      {isLoading ? (
        <LoadingState label="Checking payments..." />
      ) : isError || !data ? (
        <ErrorState description="Couldn't load money problems." onRetry={() => refetch()} />
      ) : (
        <>
          <Section title="Refund requests waiting" count={data.refundRequests.length} hint="Decide only when the organizer is away or suspended.">
            {data.refundRequests.map((r) => (
              <li key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">{r.title} <span className="text-muted-foreground font-normal">· {r.kind === "TICKET" ? "Ticket" : "Stall"} · {formatCurrency(r.amount)}</span></p>
                  <p className="text-xs text-muted-foreground">{r.requesterName ?? r.requesterEmail} asked {r.ageDays === 0 ? "today" : `${r.ageDays} day${r.ageDays === 1 ? "" : "s"} ago`}: "{r.reason}"</p>
                  <p className="text-xs text-muted-foreground">
                    Organizer: <Link className="hover:underline text-foreground" to={`/platform/organizers/${r.organizerId}`}>{r.organizerName ?? "Unknown"}</Link>
                    {r.organizerSuspended && " (suspended)"}
                    {r.waitingTooLong && <span className="ml-2 text-warning-ink">Waiting too long</span>}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setDeciding({ request: r, decision: "DECLINE" })}>Decline</Button>
                  <Button size="sm" onClick={() => setDeciding({ request: r, decision: "APPROVE" })}>Approve</Button>
                </div>
              </li>
            ))}
          </Section>

          <Section title="Card disputes" count={data.disputes.length} hint="The customer's bank questioned a payment. Send proof from the Razorpay dashboard before the reply date.">
            {data.disputes.map((d) => (
              <li key={d.id} className="p-4 space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium">{d.title || "Payment"} · {formatCurrency(d.amount)}</span>
                  <StatusBadge status={d.status.toLowerCase()} />
                  {d.overdue && <span className="text-xs text-destructive">Reply date passed</span>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {d.reasonCode ?? "No reason given"}{d.respondBy ? ` · reply by ${formatShortDate(d.respondBy)}` : ""} · opened {formatShortDate(d.createdAt)}
                  {d.organizerId && <> · <Link className="hover:underline text-foreground" to={`/platform/organizers/${d.organizerId}`}>{d.organizerName}</Link></>}
                </p>
                <p className="text-xs text-muted-foreground font-mono break-all">Payment {d.paymentId}</p>
              </li>
            ))}
          </Section>

          <Section title="Charged but not confirmed" count={data.stuckPayments.length} hint="Razorpay took the money but never told us. Send the payment.captured message again from the Razorpay dashboard.">
            {data.stuckPayments.map((p) => (
              <li key={p.id} className="p-4 text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
                <AlertTriangle className="h-4 w-4 text-destructive shrink-0" aria-hidden="true" />
                <span className="font-medium">{formatCurrency(p.amount)}</span>
                <span className="text-muted-foreground">since {formatDateTime(p.createdAt)}</span>
                <span className="text-xs text-muted-foreground font-mono break-all">{p.id}</span>
              </li>
            ))}
          </Section>

          <Section title="Records that don't match" count={data.reconciliation.findings.length} hint={`${data.reconciliation.scannedPayments.toLocaleString("en-IN")} payments checked from the last 30 days.${data.reconciliation.truncated ? " Showing the first 200." : ""}`}>
            {groupFindings(data.reconciliation.findings).map(({ first: f, count, paymentIds }) => (
              <li key={`${f.code}-${f.message}`} className="p-4 text-sm space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={f.severity === "CRITICAL" ? "text-xs rounded-full bg-destructive/10 text-destructive-ink px-2 py-0.5" : "text-xs rounded-full bg-warning/15 text-warning-ink px-2 py-0.5"}>{f.severity === "CRITICAL" ? "Critical" : "Warning"}</span>
                  <p>{f.message}{count > 1 && <span className="text-muted-foreground"> · {count} payments</span>}</p>
                </div>
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer hover:underline">Details</summary>
                  <p className="mt-1 break-all font-mono">{f.code}</p>
                  {paymentIds.map((id) => <p key={id} className="break-all font-mono">Payment {id}</p>)}
                </details>
              </li>
            ))}
          </Section>
        </>
      )}

      {deciding && <DecideDialog request={deciding.request} decision={deciding.decision} onClose={() => setDeciding(null)} />}
    </div>
  );
}
