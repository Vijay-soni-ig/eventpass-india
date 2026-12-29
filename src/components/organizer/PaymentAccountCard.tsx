import { useState, type FormEvent } from "react";
import { usePublicCommission } from "@/hooks/usePublicCommission";
import { commissionShort, hasCommission } from "@/lib/commission";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, CreditCard, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import { useFieldFromHash } from "@/hooks/useFieldFromHash";
import { PAYOUTS_QUERY_KEY, useOrganizerPayouts } from "@/hooks/organizer/useOrganizerPayouts";

interface PaymentAccountView {
  id: string;
  provider: string;
  keyId: string;
  mode: "test" | "live";
  status: "connected" | "disconnected";
  verifiedAt: string | null;
  connectedAt: string;
  disconnectedAt: string | null;
  webhookUrl: string;
}

interface PaymentAccountRow {
  organizer: { id: string; name: string };
  canManage: boolean;
  account: PaymentAccountView | null;
}

const QUERY_KEY = ["organizer-payment-account"];
const errorMessage = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/**
 * Settings card where an organizer connects their own Razorpay account.
 * Ticket and stall money goes straight to it; ExhibitTix charges 0% commission
 * and never holds it. Secrets are write-only: the form never shows saved ones.
 */
export function PaymentAccountCard() {
  const commission = usePublicCommission();
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api.get<{ organizers: PaymentAccountRow[] }>("/api/organizer/payment-account").then((r) => r.organizers),
    retry: false,
  });

  // While ExhibitTix collects for an organizer, their own Razorpay account is an option, not something to set up.
  const payouts = useOrganizerPayouts();
  const collected = new Set(
    payouts.data?.managedPaymentsEnabled ? payouts.data.organizers.filter((o) => o.mode === "PLATFORM_MANAGED").map((o) => o.organizer.id) : [],
  );
  const allCollected = !!query.data?.length && query.data.every((row) => collected.has(row.organizer.id));
  const loading = query.isLoading || payouts.isLoading;

  // A checklist link ("Online payments ready") lands here: #field-payment-account.
  useFieldFromHash(!loading);

  // Team members without money permissions get a 403: show nothing rather than an error.
  if (query.isError && /permission/i.test(errorMessage(query.error, ""))) return null;

  return (
    <Card id="field-payment-account">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CreditCard className="h-5 w-5 text-primary" aria-hidden="true" />
          {allCollected ? "Use your own Razorpay account (optional)" : "Payments"}
        </CardTitle>
        <CardDescription>
          {allCollected ? "You don't need this: ExhibitTix already collects your payments. If you connect your own account, ticket" : "Connect your own Razorpay account. Ticket"} and stall payments go straight to you{hasCommission(commission) ? `, and ExhibitTix charges a ${commissionShort(commission)} platform fee on paid orders.` : ", and ExhibitTix takes 0% commission."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {loading && <p className="text-sm text-muted-foreground" role="status">Loading payment settings…</p>}
        {query.isError && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
            Payment settings could not be loaded.
            <Button variant="outline" size="sm" onClick={() => query.refetch()}>Try again</Button>
          </div>
        )}
        {!loading && query.data?.map((row) => <OrganizerPaymentAccount key={row.organizer.id} row={row} collected={collected.has(row.organizer.id)} showName={query.data.length > 1} />)}
      </CardContent>
    </Card>
  );
}

