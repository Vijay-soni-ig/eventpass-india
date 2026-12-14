import { useState } from "react";
import { Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { RefundPlanDialog } from "@/components/platform/RefundPlanDialog";
import { formatCurrency } from "@/lib/utils";
import { formatShortDate, formatDateTime } from "@/lib/dateFormat";
import {
  usePlatformPlanPurchases,
  useMockCompletePlanRefund,
  type PlatformPlanPurchase,
} from "@/hooks/platform/usePlatformAdmin";

const OFFER_LABEL: Record<string, string> = {
  founding_first_growth_free: "Founding: first Growth event free",
  founding_half_price: "Founding: 50% off",
  launch_annual: "Launch annual price",
};

/** Super Admin: an organizer's plan purchases, with a full refund action. */
export function PlanPurchasesCard({ organizerId }: { organizerId: string }) {
  const { data, isLoading, isError, refetch } = usePlatformPlanPurchases(organizerId);
  const mockComplete = useMockCompletePlanRefund(organizerId);
  const [refunding, setRefunding] = useState<PlatformPlanPurchase | null>(null);
  const purchases = data?.purchases ?? [];

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3">
      <p className="text-sm font-medium">Plan purchases</p>
      {isLoading ? (
        <p className="text-sm text-muted-foreground" role="status">
          Loading purchases…
        </p>
      ) : isError ? (
        <div className="text-sm text-destructive flex items-center gap-2">
          Purchases could not be loaded.
          <Button size="sm" variant="outline" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : purchases.length === 0 ? (
        <EmptyState icon={Receipt} title="No plan purchases" description="This organizer hasn't bought a plan in the app." />
      ) : (
        <ul className="divide-y divide-border">
          {purchases.map((p) => {
            const openRefund = p.refunds.find((r) => r.status === "PROCESSING" || r.status === "REQUESTED");
            const lastFailed = !openRefund && p.refunds[0]?.status === "FAILED" ? p.refunds[0] : null;
            return (
              <li key={p.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-sm">{p.planName}</span>
                    <StatusBadge status={p.status} />
                    {openRefund && <span className="text-xs text-warning-ink">Refund waiting for gateway</span>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {formatCurrency(p.amount)} paid
                    {p.listPrice !== p.amount && ` (list ${formatCurrency(p.listPrice)})`}
                    {p.offerCode && ` · ${OFFER_LABEL[p.offerCode] ?? p.offerCode}`}
                    {p.referralCreditAmount > 0 && ` · ${formatCurrency(p.referralCreditAmount)} referral credit`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {p.paidAt ? `Paid ${formatDateTime(p.paidAt)}` : `Started ${formatDateTime(p.createdAt)}`}
                    {p.periodEnd && p.status === "paid" && ` · covers until ${formatShortDate(p.periodEnd)}`}
                    {p.refundedAt && ` · refunded ${formatDateTime(p.refundedAt)}`}
                  </p>
                  {lastFailed && <p className="text-xs text-destructive">Last refund failed: {lastFailed.failureReason ?? "gateway refused it"}</p>}
                </div>
                <div className="flex gap-2 flex-wrap">
                  {p.canRefund && (
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRefunding(p)}>
                      Refund
                    </Button>
                  )}
                  {openRefund && import.meta.env.DEV && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={mockComplete.isPending}
                        onClick={() => mockComplete.mutate({ purchaseId: p.id, refundId: openRefund.id, outcome: "success" })}
                      >
                        Simulate gateway success
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        disabled={mockComplete.isPending}
                        onClick={() => mockComplete.mutate({ purchaseId: p.id, refundId: openRefund.id, outcome: "failure" })}
                      >
                        Simulate failure
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {refunding && <RefundPlanDialog purchase={refunding} organizerId={organizerId} onClose={() => setRefunding(null)} />}
    </div>
  );
}
