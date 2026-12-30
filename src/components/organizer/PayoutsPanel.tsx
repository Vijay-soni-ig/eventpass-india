import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Download, Landmark } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api, ApiError } from "@/lib/apiClient";
import {
  formatRupees,
  useCancelPayout,
  useOrganizerPayouts,
  useRequestPayout,
  type OrganizerPayoutState,
  type OrganizerPayoutsResponse,
  type PayoutRow,
} from "@/hooks/organizer/useOrganizerPayouts";

const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const STATUS_STYLE: Record<PayoutRow["status"], { status: string; label: string }> = {
  REQUESTED: { status: "pending", label: "Waiting to be paid" },
  PROCESSING: { status: "pending", label: "On its way to the bank" },
  PAID: { status: "paid", label: "Paid" },
  REJECTED: { status: "failed", label: "Declined" },
  CANCELLED: { status: "cancelled", label: "Cancelled" },
};

/**
 * Payments page panel for managed payments: what ExhibitTix owes the organizer (available, pending, paid out),
 * asking for a payout, and the history. Shown only to organizers who collect through ExhibitTix (or who still have
 * a balance from when they did).
 */
export function PayoutsPanel() {
  const query = useOrganizerPayouts();
  if (query.isError || !query.data?.managedPaymentsEnabled) return null;
  const data = query.data;
  const rows = data.organizers.filter((row) => row.mode === "PLATFORM_MANAGED" || row.payouts.length > 0 || row.balance.available !== 0 || row.balance.pending !== 0);
  if (rows.length === 0) return null;
  return (
    <>
      {rows.map((row) => <PayoutsCard key={row.organizer.id} row={row} data={data} showName={data.organizers.length > 1} />)}
    </>
  );
}

