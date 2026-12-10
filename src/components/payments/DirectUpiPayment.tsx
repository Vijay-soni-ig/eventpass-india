import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Copy, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import type { DirectCheckout } from "@/lib/directCheckout";

const UTR_PATTERN = /^[A-Z0-9]{8,22}$/;
const normalizeUtr = (value: string) => value.replace(/[\s-]/g, "").toUpperCase();

/**
 * Pay the organizer straight from a UPI app, then type the payment reference
 * (UTR). Tickets are issued only after the organizer confirms the money arrived.
 */
export function DirectUpiPayment({ orderId, checkout, holdEnded, onStartAgain, onSubmitted }: {
  orderId: string;
  checkout: DirectCheckout;
  holdEnded: boolean;
  onStartAgain: () => void;
  /** The reference was accepted: the short checkout timer no longer applies. */
  onSubmitted?: () => void;
}) {
  const [utr, setUtr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirmBy, setConfirmBy] = useState<string | null>(null);
  const normalized = normalizeUtr(utr);
  const utrInvalid = normalized.length > 0 && !UTR_PATTERN.test(normalized);
  const amount = `₹${checkout.amount.toLocaleString("en-IN")}`;

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !UTR_PATTERN.test(normalized)) return;
    setSubmitting(true);
    try {
      const result = await api.post<{ confirmBy: string | null }>(`/api/event-ticket-orders/${orderId}/direct-payment`, { utr: normalized });
      setConfirmBy(result.confirmBy ?? "");
      onSubmitted?.();
    } catch (err) {
      toast.error("Could not send the reference", { description: err instanceof ApiError ? err.message : "Please try again." });
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmBy !== null) {
    return (
      <div className="py-6 text-center" role="status">
        <CheckCircle2 className="mx-auto mb-3 h-10 w-10 text-primary" aria-hidden="true" />
        <h2 className="text-lg font-semibold">Waiting for the organizer to confirm</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          We sent your payment reference <span className="font-mono">{normalized}</span> to {checkout.direct.payeeName}. Your tickets are held and will appear in My tickets as soon as they confirm the payment
          {confirmBy ? <>, at the latest by {formatDateTime(confirmBy)}</> : null}.
        </p>
        <p className="mx-auto mt-2 max-w-md text-xs text-muted-foreground">If they can't find your payment, the tickets are released. Contact the organizer with your reference if that happens.</p>
        <Button asChild className="mt-5"><Link to="/my-tickets">Go to My tickets</Link></Button>
      </div>
    );
  }

  if (holdEnded) {
    return (
      <div role="alert" className="mx-auto my-6 max-w-sm rounded-lg border border-warning/40 bg-warning/10 p-3 text-center text-sm">
        <p className="font-medium">Your hold ended.</p>
        <p className="mt-1 text-muted-foreground">If you already paid, contact the organizer with your payment reference. Otherwise start again.</p>
        <Button className="mt-3" onClick={onStartAgain}>Start again</Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border p-4 text-center">
        <p className="text-sm text-muted-foreground">Pay <span className="font-semibold text-foreground">{amount}</span> to</p>
        <p className="mt-1 text-lg font-semibold">{checkout.direct.payeeName}</p>
        {checkout.direct.qrDataUrl && (
          <img src={checkout.direct.qrDataUrl} alt={`UPI QR code to pay ${amount} to ${checkout.direct.payeeName}`} className="mx-auto mt-3 h-56 w-56" />
        )}
        <div className="mt-3 flex items-center justify-center gap-2">
          <span className="font-mono text-sm break-all">{checkout.direct.upiId}</span>
          <Button type="button" variant="ghost" size="icon" onClick={() => copy(checkout.direct.upiId, "UPI ID")} aria-label="Copy UPI ID"><Copy className="h-4 w-4" aria-hidden="true" /></Button>
        </div>
        {checkout.direct.upiUri && (
          <Button asChild variant="outline" className="mt-3 md:hidden">
            <a href={checkout.direct.upiUri}><Smartphone className="mr-2 h-4 w-4" aria-hidden="true" />Open UPI app</a>
          </Button>
        )}
        <p className="mt-3 text-xs text-muted-foreground">Scan with any UPI app (Google Pay, PhonePe, Paytm, BHIM) or pay the UPI ID. Add the note <span className="font-mono">{checkout.direct.reference}</span> if your app asks.</p>
        {checkout.direct.instructions && <p className="mt-3 whitespace-pre-line rounded-lg bg-muted/50 p-3 text-left text-sm">{checkout.direct.instructions}</p>}
      </div>

      <form onSubmit={submit} className="space-y-3">
        <div className="space-y-2">
          <Label htmlFor="direct-utr">Payment reference number (UTR)</Label>
          <Input id="direct-utr" value={utr} onChange={(e) => setUtr(e.target.value)} inputMode="text" autoComplete="off" spellCheck={false} maxLength={30} placeholder="12-digit number from your UPI app" aria-invalid={utrInvalid} aria-describedby="direct-utr-help" required />
          <p id="direct-utr-help" className={`text-xs ${utrInvalid ? "text-destructive" : "text-muted-foreground"}`}>
            {utrInvalid ? "Enter 8 to 22 letters and digits, exactly as your app shows it." : "After paying, open the payment in your UPI app and copy the UTR or reference number."}
          </p>
        </div>
        <Button type="submit" className="w-full" disabled={submitting || !UTR_PATTERN.test(normalized)}>{submitting ? "Sending…" : "I have paid, send reference"}</Button>
        <p className="text-xs text-muted-foreground">The organizer checks their bank and confirms. Your tickets are issued after that, not straight away.</p>
      </form>
    </div>
  );
}
