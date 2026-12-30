import { RefundRequestAction } from "@/components/refunds/RefundRequestAction";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Calendar, MapPin, Building2, CreditCard, Store, Clock, XCircle, QrCode, FileText, Paintbrush, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { toast } from "sonner";
import { ApiError } from "@/lib/apiClient";
import {
  useParticipations,
  useApplyToExhibition,
  useConfirmFreeBooking,
  useInitiatePayment,
  usePayInstalment,
  useCancelParticipation,
  useReleaseStall,
  type Participation,
} from "@/hooks/exhibitor/useParticipations";
import { useAuth } from "@/hooks/useAuth";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import { formatCountdown, useCountdown } from "@/hooks/useCountdown";
import { StallPickerDialog } from "@/components/exhibitor/StallPickerDialog";
import { useBusiness } from "@/hooks/exhibitor/useBusiness";
import { BookingBlockedNotice } from "@/components/exhibitor/BookingBlockedNotice";
import { getBookingBlock } from "@/lib/exhibitorKyc";
import { displayBookingStatus, groupBookings, holdsUnpaidStall, stallBookingClosedReason } from "@/lib/exhibitorBookings";
import { BookingWizard, type AddOnSelection, type BookingReview, type InitiateResult } from "@/components/exhibitor/BookingWizard";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import { formatShortDate } from "@/lib/dateFormat";
import { StallPlanProgress } from "@/components/exhibitor/StallPlanProgress";
import { BookingProgress } from "@/components/exhibitor/BookingProgress";
import { formatMoney } from "@/lib/money";

const statusCopy: Record<Participation["status"], string> = {
  applied: "Awaiting organizer approval",
  approved: "Approved — select a stall to continue",
  rejected: "Your application was not accepted",
  stall_pending: "Select a stall to continue",
  stall_reserved: "Stall reserved — proceed to payment",
  payment_pending: "Finish your booking to confirm the stall.",
  confirmed: "Confirmed",
  cancelled: "You cancelled this booking.",
};

const HOLD_CHECK_MS = 15_000;

