import { useState, type FormEvent } from "react";
import { Landmark } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatRupees,
  useOrganizerPayouts,
  useSaveBankAccount,
  useSetAutoPayout,
  useSetCollectionMode,
  type OrganizerPayoutState,
  type OrganizerPayoutsResponse,
} from "@/hooks/organizer/useOrganizerPayouts";

const IFSC_PATTERN = /^[A-Za-z]{4}0[A-Za-z0-9]{6}$/;
const errorMessage = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/**
 * Settings card for managed payments: "No Razorpay account? ExhibitTix collects the money and pays you."
 * Shown only once the platform has switched managed payments on. New organizers start on it; the owner can turn it off, and adds the bank account
 * the payouts go to; selling needs no bank details, requesting a payout does.
 */
export function ManagedPaymentsCard() {
  const query = useOrganizerPayouts();
  if (query.isError || !query.data?.managedPaymentsEnabled) return null;
  const data = query.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Landmark className="h-5 w-5 text-primary" aria-hidden="true" />
          Let ExhibitTix collect and pay you
        </CardTitle>
        <CardDescription>
          No Razorpay account needed. Buyers pay ExhibitTix, and we pay you into your bank account {data.holdDays} {data.holdDays === 1 ? "day" : "days"} after
          your event ends. You can ask for a payout of {formatRupees(data.minimumPayoutAmount)} or more.
          If a buyer is refunded or you cancel an event, Razorpay keeps its payment fee (about 2.36%), and that fee comes off your balance.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {data.organizers.map((row) => <ManagedPaymentsForm key={row.organizer.id} row={row} data={data} showName={data.organizers.length > 1} />)}
      </CardContent>
    </Card>
  );
}