function PayoutsCard({ row, data, showName }: { row: OrganizerPayoutState; data: OrganizerPayoutsResponse; showName: boolean }) {
  const [requesting, setRequesting] = useState(false);
  const cancel = useCancelPayout();
  const confirm = useConfirm();
  const { balance } = row;
  // A payout needs a verified organizer and a bank account ExhibitTix has checked; the server enforces it too.
  const checked = row.organizer.kycVerified !== false && row.bankAccount?.verified !== false;

  const downloadStatement = async () => {
    try {
      const blob = await api.download(`/api/organizer/payouts/${row.organizer.id}/statement.csv`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `payout-statement-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Couldn't download the statement.");
    }
  };

  const cancelRequest = async (payout: PayoutRow) => {
    const ok = await confirm({
      title: "Cancel this payout request?",
      description: `${formatRupees(payout.amount)} goes back to your available balance. You can request it again any time.`,
      confirmLabel: "Cancel request",
      cancelLabel: "Keep request",
    });
    if (!ok) return;
    cancel.mutate(
      { organizerId: row.organizer.id, payoutId: payout.id },
      {
        onSuccess: () => toast.success("Payout request cancelled."),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't cancel the request."),
      },
    );
  };

  return (
    <Card aria-labelledby={`payouts-${row.organizer.id}`}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle id={`payouts-${row.organizer.id}`} className="flex items-center gap-2 text-lg">
            <Landmark className="h-5 w-5 text-primary" aria-hidden="true" />
            Your payouts{showName ? `: ${row.organizer.name}` : ""}
          </CardTitle>
          <CardDescription>
            ExhibitTix collects ticket and stall payments for you. Sales become available {data.holdDays} {data.holdDays === 1 ? "day" : "days"} after the event ends.
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={downloadStatement}>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" />
            Statement
          </Button>
          {row.canManage && (
            <Button type="button" size="sm" onClick={() => setRequesting(true)} disabled={balance.available < data.minimumPayoutAmount || !checked} title={!checked ? "Payouts open once ExhibitTix has verified you and your bank account" : balance.available < data.minimumPayoutAmount ? `You need at least ${formatRupees(data.minimumPayoutAmount)} available` : undefined}>
              Request payout
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="grid gap-3 sm:grid-cols-3">
          <Tile label="Available to withdraw" value={formatRupees(balance.available)} note={balance.requested > 0 ? `${formatRupees(balance.requested)} already requested` : undefined} />
          <Tile label="Coming up" value={formatRupees(balance.pending)} note={balance.nextReleaseAt ? `Next release ${dateFormat.format(new Date(balance.nextReleaseAt))}` : "Earned, not yet released"} />
          <Tile label="Paid to you so far" value={formatRupees(balance.paidOut)} />
        </dl>

        {(balance.disputeHold ?? 0) > 0 && (
          <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            {formatRupees(balance.disputeHold ?? 0)} is held back while a card dispute is open. It is released if the dispute is won, or taken off your balance if it is lost.
          </p>
        )}

        {row.bankAccount && !checked && (
          <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            {row.organizer.kycVerified === false
              ? "ExhibitTix is still verifying your organizer details. Payouts open once that is done."
              : "ExhibitTix is checking that your bank account matches your details. You can request a payout once it is confirmed."}
          </p>
        )}

        {!row.bankAccount && (
          <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            Add your bank account before you request a payout.{" "}
            <Link to="/organizer/settings?tab=payments" className="font-medium text-primary underline-offset-2 hover:underline">Open Settings</Link>
          </p>
        )}

        {row.payouts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No payouts yet. When you request one, it shows up here.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Requested</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Details</TableHead>
                <TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {row.payouts.map((payout) => {
                const style = STATUS_STYLE[payout.status];
                return (
                  <TableRow key={payout.id}>
                    <TableCell>{dateFormat.format(new Date(payout.requestedAt))}</TableCell>
                    <TableCell className="text-right font-medium">{formatRupees(payout.amount)}</TableCell>
                    <TableCell><StatusBadge status={style.status} label={payout.beingPaid ? "Being paid" : style.label} /></TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {payout.status === "PAID" && `Bank reference ${payout.bankReference ?? ""}, ${payout.processedAt ? dateFormat.format(new Date(payout.processedAt)) : ""}`}
                      {payout.status === "REJECTED" && (payout.rejectionReason ?? "Declined")}
                      {(payout.status === "REQUESTED" || payout.status === "PROCESSING") && `To account ${payout.destination.accountNumberMasked}`}
                      {payout.status === "CANCELLED" && "You cancelled this request"}
                    </TableCell>
                    <TableCell className="text-right">
                      {payout.status === "REQUESTED" && !payout.beingPaid && row.canManage && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => cancelRequest(payout)} disabled={cancel.isPending}>Cancel</Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <RequestPayoutDialog open={requesting} onOpenChange={setRequesting} row={row} minimum={data.minimumPayoutAmount} />
    </Card>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">{value}</dd>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

function RequestPayoutDialog({ open, onOpenChange, row, minimum }: { open: boolean; onOpenChange: (open: boolean) => void; row: OrganizerPayoutState; minimum: number }) {
  const request = useRequestPayout();
  const [amount, setAmount] = useState("");
  const available = row.balance.available;
  const value = Number(amount);
  const invalid = !amount || !Number.isFinite(value) || value < minimum || value > available + 0.005;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    request.mutate(
      { organizerId: row.organizer.id, amount: value },
      {
        onSuccess: () => {
          toast.success("Payout requested. We will pay it to your bank account.");
          onOpenChange(false);
          setAmount("");
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't request the payout."),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { onOpenChange(next); if (next) setAmount(String(available)); }}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Request a payout</DialogTitle>
            <DialogDescription>
              {row.bankAccount
                ? `We will pay it to ${row.bankAccount.accountHolderName}, account ${row.bankAccount.accountNumberMasked}.`
                : "Add your bank account in Settings first."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="payout-amount">Amount (₹)</Label>
            <Input id="payout-amount" type="number" inputMode="decimal" min={minimum} max={available} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby="payout-amount-help" required />
            <p id="payout-amount-help" className="text-xs text-muted-foreground">
              You can request {formatRupees(minimum)} to {formatRupees(available)}.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
            <Button type="submit" disabled={invalid || !row.bankAccount || request.isPending}>{request.isPending ? "Requesting..." : "Request payout"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
