import { useState, type FormEvent } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { api, ApiError } from "@/lib/apiClient";
import { formatRupees, type PayoutStatus } from "@/hooks/organizer/useOrganizerPayouts";
import {
  fetchPayoutBankDetails,
  useMarkPayoutPaid,
  usePlatformBalances,
  useUncheckedBankAccounts,
  useVerifyBankAccount,
  useRunWeeklyPayouts,
  useSendPayoutViaRazorpay,
  useCheckPayoutWithRazorpay,
  usePlatformPayouts,
  useRejectPayout,
  useSavePayoutSettings,
  type PlatformPayoutRow,
  type PlatformPayoutSettings,
} from "@/hooks/platform/usePlatformPayouts";

const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const STATUS_LABEL: Record<PayoutStatus, { status: string; label: string }> = {
  REQUESTED: { status: "pending", label: "Waiting to be paid" },
  PROCESSING: { status: "pending", label: "On its way to the bank" },
  PAID: { status: "paid", label: "Paid" },
  REJECTED: { status: "failed", label: "Declined" },
  CANCELLED: { status: "cancelled", label: "Cancelled" },
};
const message = (err: unknown, fallback: string) => (err instanceof ApiError || err instanceof Error ? err.message : fallback);

const HOLD_LABEL: Record<NonNullable<PlatformPayoutRow["holdReason"]>, string> = {
  SUSPENDED: "Do not pay: the organizer is suspended",
  NOT_VERIFIED: "Do not pay: the organizer is not verified any more",
  BALANCE_TAKEN: "Do not pay: a refund or dispute has taken part of this money. Decline it so they can ask for what is left",
};

type Action = { kind: "details" | "paid" | "reject"; payout: PlatformPayoutRow };