function OrganizerPaymentAccount({ row, collected, showName }: { row: PaymentAccountRow; collected: boolean; showName: boolean }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const { account, canManage, organizer } = row;
  const connected = account?.status === "connected";
  const [editing, setEditing] = useState(!connected && !collected);
  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const idPrefix = `payment-account-${organizer.id}`;

  const save = useMutation({
    mutationFn: () => api.put<{ account: PaymentAccountView }>(`/api/organizer/payment-account/${organizer.id}`, { keyId: keyId.trim(), keySecret, webhookSecret }),
    onSuccess: () => {
      toast.success(connected ? "Razorpay keys saved" : "Razorpay connected", { description: connected ? undefined : "New ticket and stall payments will go to your account." });
      setKeySecret("");
      setWebhookSecret("");
      setEditing(false);
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: PAYOUTS_QUERY_KEY });
    },
    onError: (err) => toast.error("Could not connect Razorpay", { description: errorMessage(err, "Check your keys and try again.") }),
  });

  const disconnect = useMutation({
    mutationFn: () => api.post<{ account: PaymentAccountView }>(`/api/organizer/payment-account/${organizer.id}/disconnect`),
    onSuccess: () => {
      toast.success("Razorpay disconnected");
      setEditing(!collected);
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (err) => toast.error("Could not disconnect", { description: errorMessage(err, "Please try again.") }),
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!save.isPending) save.mutate();
  };

  const onDisconnect = async () => {
    const ok = await confirm({
      title: "Disconnect Razorpay?",
      description: `${collected ? "ExhibitTix keeps collecting your new payments." : "New paid tickets and stall bookings stop until you connect an account again."} Refunds for payments you already took still work.`,
      confirmLabel: "Disconnect",
      destructive: true,
    });
    if (ok) disconnect.mutate();
  };

  const copyWebhookUrl = async () => {
    if (!account) return;
    try {
      await navigator.clipboard.writeText(account.webhookUrl);
      toast.success("Webhook URL copied");
    } catch {
      toast.error("Could not copy. Select the URL and copy it instead.");
    }
  };

  return (
    <section aria-labelledby={`${idPrefix}-title`} className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${idPrefix}-title`} className="font-medium">{showName ? organizer.name : "Razorpay account"}</h3>
        {connected ? (
          <>
            <StatusBadge status="active" label="Connected" />
            <StatusBadge status={account!.mode === "live" ? "live" : "pending"} label={account!.mode === "live" ? "Live mode" : "Test mode"} />
          </>
        ) : (
          <StatusBadge status="inactive" label="Not connected" />
        )}
      </div>

      {connected && account && (
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Key ID</dt>
            <dd className="font-mono break-all">{account.keyId}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Checked with Razorpay</dt>
            <dd>{account.verifiedAt ? formatDateTime(account.verifiedAt) : "Not yet"}</dd>
          </div>
        </dl>
      )}
      {connected && account?.mode === "test" && (
        <p className="text-sm text-warning-ink">Test mode keys take practice payments only. Switch to your live keys before you start selling.</p>
      )}
      {connected && collected && (
        <p className="text-sm text-muted-foreground">ExhibitTix collects your new payments, so this account is not used for them. To use it instead, turn off "Collect my payments through ExhibitTix" above.</p>
      )}
      {!connected && !collected && (
        <p className="text-sm text-muted-foreground">
          Until you connect an account, visitors and exhibitors can't pay by card or online banking. Free tickets still work, and you can take ticket payments straight to your UPI below.
        </p>
      )}

      {account && (
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-webhook`}>Webhook URL</Label>
          <div className="flex gap-2">
            <Input id={`${idPrefix}-webhook`} value={account.webhookUrl} readOnly className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" variant="outline" size="icon" onClick={copyWebhookUrl} aria-label="Copy webhook URL">
              <Copy className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            In Razorpay, add this URL as a webhook with the events payment.captured, payment.failed, refund.processed and refund.failed, plus payment.dispute.created, payment.dispute.under_review, payment.dispute.won and payment.dispute.lost so card disputes show up here, using the same webhook secret you enter here.
          </p>
        </div>
      )}

      {canManage && editing && (
        <form onSubmit={onSubmit} className="space-y-4 rounded-lg border p-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>
              In your Razorpay dashboard, open Account &amp; Settings, then API Keys, and generate a key.{" "}
              <a href="https://dashboard.razorpay.com/app/website-app-settings/api-keys" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
                Open Razorpay <ExternalLink className="h-3 w-3" aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
            <li>Choose a webhook secret (any long random text). You'll enter it here and in Razorpay.</li>
            <li>Save. We check the keys with Razorpay before saving them.</li>
          </ol>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-key-id`}>Key ID</Label>
            <Input id={`${idPrefix}-key-id`} value={keyId} onChange={(e) => setKeyId(e.target.value)} placeholder="rzp_live_..." autoComplete="off" spellCheck={false} maxLength={64} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-key-secret`}>Key Secret</Label>
            <Input id={`${idPrefix}-key-secret`} type="password" value={keySecret} onChange={(e) => setKeySecret(e.target.value)} autoComplete="new-password" maxLength={128} minLength={8} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-webhook-secret`}>Webhook secret</Label>
            <Input id={`${idPrefix}-webhook-secret`} type="password" value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} autoComplete="new-password" maxLength={128} minLength={8} required />
          </div>
          <p className="text-xs text-muted-foreground">Your secrets are encrypted and never shown again, even to you.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "Checking with Razorpay…" : connected ? "Save new keys" : "Connect Razorpay"}</Button>
            {(connected || collected) && <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={save.isPending}>Cancel</Button>}
          </div>
        </form>
      )}

      {canManage && !connected && collected && !editing && (
        <Button type="button" variant="outline" onClick={() => setEditing(true)}>Connect my own account</Button>
      )}

      {canManage && connected && !editing && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => { setKeyId(account?.keyId ?? ""); setEditing(true); }}>Update keys</Button>
          <Button type="button" variant="outline" onClick={onDisconnect} disabled={disconnect.isPending}>
            {disconnect.isPending ? "Disconnecting…" : "Disconnect"}
          </Button>
        </div>
      )}
      {!canManage && (
        <p className="text-sm text-muted-foreground">Only the account owner can connect or change the Razorpay account.</p>
      )}
    </section>
  );
}
