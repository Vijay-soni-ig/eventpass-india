import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import { ticketOrderLinesLabel } from "@/lib/ticketOrderLines";
import { formatMoney } from "@/lib/money";

interface AwaitingOrder {
  orderId: string;
  paymentId: string;
  event: { id: string; title: string };
  buyerName: string | null;
  buyerEmail: string | null;
  buyerPhone: string | null;
  lines: Array<{ ticketType: string; quantity: number }>;
  quantity: number;
  amount: number;
  currency: string;
  utr: string | null;
  submittedAt: string;
  confirmBy: string | null;
}

const QUERY_KEY = ["organizer-direct-payments-awaiting"];

/**
 * Ticket orders paid straight to the organizer's UPI that wait for the
 * organizer to check their bank. Confirm issues the tickets; reject frees them.
 * Shows nothing when nothing is waiting.
 */
export function DirectPaymentsAwaiting({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api.get<{ orders: AwaitingOrder[] }>("/api/organizer/payments/direct/awaiting").then((r) => r.orders),
    refetchInterval: 60_000,
  });

  const decide = useMutation({
    mutationFn: ({ paymentId, decision }: { paymentId: string; decision: "confirm" | "reject" }) =>
      api.post(`/api/organizer/payments/${paymentId}/direct/${decision}`, {}),
    onSuccess: (_result, { decision }) => {
      toast.success(decision === "confirm" ? "Payment confirmed. Tickets were sent to the buyer." : "Payment rejected. The tickets were released.");
    },
    onError: (err) => toast.error("Could not update the payment", { description: err instanceof ApiError ? err.message : "Please try again." }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ["organizer-payments"] });
    },
  });

  const orders = query.data ?? [];
  if (orders.length === 0) return null;

  const onReject = async (order: AwaitingOrder) => {
    const ok = await confirm({
      title: "Reject this payment?",
      description: `Only reject if reference ${order.utr ?? ""} is not in your bank account. The ${order.quantity === 1 ? "ticket is" : "tickets are"} released, and the buyer sees in My tickets that the payment was not found.`,
      confirmLabel: "Reject payment",
      destructive: true,
    });
    if (ok) decide.mutate({ paymentId: order.paymentId, decision: "reject" });
  };

  return (
    <Card className="border-warning/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Smartphone className="h-5 w-5 text-primary" aria-hidden="true" />
          {orders.length === 1 ? "1 UPI payment to check" : `${orders.length} UPI payments to check`}
        </CardTitle>
        <CardDescription>
          These buyers say they paid your UPI. Find each reference number (UTR) in your bank or UPI app, then confirm it. If you don't decide before the deadline, the tickets are released.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {orders.map((order) => {
            const busy = decide.isPending && decide.variables?.paymentId === order.paymentId;
            return (
              <li key={order.orderId} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1 text-sm">
                  <p className="font-medium">
                    {formatMoney(order.amount)} · UTR <span className="font-mono">{order.utr}</span>
                  </p>
                  <p>{order.buyerName ?? order.buyerEmail} · {ticketOrderLinesLabel(order.lines.map((line) => ({ name: line.ticketType, quantity: line.quantity })))} · {order.event.title}</p>
                  <p className="text-xs text-muted-foreground">
                    Sent {formatDateTime(order.submittedAt)}{order.confirmBy ? ` · decide by ${formatDateTime(order.confirmBy)}` : ""}
                    {order.buyerPhone ? ` · ${order.buyerPhone}` : ""}
                  </p>
                </div>
                {canManage && (
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => decide.mutate({ paymentId: order.paymentId, decision: "confirm" })} disabled={busy}>
                      {busy && decide.variables?.decision === "confirm" ? "Confirming…" : "Money received"}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => onReject(order)} disabled={busy}>Not received</Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
