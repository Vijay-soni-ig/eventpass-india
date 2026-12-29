import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Check, CheckCircle2, Copy, Receipt, Smartphone, XCircle } from "lucide-react";
import { toast } from "sonner";
import Header from "@/components/layout/Header";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { useVisitorOrder, type VisitorOrder } from "@/hooks/useStallShop";
import { api, ApiError } from "@/lib/apiClient";
import { formatMoney } from "@/lib/money";

function PayBox({ order, pay, onPaid, busy }: { order: VisitorOrder; pay: NonNullable<VisitorOrder["pay"]>; onPaid: () => void; busy: boolean }) {
  const [copied, setCopied] = useState(false);
  // UPI apps live on phones; on a computer the code is scanned instead.
  const onPhone = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const [opened, setOpened] = useState(!onPhone);
  const copy = async () => {
    try { await navigator.clipboard.writeText(pay.upiId); setCopied(true); } catch { toast.error("Could not copy. Type the UPI ID yourself."); }
  };
  return (
    <section aria-label="Pay" className="space-y-4 rounded-xl border border-border bg-card p-5 text-center">
      <p className="font-display text-3xl font-semibold tabular-nums">{formatMoney(order.total)}</p>
      <p className="break-words text-sm text-muted-foreground">to {pay.payeeName}</p>
      {onPhone && <Button asChild size="lg" variant={opened ? "outline" : "default"} className="w-full" onClick={() => setOpened(true)}><a href={pay.upiUri}><Smartphone className="mr-2 h-4 w-4" aria-hidden="true" />Pay in your UPI app</a></Button>}
      <img src={pay.qrImage} alt="UPI QR code for this order" className="mx-auto h-48 w-48 rounded-lg border border-border bg-white p-1" />
      <div className="flex items-center justify-center gap-2 text-sm">
        <span className="break-all">{pay.upiId}</span>
        <Button size="icon" variant="ghost" className="h-11 w-11" aria-label="Copy the UPI ID" onClick={() => void copy()}>{copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}</Button>
      </div>
      <Button size="lg" variant={opened ? "default" : "outline"} className="w-full" disabled={busy} onClick={onPaid}>I have paid</Button>
    </section>
  );
}

/** One order at a stall: pay, show the number, collect. Opens with its own link, without a login. */
export default function StallOrder() {
  const { orderId } = useParams();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const { data: order, error, isLoading, refetch } = useVisitorOrder(orderId);
  const act = useMutation({
    mutationFn: (what: "said-paid" | "cancel") => api.post(`/api/stall-shop/order/${encodeURIComponent(orderId!)}/${what}`),
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "No internet connection right now. Please try again."),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["stall-order", orderId] }),
  });
  const cancel = async () => {
    if (await confirm({ title: "Cancel this order?", description: "Only if you haven't paid yet.", confirmLabel: "Cancel the order", cancelLabel: "Keep it", destructive: true })) act.mutate("cancel");
  };
  const gone = error instanceof ApiError && error.status === 404;

  const heading = !order ? "" : order.status === "HANDED_OVER" ? "All done, enjoy!" : order.status === "CANCELLED" ? "This order is cancelled" : order.status === "PAID" ? "Paid. You can collect it" : order.saidPaid ? "The stall is checking your payment" : "Pay the stall";
  const text = !order ? "" : order.status === "PAID" ? "Show this screen at the stall." : order.status === "CANCELLED" ? "If you paid, please ask at the stall for your money back." : order.status === "NEW" && order.saidPaid ? "Show this screen and your UPI receipt at the stall." : null;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SeoHead title="Your stall order | ExhibitTix" robots="noindex, nofollow" />
      <Header />
      <main className="container mx-auto w-full max-w-md flex-1 space-y-6 px-4 py-8">
        {isLoading && <LoadingState label="Opening your order..." />}
        {gone && <EmptyState icon={Receipt} title="We can't find this order" description="Scan the sign at the stall to start again." />}
        {error && !gone && !order && <ErrorState description="We couldn't open your order. It isn't lost, try again." onRetry={() => void refetch()} />}
        {order && (
          <>
            <div className="space-y-2 text-center" role="status">
              {(order.status === "PAID" || order.status === "HANDED_OVER") && <CheckCircle2 className="mx-auto h-14 w-14 text-success-ink" aria-hidden="true" />}
              {order.status === "CANCELLED" && <XCircle className="mx-auto h-14 w-14 text-muted-foreground" aria-hidden="true" />}
              <h1 className="font-display text-2xl font-semibold">{heading}</h1>
              {text && <p className="text-muted-foreground">{text}</p>}
            </div>
            {order.status === "NEW" && !order.saidPaid && order.pay && <PayBox order={order} pay={order.pay} busy={act.isPending} onPaid={() => act.mutate("said-paid")} />}
            <section aria-label="Your order" className="space-y-3 rounded-xl border border-border bg-card p-5">
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-display text-xl font-semibold">Order {order.number}</p>
                <p className="min-w-0 truncate text-sm text-muted-foreground">{order.customerName}</p>
              </div>
              <ul className="space-y-1 text-sm">
                {order.lines.map((line, index) => <li key={index} className="flex justify-between gap-3"><span className="min-w-0 break-words">{line.quantity} × {line.name}</span><span className="tabular-nums">{formatMoney(line.price * line.quantity)}</span></li>)}
              </ul>
              <p className="flex justify-between border-t border-border pt-3 font-semibold"><span>Total</span><span className="tabular-nums">{formatMoney(order.total)}</span></p>
              <p className="break-words text-sm text-muted-foreground">{order.companyName}, {order.eventTitle}</p>
            </section>
            <div className="flex flex-col items-center gap-1">
              {(order.status === "HANDED_OVER" || order.status === "CANCELLED") && <Button asChild variant="outline"><Link to={`/stall/${order.shopToken}`}>Order something else</Link></Button>}
              {order.status === "NEW" && !order.saidPaid && <Button variant="ghost" disabled={act.isPending} onClick={() => void cancel()}>Cancel the order</Button>}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