/** The time left on an unpaid hold. At zero it asks the server, which decides, and again until the stall is released. */
function HoldCountdown({ expiresAt, onEnded }: { expiresAt: string | null | undefined; onEnded: () => void }) {
  const left = useCountdown(expiresAt);
  const ended = left === 0;
  const tell = useRef(onEnded);
  tell.current = onEnded;
  useEffect(() => {
    if (!ended) return;
    tell.current();
    const timer = window.setInterval(() => tell.current(), HOLD_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [ended]);
  if (left === null) return null;
  return ended
    ? <span className="text-xs font-medium text-destructive-ink">Hold ended</span>
    : <span className="text-xs text-muted-foreground">Held <span className="tabular-nums font-medium text-foreground">{formatCountdown(left)}</span></span>;
}

const stallCodeOf = (participation: Participation) => {
  const stall = participation.stalls?.[0];
  return stall ? stall.code ?? stall.id.slice(0, 6) : "your stall";
};

export default function MyParticipations() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  // The bookings, the KYC booking block and the right to book are all for the business picked in the selector.
  const businessQuery = useBusiness();
  const selectedBusinessId = businessQuery.data?.id;
  const businessReady = !!selectedBusinessId && !businessQuery.isSelectionRequired;
  const canManage = hasExhibitorPermissionForBusiness(user?.roles, selectedBusinessId, "exhibitionExhibitor:manage");
  const canViewFinancials = (businessId: string) => hasExhibitorPermissionForBusiness(user?.roles, businessId, "exhibitorPayment:view");
  const { data: participations = [], isLoading, isError, refetch } = useParticipations({ enabled: businessReady, businessId: selectedBusinessId });
  // Only block in the UI when the active business is known; the server decides per participation.
  const bookingBlock = getBookingBlock(businessQuery.data);
  const initiatePayment = useInitiatePayment();
  const payInstalment = usePayInstalment();
  const cancelParticipation = useCancelParticipation();
  const releaseStall = useReleaseStall();
  const confirmFree = useConfirmFreeBooking();
  const applyAgain = useApplyToExhibition();
  const confirm = useConfirm();

  // By id: the dialog follows the booking when it changes while it is open, e.g. when the hold runs out.
  const [stallPickerId, setStallPickerId] = useState<string | null>(null);
  const stallPickerFor = participations.find((item) => item.id === stallPickerId) ?? null;
  const [gateway, setGateway] = useState<{ payment: Payment; order: PaymentOrder } | null>(null);
  // The 3-step booking wizard (Review → Add-ons → Payment). `bookingReview` is the
  // server-prepared booking/payment/order that unlocks step 3.
  const [wizardFor, setWizardFor] = useState<Participation | null>(null);
  const [bookingReview, setBookingReview] = useState<BookingReview | null>(null);
  const closeWizard = () => { setWizardFor(null); setBookingReview(null); };
  // Which participation the open payment belongs to, so a verified payment can go to its confirmation screen.
  const payingParticipationId = useRef<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  // After "Proceed to Book" reserves a stall, continue straight into the wizard once the
  // refreshed participation (now stall_reserved, with its stall attached) has loaded.
  // The Stalls page's map sends the exhibitor here after reserving, with the participation to continue.
  const [openWizardAfterReserve, setOpenWizardAfterReserve] = useState<string | null>(
    () => (location.state as { openBookingFor?: string } | null)?.openBookingFor ?? null
  );
  // The dashboard's next steps send the exhibitor here to carry on with one booking.
  const [continueBooking, setContinueBooking] = useState<string | null>(
    () => (location.state as { continueBooking?: string } | null)?.continueBooking ?? null
  );
  useEffect(() => {
    // Consume the hand-off so a refresh or back-navigation doesn't reopen the wizard.
    const handOff = location.state as { openBookingFor?: string; continueBooking?: string } | null;
    if (handOff?.openBookingFor || handOff?.continueBooking) {
      navigate(location.pathname, { replace: true, state: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!openWizardAfterReserve) return;
    const reserved = participations.find((item) => item.id === openWizardAfterReserve);
    if (reserved && reserved.status === "stall_reserved" && (reserved.stalls?.length ?? 0) > 0) {
      setWizardFor(reserved);
      setOpenWizardAfterReserve(null);
    }
  }, [openWizardAfterReserve, participations]);

  // Resolves true when the booking was prepared (or was already paid), false when it failed,
  // so the wizard knows whether to let the user adjust add-ons and try again.
  const startPayment = (id: string, addOns: AddOnSelection[], promoCode?: string, plan?: boolean): Promise<InitiateResult> =>
    new Promise((resolve) => {
      initiatePayment.mutate({ id, addOns, promoCode, plan }, {
        onSuccess: ({ booking, payment, order, alreadyPaid, free, plan: schedule }) => {
          if (alreadyPaid) {
            toast.success("This booking is already paid.");
            closeWizard();
            resolve({ ok: true });
            return;
          }
          if (!order && !free) {
            // Another tab or request is still opening this payment; nothing was charged.
            toast.info("Your payment is still being set up. Please try again in a moment.");
            closeWizard();
            resolve({ ok: false });
            return;
          }
          setBookingReview({ booking, payment, order, plan: schedule });
          resolve({ ok: true });
        },
        onError: (err) => {
          // A refused promo code is shown next to the code field, not as a toast.
          const errorCode = err instanceof ApiError ? err.details?.code : undefined;
          if (typeof errorCode === "string" && errorCode.startsWith("PROMO_")) {
            resolve({ ok: false, promoError: err.message });
            return;
          }
          toast.error(err instanceof Error ? err.message : "Failed to initiate payment");
          if (err instanceof ApiError && err.status === 409) {
            void queryClient.invalidateQueries({ queryKey: ["participations"] });
          }
          // A resumed booking that cannot load must not leave an endless spinner.
          if (wizardFor?.status === "payment_pending") closeWizard();
          resolve({ ok: false });
        },
      });
    });

  const payPart = (participationId: string, instalmentId: string) =>
    payInstalment.mutate({ id: participationId, instalmentId }, {
      onSuccess: ({ payment, order }) => {
        payingParticipationId.current = participationId;
        setGateway({ payment, order });
      },
      onError: (err) => toast.error(err instanceof Error ? err.message : "The payment page could not be opened. Please try again."),
    });

  const handlePay = (participation: Participation) => {
    // An in-flight payment is immutable: resume its existing order and saved
    // add-on snapshot instead of allowing a second selection to change it.
    setWizardFor(participation);
    if (participation.status === "payment_pending") startPayment(participation.id, []);
  };

  useEffect(() => {
    if (!continueBooking || isLoading || businessQuery.isLoading) return;
    const target = participations.find((item) => item.id === continueBooking);
    setContinueBooking(null);
    if (!target) return;
    document.getElementById(`booking-${target.id}`)?.scrollIntoView({ block: "center" });
    if (!canManage || bookingBlock) return;
    if (target.status === "approved") setStallPickerId(target.id);
    else if (target.status === "stall_reserved" && (target.stalls?.length ?? 0) > 0) setWizardFor(target);
    else if (target.status === "payment_pending") handlePay(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [continueBooking, isLoading, businessQuery.isLoading, participations]);

  const handlePaymentSettled = (status: Payment["status"]) => {
    const paidParticipationId = status === "paid" ? payingParticipationId.current : null;
    // The confirmed page says it itself, and on a small phone the message lay over its entry QR code.
    if (status === "paid" && !paidParticipationId) toast.success("Payment received. Your booking is confirmed.");
    else if (status !== "paid") toast.error("Payment failed. No charge was confirmed — you can try again.");
    payingParticipationId.current = null;
    setGateway(null);
    if (paidParticipationId) navigate(`/exhibitor-dashboard/participations/${paidParticipationId}/confirmed`);

    // Initiating payment invalidates this query before the gateway result is
    // known. Reconcile again after the server-confirmed outcome so the
    // participation status, available actions, and payment history reflect
    // the canonical database state without requiring a manual page refresh.
    void queryClient.invalidateQueries({ queryKey: ["participations"] });
  };

  const handleConfirmFree = (participationId: string) => {
    confirmFree.mutate(participationId, {
      onSuccess: () => {
        toast.success("Your booking is confirmed.");
        closeWizard();
        navigate(`/exhibitor-dashboard/participations/${participationId}/confirmed`);
      },
      onError: (err) => toast.error(err instanceof Error ? err.message : "Could not confirm the booking"),
    });
  };

  // The server releases a hold that ran out when it is asked for the bookings.
  const handleHoldEnded = async (participation: Participation) => {
    const { data } = await refetch();
    const now = data?.find((item) => item.id === participation.id);
    // The open booking says it itself.
    if (now?.status === "approved" && !wizardFor) toast.info(`Your hold on stall ${stallCodeOf(participation)} ended. Choose a stall again. It may still be free.`);
  };

  const handleRelease = async (participation: Participation) => {
    const code = stallCodeOf(participation);
    const sure = await confirm({
      title: `Release stall ${code}?`,
      description: `Another exhibitor can take it straight away. You stay approved for ${participation.exhibition?.name ?? "this event"}, so you can choose a stall again.${participation.status === "payment_pending" ? " Your unfinished payment is closed." : ""}`,
      confirmLabel: "Release stall",
      cancelLabel: "Keep it",
      destructive: true,
    });
    if (!sure) return;
    releaseStall.mutate(participation.id, {
      onSuccess: () => toast.success(`Stall ${code} released`),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Could not release the stall"),
    });
  };

  const handleCancel = async (participation: Participation) => {
    const holds = (participation.stalls?.length ?? 0) > 0;
    const sure = await confirm({
      title: participation.status === "applied" ? "Withdraw your application?" : "Cancel this booking?",
      description: `${holds ? `Stall ${stallCodeOf(participation)} goes back to the free stalls, and you` : "You"} leave ${participation.exhibition?.name ?? "this event"}. You can apply again, but the organizer has to approve you again.`,
      confirmLabel: participation.status === "applied" ? "Withdraw application" : "Cancel booking",
      cancelLabel: "Keep it",
      destructive: true,
    });
    if (!sure) return;
    cancelParticipation.mutate(participation.id, {
      onSuccess: () => toast.success(participation.status === "applied" ? "Application withdrawn" : "Booking cancelled"),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to cancel"),
    });
  };

  const handleApplyAgain = (participation: Participation) => {
    applyAgain.mutate(participation.exhibitionId, {
      onSuccess: (again) => toast.success(again.status === "approved" ? "You are approved. Choose your stall." : "Application sent. The organizer decides again."),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Could not apply again"),
    });
  };

  const grouped = groupBookings(participations);

  if (businessQuery.isLoading || (businessReady && isLoading)) return <LoadingState label="Loading your applications..." />;
  if (businessQuery.isError) return <ErrorState description="Couldn't load the active business." onRetry={() => businessQuery.refetch()} />;
  if (businessQuery.isSelectionRequired) {
    return (
      <div className="space-y-4">
        <PageHeader title="My bookings" description="Your stalls, step by step." />
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">Choose an active business from the selector above to see its bookings.</div>
      </div>
    );
  }
  if (isError) return <ErrorState description="Couldn't load your applications." onRetry={() => refetch()} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My bookings" description="Your stalls, step by step."
        actions={
          <>
            <Button asChild variant="outline"><Link to="/exhibitor-dashboard/event-applications">Event applications</Link></Button>
          </>
        }
      />

      <BookingBlockedNotice block={bookingBlock} />

      {participations.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No applications yet"
          description="Browse exhibitions and apply to participate as an exhibitor."
          action={
            <Button asChild>
              <Link to="/exhibitor-dashboard/discover">Discover exhibitions</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {([["upcoming", "Upcoming", grouped.upcoming], ["past", "Past and closed", grouped.past]] as const).map(([key, title, items]) => items.length > 0 && (
            <section key={key} aria-labelledby={`bookings-${key}`} className="space-y-3">
              <h2 id={`bookings-${key}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
              <div className="grid gap-4">
          {items.map((p) => {
            const reservedStall = p.stalls?.[0];
            const closed = stallBookingClosedReason(p.exhibition);
            const cancellable = !closed && (["applied", "approved", "stall_reserved"].includes(p.status) || !!p.freeBooking);
            const canChangeStall = canManage && !closed && holdsUnpaidStall(p) && !!reservedStall;
            return (
              <div key={p.id} id={`booking-${p.id}`} className="min-w-0 scroll-mt-24 bg-card border border-border rounded-xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1">
                      <h3 className="font-semibold">{p.exhibition?.name ?? "Exhibition"}</h3>
                      <StatusBadge status={displayBookingStatus(p)} />
                      <span className="text-xs text-muted-foreground">#{p.id.slice(0, 8).toUpperCase()}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                      {p.exhibition?.city && (
                        <span className="flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" />
                          {p.exhibition.city}
                        </span>
                      )}
                      {p.exhibition?.startDate && (
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          {formatShortDate(p.exhibition.startDate)}{p.exhibition.endDate && p.exhibition.endDate !== p.exhibition.startDate ? ` – ${formatShortDate(p.exhibition.endDate)}` : ""}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
                    {canManage && !closed && p.status === "approved" && (
                      <Button size="sm" onClick={() => setStallPickerId(p.id)}>
                        <Store className="w-4 h-4 mr-2" />
                        {bookingBlock ? "View stalls" : "Select stall"}
                      </Button>
                    )}
                    {canManage && !closed && holdsUnpaidStall(p) && (
                      <Button size="sm" onClick={() => handlePay(p)} disabled={initiatePayment.isPending || !!bookingBlock} title={bookingBlock?.title}>
                        <CreditCard className="w-4 h-4 mr-2" />
                        {initiatePayment.isPending
                          ? "Loading..."
                          : p.status === "payment_pending"
                            ? Number(reservedStall?.price ?? 0) > 0 ? "Review booking & pay" : "Review booking"
                            : "Review booking"}
                      </Button>
                    )}
                    {canManage && p.status === "confirmed" && !p.freeBooking && Number(reservedStall?.price ?? 0) > 0 && (
                      <RefundRequestAction participationId={p.id} eventTitle={p.exhibition?.name ?? "this event"} />
                    )}
                    {canManage && cancellable && (
                      <Button size="sm" variant="ghost" className="text-destructive-ink hover:text-destructive-ink" disabled={cancelParticipation.isPending} onClick={() => void handleCancel(p)}>
                        <XCircle className="w-4 h-4 mr-2" />
                        {p.status === "applied" ? "Withdraw" : "Cancel"}
                      </Button>
                    )}
                    {canManage && !closed && p.status === "cancelled" && (
                      <Button size="sm" variant="outline" disabled={applyAgain.isPending} onClick={() => handleApplyAgain(p)}>
                        <RotateCcw className="w-4 h-4 mr-2" />
                        Apply again
                      </Button>
                    )}
                  </div>
                </div>

                <BookingProgress status={p.status} />

                {(closed || !["confirmed", "approved"].includes(p.status)) && p.paymentPlan?.status !== "RELEASED" && <p className="text-sm text-muted-foreground">{closed && ["applied", "approved", "stall_pending", "stall_reserved", "payment_pending"].includes(p.status) ? closed : statusCopy[p.status]}</p>}

                {p.reviewNote && (
                  <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
                    <p className="font-medium">Organizer's note</p>
                    <p className="mt-1 whitespace-pre-line text-muted-foreground">{p.reviewNote}</p>
                  </div>
                )}
                {p.status === "rejected" && (
                  <Link to="/exhibitor-dashboard/discover" className="inline-block text-sm text-primary hover:underline">Find other exhibitions →</Link>
                )}

                {p.status === "payment_pending" && !closed && (
                  <div className="flex items-start gap-2 text-sm bg-warning/10 text-warning-ink border border-warning/20 rounded-lg p-3">
                    <Clock className="mt-0.5 w-4 h-4 flex-shrink-0" aria-hidden="true" />
                    Your participation is not confirmed yet. Finish within an hour of starting, or the stall is released for other exhibitors.
                  </div>
                )}

                {reservedStall && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm bg-muted/50 rounded-lg p-3">
                    <Store className="w-4 h-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      Stall <span className="font-mono font-medium">{reservedStall.code ?? reservedStall.id.slice(0, 6)}</span>
                      {p.boothNumber && p.boothNumber !== reservedStall.code ? ` · Booth ${p.boothNumber}` : ""} — {formatMoney(Number(reservedStall.price))}
                    </span>
                    {p.status === "stall_reserved" && !closed && <HoldCountdown expiresAt={p.holdExpiresAt} onEnded={() => void handleHoldEnded(p)} />}
                    {canChangeStall && (
                      <div className="flex w-full gap-2 sm:w-auto">
                        <Button size="sm" variant="outline" className="h-11 flex-1 sm:h-9 sm:flex-none" disabled={!!bookingBlock} title={bookingBlock?.title} onClick={() => setStallPickerId(p.id)}>Change stall</Button>
                        <Button size="sm" variant="outline" className="h-11 flex-1 sm:h-9 sm:flex-none" disabled={releaseStall.isPending} onClick={() => void handleRelease(p)}>Release stall</Button>
                      </div>
                    )}
                  </div>
                )}

                {p.paymentPlan && (
                  <StallPlanProgress
                    participationId={p.id}
                    plan={p.paymentPlan}
                    canPay={canManage && !closed}
                    canSeeReceipts={canViewFinancials(p.exhibitorBusinessId)}
                    paying={payInstalment.isPending && payInstalment.variables?.id === p.id}
                    onPay={(instalmentId) => payPart(p.id, instalmentId)}
                  />
                )}

                {p.status === "confirmed" && (
                  <div className={cn("grid grid-cols-2 gap-3", key === "upcoming" && "sm:grid-cols-3")}>
                    {key === "upcoming" && (
                      <Button asChild variant="outline" className="col-span-2 h-11 sm:col-span-1">
                        <Link to={`/exhibitor-dashboard/participations/${p.id}/booth`}><Paintbrush className="w-4 h-4 mr-2" aria-hidden="true" />Booth design</Link>
                      </Button>
                    )}
                    {/* A stall paid in parts has its pass once everything is paid, and an invoice on every part. */}
                    {(!p.paymentPlan || p.paymentPlan.status === "COMPLETED") && (
                      <Button asChild variant="outline" className={cn("h-11", p.paymentPlan && "col-span-2 sm:col-span-1")}>
                        <Link to={`/exhibitor-dashboard/participations/${p.id}/confirmed`}><QrCode className="w-4 h-4 mr-2" aria-hidden="true" />QR Code</Link>
                      </Button>
                    )}
                    {p.paymentPlan ? null : canViewFinancials(p.exhibitorBusinessId) ? (
                      <Button asChild variant="outline" className="h-11">
                        <Link to={`/exhibitor-dashboard/participations/${p.id}/invoice`}><FileText className="w-4 h-4 mr-2" aria-hidden="true" />Invoice</Link>
                      </Button>
                    ) : (
                      <Button variant="outline" className="h-11" disabled title="Invoices are available to business owners and admins"><FileText className="w-4 h-4 mr-2" aria-hidden="true" />Invoice</Button>
                    )}
                  </div>
                )}

                {["confirmed", "payment_pending"].includes(p.status) && canViewFinancials(p.exhibitorBusinessId) && (
                  <Link
                    to={`/exhibitor-dashboard/participations/${p.id}/payments`}
                    className="text-sm text-primary hover:underline inline-block"
                  >
                    View payment history →
                  </Link>
                )}
              </div>
            );
          })}
              </div>
            </section>
          ))}
        </div>
      )}

      {stallPickerFor && <StallPickerDialog participation={stallPickerFor} onClose={() => setStallPickerId(null)} onReserved={setOpenWizardAfterReserve} onContinue={() => handlePay(stallPickerFor)} canManage={canManage} bookingBlock={bookingBlock} />}

      {wizardFor && (
        <BookingWizard
          participation={wizardFor}
          business={businessQuery.data}
          contactName={user?.fullName}
          review={bookingReview}
          initiating={initiatePayment.isPending}
          confirming={confirmFree.isPending}
          onConfirmFree={() => handleConfirmFree(wizardFor.id)}
          onChooseAgain={() => { closeWizard(); setStallPickerId(wizardFor.id); void refetch(); }}
          resuming={wizardFor.status === "payment_pending"}
          onClose={closeWizard}
          onInitiate={(selections, promoCode, plan) => startPayment(wizardFor.id, selections, promoCode, plan)}
          onPay={() => {
            if (!bookingReview?.order) return;
            payingParticipationId.current = wizardFor.id;
            setGateway({ payment: bookingReview.payment, order: bookingReview.order });
            closeWizard();
          }}
        />
      )}

      {gateway && (
        <PaymentGatewayDialog
          open
          onClose={() => setGateway(null)}
          payment={gateway.payment}
          order={gateway.order}
          onSettled={handlePaymentSettled}
        />
      )}
    </div>
  );
}
