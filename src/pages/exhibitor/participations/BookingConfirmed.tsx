import { Link, useParams } from "react-router-dom";
import { CheckCircle2, FileText, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { ApiError } from "@/lib/apiClient";
import { useParticipationInvoice, useParticipationPass } from "@/hooks/exhibitor/useBookingDocuments";
import { useAuth } from "@/hooks/useAuth";
import { hasExhibitorPermission } from "@/lib/permissions";
import { useParticipations } from "@/hooks/exhibitor/useParticipations";
import { formatMoney } from "@/lib/money";
import { nextPart, planDay } from "@/lib/stallPlan";

const money = (value: number) => formatMoney(value, { fixed: true });

/** The stall is theirs, but later payments are still to come, so there is no pass yet. */
function PartPaid({ id }: { id: string | undefined }) {
  const participation = useParticipations().data?.find((item) => item.id === id);
  const plan = participation?.paymentPlan;
  const next = plan && nextPart(plan);
  return (
    <div className="mx-auto w-full max-w-xl space-y-5 py-6 text-center">
      <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-success/10"><CheckCircle2 className="h-10 w-10 text-success-ink" aria-hidden="true" /></div>
      <div className="space-y-2">
        <h1 className="font-display text-page-title">Payment received</h1>
        <p className="text-sm text-muted-foreground">Stall {participation?.stalls?.[0]?.code ?? ""} at {participation?.exhibition?.name ?? "the event"} is yours.</p>
      </div>
      {plan && next && (
        <dl className="space-y-3 rounded-2xl border border-border bg-card p-5 text-left text-sm shadow-sm">
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Paid so far</dt><dd className="font-semibold text-success-ink">{formatMoney(plan.paid)} of {formatMoney(plan.total)}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Next payment</dt><dd className="text-right font-medium">{formatMoney(next.amount)} by {planDay(next.dueOn)}</dd></div>
        </dl>
      )}
      <p className="text-sm text-muted-foreground">We remind you before each date. Your entry pass is ready when everything is paid.</p>
      <Button asChild className="h-12 w-full sm:w-auto"><Link to="/exhibitor-dashboard/participations">View bookings</Link></Button>
    </div>
  );
}

/**
 * "Booking Confirmed": shown after a verified payment and reachable again from My Bookings.
 * Nothing here is claimed from the client: the pass only exists once the server has verified
 * the payment, so an unpaid booking lands on the "not confirmed yet" state instead.
 */
export default function BookingConfirmed() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const canSeeFinancials = hasExhibitorPermission(user?.roles, "exhibitorPayment:view");
  const passQuery = useParticipationPass(id);
  const invoiceQuery = useParticipationInvoice(id, canSeeFinancials && passQuery.isSuccess);

  if (passQuery.isLoading) return <LoadingState label="Loading your booking..." />;

  if (passQuery.isError) {
    const status = passQuery.error instanceof ApiError ? passQuery.error.status : 0;
    if (passQuery.error instanceof ApiError && passQuery.error.body?.code === "PLAN_NOT_COMPLETE") return <PartPaid id={id} />;
    if (status === 409) {
      return (
        <div className="mx-auto max-w-2xl space-y-4 py-10 text-center">
          <h1 className="font-display text-page-title">Booking not confirmed yet</h1>
          <p className="text-sm text-muted-foreground">Your entry pass appears here as soon as your stall payment is confirmed. If you have just paid, wait a moment and refresh.</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button variant="outline" onClick={() => void passQuery.refetch()}>Refresh</Button>
            <Button asChild><Link to="/exhibitor-dashboard/participations">View bookings</Link></Button>
          </div>
        </div>
      );
    }
    return (
      <ErrorState
        title={status === 404 ? "Booking not found" : "Couldn't load your booking"}
        description={status === 404 ? "This booking does not exist or is not part of your business." : "Please try again."}
        onRetry={status === 404 ? undefined : () => void passQuery.refetch()}
      />
    );
  }

  const { pass, qrImage } = passQuery.data!;
  const invoice = invoiceQuery.data;
  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="space-y-2 text-center">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-success/10">
          <CheckCircle2 className="h-10 w-10 text-success-ink" aria-hidden="true" />
        </div>
        <h1 className="font-display text-page-title">Booking confirmed!</h1>
        <p className="text-sm text-muted-foreground">Your stall has been successfully booked</p>
      </div>

      <section aria-label="Entry QR code" className="rounded-2xl border border-border bg-card p-5 text-center shadow-sm">
        <img src={qrImage} alt={`Entry QR code for stall ${pass.stallCode ?? ""}`.trim()} className="mx-auto h-48 w-48 rounded-xl bg-white p-2" />
        <p className="mt-3 font-medium">Entry QR Code</p>
        <p className="text-xs text-muted-foreground">Show at exhibition entrance</p>
      </section>

      <dl className="space-y-3 rounded-2xl border border-border bg-card p-5 text-sm shadow-sm">
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Exhibition</dt><dd className="text-right font-medium">{pass.exhibitionName}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Booking ID</dt><dd className="font-mono text-xs">{pass.bookingId.slice(0, 8).toUpperCase()}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Stall</dt><dd className="font-medium">{pass.stallCode ?? "—"}</dd></div>
        {invoice && !invoice.plan && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Amount Paid</dt><dd className="font-semibold text-success-ink">{money(invoice.total)}</dd></div>}
      </dl>

      <div className="grid grid-cols-2 gap-3">
        {canSeeFinancials ? (
          <Button asChild variant="outline" className="h-12"><Link to={`/exhibitor-dashboard/participations/${id}/invoice`}><FileText className="mr-2 h-4 w-4" aria-hidden="true" />Download invoice</Link></Button>
        ) : (
          <Button variant="outline" className="h-12" disabled title="Invoices are available to business owners and admins"><FileText className="mr-2 h-4 w-4" aria-hidden="true" />Invoice</Button>
        )}
        <Button asChild className="h-12"><Link to="/exhibitor-dashboard/participations"><QrCode className="mr-2 h-4 w-4" aria-hidden="true" />View bookings</Link></Button>
      </div>
    </div>
  );
}
