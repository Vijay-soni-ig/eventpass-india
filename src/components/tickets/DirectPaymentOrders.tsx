import { useQuery } from "@tanstack/react-query";
import { Clock, XCircle } from "lucide-react";
import { api } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";

interface MineOrder {
  id: string;
  status: "PAYMENT_PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED";
  totalAmount: string | number;
  updatedAt: string;
  payment: { provider: string | null; status: string; gatewayRefId: string | null; failureReason: string | null; updatedAt: string } | null;
  event?: { id: string; title: string } | null;
  reservations: Array<{ expiresAt: string }>;
}

const RECENT_MS = 7 * 86_400_000;

/**
 * Orders paid straight to an organizer's UPI: those still waiting for the
 * organizer to confirm, and those the organizer turned down in the last week.
 * Issued tickets show in the normal list once confirmed.
 */
export function DirectPaymentOrders() {
  const query = useQuery({
    queryKey: ["event-ticket-orders", "mine"],
    queryFn: () => api.get<{ orders: MineOrder[] }>("/api/event-ticket-orders/mine").then((r) => r.orders),
  });
  const now = Date.now();
  const orders = (query.data ?? []).filter((order) => order.payment?.provider === "organizer_direct" && (
    (order.status === "PAYMENT_PENDING" && order.payment.status === "pending") ||
    (order.status === "FAILED" && order.payment.gatewayRefId && now - new Date(order.updatedAt).getTime() < RECENT_MS)
  ));
  if (orders.length === 0) return null;

  return (
    <section aria-labelledby="direct-orders-title" className="mb-6 space-y-3">
      <h2 id="direct-orders-title" className="text-lg font-semibold">Payments to organizers</h2>
      <ul className="space-y-2">
        {orders.map((order) => {
          const waiting = order.status === "PAYMENT_PENDING";
          const title = order.event?.title ?? "Event tickets";
          return (
            <li key={order.id} className={`flex gap-3 rounded-lg border p-3 text-sm ${waiting ? "" : "border-destructive/30 bg-destructive/5"}`}>
              {waiting ? <Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />}
              <div>
                <p className="font-medium">{title} · ₹{Number(order.totalAmount).toLocaleString("en-IN")}</p>
                {waiting ? (
                  <p className="text-muted-foreground">
                    Waiting for the organizer to confirm your UPI payment (reference <span className="font-mono">{order.payment?.gatewayRefId}</span>)
                    {order.reservations[0]?.expiresAt ? `, at the latest by ${formatDateTime(order.reservations[0].expiresAt)}` : ""}.
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    No tickets were issued: {order.payment?.failureReason ?? "the organizer could not confirm this payment"}. If you paid, contact the organizer with reference <span className="font-mono">{order.payment?.gatewayRefId}</span>.
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
