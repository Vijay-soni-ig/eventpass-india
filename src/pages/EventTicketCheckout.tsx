import { formatShortDate } from "@/lib/dateFormat";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Check, Clock, CreditCard, Minus, Plus, ShieldCheck, Ticket, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import { OrderConfirmation } from "@/components/tickets/OrderConfirmation";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import { useAuth } from "@/hooks/useAuth";
import { GuestEmailVerification } from "@/components/checkout/GuestEmailVerification";
import { api, ApiError } from "@/lib/apiClient";
import { usePricingQuote } from "@/hooks/usePricingQuote";
import { toast } from "sonner";
import { useCountdown, formatCountdown } from "@/hooks/useCountdown";
import { ApproxPrice } from "@/components/ui/approx-price";

type TicketType = {
  id: string;
  eventTicketTypeId?: string | null;
  name: string;
  description: string | null;
  price: string | number;
  currency: string;
  capacity: number;
  maxPerOrder: number;
  maxPerAttendee: number | null;
  remaining: number;
  soldOut: boolean;
};
type TicketResponse = {
  event: {
    id: string;
    title: string;
    startDate: string | null;
    endDate: string | null;
    timezone: string;
    venue: string | null;
    city: string | null;
    coverImageUrl: string | null;
  };
  ticketTypes: TicketType[];
  legacyExhibitionId?: string | null;
  linkedEventCheckoutEnabled?: boolean;
  /** True once the event is over: the server sells no tickets and returns an empty list. */
  ended?: boolean;
};
type CheckoutStep = "select" | "details" | "payment" | "confirmed";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function EventTicketCheckout() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const searchParams = new URLSearchParams(window.location.search);
  const requestedTicketId = searchParams.get("ticket")?.trim() || "";
  const requestedVisitDate = searchParams.get("visitDate")?.trim() || "";
  const requestedQuantityValue = Number(searchParams.get("quantity"));
  const requestedQuantity = Number.isSafeInteger(requestedQuantityValue) && requestedQuantityValue > 0 ? requestedQuantityValue : 1;
  const registrationId = searchParams.get("registration")?.trim() || undefined;
  const [data, setData] = useState<TicketResponse | null>(null);
  const [legacyExhibitionId, setLegacyExhibitionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [step, setStep] = useState<CheckoutStep>("select");
  const [selectedId, setSelectedId] = useState(requestedTicketId);
  const [quantity, setQuantity] = useState(requestedQuantity);
  const [visitDate, setVisitDate] = useState(requestedVisitDate);
  const [attendee, setAttendee] = useState({ name: user?.fullName ?? "", email: user?.email ?? "", phone: user?.phone ?? "" });
  const [activeReservationId, setActiveReservationId] = useState<string | null>(null);
  const [holdExpiresAt, setHoldExpiresAt] = useState<string | null>(null);
  const holdRemaining = useCountdown(holdExpiresAt);
  const holdEnded = holdRemaining !== null && holdRemaining <= 0;
  const [cancellingReservation, setCancellingReservation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [gateway, setGateway] = useState<{ payment: Payment; order: PaymentOrder } | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmedOrderId, setConfirmedOrderId] = useState("");
  // Set when a guest has just confirmed their email: carry straight on to reservation once the
  // signed-in user is in context, so they don't have to press Continue a second time.
  const [continueAfterSignIn, setContinueAfterSignIn] = useState(false);
  const reservationKey = useRef(crypto.randomUUID());
  const orderKey = useRef(crypto.randomUUID());

  useEffect(() => {
    if (!id) return;
    api.get<TicketResponse>(`/api/public/events/${id}/tickets`)
      .then((response) => {
        setData(response);
        setLegacyExhibitionId(response.legacyExhibitionId ?? null);
        const requested = response.ticketTypes.find((ticket) => ticket.id === requestedTicketId);
        const first = response.ticketTypes.find((ticket) => !ticket.soldOut);
        const chosen = requestedTicketId ? requested : first;
        if (requestedTicketId) setSelectedId(chosen?.id ?? "");
        else if (chosen) setSelectedId(chosen.id);
        if (chosen) setQuantity(Math.max(1, Math.min(requestedQuantity, chosen.maxPerOrder, chosen.remaining)));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Unable to load ticket types."))
      .finally(() => setLoading(false));
  }, [id, requestedTicketId, requestedQuantity]);

  useEffect(() => {
    if (user) {
      setAttendee((current) => ({
        name: current.name || user.fullName || "",
        email: current.email || user.email || "",
        phone: current.phone || user.phone || "",
      }));
    }
  }, [user]);

  const selected = data?.ticketTypes.find((ticket) => ticket.id === selectedId);
  const linkedCheckoutEnabled = Boolean(legacyExhibitionId && data?.linkedEventCheckoutEnabled);
  // An exhibition's tickets are only sold here once they are all linked to this event's catalog. If they are not (or
  // checkout was switched off), say so instead of sending the visitor to a second booking screen.
  const checkoutUnavailable = Boolean(legacyExhibitionId && !data?.linkedEventCheckoutEnabled);
  const startDate = data?.event.startDate?.slice(0, 10);
  const endDate = data?.event.endDate?.slice(0, 10);
  const visitDateValid = !linkedCheckoutEnabled || Boolean(
    visitDate && (!startDate || visitDate >= startDate) && (!endDate || visitDate <= endDate)
  );
  const maxQuantity = selected ? Math.min(selected.maxPerOrder, selected.remaining) : 1;
  const subtotal = selected ? Number(selected.price) * quantity : 0;
  const pricingQuery = usePricingQuote(subtotal, { eventId: data?.event.id, kind: "ticket" });
  const pricingBreakdown = pricingQuery.data;
  const pricingRequired = !legacyExhibitionId || linkedCheckoutEnabled;
  const pricingReady = !pricingRequired || (Boolean(pricingBreakdown) && !pricingQuery.isFetching && !pricingQuery.isError);
  const total = pricingBreakdown?.totalAmount ?? subtotal;
  const emailInvalid = attendee.email.trim().length > 0 && !EMAIL_PATTERN.test(attendee.email.trim());
  const attendeePaysPlatformFee = pricingBreakdown?.feePaidBy === "attendee" || pricingBreakdown?.feePaidBy === "split";
  const getCheckoutReturnPath = () => {
    const params = new URLSearchParams(window.location.search);
    if (selectedId) params.set("ticket", selectedId);
    params.set("quantity", String(quantity));
    if (linkedCheckoutEnabled && visitDate) params.set("visitDate", visitDate);
    return `${window.location.pathname}?${params.toString()}`;
  };

  const refreshTickets = async () => {
    if (!id) return;
    const response = await api.get<TicketResponse>(`/api/public/events/${id}/tickets`);
    setData(response);
    const current = response.ticketTypes.find((ticket) => ticket.id === selectedId);
    if (current && current.remaining < quantity) setQuantity(Math.max(1, current.remaining));
  };

  const beginCheckout = () => {
    if (!selected || selected.soldOut || checkoutUnavailable) return;
    if (!pricingReady) {
      toast.error("Pricing is unavailable", { description: "Wait for the current fee and tax quote, then retry." });
      return;
    }

    // Guests continue to the details step and confirm their email there (UX review P1 #2).
    setStep("details");
  };

  const createReservationAndOrder = async () => {
    if (!id || !selected) return;
    if (!pricingReady) {
      toast.error("Pricing is unavailable", { description: "Refresh the current fee and tax quote before continuing." });
      return;
    }
    // Reservations are authenticated; a guest must confirm their email first.
    if (!user) return;
    const reservationTicketTypeId = linkedCheckoutEnabled ? selected.eventTicketTypeId : selected.id;
    if (!reservationTicketTypeId) {
      toast.error("Ticket mapping unavailable", { description: "This Exhibition ticket is not linked to the Event checkout catalog." });
      return;
    }
    if (!visitDateValid) {
      toast.error("Choose a valid visit date", { description: "Select a date within the Exhibition schedule." });
      return;
    }
    setSubmitting(true);
    try {
      const reservation = activeReservationId
        ? { reservation: { id: activeReservationId } }
        : await api.post<{ reservation: { id: string; expiresAt: string }; expiresInSeconds: number }>(
            "/api/event-ticket-reservations",
            { eventTicketTypeId: reservationTicketTypeId, attendeeName: attendee.name, attendeeEmail: attendee.email, attendeePhone: attendee.phone || undefined, quantity, ...(linkedCheckoutEnabled ? { visitDate } : {}), ...(registrationId ? { registrationId } : {}) },
            { "Idempotency-Key": reservationKey.current },
          );
      if (!activeReservationId) setActiveReservationId(reservation.reservation.id);
      if ("expiresAt" in reservation.reservation) setHoldExpiresAt(reservation.reservation.expiresAt);
      const created = await api.post<{ order: { id: string; status: string }; payment: Payment; checkout: PaymentOrder | null }>(
        "/api/event-ticket-orders",
        { reservationId: reservation.reservation.id },
        { "Idempotency-Key": orderKey.current },
      );
      setActiveReservationId(null);
      setConfirmedOrderId(created.order.id);
      if (created.payment.status === "paid") {
        { setHoldExpiresAt(null); setStep("confirmed"); }
      } else if (
        created.checkout &&
        (created.payment.status === "created" || created.payment.status === "pending")
      ) {
        setGateway({ payment: created.payment, order: created.checkout });
        setDialogOpen(true);
        setStep("payment");
      } else {
        throw new ApiError(
          409,
          "Payment checkout is not available for this order. Start a new reservation to try again.",
          { code: "EVENT_TICKET_ORDER_NOT_RETRYABLE" },
        );
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Checkout could not be started.";
      if (
        err instanceof ApiError &&
        (err.details?.code === "EVENT_TICKET_CHECKOUT_INITIALIZATION_FAILED" ||
          err.details?.code === "EVENT_TICKET_ORDER_NOT_RETRYABLE")
      ) {
        // The server has terminally failed this order and released its hold.
        // A new attempt must use a fresh reservation and idempotency keys.
        setActiveReservationId(null);
        reservationKey.current = crypto.randomUUID();
        orderKey.current = crypto.randomUUID();
      }
      toast.error("Checkout failed", { description: message });
      await refreshTickets().catch(() => undefined);
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!continueAfterSignIn || !user || step !== "details") return;
    setContinueAfterSignIn(false);
    void createReservationAndOrder();
    // createReservationAndOrder reads the latest state on this render; run once per sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [continueAfterSignIn, user, step]);

  const handleBackToSelection = async () => {
    if (submitting || cancellingReservation) return;
    if (activeReservationId) {
      setCancellingReservation(true);
      try {
        await api.post(`/api/event-ticket-reservations/${activeReservationId}/cancel`, {});
      } catch (err) {
        toast.error("Reservation could not be released", {
          description: err instanceof ApiError ? err.message : "Retry the current checkout before changing ticket details.",
        });
        return;
      } finally {
        setCancellingReservation(false);
      }
    }
    setActiveReservationId(null);
    reservationKey.current = crypto.randomUUID();
    orderKey.current = crypto.randomUUID();
    setStep("select");
  };

  const handleSettled = (status: Payment["status"]) => {
    setDialogOpen(false);
    if (status === "paid") { setHoldExpiresAt(null); setStep("confirmed"); }
    else {
      setActiveReservationId(null);
      setStep("details");
      setGateway(null);
      reservationKey.current = crypto.randomUUID();
      orderKey.current = crypto.randomUUID();
      toast.error("Payment failed", { description: "No payment was confirmed. Please start a new checkout attempt." });
      refreshTickets().catch(() => undefined);
    }
  };

  const STEP_LABELS = ["Tickets", "Details", "Payment", "Done"] as const;
  const stepIndex = ["select", "details", "payment", "confirmed"].indexOf(step);
  // On phones the order summary sits below the form, so the total is repeated above the button.
  const mobileTotal = pricingReady && selected ? (
    <p className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-2.5 text-sm lg:hidden" aria-live="polite">
      <span className="text-muted-foreground">Total{quantity > 1 ? ` for ${quantity} tickets` : ""}</span>
      <span className="font-semibold">{total <= 0 ? "Free" : `₹${total.toLocaleString("en-IN")}`}</span>
    </p>
  ) : null;

  if (loading) return <div className="min-h-screen"><Header/><main className="container mx-auto px-4 min-h-[calc(100dvh-10rem)] flex flex-col justify-center space-y-5"><Skeleton className="h-10 w-2/3"/><Skeleton className="h-72 w-full"/><Skeleton className="h-40 w-full"/></main><Footer/></div>;
  if (error || !data) return <div className="min-h-screen"><Header/><main className="container mx-auto py-20"><ErrorState centered title="Tickets unavailable" description={error || "This event is no longer available."} onRetry={() => window.location.reload()}/></main><Footer/></div>;
  if (data.ended) return <div className="min-h-screen"><Header/><main className="container mx-auto py-20 px-4 text-center"><Ticket className="mx-auto h-12 w-12 text-muted-foreground mb-4"/><h1 className="text-2xl font-semibold">This event has ended</h1><p className="text-muted-foreground mt-2">Tickets for {data.event.title} are no longer on sale.</p><div className="mt-6 flex flex-wrap justify-center gap-3"><Button asChild variant="outline"><Link to={`/event/${data.event.id}`}>View event details</Link></Button><Button asChild><Link to="/events">Browse upcoming events</Link></Button></div></main><Footer/></div>;
  if (data.ticketTypes.length === 0) return <div className="min-h-screen"><Header/><main className="container mx-auto py-20 px-4 text-center"><Ticket className="mx-auto h-12 w-12 text-muted-foreground mb-4"/><h1 className="text-2xl font-semibold">Tickets are not on sale</h1><p className="text-muted-foreground mt-2">There are no active ticket types available for this event.</p><Button asChild className="mt-6"><Link to={`/event/${data.event.id}`}>Back to event</Link></Button></main><Footer/></div>;

  return <div className="min-h-screen bg-muted/30"><Header/>
    <main className="container mx-auto px-4 py-8">
      <Link to={`/event/${data.event.id}`} className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-6"><ArrowLeft className="h-4 w-4"/>Back to event</Link>
      <div className="grid lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-6">
          <nav aria-label="Checkout progress">
            {step !== "confirmed" && <p className="mb-2 text-sm text-muted-foreground sm:hidden" aria-hidden="true">Step {stepIndex + 1} of 4 · <span className="font-medium text-foreground">{STEP_LABELS[stepIndex]}</span></p>}
            <ol className="flex items-center gap-2 text-sm">
              {([["select", "Tickets"], ["details", "Details"], ["payment", "Payment"], ["confirmed", "Done"]] as const).map(([key, label], i, all) => {
                const current = all.findIndex(([k]) => k === step);
                const done = i < current || step === "confirmed";
                const active = i === current && step !== "confirmed";
                return (
                  <li key={key} className="flex flex-1 items-center gap-2" aria-current={active ? "step" : undefined}>
                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors duration-base ease-standard ${done ? "bg-primary text-on-brand" : active ? "border-2 border-primary text-primary" : "border border-border text-muted-foreground"}`}>
                      {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : i + 1}
                    </span>
                    <span className={`hidden sm:inline ${active ? "font-medium text-foreground" : "text-muted-foreground"}`}>{label}<span className="sr-only">{done ? " (completed)" : active ? " (current step)" : ""}</span></span>
                    {i < all.length - 1 && <span className={`h-px flex-1 ${done ? "bg-primary" : "bg-border"}`} aria-hidden="true" />}
                  </li>
                );
              })}
            </ol>
          </nav>
          <Card>
            <CardHeader>
              <CardTitle className="text-2xl">{step === "details" ? "Your details" : step === "payment" ? "Payment" : "Get your tickets"}</CardTitle>
              <p className="text-sm text-muted-foreground">{data.event.title}</p>
            </CardHeader>
            <CardContent className="space-y-5">
              {step === "select" && <>
                <div className="space-y-3">
                  {data.ticketTypes.map((ticket) => <button key={ticket.id} type="button" aria-pressed={selectedId === ticket.id} disabled={ticket.soldOut} onClick={() => { setSelectedId(ticket.id); setQuantity(1); }} className={`w-full text-left rounded-xl border p-4 transition ${selectedId === ticket.id ? "border-primary ring-2 ring-primary/20" : "hover:border-primary/50"} ${ticket.soldOut ? "opacity-60 cursor-not-allowed" : ""}`}>
                    <div className="flex items-start justify-between gap-4">
                      <div><p className="font-semibold">{ticket.name}</p>{ticket.description && <p className="text-sm text-muted-foreground mt-1">{ticket.description}</p>}<p className="text-xs text-muted-foreground mt-2">{ticket.soldOut ? "Sold out" : `${ticket.remaining} available`}</p></div>
                      <p className="text-lg font-bold whitespace-nowrap">{ticket.price === 0 || Number(ticket.price) === 0 ? "Free" : `₹${Number(ticket.price).toLocaleString("en-IN")}`}<ApproxPrice inr={Number(ticket.price)} /></p>
                    </div>
                  </button>)}
                </div>
                {selected && <div className="rounded-xl bg-muted/50 p-4">
                  <div className="flex items-center justify-between"><span className="font-medium">Quantity</span><div className="flex items-center gap-3"><Button variant="outline" size="icon" aria-label="Decrease quantity" onClick={() => setQuantity((q) => Math.max(1, q - 1))} disabled={quantity <= 1}><Minus className="h-4 w-4"/></Button><span className="w-8 text-center font-semibold">{quantity}</span><Button aria-label="Increase quantity" variant="outline" size="icon" onClick={() => setQuantity((q) => Math.min(maxQuantity, q + 1))} disabled={quantity >= maxQuantity}><Plus className="h-4 w-4"/></Button></div></div>
                  <p className="text-xs text-muted-foreground mt-2">Maximum {maxQuantity} per order for this ticket type.</p>
                </div>}
                {linkedCheckoutEnabled && <div className="rounded-xl border p-4 space-y-2">
                  <Label htmlFor="visit-date">Visit date</Label>
                  <Input
                    id="visit-date"
                    type="date"
                    value={visitDate}
                    min={data.event.startDate?.slice(0, 10) ?? undefined}
                    max={data.event.endDate?.slice(0, 10) ?? undefined}
                    onChange={(event) => setVisitDate(event.target.value)}
                    aria-describedby="visit-date-help"
                  />
                  <p id="visit-date-help" className="text-xs text-muted-foreground">
                    Choose a day within the Exhibition dates. Your selected date will appear on your ticket.
                  </p>
                </div>}
                {checkoutUnavailable && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Online ticket booking is not available for this event right now. Please try again later or contact the organizer.</p>}
                {mobileTotal}
                <Button className="w-full" size="lg" onClick={beginCheckout} disabled={!selected || selected.soldOut || checkoutUnavailable || !visitDateValid || !pricingReady}>Continue</Button>
              </>}

              {step === "details" && <>
                {user && <div className="flex items-center gap-3 rounded-lg bg-primary/5 border border-primary/10 p-4"><User className="h-5 w-5 text-primary"/><div><p className="font-medium">Signed in</p><p className="text-sm text-muted-foreground">{user.email}</p></div></div>}
                <div className="grid sm:grid-cols-2 gap-4">
                  <div><Label htmlFor="attendee-name">Full name</Label><Input id="attendee-name" autoComplete="name" className="mt-2" value={attendee.name} onChange={(e) => setAttendee({...attendee,name:e.target.value})} maxLength={200} disabled={Boolean(activeReservationId)}/></div>
                  <div><Label htmlFor="attendee-email">Email</Label><Input id="attendee-email" type="email" autoComplete="email" inputMode="email" className="mt-2" value={attendee.email} onChange={(e) => setAttendee({...attendee,email:e.target.value})} maxLength={254} disabled={Boolean(activeReservationId)} aria-invalid={emailInvalid} aria-describedby={emailInvalid ? "attendee-email-error" : undefined}/>{emailInvalid && <p id="attendee-email-error" className="mt-1 text-xs text-destructive">Enter a valid email address, like name@example.com.</p>}</div>
                  <div><Label htmlFor="attendee-phone">Phone <span className="text-muted-foreground">(optional)</span></Label><Input id="attendee-phone" type="tel" autoComplete="tel" inputMode="tel" className="mt-2" value={attendee.phone} onChange={(e) => setAttendee({...attendee,phone:e.target.value})} maxLength={20} disabled={Boolean(activeReservationId)}/></div>
                </div>
                {activeReservationId && <p className="text-xs text-muted-foreground">Your reservation is held. Retry payment with these details, or release the hold before changing your ticket or attendee information.</p>}
                <div className="rounded-lg border p-4 text-sm text-muted-foreground flex gap-3"><Clock className="h-4 w-4 mt-0.5 shrink-0"/>{total > 0 ? "We hold your tickets for 10 minutes once you continue to payment." : "Your free tickets are reserved when you continue."}</div>
                {!user && <GuestEmailVerification email={attendee.email} fullName={attendee.name} signInPath={`/auth?redirect=${encodeURIComponent(getCheckoutReturnPath())}`} onVerified={() => setContinueAfterSignIn(true)}/>}
                {user && mobileTotal}
                <div className="flex gap-3"><Button variant="outline" onClick={handleBackToSelection} disabled={submitting || cancellingReservation}>{cancellingReservation ? "Releasing…" : "Back"}</Button>{user && <Button className="flex-1" onClick={createReservationAndOrder} disabled={submitting || !pricingReady || !attendee.name.trim() || !EMAIL_PATTERN.test(attendee.email.trim())}>{submitting ? "Reserving…" : pricingReady && total <= 0 ? "Get free ticket" : "Continue to payment"}</Button>}</div>
              </>}

              {step === "payment" && <div className="py-6 text-center"><CreditCard className="mx-auto h-10 w-10 text-primary mb-3"/><h2 className="font-semibold text-lg">Complete payment</h2>
                {holdEnded ? <div role="alert" className="mx-auto mt-3 max-w-sm rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"><p className="font-medium">Your hold ended.</p><p className="mt-1 text-muted-foreground">Tickets may still be available. Start again to get new ones.</p><Button className="mt-3" onClick={() => { setDialogOpen(false); setHoldExpiresAt(null); handleBackToSelection(); }}>Start again</Button></div>
                : <><p className="text-sm text-muted-foreground mt-1">Your reservation is held while the payment gateway is open.</p>{holdRemaining !== null && <p role="timer" aria-live="off" className={`mt-2 text-sm font-medium ${holdRemaining < 120000 ? "text-destructive" : "text-foreground"}`}>Held for {formatCountdown(holdRemaining)}{holdRemaining < 120000 ? " — finish soon" : ""}</p>}<Button className="mt-5" onClick={() => setDialogOpen(true)}>Open payment</Button></>}
              </div>}

              {step === "confirmed" && <OrderConfirmation orderId={confirmedOrderId} isFree={total <= 0} event={data.event} visitDate={linkedCheckoutEnabled ? visitDate || null : null} />}
            </CardContent>
          </Card>
        </div>
        <aside><Card className="sticky top-24"><CardHeader><CardTitle>Order summary</CardTitle></CardHeader><CardContent className="space-y-4">
          {data.event.coverImageUrl && <img src={data.event.coverImageUrl} alt="" className="w-full h-32 rounded-lg object-cover"/>}
          <div className="space-y-2">
            <div className="flex justify-between text-sm"><span className="font-medium">{selected?.name ?? "Select a ticket"} × {quantity}</span><span>₹{subtotal.toLocaleString("en-IN")}<ApproxPrice inr={subtotal} /></span></div>
            {pricingReady && attendeePaysPlatformFee && (pricingBreakdown?.platformFeeAmount ?? 0) > 0 && <div className="flex justify-between text-sm text-muted-foreground"><span>Platform fee</span><span>₹{pricingBreakdown!.platformFeeAmount.toLocaleString("en-IN")}</span></div>}
            {pricingReady && pricingBreakdown?.processingFeePaidBy === "buyer" && pricingBreakdown.gatewayFeeAmount > 0 && <div className="flex justify-between text-sm text-muted-foreground"><span>Payment processing fee</span><span>₹{pricingBreakdown.gatewayFeeAmount.toLocaleString("en-IN")}</span></div>}
            {pricingReady && (pricingBreakdown?.taxAmount ?? 0) > 0 && <div className="flex justify-between text-sm text-muted-foreground"><span>Tax</span><span>₹{pricingBreakdown!.taxAmount.toLocaleString("en-IN")}</span></div>}
            {pricingReady && (pricingBreakdown?.discountAmount ?? 0) > 0 && <div className="flex justify-between text-sm text-muted-foreground"><span>Discount</span><span>−₹{pricingBreakdown!.discountAmount.toLocaleString("en-IN")}</span></div>}
            {pricingReady && pricingBreakdown?.feePaidBy === "organizer" && pricingBreakdown.platformFeeAmount > 0 && <p className="text-xs text-muted-foreground">The organizer covers the platform fee.</p>}
            {pricingRequired && pricingQuery.isError && <div role="alert" className="text-xs text-destructive">Current pricing could not be loaded. Checkout is paused until the quote is available.</div>}
            {pricingRequired && pricingQuery.isFetching && <p className="text-xs text-muted-foreground">Updating the current total…</p>}
            {pricingRequired && pricingQuery.isError && <Button variant="outline" size="sm" onClick={() => { void pricingQuery.refetch(); }}>Retry pricing</Button>}
          </div>
          <div className="border-t pt-4 flex justify-between font-semibold"><span>Total</span><span>{pricingReady ? (total === 0 ? "Free" : `₹${total.toLocaleString("en-IN")}`) : pricingQuery.isError ? "Unavailable" : "Calculating…"}{pricingReady && <ApproxPrice inr={total} />}</span></div>
          {linkedCheckoutEnabled && visitDate && <div className="rounded-lg bg-muted/50 p-3 text-sm"><span className="text-muted-foreground">Visit date</span><p className="font-medium">{formatShortDate(visitDate)}</p></div>}
          <div className="text-xs text-muted-foreground space-y-2">{total > 0 && <p className="flex gap-2"><ShieldCheck className="h-4 w-4 shrink-0"/>Server-verified payment</p>}<p className="flex gap-2"><Clock className="h-4 w-4 shrink-0"/>{holdRemaining !== null && !holdEnded ? `Held for ${formatCountdown(holdRemaining)}` : holdEnded ? "Hold ended" : total > 0 ? "Held for 10 minutes once you continue to payment" : "Reserved when you continue"}</p></div>
        </CardContent></Card></aside>
      </div>
    </main>
    {gateway && <PaymentGatewayDialog open={dialogOpen} onClose={() => setDialogOpen(false)} payment={gateway.payment} order={gateway.order} onSettled={handleSettled}/>}
    <Footer/>
  </div>;
}
