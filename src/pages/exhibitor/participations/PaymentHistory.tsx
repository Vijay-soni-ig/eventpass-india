import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useParams, Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useParticipations, usePaymentHistory } from "@/hooks/exhibitor/useParticipations";
import { DashboardBreadcrumb } from "@/components/dashboard/DashboardBreadcrumb";
import { useAuth } from "@/hooks/useAuth";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { formatShortDate } from "@/lib/dateFormat";
import { planPartName } from "@/lib/stallPlan";
import { formatMoney } from "@/lib/money";

export default function PaymentHistory() {
  const { id } = useParams();
  const { user } = useAuth();
  const {
    data: participations = [],
    isLoading: participationsLoading,
    isError: participationsError,
    refetch: refetchParticipations,
  } = useParticipations();
  const participation = participations.find((item) => item.id === id);
  const canViewFinancials = hasExhibitorPermissionForBusiness(
    user?.roles,
    participation?.exhibitorBusinessId,
    "exhibitorPayment:view",
  );
  const { data: bookings = [], isLoading, isError, refetch } = usePaymentHistory(id, { enabled: canViewFinancials });

  if (participationsLoading) return <LoadingState label="Loading your booking..." />;
  if (participationsError) {
    return <ErrorState description="Couldn't load this booking." onRetry={() => refetchParticipations()} />;
  }
  if (!participation) {
    return <EmptyState title="Booking not found" description="This booking isn't available for your exhibitor businesses." />;
  }
  if (!canViewFinancials) {
    return <EmptyState title="Financial access restricted" description="Only exhibitor owners and admins of this business can view stall payment history." />;
  }

  if (isLoading) return <LoadingState label="Loading payment history..." />;
  if (isError) return <ErrorState description="Couldn't load payment history." onRetry={() => refetch()} />;

  return (
    <div className="space-y-6">
      <DashboardBreadcrumb
        items={[{ label: "My bookings", to: "/exhibitor-dashboard/participations" }]}
        page="Payment History"
      />
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link to="/exhibitor-dashboard/participations" aria-label="Back to My bookings">
            <ArrowLeft className="w-5 h-5" />
          </Link>
        </Button>
        <PageHeader title="Payment history" description="Stall payments for this booking" />
      </div>

      {bookings.length === 0 ? (
        <EmptyState title="No payments yet" description="Payments will appear here once you initiate one." />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          <StackTable className="w-full">
            <thead className="bg-secondary/50">
              <tr>
                <th className="text-left p-4 text-sm font-medium">Stall</th>
                <th className="text-left p-4 text-sm font-medium">Payable amount</th>
                <th className="text-left p-4 text-sm font-medium">Status</th>
                <th className="text-left p-4 text-sm font-medium">Gateway</th>
                <th className="text-left p-4 text-sm font-medium">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {bookings.map((b) => (
                <tr key={b.id} className="hover:bg-secondary/30">
                  <td className="p-4">
                    <p className="font-mono">{b.stall?.code ?? b.stallId.slice(0, 6)}</p>
                    {b.instalment && <p className="mt-1 text-xs text-muted-foreground">{b.instalment.number === 0 ? `Deposit, 1 of ${b.instalment.schedule._count.instalments} payments` : `${planPartName(b.instalment.number)} of ${b.instalment.schedule._count.instalments}`}</p>}
                    {(b.addOnItems ?? []).map((item) => (
                      <p key={item.id} className="mt-1 text-xs text-muted-foreground">
                        {item.name} × {item.quantity} · {formatMoney(Number(item.lineTotal), { fixed: true })}
                      </p>
                    ))}
                    {!b.instalment && <p className="mt-1 text-xs text-muted-foreground">
                      Booking subtotal: {formatMoney(Number(b.payment?.baseAmount ?? (Number(b.amountPaid) + (b.addOnItems ?? []).reduce((sum, item) => sum + Number(item.lineTotal), 0))), { fixed: true })}
                    </p>}
                  </td>
                  <td className="p-4 font-medium">{formatMoney(Number(b.payment?.amount ?? b.amountPaid), { fixed: true })}</td>
                  <td className="p-4">
                    <StatusBadge status={b.payment?.status ?? b.paymentStatus} />
                  </td>
                  <td className="p-4 text-muted-foreground">{b.payment?.gateway ?? "—"}</td>
                  <td className="p-4 text-muted-foreground">{formatShortDate(b.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </div>
      )}
    </div>
  );
}