function ManagedPaymentsForm({ row, data, showName }: { row: OrganizerPayoutState; data: OrganizerPayoutsResponse; showName: boolean }) {
  const setMode = useSetCollectionMode();
  const saveBank = useSaveBankAccount();
  const setAuto = useSetAutoPayout();
  const managed = row.mode === "PLATFORM_MANAGED";
  // Money from earlier sales is still owed after switching back, so the account it goes to stays editable.
  const stillOwed = row.balance.available > 0 || row.balance.pending > 0 || row.balance.requested > 0;
  const idPrefix = `managed-payments-${row.organizer.id}`;
  const [holder, setHolder] = useState(row.bankAccount?.accountHolderName ?? "");
  const [accountNumber, setAccountNumber] = useState("");
  const [ifsc, setIfsc] = useState(row.bankAccount?.ifsc ?? "");
  const [bankName, setBankName] = useState(row.bankAccount?.bankName ?? "");
  const [editingBank, setEditingBank] = useState(!row.bankAccount);

  const ifscInvalid = ifsc.trim().length > 0 && !IFSC_PATTERN.test(ifsc.trim());
  const numberInvalid = accountNumber.length > 0 && !/^\d{9,18}$/.test(accountNumber);

  const toggle = (next: boolean) =>
    setMode.mutate(
      { organizerId: row.organizer.id, mode: next ? "PLATFORM_MANAGED" : "OWN_GATEWAY" },
      {
        onSuccess: () => toast.success(next ? "ExhibitTix will now collect your payments." : "ExhibitTix has stopped collecting for you. Connect your own Razorpay account or UPI below to keep selling."),
        onError: (err) => toast.error(errorMessage(err, "Couldn't change how you are paid.")),
      },
    );

  const toggleAuto = (next: boolean) =>
    setAuto.mutate(
      { organizerId: row.organizer.id, enabled: next },
      {
        onSuccess: () => toast.success(next ? "Weekly payouts are on." : "Weekly payouts are off."),
        onError: (err) => toast.error(errorMessage(err, "Couldn't change weekly payouts.")),
      },
    );

  const submitBank = (event: FormEvent) => {
    event.preventDefault();
    saveBank.mutate(
      { organizerId: row.organizer.id, accountHolderName: holder.trim(), accountNumber, ifsc: ifsc.trim().toUpperCase(), bankName: bankName.trim() || undefined },
      {
        onSuccess: () => {
          toast.success("Bank account saved.");
          setAccountNumber("");
          setEditingBank(false);
        },
        onError: (err) => toast.error(errorMessage(err, "Couldn't save the bank account.")),
      },
    );
  };

  return (
    <div className="space-y-4">
      {showName && <h3 className="text-sm font-semibold">{row.organizer.name}</h3>}
      <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-switch`} className="text-sm font-medium">Collect my payments through ExhibitTix</Label>
          <p className="text-sm text-muted-foreground">
            {managed
              ? "New ticket and stall sales are collected by ExhibitTix and added to your balance. Your own Razorpay account is not used for them."
              : "Turn this on to sell paid tickets and stalls without your own payment account."}
          </p>
          {!row.canManage && <p className="text-xs text-muted-foreground">Only the organizer's owner can change this.</p>}
        </div>
        <Switch
          id={`${idPrefix}-switch`}
          aria-label={`Collect payments through ExhibitTix${showName ? ` for ${row.organizer.name}` : ""}`}
          checked={managed}
          disabled={!row.canManage || setMode.isPending}
          onCheckedChange={toggle}
        />
      </div>

      {(managed || stillOwed) && (
        <div className="space-y-3 rounded-lg border p-4">
          <h4 className="text-sm font-medium">Where we pay you</h4>
          {row.bankAccount && !editingBank ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <p>
                {row.bankAccount.accountHolderName}, {row.bankAccount.bankName ? `${row.bankAccount.bankName}, ` : ""}
                account {row.bankAccount.accountNumberMasked}, IFSC {row.bankAccount.ifsc}
              </p>
              {row.canManage && <Button type="button" variant="outline" size="sm" onClick={() => setEditingBank(true)}>Change bank account</Button>}
            </div>
          ) : row.canManage ? (
            <form onSubmit={submitBank} className="grid gap-4 sm:grid-cols-2">
              <p className="text-sm text-muted-foreground sm:col-span-2">
                {managed ? "You can sell now. " : ""}Add your bank account before you ask for your first payout (payouts are at least {formatRupees(data.minimumPayoutAmount)}).
              </p>
              <div className="space-y-2">
                <Label htmlFor={`${idPrefix}-holder`}>Name on the bank account</Label>
                <Input id={`${idPrefix}-holder`} value={holder} onChange={(e) => setHolder(e.target.value)} autoComplete="off" required />
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${idPrefix}-number`}>Account number</Label>
                <Input
                  id={`${idPrefix}-number`}
                  inputMode="numeric"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ""))}
                  autoComplete="off"
                  aria-invalid={numberInvalid}
                  placeholder={row.bankAccount ? `Saved: ${row.bankAccount.accountNumberMasked}` : undefined}
                  required
                />
                {numberInvalid && <p role="alert" className="text-xs text-destructive">The account number is 9 to 18 digits.</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${idPrefix}-ifsc`}>IFSC code</Label>
                <Input id={`${idPrefix}-ifsc`} value={ifsc} onChange={(e) => setIfsc(e.target.value.toUpperCase())} maxLength={11} autoComplete="off" aria-invalid={ifscInvalid} required />
                {ifscInvalid && <p role="alert" className="text-xs text-destructive">An IFSC code has 11 characters, like HDFC0001234.</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${idPrefix}-bank`}>Bank name (optional)</Label>
                <Input id={`${idPrefix}-bank`} value={bankName} onChange={(e) => setBankName(e.target.value)} autoComplete="off" />
              </div>
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" disabled={saveBank.isPending || ifscInvalid || numberInvalid || holder.trim().length < 2 || accountNumber.length < 9 || !IFSC_PATTERN.test(ifsc.trim())}>
                  {saveBank.isPending ? "Saving..." : "Save bank account"}
                </Button>
                {row.bankAccount && <Button type="button" variant="ghost" onClick={() => setEditingBank(false)}>Cancel</Button>}
              </div>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">The organizer's owner has not added a bank account yet.</p>
          )}
        </div>
      )}

      {managed && row.bankAccount && (
        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-weekly`} className="text-sm font-medium">Pay me every week</Label>
            <p className="text-sm text-muted-foreground">
              Once a week we ask for your whole available balance to be paid, if it is at least {formatRupees(data.minimumPayoutAmount)}. You can still ask for a payout yourself any time.
            </p>
          </div>
          <Switch
            id={`${idPrefix}-weekly`}
            aria-label={`Pay me every week${showName ? ` for ${row.organizer.name}` : ""}`}
            checked={row.autoPayoutEnabled}
            disabled={!row.canManage || setAuto.isPending}
            onCheckedChange={toggleAuto}
          />
        </div>
      )}
    </div>
  );
}