export default function PlatformPayouts() {
  const [status, setStatus] = useState<PayoutStatus>("REQUESTED");
  const [action, setAction] = useState<Action | null>(null);
  const list = usePlatformPayouts(status);
  const balances = usePlatformBalances();
  const bankAccounts = useUncheckedBankAccounts();
  const verifyAccount = useVerifyBankAccount();
  const runWeekly = useRunWeeklyPayouts();
  const sendViaRazorpay = useSendPayoutViaRazorpay();
  const checkWithRazorpay = useCheckPayoutWithRazorpay();

  const sendPayout = (payout: PlatformPayoutRow) =>
    sendViaRazorpay.mutate(payout.id, {
      onSuccess: () => toast.success(`${formatRupees(payout.amount)} is on its way to ${payout.organizerName}.`),
      onError: (err) => toast.error(message(err, "Couldn't send this payout.")),
    });

  const checkPayout = (payout: PlatformPayoutRow) =>
    checkWithRazorpay.mutate(payout.id, {
      onSuccess: (result) => {
        if (result.outcome === "paid") toast.success(`Razorpay says it was paid. ${payout.organizerName} has been told.`);
        else if (result.outcome === "returned") toast.success(`The transfer failed. ${formatRupees(payout.amount)} is back in ${payout.organizerName}'s balance.`);
        else toast.info(`Razorpay still shows this payout as "${result.razorpayStatus || "in progress"}". Check again later.`);
      },
      onError: (err) => toast.error(message(err, "Couldn't check this payout.")),
    });

  const createWeekly = () =>
    runWeekly.mutate(undefined, {
      onSuccess: (r) => toast.success(r.created > 0 ? `${r.created} weekly payout request${r.created === 1 ? "" : "s"} created.` : "No organizer needs a weekly payout right now."),
      onError: (err) => toast.error(message(err, "Couldn't create the weekly payouts.")),
    });

  const exportQueue = async () => {
    try {
      const blob = await api.download("/api/platform/payouts/export.csv");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `payouts-to-pay-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(message(err, "Couldn't export the payouts."));
    }
  };

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Payouts" />
      <PageHeader
        title="Payouts"
        description="Organizers who let ExhibitTix collect their payments ask to be paid here. Pay them from your bank, then record the bank reference."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={createWeekly} disabled={runWeekly.isPending}>
              {runWeekly.isPending ? "Creating..." : "Create weekly payouts now"}
            </Button>
            <Button type="button" variant="outline" onClick={exportQueue}>
              <Download className="mr-2 h-4 w-4" aria-hidden="true" />
              Export waiting requests
            </Button>
          </div>
        }
      />

      {list.data && <SettingsCard settings={list.data.settings} />}

      <section aria-labelledby="owed-heading" className="space-y-3">
        <h2 id="owed-heading" className="text-base font-semibold">What we owe organizers</h2>
        {balances.isLoading ? <LoadingState label="Loading balances..." /> : balances.isError || !balances.data ? (
          <ErrorState description="Couldn't load balances." onRetry={() => balances.refetch()} />
        ) : (
          <>
            <dl className="grid gap-3 sm:grid-cols-3">
              <Tile label="Ready to pay out" value={formatRupees(balances.data.totals.available)} />
              <Tile label="Held (events not over, disputes)" value={formatRupees(balances.data.totals.pending)} />
              <Tile label="Requested, not yet paid" value={formatRupees(balances.data.totals.requested)} />
            </dl>
            {balances.data.organizers.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Organizer</TableHead>
                    <TableHead className="text-right">Ready to pay out</TableHead>
                    <TableHead className="text-right">Held</TableHead>
                    <TableHead className="text-right">Requested</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {balances.data.organizers.map((o) => (
                    <TableRow key={o.organizerId}>
                      <TableCell>{o.organizerName}</TableCell>
                      <TableCell className="text-right">{formatRupees(o.available)}</TableCell>
                      <TableCell className="text-right">{formatRupees(o.pending)}</TableCell>
                      <TableCell className="text-right">{formatRupees(o.requested)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="requests-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="requests-heading" className="text-base font-semibold">Payout requests</h2>
          <Select value={status} onValueChange={(value) => setStatus(value as PayoutStatus)}>
            <SelectTrigger aria-label="Filter payout requests" className="w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(STATUS_LABEL) as PayoutStatus[]).map((key) => <SelectItem key={key} value={key}>{STATUS_LABEL[key].label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {list.isLoading ? <LoadingState label="Loading payouts..." /> : list.isError || !list.data ? (
          <ErrorState description="Couldn't load payouts." onRetry={() => list.refetch()} />
        ) : list.data.payouts.length === 0 ? (
          <p className="text-sm text-muted-foreground">{status === "REQUESTED" ? "Nothing is waiting to be paid." : "Nothing here yet."}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Organizer</TableHead>
                <TableHead>Requested</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Bank account</TableHead>
                <TableHead>Status</TableHead>
                <TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data.payouts.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.organizerName}{p.automatic && <span className="ml-2 text-xs font-normal text-muted-foreground">Weekly</span>}</TableCell>
                  <TableCell>{dateFormat.format(new Date(p.requestedAt))}</TableCell>
                  <TableCell className="text-right font-medium">{formatRupees(p.amount)}</TableCell>
                  <TableCell className="text-sm">{p.destination.accountHolderName}, {p.destination.accountNumberMasked}</TableCell>
                  <TableCell>
                    <StatusBadge status={STATUS_LABEL[p.status].status} label={STATUS_LABEL[p.status].label} />
                    {p.holdReason && <p className="mt-1 text-xs font-medium text-destructive">{HOLD_LABEL[p.holdReason]}</p>}
                    {p.status === "REQUESTED" && p.bankDetailsSharedAt && <p className="mt-1 text-xs text-muted-foreground">Bank details taken {dateFormat.format(new Date(p.bankDetailsSharedAt))}. Check your bank before paying again</p>}
                    {p.status === "PAID" && p.bankReference && <p className="mt-1 text-xs text-muted-foreground">Ref {p.bankReference}</p>}
                    {p.status === "REJECTED" && p.rejectionReason && <p className="mt-1 text-xs text-muted-foreground">{p.rejectionReason}</p>}
                  </TableCell>
                  <TableCell className="text-right">
                    {p.status === "PROCESSING" && p.sentToBank && list.data?.razorpayXAvailable && (
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button type="button" variant="outline" size="sm" disabled={checkWithRazorpay.isPending} onClick={() => checkPayout(p)}>Check with Razorpay</Button>
                      </div>
                    )}
                    {p.status === "PROCESSING" && !p.sentToBank && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {list.data?.razorpayXAvailable && <Button type="button" variant="outline" size="sm" disabled={sendViaRazorpay.isPending} onClick={() => sendPayout(p)}>Send again</Button>}
                      </div>
                    )}
                    {p.status === "REQUESTED" && (
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => setAction({ kind: "details", payout: p })}>Bank details</Button>
                        {list.data?.razorpayXAvailable && (
                          <Button type="button" size="sm" disabled={sendViaRazorpay.isPending || Boolean(p.holdReason)} onClick={() => sendPayout(p)}>Send with Razorpay</Button>
                        )}
                        <Button type="button" size="sm" variant={list.data?.razorpayXAvailable ? "outline" : "default"} onClick={() => setAction({ kind: "paid", payout: p })}>Mark as paid</Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setAction({ kind: "reject", payout: p })}>Decline</Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      {bankAccounts.data && bankAccounts.data.accounts.length > 0 && (
        <section aria-labelledby="bank-checks-heading" className="space-y-3">
          <div>
            <h2 id="bank-checks-heading" className="text-lg font-semibold">Bank accounts to check</h2>
            <p className="text-sm text-muted-foreground">Compare the name on the account with the organizer and their KYC details. Organizers can request a payout only after you confirm.</p>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Organizer</TableHead>
                <TableHead>Name on account</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>KYC</TableHead>
                <TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {bankAccounts.data.accounts.map((account) => (
                <TableRow key={account.organizerId}>
                  <TableCell className="font-medium">{account.organizerName}{account.panLast4 && <span className="ml-2 text-xs font-normal text-muted-foreground">PAN ends {account.panLast4}</span>}</TableCell>
                  <TableCell>{account.accountHolderName}</TableCell>
                  <TableCell className="text-sm">{account.accountNumberMasked}, {account.ifsc}{account.bankName ? `, ${account.bankName}` : ""}</TableCell>
                  <TableCell><StatusBadge status={account.kycVerified ? "approved" : "pending"} label={account.kycVerified ? "Verified" : "Not verified"} /></TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      size="sm"
                      disabled={verifyAccount.isPending}
                      onClick={() => verifyAccount.mutate({ organizerId: account.organizerId, updatedAt: account.updatedAt }, {
                        onSuccess: () => toast.success(`${account.organizerName}'s bank account is confirmed.`),
                        onError: (err) => toast.error(message(err, "Couldn't confirm this account.")),
                      })}
                    >
                      Name matches, confirm
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      <DetailsDialog action={action?.kind === "details" ? action : null} onClose={() => setAction(null)} />
      <PaidDialog action={action?.kind === "paid" ? action : null} onClose={() => setAction(null)} />
      <RejectDialog action={action?.kind === "reject" ? action : null} onClose={() => setAction(null)} />
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">{value}</dd>
    </div>
  );
}

