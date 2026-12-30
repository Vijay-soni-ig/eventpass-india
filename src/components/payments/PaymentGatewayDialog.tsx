import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CheckCircle2, XCircle, ShieldCheck, FlaskConical } from "lucide-react";
import { useVerifyPayment, useMockCompletePayment, type Payment, type PaymentOrder } from "@/hooks/usePayments";
import { toast } from "sonner";
import { inApp, payInApp } from "@/lib/nativeApp";
import { buildRazorpayCheckoutOptions } from "./razorpayCheckoutOptions";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

interface PaymentGatewayDialogProps {
  open: boolean;
  onClose: () => void;
  payment: Payment;
  order: PaymentOrder;
  onSettled: (status: Payment["status"]) => void;
}

/**
 * Opens the real Razorpay checkout widget when a public key is configured;
 * otherwise renders a clearly-labeled mock gateway screen. Either way, the
 * dialog never marks the payment successful itself — it only ever triggers
 * a server call (checkout-signature verify, or the mock-provider's own
 * simulated decision) and reflects back whatever status the server
 * actually recorded.
 */
export function PaymentGatewayDialog({ open, onClose, payment, order, onSettled }: PaymentGatewayDialogProps) {
  const verifyPayment = useVerifyPayment();
  const mockComplete = useMockCompletePayment();
  const [result, setResult] = useState<Payment["status"] | null>(null);
  const isMock = order.provider === "mock";
  const [gateway, setGateway] = useState<"open" | "unavailable" | "checking">("open");
  const [attempt, setAttempt] = useState(0);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) setResult(null);
  }, [open]);

  useEffect(() => {
    if (!open || isMock) return;
    if (!order.publicKey) return setGateway("unavailable");
    setGateway("open");
    let paid = false;
    const options = buildRazorpayCheckoutOptions({
      publicKey: order.publicKey,
      providerOrderId: order.providerOrderId,
      amount: payment.amount,
      currency: payment.currency,
      // Back to where they came from, instead of waiting for a payment window that is gone.
      onClosed: () => {
        if (!paid) close.current();
      },
      onPaid: async (response) => {
        paid = true;
        setGateway("checking");
        try {
          const updated = await verifyPayment.mutateAsync({
            paymentId: payment.id,
            providerOrderId: response.razorpay_order_id,
            providerPaymentId: response.razorpay_payment_id,
            signature: response.razorpay_signature,
          });
          setResult(updated.status);
          onSettled(updated.status);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Payment verification failed");
        }
      },
    });
    if (inApp) {
      // Razorpay's own screen for apps: it opens the UPI apps on the phone, which its web window cannot do in an app.
      const { handler, modal, ...plain } = options;
      payInApp(plain).then((response) => void handler(response as unknown as Parameters<typeof handler>[0]), () => modal?.ondismiss());
      return;
    }
    // Real gateway path: load Razorpay's checkout script and open the
    // widget. Inert in this environment (no live key configured), but this
    // is the actual integration, not a placeholder.
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => {
      if (!window.Razorpay) return setGateway("unavailable");
      new window.Razorpay(options).open();
    };
    script.onerror = () => setGateway("unavailable");
    document.body.appendChild(script);
    return () => {
      document.body.removeChild(script);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isMock, order.publicKey, attempt]);

  const handleSimulate = (outcome: "success" | "failure") => {
    mockComplete.mutate(
      { paymentId: payment.id, outcome },
      {
        onSuccess: (updated) => {
          setResult(updated.status);
          onSettled(updated.status);
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to simulate payment"),
      }
    );
  };

  return (
    // Razorpay draws its own window over the page. A modal dialog would take every click and key meant for it.
    <Dialog open={open} modal={isMock} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" onInteractOutside={(event) => !isMock && event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{isMock ? "Test Payment Gateway" : "Complete Payment"}</DialogTitle>
        </DialogHeader>

        {result === "paid" && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <CheckCircle2 className="w-12 h-12 text-success-ink" />
            <p className="font-medium">Payment verified successfully</p>
          </div>
        )}
        {result === "failed" && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <XCircle className="w-12 h-12 text-destructive" />
            <p className="font-medium">Payment failed</p>
            <p className="text-sm text-muted-foreground">No charge was confirmed. You can try again.</p>
          </div>
        )}

        {!result && isMock && (
          <div className="min-w-0 space-y-4">
            <div className="flex items-start gap-3 bg-warning/10 border border-warning/20 rounded-lg p-3 text-sm">
              <FlaskConical className="w-4 h-4 flex-shrink-0 mt-0.5 text-warning-ink" />
              <p>
                No live payment gateway is configured. This simulates the gateway's own outcome — the server still
                verifies a signed callback exactly as it would for a real provider.
              </p>
            </div>
            <div className="rounded-lg border border-border p-4 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Amount</span>
                <span className="font-semibold">
                  ₹{Number(payment.amount).toLocaleString("en-IN")} {payment.currency}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button className="flex-1" onClick={() => handleSimulate("success")} disabled={mockComplete.isPending}>
                Simulate Success
              </Button>
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => handleSimulate("failure")}
                disabled={mockComplete.isPending}
              >
                Simulate Failure
              </Button>
            </div>
          </div>
        )}

        {!result && !isMock && (
          <div className="flex flex-col items-center gap-3 py-6 text-center text-sm text-muted-foreground">
            <ShieldCheck className="w-8 h-8 text-primary" />
            {gateway === "checking" ? (
              <p role="status">Checking your payment. If this takes long you can close this: your booking updates by itself, so don't pay again.</p>
            ) : gateway === "unavailable" ? (
              <>
                <p role="alert">The payment page could not open. You have not been charged. Check your connection and try again.</p>
                {order.publicKey && <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}
              </>
            ) : (
              <p role="status">Waiting for the payment gateway...</p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
