import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { api } from "@/lib/apiClient";

interface DirectSettingsView {
  enabled: boolean;
  upiId: string;
  payeeName: string;
  instructions: string | null;
  updatedAt: string;
}

interface Row {
  organizer: { id: string; name: string };
  canManage: boolean;
  direct: DirectSettingsView | null;
}

/** Same request as the Razorpay card, so both stay in step. */
const QUERY_KEY = ["organizer-payment-account"];
const UPI_ID_PATTERN = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;
const errorMessage = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/**
 * Settings card for "Pay the organizer directly": buyers pay the organizer's
 * own UPI ID and type the payment reference; the organizer confirms each
 * payment from Payments before tickets are issued. Works without Razorpay.
 */
export function DirectPaymentCard() {
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api.get<{ organizers: Row[] }>("/api/organizer/payment-account").then((r) => r.organizers),
    retry: false,
  });
  if (query.isError) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Smartphone className="h-5 w-5 text-primary" aria-hidden="true" />
          Take payment directly by UPI
        </CardTitle>
        <CardDescription>
          No Razorpay account? Buyers can pay your UPI ID straight from their UPI app. You check your bank and confirm each payment, then their tickets are issued. No processing fee is added.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {query.isLoading && <p className="text-sm text-muted-foreground" role="status">Loading…</p>}
        {query.data?.map((row) => <DirectSettingsForm key={row.organizer.id} row={row} showName={query.data.length > 1} />)}
      </CardContent>
    </Card>
  );
}

function DirectSettingsForm({ row, showName }: { row: Row; showName: boolean }) {
  const queryClient = useQueryClient();
  const { direct, canManage, organizer } = row;
  const [enabled, setEnabled] = useState(direct?.enabled ?? true);
  const [upiId, setUpiId] = useState(direct?.upiId ?? "");
  const [payeeName, setPayeeName] = useState(direct?.payeeName ?? organizer.name);
  const [instructions, setInstructions] = useState(direct?.instructions ?? "");
  const idPrefix = `direct-payment-${organizer.id}`;
  const upiInvalid = upiId.trim().length > 0 && !UPI_ID_PATTERN.test(upiId.trim());

  const save = useMutation({
    mutationFn: () => api.put<{ direct: DirectSettingsView }>(`/api/organizer/payment-account/${organizer.id}/direct`, {
      enabled,
      upiId: upiId.trim(),
      payeeName: payeeName.trim(),
      instructions: instructions.trim() || null,
    }),
    onSuccess: (result) => {
      toast.success(result.direct.enabled ? "Direct UPI payments are on" : "Direct UPI payments are off");
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (err) => toast.error("Could not save", { description: errorMessage(err, "Check the details and try again.") }),
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!save.isPending && !upiInvalid) save.mutate();
  };

  return (
    <section aria-labelledby={`${idPrefix}-title`} className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${idPrefix}-title`} className="font-medium">{showName ? organizer.name : "Your UPI details"}</h3>
        <StatusBadge status={direct?.enabled ? "active" : "inactive"} label={direct?.enabled ? "On" : "Off"} />
      </div>
      {!canManage ? (
        direct ? (
          <p className="text-sm text-muted-foreground">Buyers pay <span className="font-mono">{direct.upiId}</span> ({direct.payeeName}). Only the account owner can change this.</p>
        ) : (
          <p className="text-sm text-muted-foreground">Only the account owner can set up direct UPI payments.</p>
        )
      ) : (
        <form onSubmit={onSubmit} className="space-y-4 rounded-lg border p-4">
          <div className="flex items-center justify-between gap-4">
            <Label id={`${idPrefix}-enabled-label`} htmlFor={`${idPrefix}-enabled`} className="leading-snug">Offer "Pay the organizer directly" at checkout</Label>
            <Switch id={`${idPrefix}-enabled`} aria-labelledby={`${idPrefix}-enabled-label`} checked={enabled} onCheckedChange={setEnabled} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-upi`}>UPI ID</Label>
            <Input id={`${idPrefix}-upi`} value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="yourname@okhdfcbank" autoComplete="off" spellCheck={false} maxLength={100} required aria-invalid={upiInvalid} aria-describedby={upiInvalid ? `${idPrefix}-upi-error` : undefined} />
            {upiInvalid && <p id={`${idPrefix}-upi-error`} className="text-xs text-destructive">Enter a UPI ID like yourname@okhdfcbank.</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-payee`}>Name buyers see</Label>
            <Input id={`${idPrefix}-payee`} value={payeeName} onChange={(e) => setPayeeName(e.target.value)} maxLength={100} minLength={2} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-instructions`}>Note for buyers <span className="text-muted-foreground">(optional)</span></Label>
            <Textarea id={`${idPrefix}-instructions`} value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={500} rows={3} placeholder="For example, bank transfer details for buyers who can't use UPI" />
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>Tickets are held for the buyer for up to 48 hours while you check your bank. Confirm or reject each payment from Payments.</li>
            <li>The money goes straight to you. If you need to refund, send it back yourself, then mark it refunded in Payments.</li>
          </ul>
          <Button type="submit" variant="outline" disabled={save.isPending || upiInvalid}>{save.isPending ? "Saving…" : "Save UPI details"}</Button>
        </form>
      )}
    </section>
  );
}
