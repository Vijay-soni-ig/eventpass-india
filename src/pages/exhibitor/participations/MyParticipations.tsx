import { RefundRequestAction } from "@/components/refunds/RefundRequestAction";
import { compareStallCodes } from "@/lib/stallCodes";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Calendar, MapPin, Building2, CreditCard, Store, Clock, XCircle, QrCode, FileText, Paintbrush } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { ApiError } from "@/lib/apiClient";
import {
  useParticipations,
  useSelectStall,
  useInitiatePayment,
  useCancelParticipation,
  useParticipationFloorPlans,
  type Participation,
} from "@/hooks/exhibitor/useParticipations";
import { usePublicExhibition } from "@/hooks/usePublicExhibitions";
import { useAuth } from "@/hooks/useAuth";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import { formatCountdown, useCountdown } from "@/hooks/useCountdown";
import { ParticipationStallMap } from "@/components/exhibitor/ParticipationStallMap";
import { useBusiness } from "@/hooks/exhibitor/useBusiness";
import { BookingBlockedNotice } from "@/components/exhibitor/BookingBlockedNotice";
import { getBookingBlock, type BookingBlock } from "@/lib/exhibitorKyc";
import { displayBookingStatus, groupBookings } from "@/lib/exhibitorBookings";
import { BookingWizard, type AddOnSelection, type BookingReview, type InitiateResult } from "@/components/exhibitor/BookingWizard";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import { formatShortDate } from "@/lib/dateFormat";
import { BookingProgress } from "@/components/exhibitor/BookingProgress";
import { formatMoney } from "@/lib/money";

const statusCopy: Record<Participation["status"], string> = {
  applied: "Awaiting organizer approval",
  approved: "Approved — select a stall to continue",
  rejected: "Your application was not accepted",
  stall_pending: "Select a stall to continue",
  stall_reserved: "Stall reserved — proceed to payment",
  payment_pending: "Payment is due. Continue to checkout to confirm your booking.",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
};