function SettingsCard({ settings }: { settings: PlatformPayoutSettings }) {
  const save = useSavePayoutSettings();
  const [holdDays, setHoldDays] = useState(String(settings.payoutHoldDays));
  const [minimum, setMinimum] = useState(String(settings.minimumPayoutAmount));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(
      { payoutHoldDays: Number(holdDays), minimumPayoutAmount: Number(minimum) },
      { onSuccess: () => toast.success("Payout rules saved."), onError: (err) => toast.error(message(err, "Couldn't save the rules.")) },
    );
  };

  return (
    <section aria-labelledby="payout-rules-heading" className="space-y-4 rounded-xl border bg-card p-5">
      <h2 id="payout-rules-heading" className="text-base font-semibold">Payout rules</h2>
      <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="managed-switch" className="text-sm font-medium">Collect payments for organizers and pay them after the event</Label>
          <p className="text-sm text-muted-foreground">
            {settings.managedPaymentsEnabled
              ? "On. New organizers start on this and need no Razorpay account; they can connect their own in Settings. Turning it off stops new collections and pauses payouts. Money already owed stays owed."
              : "Off. Organizers must connect their own Razorpay account or UPI to sell. Turn this on once ExhibitTix's own Razorpay account is live."}
          </p>
        </div>
        <Switch
          id="managed-switch"
          checked={settings.managedPaymentsEnabled}
          disabled={save.isPending}
          onCheckedChange={(next) => save.mutate({ managedPaymentsEnabled: next }, { onSuccess: () => toast.success(next ? "Managed payments are on." : "Managed payments are off."), onError: (err) => toast.error(message(err, "Couldn't change this.")) })}
        />
      </div>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-3 sm:items-end">
        <div className="space-y-2">
          <Label htmlFor="hold-days">Days to hold after an event ends</Label>
          <Input id="hold-days" type="number" min={0} max={90} step={1} value={holdDays} onChange={(e) => setHoldDays(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="min-payout">Smallest payout (₹)</Label>
          <Input id="min-payout" type="number" min={1} step="1" value={minimum} onChange={(e) => setMinimum(e.target.value)} />
        </div>
        <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving..." : "Save rules"}</Button>
      </form>
    </section>
  );
}

function DetailsDialog({ action, onClose }: { action: Action | null; onClose: () => void }) {
  const [details, setDetails] = useState<{ accountHolderName: string; accountNumber: string; ifsc: string; bankName: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = action?.payout.id;

  const load = async () => {
    if (!id) return;
    setError(null);
    try {
      setDetails((await fetchPayoutBankDetails(id)).destination);
    } catch (err) {
      setError(message(err, "Couldn't load the bank details."));
    }
  };

  return (
    <Dialog open={Boolean(action)} onOpenChange={(open) => { if (!open) { setDetails(null); setError(null); onClose(); } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bank details</DialogTitle>
          <DialogDescription>{action ? `${action.payout.organizerName}, ${formatRupees(action.payout.amount)}. Showing the full account number is recorded in the audit log, and the organizer can no longer cancel this request.` : ""}</DialogDescription>
        </DialogHeader>
        {details ? (
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Name</dt><dd>{details.accountHolderName}</dd>
            <dt className="text-muted-foreground">Account number</dt><dd className="font-mono">{details.accountNumber}</dd>
            <dt className="text-muted-foreground">IFSC</dt><dd className="font-mono">{details.ifsc}</dd>
            <dt className="text-muted-foreground">Bank</dt><dd>{details.bankName ?? "Not given"}</dd>
          </dl>
        ) : (
          <Button type="button" onClick={load}>Show full account number</Button>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}

function PaidDialog({ action, onClose }: { action: Action | null; onClose: () => void }) {
  const markPaid = useMarkPayoutPaid();
  const [reference, setReference] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!action) return;
    markPaid.mutate(
      { id: action.payout.id, bankReference: reference.trim() },
      {
        onSuccess: () => { toast.success("Marked as paid."); setReference(""); onClose(); },
        onError: (err) => toast.error(message(err, "Couldn't record the payment.")),
      },
    );
  };
  return (
    <Dialog open={Boolean(action)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Mark as paid</DialogTitle>
            <DialogDescription>{action ? `Record the bank transfer of ${formatRupees(action.payout.amount)} to ${action.payout.organizerName}. They are told it has been paid.` : ""}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="bank-reference">Bank reference (UTR)</Label>
            <Input id="bank-reference" value={reference} onChange={(e) => setReference(e.target.value)} autoComplete="off" required minLength={3} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            <Button type="submit" disabled={markPaid.isPending || reference.trim().length < 3}>{markPaid.isPending ? "Saving..." : "Mark as paid"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({ action, onClose }: { action: Action | null; onClose: () => void }) {
  const reject = useRejectPayout();
  const [reason, setReason] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!action) return;
    reject.mutate(
      { id: action.payout.id, reason: reason.trim() },
      {
        onSuccess: () => { toast.success("Request declined. The money is back in their balance."); setReason(""); onClose(); },
        onError: (err) => toast.error(message(err, "Couldn't decline the request.")),
      },
    );
  };
  return (
    <Dialog open={Boolean(action)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Decline this request</DialogTitle>
            <DialogDescription>{action ? `${formatRupees(action.payout.amount)} goes back to ${action.payout.organizerName}'s available balance. They see your reason.` : ""}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="decline-reason">Reason</Label>
            <Input id="decline-reason" value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" required minLength={3} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            <Button type="submit" variant="destructive" disabled={reject.isPending || reason.trim().length < 3}>{reject.isPending ? "Saving..." : "Decline request"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
