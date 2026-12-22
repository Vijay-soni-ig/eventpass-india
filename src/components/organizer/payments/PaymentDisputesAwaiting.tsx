import { useQuery } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/money";

interface DisputeRow {
  id: string;
  paymentId: string;
  status: "OPEN" | "UNDER_REVIEW";
  reasonCode: string | null;
  respondBy: string | null;
  amount: string | number;
  title: string;
}

/**
 * Card disputes (chargebacks) still waiting on an answer. The evidence is sent in the payment
 * provider's own dashboard, not here; this card is the reminder with the deadline. Shows nothing
 * when there are none.
 */
export function PaymentDisputesAwaiting() {
  const query = useQuery({
    queryKey: ["organizer-payment-disputes"],
    queryFn: () => api.get<{ disputes: DisputeRow[] }>("/api/organizer/payments/disputes").then((r) => r.disputes),
    refetchInterval: 5 * 60_000,
  });
  const disputes = query.data ?? [];
  if (disputes.length === 0) return null;

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-destructive" aria-hidden="true" />
          {disputes.length === 1 ? "1 payment dispute" : `${disputes.length} payment disputes`}
        </CardTitle>
        <CardDescription>
          A customer's bank has disputed these payments. Send your evidence in your payment provider's dashboard before the deadline. If you miss it, the money is taken back.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {disputes.map((dispute) => (
            <li key={dispute.id} className="space-y-1 py-3 text-sm">
              <p className="font-medium">{formatMoney(Number(dispute.amount))} · {dispute.title}</p>
              <p className="text-xs text-muted-foreground">
                {dispute.status === "UNDER_REVIEW" ? "Under review by the bank" : "Needs your answer"}
                {dispute.respondBy ? ` · respond by ${formatDateTime(dispute.respondBy)}` : ""}
                {dispute.reasonCode ? ` · reason: ${dispute.reasonCode}` : ""}
              </p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