function StallPicker({ participation, onClose, onReserved, canManage, bookingBlock }: { participation: Participation; onClose: () => void; onReserved: (participationId: string) => void; canManage: boolean; bookingBlock: BookingBlock | null }) {
  // Gets the keyboard back when the dialog closes.
  const [opener] = useState(() => document.activeElement);
  // The List view keeps reading from `usePublicExhibition` unchanged (it
  // already filters to available stalls and is the accessible/simple
  // fallback), while the Map view is the Stalls page's own map, reading the
  // participation-scoped floor-plan endpoint. They're two read paths into the
  // same underlying availability data, and both reserve through `useSelectStall`.
  const {
    data: exhibition,
    isLoading: exhibitionLoading,
    isError: exhibitionError,
    refetch: refetchExhibition,
  } = usePublicExhibition(participation.exhibitionId);
  const {
    data: floorPlans,
    isLoading: floorPlanLoading,
    isError: floorPlanError,
    refetch: refetchFloorPlan,
  } = useParticipationFloorPlans(participation.id);
  const selectStall = useSelectStall();
  const [view, setView] = useState<"map" | "list">("map");
  // Tapping a stall only selects it; reserving is a separate, explicit step.
  const [listSelectedId, setListSelectedId] = useState<string | null>(null);

  // Refetch-before-reserve: pull fresh availability the moment the picker
  // opens rather than trusting whatever was cached from page load — the
  // concrete, honest version of "don't show stale data at the moment of
  // choosing" (no polling/websockets involved).
  useEffect(() => {
    refetchExhibition();
    refetchFloorPlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stalls the organizer is holding for this exhibitor come first; the public list leaves them out.
  const heldIds = new Set((participation.heldStalls ?? []).map((s) => s.id));
  const availableStalls = [
    ...(participation.heldStalls ?? []).map((s) => ({ ...s, held: true })),
    ...(exhibition?.stalls ?? [])
      .filter((s) => s.status === "available" && !heldIds.has(s.id))
      .sort((a, b) => Number(a.price) - Number(b.price) || compareStallCodes(a.code, b.code))
      .map((s) => ({ ...s, held: false })),
  ];
  const listSelected = availableStalls.find((s) => s.id === listSelectedId) ?? null;
  const hasMap = !!floorPlans && floorPlans.length > 0;
  const isLoading = exhibitionLoading || floorPlanLoading;

  const handleSelect = (stallId: string) => {
    // Unverified / suspended businesses can look but not reserve. The server
    // enforces this too; this just avoids a pointless failing request.
    if (bookingBlock) {
      toast.error(bookingBlock.title + ". " + bookingBlock.message);
      return;
    }
    selectStall.mutate(
      { id: participation.id, stallId },
      {
        onSuccess: () => {
          toast.success("Stall reserved");
          onReserved(participation.id);
          onClose();
        },
        onError: (err) => {
          toast.error(err instanceof Error ? err.message : "Failed to reserve stall");
          // A 409 here means the stall was taken by someone else since the
          // picker opened (or since the last refetch) — refetch so both
          // views immediately show the corrected state instead of leaving
          // a now-stale "available" tile clickable.
          if (err instanceof ApiError && err.status === 409) {
            refetchExhibition();
            refetchFloorPlan();
          }
        },
      }
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-3xl max-h-[85vh] overflow-y-auto xl:max-w-6xl"
        // Esc first ends a walk through the 3D hall; the next one closes the dialog.
        onEscapeKeyDown={(event) => {
          if (document.querySelector('[data-walking="true"]')) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>{bookingBlock ? "Stall availability" : "Choose a stall"}</DialogTitle>
          {!bookingBlock && <DialogDescription>Pick a stall to see its details. Reserving holds it for you for 1 hour while you review and pay.</DialogDescription>}
        </DialogHeader>
        <BookingBlockedNotice block={bookingBlock} />
        {hasMap && !isLoading && (
          <div className="flex justify-end">
            <Tabs
              value={view}
              onValueChange={(v) => {
                setView(v as "map" | "list");
                // A stall found taken on the map must not still be offered in the list.
                if (v === "list") void refetchExhibition();
              }}
            >
              <TabsList>
                <TabsTrigger value="map" aria-controls="stall-choices">Map</TabsTrigger>
                <TabsTrigger value="list" aria-controls="stall-choices">List</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        )}
        <div id="stall-choices" className="grid min-w-0 gap-4" {...(hasMap && !isLoading ? { role: "tabpanel", "aria-label": view === "map" ? "Stalls on the map" : "Stalls in a list" } : {})}>
        {isLoading ? (
          <LoadingState label="Loading stalls..." />
        ) : exhibitionError ? (
          <ErrorState
            title="Couldn't load stall availability"
            description="The current stall list could not be loaded. Retry before selecting a stall so you don't act on stale availability."
            onRetry={() => {
              void Promise.all([refetchExhibition(), refetchFloorPlan()]);
            }}
          />
        ) : floorPlanError && view === "map" ? (
          <div className="space-y-3">
            <ErrorState
              title="Couldn't load the floor plan"
              description="You can retry the floor plan or switch to the stall list while the map is unavailable."
              onRetry={() => refetchFloorPlan()}
            />
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => setView("list")}>Use stall list</Button>
            </div>
          </div>
        ) : hasMap && view === "map" ? (
          <ParticipationStallMap
            participation={participation}
            canManage={canManage}
            bookingBlock={bookingBlock}
            inDialog
            onReserved={(id) => {
              onReserved(id);
              onClose();
            }}
          />
        ) : availableStalls.length === 0 ? (
          <EmptyState icon={Store} title="No stalls available" description="Check back later or contact the organizer." />
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">{availableStalls.length} available, cheapest first</p>
            <div className="grid max-h-80 grid-cols-2 gap-3 overflow-y-auto" role="group" aria-label="Available stalls">
              {availableStalls.map((stall) => (
                <button
                  key={stall.id}
                  type="button"
                  onClick={() => setListSelectedId(stall.id)}
                  aria-pressed={listSelectedId === stall.id}
                  disabled={selectStall.isPending}
                  className={`rounded-lg border-2 p-4 text-left transition-colors disabled:opacity-50 ${listSelectedId === stall.id ? "border-primary bg-primary/5" : "border-border hover:border-primary/50"}`}
                >
                  <p className="font-mono font-semibold">{stall.code ?? stall.id.slice(0, 6)}</p>
                  <p className="text-xs capitalize text-muted-foreground">{[stall.stallType, stall.size].filter(Boolean).join(" · ")}</p>
                  <p className="mt-1 text-sm font-medium">{formatMoney(Number(stall.price))}</p>
                  {stall.held && <p className="mt-1 text-xs font-medium text-success-ink">Held for you</p>}
                </button>
              ))}
            </div>
            {listSelected && (
              <div className="rounded-lg border border-border bg-card p-4 shadow-sm" aria-live="polite">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="font-semibold">Stall {listSelected.code ?? listSelected.id.slice(0, 6)}</h3>
                    <p className="text-sm capitalize text-muted-foreground">{[listSelected.stallType, listSelected.size].filter(Boolean).join(" · ") || "Exhibition stall"}</p>
                  </div>
                  <p className="text-xl font-semibold text-primary">{formatMoney(Number(listSelected.price))}</p>
                </div>
                <Button className="mt-3 h-12 w-full gap-2" onClick={() => handleSelect(listSelected.id)} disabled={selectStall.isPending || !!bookingBlock}>
                  <Store className="h-4 w-4" aria-hidden="true" />
                  {selectStall.isPending ? "Reserving..." : "Reserve this stall"}
                </Button>
                <p className="mt-2 text-center text-xs text-muted-foreground">We hold it for 1 hour while you review and pay.</p>
              </div>
            )}
          </div>
        )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function HoldCountdown({ expiresAt }: { expiresAt: string | null | undefined }) {
  const left = useCountdown(expiresAt);
  if (left === null) return null;
  return left === 0
    ? <span className="ml-auto text-xs font-medium text-destructive-ink">Hold ended</span>
    : <span className="ml-auto text-xs text-muted-foreground">Held <span className="tabular-nums font-medium text-foreground">{formatCountdown(left)}</span></span>;
}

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
  const cancelParticipation = useCancelParticipation();

  const [stallPickerFor, setStallPickerFor] = useState<Participation | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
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
  const startPayment = (id: string, addOns: AddOnSelection[], promoCode?: string): Promise<InitiateResult> =>
    new Promise((resolve) => {
      initiatePayment.mutate({ id, addOns, promoCode }, {
        onSuccess: ({ booking, payment, order, alreadyPaid }) => {
          if (alreadyPaid) {
            toast.success("This booking is already paid.");
            closeWizard();
            resolve({ ok: true });
            return;
          }
          if (!order) {
            // Another tab or request is still opening this payment; nothing was charged.
            toast.info("Your payment is still being set up. Please try again in a moment.");
            closeWizard();
            resolve({ ok: false });
            return;
          }
          setBookingReview({ booking, payment, order });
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
            void queryClient.invalidateQueries({ queryKey: ["participations", id, "add-ons"] });
          }
          // A resumed booking that cannot load must not leave an endless spinner.
          if (wizardFor?.status === "payment_pending") closeWizard();
          resolve({ ok: false });
        },
      });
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
    if (target.status === "approved") setStallPickerFor(target);
    else if (target.status === "stall_reserved" && (target.stalls?.length ?? 0) > 0) setWizardFor(target);
    else if (target.status === "payment_pending") handlePay(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [continueBooking, isLoading, businessQuery.isLoading, participations]);

  const handlePaymentSettled = (status: Payment["status"]) => {
    if (status === "paid") toast.success("Payment received. Your booking is confirmed.");
    else toast.error("Payment failed. No charge was confirmed — you can try again.");
    const paidParticipationId = status === "paid" ? payingParticipationId.current : null;
    payingParticipationId.current = null;
    setGateway(null);
    if (paidParticipationId) navigate(`/exhibitor-dashboard/participations/${paidParticipationId}/confirmed`);

    // Initiating payment invalidates this query before the gateway result is
    // known. Reconcile again after the server-confirmed outcome so the
    // participation status, available actions, and payment history reflect
    // the canonical database state without requiring a manual page refresh.
    void queryClient.invalidateQueries({ queryKey: ["participations"] });
  };

  const handleCancel = () => {
    if (!cancelId) return;
    cancelParticipation.mutate(cancelId, {
      onSuccess: () => {
        toast.success("Booking cancelled");
        setCancelId(null);
      },
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : "Failed to cancel");
        setCancelId(null);
      },
    });
  };

  const grouped = groupBookings(participations);

  if (businessQuery.isLoading || (businessReady && isLoading)) return <LoadingState label="Loading your applications..." />;
  if (businessQuery.isError) return <ErrorState description="Couldn't load the active business." onRetry={() => businessQuery.refetch()} />;
  if (businessQuery.isSelectionRequired) {
    return (
      <div className="space-y-4">
        <PageHeader title="My bookings" description="Track exhibition bookings and standalone event applications." />
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">Choose an active business from the selector above to see its bookings.</div>
      </div>
    );
  }
  if (isError) return <ErrorState description="Couldn't load your applications." onRetry={() => refetch()} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My bookings" description="Track exhibition bookings and standalone event applications."
        actions={
          <>
            <Button asChild variant="outline"><Link to="/exhibitor-dashboard/event-applications">View event applications</Link></Button>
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
            const cancellable = ["applied", "stall_reserved"].includes(p.status);
            return (
              <div key={p.id} id={`booking-${p.id}`} className="scroll-mt-24 bg-card border border-border rounded-xl p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-3 mb-1">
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
                          {formatShortDate(p.exhibition.startDate)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {canManage && p.status === "approved" && (
                      <Button size="sm" onClick={() => setStallPickerFor(p)}>
                        <Store className="w-4 h-4 mr-2" />
                        {bookingBlock ? "View stalls" : "Select stall"}
                      </Button>
                    )}
                    {canManage && (p.status === "stall_reserved" || p.status === "payment_pending") && (
                      <Button size="sm" onClick={() => handlePay(p)} disabled={initiatePayment.isPending || !!bookingBlock} title={bookingBlock?.title}>
                        <CreditCard className="w-4 h-4 mr-2" />
                        {initiatePayment.isPending
                          ? "Loading..."
                          : p.status === "payment_pending"
                            ? "Review booking & pay"
                            : "Review booking"}
                      </Button>
                    )}
                    {canManage && p.status === "confirmed" && Number(reservedStall?.price ?? 0) > 0 && (
                      <RefundRequestAction participationId={p.id} eventTitle={p.exhibition?.name ?? "this event"} />
                    )}
                    {canManage && cancellable && (
                      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setCancelId(p.id)}>
                        <XCircle className="w-4 h-4 mr-2" />
                        Cancel
                      </Button>
                    )}
                  </div>
                </div>

                <BookingProgress status={p.status} />

                <p className="text-sm text-muted-foreground">{statusCopy[p.status]}</p>

                {p.reviewNote && (
                  <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
                    <p className="font-medium">Organizer's note</p>
                    <p className="mt-1 whitespace-pre-line text-muted-foreground">{p.reviewNote}</p>
                  </div>
                )}
                {p.status === "rejected" && (
                  <Link to="/exhibitor-dashboard/discover" className="inline-block text-sm text-primary hover:underline">Find other exhibitions →</Link>
                )}

                {p.status === "payment_pending" && (
                  <div className="flex items-center gap-2 text-sm bg-warning/10 text-warning-ink border border-warning/20 rounded-lg p-3">
                    <Clock className="w-4 h-4 flex-shrink-0" />
                    Your participation is not confirmed yet. Continue through booking review and payment checkout; confirmation is recorded only after the server verifies payment.
                  </div>
                )}

                {reservedStall && (
                  <div className="flex items-center gap-3 text-sm bg-muted/50 rounded-lg p-3">
                    <Store className="w-4 h-4 text-primary" />
                    <span>
                      Stall <span className="font-mono font-medium">{reservedStall.code ?? reservedStall.id.slice(0, 6)}</span>
                      {p.boothNumber && p.boothNumber !== reservedStall.code ? ` · Booth ${p.boothNumber}` : ""} — {formatMoney(Number(reservedStall.price))}
                    </span>
                    {p.status === "stall_reserved" && <HoldCountdown expiresAt={p.holdExpiresAt} />}
                  </div>
                )}

                {p.status === "confirmed" && (
                  <div className={cn("grid grid-cols-2 gap-3", key === "upcoming" && "sm:grid-cols-3")}>
                    {key === "upcoming" && (
                      <Button asChild variant="outline" className="col-span-2 h-11 sm:col-span-1">
                        <Link to={`/exhibitor-dashboard/participations/${p.id}/booth`}><Paintbrush className="w-4 h-4 mr-2" aria-hidden="true" />Booth design</Link>
                      </Button>
                    )}
                    <Button asChild variant="outline" className="h-11">
                      <Link to={`/exhibitor-dashboard/participations/${p.id}/confirmed`}><QrCode className="w-4 h-4 mr-2" aria-hidden="true" />QR Code</Link>
                    </Button>
                    {canViewFinancials(p.exhibitorBusinessId) ? (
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

      {stallPickerFor && <StallPicker participation={stallPickerFor} onClose={() => setStallPickerFor(null)} onReserved={setOpenWizardAfterReserve} canManage={canManage} bookingBlock={bookingBlock} />}

      {wizardFor && (
        <BookingWizard
          participation={wizardFor}
          business={businessQuery.data}
          contactName={user?.fullName}
          review={bookingReview}
          initiating={initiatePayment.isPending}
          resuming={wizardFor.status === "payment_pending"}
          onClose={closeWizard}
          onInitiate={(selections, promoCode) => startPayment(wizardFor.id, selections, promoCode)}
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

      <AlertDialog open={!!cancelId} onOpenChange={(open) => !open && setCancelId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this booking?</AlertDialogTitle>
            <AlertDialogDescription>
              If you had a stall reserved, it will be released back to the available pool. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={handleCancel}>Cancel booking</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
